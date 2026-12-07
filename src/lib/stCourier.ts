import { getDbClient, releaseDbClient } from '@/lib/db';
import { broadcastOrderChange, notifyOrderChanged } from '@/app/api/orders/stream/route';

/** Official ST Courier docket formats */
export const VALID_DOCKET_PATTERN =
  /^(STC[0-9]{8,11}|STCOE[0-9]{7,11}|[A-Z]{2,3}[0-9]{7,12}|[0-9]{8,14})$/;

export type OrderStageLabel =
  | 'Order Placed'
  | 'Packed'
  | 'Handed to ST Courier'
  | 'In Transit'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Delivery Attempted'
  | 'RTO';

const STAGE_RANK: Record<string, number> = {
  'Order Placed': 0,
  Packed: 1,
  'Handed to ST Courier': 2,
  'In Transit': 3,
  'Out for Delivery': 4,
  'Delivery Attempted': 4,
  Delivered: 6,
  RTO: 5,
};

export function cleanDocket(docket: string): string {
  let d = (docket || '').trim();
  if (d.includes('docket=')) {
    const m = d.match(/docket=([A-Z0-9]+)/i);
    if (m) d = m[1];
  } else if (d.includes('awb=')) {
    const m = d.match(/awb=([A-Z0-9]+)/i);
    if (m) d = m[1];
  }
  return d.toUpperCase().replace(/\s+/g, '');
}

export function isOfficialAwb(awb: string | null | undefined): boolean {
  if (!awb) return false;
  const a = cleanDocket(awb);
  if (!a || a.startsWith('SHP-') || a.startsWith('BPG') || a.startsWith('ORD') || a.includes('-')) return false;
  return VALID_DOCKET_PATTERN.test(a);
}

/** Map ST Courier / ERP raw status text → our customer-facing status */
export function mapCourierStatusToOrderStatus(raw: string): OrderStageLabel {
  const s = (raw || '').toLowerCase();

  if (!s) return 'Handed to ST Courier';
  if (s.includes('rto')) return 'RTO';
  if (
    s.includes('attempt') ||
    s.includes('undeliver') ||
    s.includes('not delivered') ||
    s.includes('not home') ||
    s.includes('consignee not') ||
    (s.includes('deliver') && s.includes('fail'))
  ) {
    return 'Delivery Attempted';
  }
  if (s.includes('reattempt') || s.includes('re-attempt') || s.includes('re attempt')) {
    return 'Out for Delivery';
  }
  if (s.includes('delivered') || s === 'dlv' || s.includes('delivered to consignee')) {
    return 'Delivered';
  }
  if (
    s.includes('out for delivery') ||
    s.includes('out-for-delivery') ||
    s.includes('ofd') ||
    s.includes('out for del') ||
    s.includes('with delivery') ||
    s.includes('delivery boy') ||
    s.includes('out_for_delivery')
  ) {
    return 'Out for Delivery';
  }
  if (
    s.includes('in transit') ||
    s.includes('transit') ||
    s.includes('dispatched') ||
    s.includes('departed') ||
    s.includes('arrived') ||
    s.includes('hub') ||
    s.includes('connected') ||
    s.includes('manifest') ||
    s.includes('bagged') ||
    s.includes('received at')
  ) {
    return 'In Transit';
  }
  if (
    s.includes('booked') ||
    s.includes('picked') ||
    s.includes('pickup') ||
    s.includes('handed') ||
    s.includes('shipment created') ||
    s.includes('manifest generated')
  ) {
    return 'Handed to ST Courier';
  }

  return 'In Transit';
}

function extractEvents(erpData: any): Array<{ time: string; activity: string; location: string }> {
  const raw =
    erpData?.data?.trackingHistory ||
    erpData?.data?.history ||
    erpData?.data?.events ||
    erpData?.trackingHistory ||
    erpData?.history ||
    erpData?.events ||
    erpData?.data?.scans ||
    [];

  if (!Array.isArray(raw)) return [];

  const mapped = raw.slice(0, 40).map((e: any) => ({
    time: String(e.time || e.date || e.datetime || e.scanDate || e.created_at || ''),
    activity: String(e.activity || e.status || e.remark || e.remarks || e.scan || e.description || 'Update'),
    location: String(e.location || e.hub || e.city || e.place || ''),
  }));

  const dated = mapped.filter((e) => !Number.isNaN(Date.parse(e.time)));
  if (dated.length >= Math.min(2, mapped.length)) {
    mapped.sort((a, b) => {
      const ta = Date.parse(a.time);
      const tb = Date.parse(b.time);
      if (Number.isNaN(ta) || Number.isNaN(tb)) return 0;
      return tb - ta;
    });
  }

  return mapped;
}

function extractRawStatus(erpData: any): string {
  const candidates = [
    erpData?.shipmentStatus,
    erpData?.data?.shipmentStatus,
    erpData?.data?.status,
    erpData?.data?.currentStatus,
    erpData?.data?.CurrentStatus,
    erpData?.status,
    erpData?.data?.lastStatus,
    erpData?.CurrentStatus,
  ];
  for (const c of candidates) {
    if (c && typeof c === 'string' && c.toLowerCase() !== 'success') return c;
  }
  const events = extractEvents(erpData);
  if (events.length > 0) return events[0].activity;
  return 'In Transit';
}

export type TrackResult =
  | {
      ok: true;
      docket: string;
      rawStatus: string;
      status: OrderStageLabel;
      events: Array<{ time: string; activity: string; location: string }>;
      trackingUrl: string;
      erpData?: any;
    }
  | { ok: false; docket: string; error: string; trackingUrl: string };

function parseStCourierHtml(html: string): Array<{ time: string; activity: string; location: string }> {
  const events: Array<{ time: string; activity: string; location: string }> = [];
  const blockRegex =
    /style=["']float:left;[^"']*["'][\s\S]*?<div[^>]*>([\s\S]*?)<\/div>[\s\S]*?style=["']float:right;[^"']*["'][\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/gi;
  let match;
  while ((match = blockRegex.exec(html)) !== null) {
    const timeStr = match[1]
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const actRaw = match[2]
      .split(/<br\s*\/?>/gi)
      .map((s) => s.replace(/<[^>]+>/g, '').trim())
      .filter(Boolean);
    const activity = actRaw[0] || 'Update';
    const location = actRaw.slice(1).join(', ') || '';
    events.push({ time: timeStr, activity, location });
  }
  return events;
}

/** Live fetch from ST Courier system */
export async function fetchStCourierTrack(docketInput: string): Promise<TrackResult> {
  const docket = cleanDocket(docketInput);
  const trackingUrl = `https://stcourier.com/track/shipment?docket=${encodeURIComponent(docket)}`;

  if (!VALID_DOCKET_PATTERN.test(docket)) {
    return {
      ok: false,
      docket,
      trackingUrl,
      error: `"${docket}" is not a valid ST Courier docket format. Examples: 63660535761, STC241568974`,
    };
  }

  // 1. Check official ST Courier live portal session & tracking page
  try {
    const numericOnly = docket.replace(/[^0-9]/g, '');
    const checkRes = await fetch('https://stcourier.com/track/doCheck', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://stcourier.com/track/shipment',
        Origin: 'https://stcourier.com',
      },
      body: `awb_no=${encodeURIComponent(numericOnly || docket)}`,
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });

    if (checkRes.ok) {
      const rawCookies = checkRes.headers.get('set-cookie');
      const cookieHeader = rawCookies ? rawCookies.split(';')[0] : '';

      const pageRes = await fetch('https://stcourier.com/track/shipment', {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      });

      if (pageRes.ok) {
        const html = await pageRes.text();
        if (html.includes('Status of AWB No.') || html.includes(docket)) {
          const events = parseStCourierHtml(html);
          if (events.length > 0) {
            const rawStatus = events[0].activity;
            const status = mapCourierStatusToOrderStatus(rawStatus);
            return { ok: true, docket, rawStatus, status, events, trackingUrl };
          }
        }
      }
    }
  } catch (portalErr: any) {
    console.warn('[stCourier] Portal check fallback:', portalErr?.message);
  }

  // 2. Fallback to ERP REST API if available
  const numericDocketOnly = docket.replace(/[^0-9]/g, '');

  try {
    const erpRes = await fetch(
      `https://erpstcourier.com/api/v1/shipment/track?awb=${encodeURIComponent(docket)}&docket=${encodeURIComponent(numericDocketOnly)}`,
      {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://stcourier.com/',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      }
    );

    if (erpRes.ok) {
      const text = await erpRes.text();
      let erpData: any = null;
      try {
        erpData = JSON.parse(text);
      } catch (_) {}
      const looksValid =
        erpData &&
        (erpData.status === 'success' ||
          erpData.data ||
          erpData.shipmentStatus ||
          erpData.CurrentStatus ||
          erpData.trackingHistory);

      if (looksValid) {
        const rawStatus = extractRawStatus(erpData);
        const status = mapCourierStatusToOrderStatus(rawStatus);
        const events = extractEvents(erpData);
        return { ok: true, docket, rawStatus, status, events, trackingUrl, erpData };
      }
    }
  } catch (_) {}

  return {
    ok: false,
    docket,
    trackingUrl,
    error: `ST Courier: docket '${docket}' booked. Waiting for initial regional hub scan.`,
  };
}

function shouldAdvance(current: string, next: OrderStageLabel): boolean {
  if (String(current).toLowerCase().includes('cancel')) return false;
  if (current === 'Delivered') return false;
  if (current === next) return false;
  if (next === 'Delivered' || next === 'RTO') return true;

  // Last-mile loop: missed delivery → ST retries OFD
  // Out for Delivery <-> Delivery Attempted can cycle
  if (
    (current === 'Out for Delivery' && next === 'Delivery Attempted') ||
    (current === 'Delivery Attempted' && next === 'Out for Delivery')
  ) {
    return true;
  }

  // Delivery Attempted can return to hub In Transit
  if (current === 'Delivery Attempted' && next === 'In Transit') {
    return true;
  }

  // Standard forward progression: next must be strictly higher rank
  const curRank = STAGE_RANK[current] ?? -1;
  const nextRank = STAGE_RANK[next] ?? 0;
  return nextRank > curRank;
}

async function persistCourierEvents(
  client: any,
  orderId: string,
  docket: string,
  events: Array<{ time: string; activity: string; location: string }>
) {
  try {
    for (const ev of events.slice(0, 30)) {
      const id = `ct-${docket}-${Buffer.from(`${ev.time}|${ev.activity}`).toString('base64url').slice(0, 24)}`;
      await client.query(
        `INSERT INTO courier_tracking (id, order_id, awb_number, docket_number, status, location, remarks, event_time)
         VALUES ($1, $2, $3, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [
          id,
          orderId,
          docket,
          ev.activity,
          ev.location || null,
          ev.time || ev.activity,
          Number.isNaN(Date.parse(ev.time)) ? new Date() : new Date(ev.time),
        ]
      );
    }
  } catch (_) {}
}

/**
 * Pull live ST Courier status for one AWB and auto-update order if status advanced.
 */
export async function syncOrderByAwb(docketInput: string): Promise<{
  verified: boolean;
  updated: boolean;
  status?: string;
  previousStatus?: string;
  orderId?: string;
  error?: string;
  trackingUrl?: string;
  events?: Array<{ time: string; activity: string; location: string }>;
  rawStatus?: string;
}> {
  const tracked = await fetchStCourierTrack(docketInput);
  if (!tracked.ok) {
    return { verified: false, updated: false, error: tracked.error, trackingUrl: tracked.trackingUrl };
  }

  const client = await getDbClient();
  if (!client) {
    return {
      verified: true,
      updated: false,
      error: 'Database unavailable',
      trackingUrl: tracked.trackingUrl,
      rawStatus: tracked.rawStatus,
      status: tracked.status,
      events: tracked.events,
    };
  }
  try {
    const orderRes = await client.query(
      `SELECT id, order_number, order_status, awb_number, shipping_address, user_id
       FROM orders
       WHERE UPPER(REPLACE(awb_number, ' ', '')) = $1
          OR id = $1 OR order_number = $1
       ORDER BY ordered_at DESC`,
      [tracked.docket]
    );

    // Also match if admin just verified but AWB not saved yet — caller may pass order later
    if (orderRes.rows.length === 0) {
      return {
        verified: true,
        updated: false,
        status: tracked.status,
        trackingUrl: tracked.trackingUrl,
        events: tracked.events,
        rawStatus: tracked.rawStatus,
      };
    }

    let anyUpdated = false;
    const primaryOrder = orderRes.rows[0];
    const primaryPrevious = primaryOrder.order_status || 'Order Placed';
    let primaryNext = primaryPrevious;

    for (const order of orderRes.rows) {
      const previous = order.order_status || 'Order Placed';
      if (
        String(previous).toLowerCase().includes('cancel') ||
        String(previous).toLowerCase().includes('awaiting confirmation')
      ) {
        continue;
      }

      await client.query(
        `UPDATE orders SET tracking_url = $1, courier_name = 'ST Courier Express', updated_at = NOW()
         WHERE id = $2`,
        [tracked.trackingUrl, order.id]
      );

      await persistCourierEvents(client, order.id, tracked.docket, tracked.events);

      if (shouldAdvance(previous, tracked.status)) {
        const nextStatus = tracked.status;
        const deliveredClause = nextStatus === 'Delivered' ? ', delivered_at = NOW()' : '';
        await client.query(
          `UPDATE orders SET order_status = $1, updated_at = NOW()${deliveredClause} WHERE id = $2`,
          [nextStatus, order.id]
        );

        try {
          await client.query(
            `INSERT INTO order_timeline (id, order_id, status, remarks)
             VALUES ($1, $2, $3, $4)`,
            [
              `tl-auto-${Date.now()}-${String(order.id).slice(-4)}`,
              order.id,
              nextStatus,
              `Auto-synced from ST Courier: ${tracked.rawStatus}`,
            ]
          );
        } catch (_) {}

        anyUpdated = true;
        if (order.id === primaryOrder.id) {
          primaryNext = nextStatus;
        }

        const event = {
          type: 'ORDER_UPDATED',
          orderId: order.order_number || order.id,
          status: nextStatus,
          awbNumber: tracked.docket,
          userId: order.user_id ? String(order.user_id) : null,
          timestamp: Date.now(),
          source: 'st_courier_auto',
        };
        try {
          broadcastOrderChange(event);
          await notifyOrderChanged(event);
        } catch (_) {}
      }
    }

    return {
      verified: true,
      updated: anyUpdated,
      status: primaryNext,
      previousStatus: primaryPrevious,
      orderId: primaryOrder.order_number || primaryOrder.id,
      trackingUrl: tracked.trackingUrl,
      events: tracked.events,
      rawStatus: tracked.rawStatus,
    };
  } finally {
    releaseDbClient(client);
  }
}

/** Sync all open orders that have a real AWB */
export async function syncAllActiveAwbOrders(limit: number = 80): Promise<{ checked: number; updated: number }> {
  const client = await getDbClient();
  let rows: any[] = [];
  const safeLimit = Math.max(10, Math.min(Number(limit) || 80, 200));
  try {
    if (!client) return { checked: 0, updated: 0 };
    const res = await client.query(
      `SELECT awb_number, MIN(updated_at) as last_checked
       FROM orders
       WHERE awb_number IS NOT NULL
         AND awb_number NOT ILIKE 'SHP-%'
         AND COALESCE(order_status, '') NOT ILIKE 'Delivered'
         AND COALESCE(order_status, '') NOT ILIKE '%RTO%'
         AND COALESCE(order_status, '') NOT ILIKE '%cancel%'
         AND COALESCE(order_status, '') NOT ILIKE '%awaiting confirmation%'
       GROUP BY awb_number
       ORDER BY MIN(updated_at) ASC NULLS FIRST
       LIMIT $1`,
      [safeLimit]
    );
    rows = res.rows;
  } finally {
    releaseDbClient(client);
  }

  let updated = 0;
  for (const row of rows) {
    const result = await syncOrderByAwb(row.awb_number);
    if (result.updated) updated += 1;
    // small delay to avoid hammering ERP
    await new Promise((r) => setTimeout(r, 300));
  }
  return { checked: rows.length, updated };
}
