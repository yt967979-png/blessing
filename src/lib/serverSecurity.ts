import { NextResponse } from 'next/server';
import { verifySessionToken, getTokenFromRequest, getDeviceIdFromRequest } from '@/lib/auth';

export function clientIp(request: Request): string {
  // 1. Cloudflare true client IP
  const cfConnectingIp = request.headers.get('cf-connecting-ip');
  if (cfConnectingIp && cfConnectingIp.trim()) {
    return cfConnectingIp.trim();
  }
  // 2. Standard proxy chain — find first non-private IP
  const xForwardedFor = request.headers.get('x-forwarded-for');
  if (xForwardedFor) {
    const parts = xForwardedFor.split(',').map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (!part.startsWith('172.') && !part.startsWith('10.') && !part.startsWith('127.') && !part.startsWith('192.168.')) {
        return part;
      }
    }
    if (parts[0]) return parts[0];
  }
  const xRealIp = request.headers.get('x-real-ip');
  if (xRealIp) return xRealIp.trim();
  return '127.0.0.1';
}

/** Rate limit memory store (bounded to prevent unbounded RAM growth under scans/DDoS) */
const rateLimits = new Map<string, { count: number; resetAt: number }>();
const MAX_RATE_LIMIT_KEYS = 10_000;
let lastRateLimitPruneAt = Date.now();

function pruneExpiredRateLimits(now: number, force = false) {
  if (!force && now - lastRateLimitPruneAt < 60_000) return;
  lastRateLimitPruneAt = now;
  for (const [key, value] of rateLimits.entries()) {
    if (now > value.resetAt) {
      rateLimits.delete(key);
    }
  }
  if (rateLimits.size > MAX_RATE_LIMIT_KEYS) {
    const excess = rateLimits.size - MAX_RATE_LIMIT_KEYS;
    let removed = 0;
    for (const key of rateLimits.keys()) {
      rateLimits.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { success: boolean; remaining: number } {
  const now = Date.now();
  pruneExpiredRateLimits(now, rateLimits.size >= MAX_RATE_LIMIT_KEYS);
  const existing = rateLimits.get(key);

  if (!existing || now > existing.resetAt) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return { success: true, remaining: limit - 1 };
  }

  if (existing.count >= limit) {
    return { success: false, remaining: 0 };
  }

  existing.count += 1;
  return { success: true, remaining: limit - existing.count };
}

/** High-throughput rate limiter — checks in-memory fast-path, Redis atomic pipeline, then falls back safely. */
async function checkRateLimitPersistent(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ success: boolean; remaining: number }> {
  const safeKey = String(key || 'anon').slice(0, 180);

  // 1. In-memory fast-rejection: If local instance has already seen limit exceeded, reject in 0ms without network overhead
  const localCheck = checkRateLimit(safeKey, limit, windowMs);
  if (!localCheck.success) {
    return localCheck;
  }

  // 2. Redis atomic rate limiter (when Redis is available on 127.0.0.1:6379 or REDIS_URL)
  try {
    const { redisRateLimit } = await import('@/lib/redis');
    const redisResult = await redisRateLimit(safeKey, limit, windowMs);
    if (redisResult) {
      return redisResult;
    }
  } catch (_) {}

  // 3. If DB persistent rate limit is explicitly requested (e.g. multi-server without Redis)
  if (process.env.ENABLE_DB_RATE_LIMIT === 'true') {
    try {
      const { queryDb } = await import('@/lib/db');
      const resetAt = new Date(Date.now() + windowMs).toISOString();
      const res = await queryDb(
        `INSERT INTO rate_limits (key, count, reset_at)
         VALUES ($1, 1, $2::timestamptz)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN rate_limits.reset_at < NOW() THEN 1 ELSE rate_limits.count + 1 END,
           reset_at = CASE WHEN rate_limits.reset_at < NOW() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
         RETURNING count`,
        [safeKey, resetAt]
      );
      const count = Number(res.rows?.[0]?.count || 1);
      if (count > limit) return { success: false, remaining: 0 };
      return { success: true, remaining: Math.max(0, limit - count) };
    } catch {
      return localCheck;
    }
  }

  return localCheck;
}


export function applyRateLimit(
  keyOrReq: string | Request,
  limit = 20,
  windowMs = 60_000
): { allowed: boolean } {
  const key = typeof keyOrReq === 'string' ? keyOrReq : clientIp(keyOrReq);
  const res = checkRateLimit(key, limit, windowMs);
  return { allowed: res.success };
}

export async function applyRateLimitAsync(
  requestOrKey: Request | string,
  actionOrLimit: string | number = 'action',
  limitOrWindow: number = 20,
  windowMs = 60_000
): Promise<{ success: boolean; allowed: boolean; response?: NextResponse }> {
  let key = '';
  let limit = 20;
  let win = 60_000;

  if (typeof requestOrKey === 'string') {
    key = requestOrKey;
    limit = typeof actionOrLimit === 'number' ? actionOrLimit : 20;
    win = limitOrWindow;
  } else {
    const action = typeof actionOrLimit === 'string' ? actionOrLimit : 'action';
    key = `${action}:${clientIp(requestOrKey)}`;
    limit = limitOrWindow;
    win = windowMs;
  }

  const res = await checkRateLimitPersistent(key, limit, win);
  if (!res.success) {
    return {
      success: false,
      allowed: false,
      response: NextResponse.json(
        { error: 'Too many requests. Please try again in a minute.' },
        { status: 429 }
      ),
    };
  }
  return { success: true, allowed: true };
}

export async function getAuthenticatedUser(
  request: Request
): Promise<{ userId: string; role: string } | null> {
  const token = getTokenFromRequest(request);
  if (!token) return null;
  const decoded = verifySessionToken(token, getDeviceIdFromRequest(request));
  if (!decoded) return null;

  try {
    // 1. Fast Redis check if available
    let redis: any = null;
    try {
      const { getRedisClient } = await import('@/lib/redis');
      redis = getRedisClient();
      if (redis) {
        const cached = await redis.get(`user_status:${decoded.userId}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed.status === 'banned' || parsed.status === 'inactive') {
            return null;
          }
          return { userId: decoded.userId, role: parsed.role || decoded.role };
        }
      }
    } catch (_) {}

    // 2. Query DB via pooled queryDb to ensure user exists and is active
    const { queryDb } = await import('@/lib/db');
    const res = await queryDb(
      `SELECT status, role FROM users WHERE id::text = $1::text LIMIT 1`,
      [decoded.userId]
    );
    if (!res.rows.length) {
      return null;
    }

    const row = res.rows[0];
    const status = String(row.status || 'active').toLowerCase();
    const role = String(row.role || decoded.role);

    // Cache status in Redis for 5 seconds for fast revocation responsiveness
    if (redis) {
      try {
        await redis.setex(`user_status:${decoded.userId}`, 5, JSON.stringify({ status, role }));
      } catch (_) {}
    }

    if (status === 'banned' || status === 'inactive') {
      return null;
    }

    return { userId: decoded.userId, role };
  } catch {
    // If DB check fails transiently, fall back to decoded token
    return decoded;
  }
}

export interface AdminVerifyResult {
  isAdmin: boolean;
  isSuperAdmin: boolean;
  error?: string;
  user?: { userId: string; role: string; isSuperAdmin: boolean };
}

/** Admin or Super Admin verify helper */
export async function verifyAdminRequest(
  request: Request
): Promise<AdminVerifyResult> {
  try {
    const session = await getAuthenticatedUser(request);
    if (!session) {
      return { isAdmin: false, isSuperAdmin: false, error: 'Unauthorized: Missing session' };
    }

    const method = String(request.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      const fetchSite = String(request.headers.get('sec-fetch-site') || '').toLowerCase();
      if (fetchSite === 'cross-site') {
        return {
          isAdmin: false,
          isSuperAdmin: false,
          error: 'Forbidden: Cross-site request blocked',
          user: { userId: session.userId, role: session.role || 'customer', isSuperAdmin: false },
        };
      }
      const originCheck = verifyOriginOrReferer(request);
      if (!originCheck.valid) {
        return {
          isAdmin: false,
          isSuperAdmin: false,
          error: originCheck.error || 'Forbidden: Invalid origin',
          user: { userId: session.userId, role: session.role || 'customer', isSuperAdmin: false },
        };
      }
    }

    try {
      const { queryDb } = await import('@/lib/db');
      const res = await queryDb(
        `SELECT role, status FROM users WHERE id = $1 LIMIT 1`,
        [session.userId]
      );
      if (res.rows.length === 0) {
        return { isAdmin: false, isSuperAdmin: false, error: 'Unauthorized: User not found' };
      }
      const row = res.rows[0];
      const roleStr = String(row.role || '').toLowerCase();
      const statusStr = String(row.status || '').toLowerCase();

      if (statusStr === 'banned') {
        return { isAdmin: false, isSuperAdmin: false, error: 'Forbidden: Account disabled' };
      }
      
      const isSuperAdmin = roleStr === 'super_admin';
      const isAdmin = isSuperAdmin || roleStr === 'admin';

      if (!isAdmin) {
        return { isAdmin: false, isSuperAdmin: false, error: 'Forbidden: Admin privilege required' };
      }
      return {
        isAdmin: true,
        isSuperAdmin,
        user: { userId: session.userId, role: isSuperAdmin ? 'super_admin' : 'admin', isSuperAdmin },
      };
    } catch {
      return { isAdmin: false, isSuperAdmin: false, error: 'Admin check unavailable — try again' };
    }
  } catch {
    return { isAdmin: false, isSuperAdmin: false, error: 'Server authentication check error' };
  }
}

/** Super Admin ONLY — role promotions, ban/delete users, and other owner-only controls */
export async function verifySuperAdminRequest(
  request: Request
): Promise<{ isSuperAdmin: boolean; error?: string; user?: { userId: string; role: string } }> {
  const check = await verifyAdminRequest(request);
  if (!check.isAdmin) {
    return { isSuperAdmin: false, error: check.error };
  }
  if (!check.isSuperAdmin) {
    return { isSuperAdmin: false, error: 'Forbidden: Super Admin privilege required' };
  }
  return { isSuperAdmin: true, user: check.user };
}

export function unauthorizedResponse(message = 'Unauthorized') {
  return NextResponse.json({ error: message }, { status: 401 });
}

export function forbiddenResponse(message = 'Forbidden') {
  const status = typeof message === 'string' && message.toLowerCase().includes('unauthorized') ? 401 : 403;
  return NextResponse.json({ error: message }, { status });
}

/**
 * Validates Origin / Referer header against host to block cross-site request forgery (CSRF).
 */
export function verifyOriginOrReferer(request: Request): { valid: boolean; error?: string } {
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const host = request.headers.get('host');

  if (!origin && !referer) {
    const method = String(request.method || 'GET').toUpperCase();
    const isMutating = method !== 'GET' && method !== 'HEAD';
    const hasSessionCookie = Boolean(request.headers.get('cookie')?.includes('bpg_session'));
    const isProd = process.env.NODE_ENV === 'production';

    // In production, cookie-authenticated mutating requests MUST provide a valid Origin or Referer
    if (isProd && isMutating && hasSessionCookie) {
      return { valid: false, error: 'Origin or Referer header required for state-changing browser requests.' };
    }
    return { valid: true };
  }

  const target = origin || referer || '';
  try {
    const parsed = new URL(target);
    if (host && parsed.host === host) {
      return { valid: true };
    }
    // Only allow localhost in development — never in production
    if (process.env.NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return { valid: true };
    }
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    if (siteUrl) {
      const siteParsed = new URL(siteUrl);
      if (parsed.host === siteParsed.host) {
        return { valid: true };
      }
    }
    return { valid: false, error: 'Cross-origin request blocked.' };
  } catch {
    return { valid: false, error: 'Invalid origin header.' };
  }
}
