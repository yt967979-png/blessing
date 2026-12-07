import { NextResponse } from 'next/server';
import { getDbClient, releaseDbClient } from '@/lib/db';
import { applyRateLimitAsync, clientIp, getAuthenticatedUser } from '@/lib/serverSecurity';
import { isOfficialAwb, syncOrderByAwb } from '@/lib/stCourier';
import { isOrderCancelled, isAwaitingConfirmation, isParcelDelivered, isDeliveryAttempted, customerCourierHeadline } from '@/lib/orderStatus';
import { getSTCourierDeliveryEstimate } from '@/lib/deliveryEstimator';
import { verifyTrackingToken } from '@/lib/trackToken';
import { formatIndianDateTime } from '@/lib/indianTime';

const CUSTOMER_STEPS = [
  { key: 'Confirmed', label: 'Confirmed', short: 'Confirmed' },
  { key: 'Packed', label: 'Packed', short: 'Packed' },
  { key: 'Handed to ST Courier', label: 'Shipped', short: 'Shipped' },
  { key: 'In Transit', label: 'In Transit', short: 'Transit' },
  { key: 'Out for Delivery', label: 'Out for Delivery', short: 'Out' },
  { key: 'Delivered', label: 'Delivered', short: 'Done' },
];

function normalizePhone(p: string): string {
  return String(p || '').replace(/\D/g, '');
}

function phonesMatch(input: string, stored: string): boolean {
  const a = normalizePhone(input);
  const b = normalizePhone(stored);
  if (!a || !b) return false;
  const a10 = a.length >= 10 ? a.slice(-10) : a;
  const b10 = b.length >= 10 ? b.slice(-10) : b;
  return a10.length === 10 && a10 === b10;
}

function stepIndex(status: string, awb?: string | null): number {
  const s = (status || '').toLowerCase();
  if (isOrderCancelled(s)) return -1;
  if (isParcelDelivered(s)) return 5;
  if (isDeliveryAttempted(s) || s.includes('out for delivery') || s.includes('rto')) return 4;
  if (s.includes('in transit')) return 3;
  if (
    s.includes('shipped') ||
    s.includes('dispatched') ||
    s.includes('dispatch') ||
    s.includes('handed to st courier') ||
    s.includes('handed')
  ) {
    return 2;
  }
  if (s.includes('packed')) return 1;
  if (awb && String(awb).trim() && !String(awb).startsWith('SHP-')) return 2;
  return 0;
}

function maskPhone(phone: string): string {
  const d = normalizePhone(phone);
  if (d.length < 4) return '****';
  return `${'*'.repeat(Math.max(0, d.length - 4))}${d.slice(-4)}`;
}

function maskName(name: string): string {
  const n = (name || 'Customer').trim();
  if (n.length <= 2) return n[0] + '*';
  return n[0] + '*'.repeat(Math.min(n.length - 1, 6));
}

async function handleTrack(orderIdRaw: string, phoneRaw: string, tokenRaw?: string, request?: Request) {
  const rawId = String(orderIdRaw || '').trim().replace(/^#+/, '');
  const cleanId = rawId.toUpperCase();
  const hyphenatedId = cleanId.replace(/\s+/g, '-');
  const dehyphenatedId = cleanId.replace(/[-_]/g, ' ');
  const strippedId = cleanId.replace(/[-_\s]/g, '');

  const phone = String(phoneRaw || '').trim();
  const token = String(tokenRaw || '').trim();
  const phoneDigits = normalizePhone(phone);

  if (!cleanId || cleanId.length < 3) {
    return NextResponse.json({ error: 'Enter a valid Order ID (e.g. BPG-1048).' }, { status: 400 });
  }

  const client = await getDbClient();
  if (!client) {
    return NextResponse.json(
      { error: 'Service temporarily busy. Please try again in a few seconds.' },
      { status: 503 }
    );
  }
  try {
    const res = await client.query(
      `SELECT o.id, o.order_number, o.order_status, o.awb_number, o.shipment_id, o.tracking_url,
              o.courier_name, o.subtotal, o.discount, o.shipping_charge, o.total_amount,
              o.payment_method, o.payment_status, o.invoice_number,
              o.ordered_at, o.packed_at, o.shipped_at, o.delivered_at,
              o.shipping_address, o.user_id, u.phone as user_phone,
              COALESCE(
                json_agg(
                  json_build_object(
                    'title', oi.book_title,
                    'qty', oi.quantity,
                    'price', oi.book_price,
                    'subtotal', oi.subtotal,
                    'medium', oi.medium,
                    'mrp', COALESCE(b.price, oi.book_price)
                  )
                ) FILTER (WHERE oi.id IS NOT NULL), '[]'
              ) as items
       FROM orders o
       LEFT JOIN users u ON o.user_id = u.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN books b ON oi.book_id = b.id
       WHERE UPPER(o.order_number) = $1 
          OR UPPER(o.order_number) = $2
          OR UPPER(REPLACE(o.order_number, '-', ' ')) = $3
          OR UPPER(REPLACE(o.order_number, '-', '')) = $4
          OR o.id = $1 
          OR o.id = $2
          OR UPPER(COALESCE(o.awb_number, '')) = $1 
          OR UPPER(COALESCE(o.awb_number, '')) = $2
          OR UPPER(REPLACE(COALESCE(o.awb_number, ''), ' ', '')) = $4
          OR UPPER(COALESCE(o.shipment_id, '')) = $1
          OR o.id IN (
            SELECT order_id FROM order_timeline
            WHERE UPPER(COALESCE(awb_number, '')) = $1
               OR UPPER(REPLACE(COALESCE(awb_number, ''), ' ', '')) = $4
               OR remarks ILIKE '%' || $1 || '%'
          )
       GROUP BY o.id, u.phone
       LIMIT 1`,
      [cleanId, hyphenatedId, dehyphenatedId, strippedId]
    );

    if (res.rows.length === 0) {
      return NextResponse.json(
        { error: 'Order not found. Please check your Order ID (e.g. BPG-1048) or ST Courier AWB docket.' },
        { status: 404 }
      );
    }

    const o = res.rows[0];
    let addr: any = {};
    try {
      addr = typeof o.shipping_address === 'string' ? JSON.parse(o.shipping_address) : o.shipping_address || {};
    } catch (_) {}

    // Timeline events (queried early so AWB history can authenticate & explain corrections)
    let timeline: any[] = [];
    try {
      const tl = await client.query(
        `SELECT status, remarks, hub_city, awb_number, created_at
         FROM order_timeline WHERE order_id = $1 ORDER BY created_at ASC`,
        [o.id]
      );
      timeline = tl.rows.map((r: any) => ({
        label: r.status,
        remarks: r.remarks,
        city: r.hub_city,
        awb: r.awb_number,
        time: r.created_at ? formatIndianDateTime(r.created_at) : null,
      }));
    } catch (_) {}

    // Check if session user matches or is an admin/staff
    let isAuthorized = false;
    if (request) {
      const session = await getAuthenticatedUser(request);
      if (
        session?.userId &&
        (String(session.userId) === String(o.user_id) ||
          session.role === 'admin' ||
          session.role === 'superadmin')
      ) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized) {
      if (
        (phoneDigits.length >= 10 || (phoneDigits.length > 0 && phoneDigits.length === normalizePhone(addr.phone || '').length)) &&
        (phonesMatch(phone, addr.phone || '') ||
          phonesMatch(phone, addr.alternatePhone || addr.alternate_phone || '') ||
          phonesMatch(phone, o.user_phone || ''))
      ) {
        isAuthorized = true;
      } else if (
        token &&
        (verifyTrackingToken(token, o.order_number || o.id, addr.phone || '') ||
          verifyTrackingToken(token, o.order_number || o.id, addr.alternatePhone || addr.alternate_phone || '') ||
          verifyTrackingToken(token, o.order_number || o.id, o.user_phone || '') ||
          verifyTrackingToken(token, o.order_number || o.id, String(o.user_id || '').replace(/^wa_/, '')) ||
          verifyTrackingToken(token, o.id, addr.phone || '') ||
          verifyTrackingToken(token, o.id, String(o.user_id || '').replace(/^wa_/, '')))
      ) {
        // Token lifecycle: active while in transit + 60 days post delivery/order
        const baseDate = o.delivered_at ? new Date(o.delivered_at) : o.ordered_at ? new Date(o.ordered_at) : null;
        const isTokenExpired = baseDate && !isNaN(baseDate.getTime()) && (Date.now() - baseDate.getTime() > 60 * 24 * 60 * 60 * 1000);
        if (!isTokenExpired) {
          isAuthorized = true;
        }
      }
    }

    // Direct AWB query check: current AWB, or historical AWB from timeline
    const isAwbQuery =
      isOfficialAwb(cleanId) ||
      (o.awb_number && cleanId === String(o.awb_number).toUpperCase()) ||
      timeline.some((t: any) => t.awb && String(t.awb).toUpperCase() === cleanId) ||
      timeline.some((t: any) => t.remarks && t.remarks.toUpperCase().includes(cleanId));

    // IDOR & Privacy Protection:
    // When tracking by Order ID, requests must be authorized via buyer session, valid HMAC tracking token, or matching customer phone.
    // Direct official ST Courier AWB docket lookups (including historical/corrected AWBs) are permitted without prior authorization (and return masked PII).
    if (!isAuthorized && !isAwbQuery) {
      return NextResponse.json(
        { error: 'Order not found. Please verify your Order ID and 10-digit mobile number.' },
        { status: 404 }
      );
    }

    const searchedOldAwb = Boolean(
      cleanId &&
      o.awb_number &&
      cleanId !== String(o.awb_number).toUpperCase() &&
      (timeline.some((t: any) => t.awb && String(t.awb).toUpperCase() === cleanId) ||
       timeline.some((t: any) => t.remarks && t.remarks.toUpperCase().includes(cleanId)))
    );

    const status = o.order_status || 'Confirmed';
    const awb = o.awb_number || null;
    const cancelled = isOrderCancelled(status);
    const delivered = isParcelDelivered(status);

    // Live sync from ST Courier if order is in-flight and has an official AWB
    let live: any = null;
    if (!cancelled && !delivered && isOfficialAwb(awb)) {
      try {
        live = await syncOrderByAwb(awb);
      } catch (_) {}
    }

    const effectiveStatus = live?.status || status;
    const currentStep = stepIndex(effectiveStatus, awb);

    const trackingUrl =
      o.tracking_url ||
      (isOfficialAwb(awb)
        ? `https://stcourier.com/track/shipment?docket=${encodeURIComponent(awb)}`
        : null);

    const stRawStatus = live?.rawStatus || null;
    const liveScans = Array.isArray(live?.events) ? live.events : [];
    const scans =
      liveScans.length > 0
        ? liveScans
        : awb
          ? [
              {
                time: o.shipped_at ? formatIndianDateTime(o.shipped_at) : formatIndianDateTime(new Date()),
                activity: 'Handed over to ST Courier Express',
                location: 'Chennai Dispatch Hub',
              },
              ...(o.packed_at
                ? [
                    {
                      time: formatIndianDateTime(o.packed_at),
                      activity: 'Package Packed & Quality Checked',
                      location: 'Blessing Power Guide Facility',
                    },
                  ]
                : []),
            ]
          : [];

    const lastScan = scans.length > 0 ? scans[0] : null;

    const lastUpdatedAt =
      lastScan?.time ||
      (o.delivered_at
        ? formatIndianDateTime(o.delivered_at)
        : o.shipped_at
          ? formatIndianDateTime(o.shipped_at)
          : o.packed_at
            ? formatIndianDateTime(o.packed_at)
            : o.ordered_at
              ? formatIndianDateTime(o.ordered_at)
              : null);

    // Dynamic Delivery Estimator
    const shopEta = getSTCourierDeliveryEstimate(addr.city || addr.state || 'Tamil Nadu');
    const eta = delivered
      ? 'Delivered'
      : `Usually ${shopEta.daysRemaining <= 2 ? '2–3' : '2–4'} business days (shop estimate)`;

    return NextResponse.json({
      success: true,
      order: {
        orderId: o.order_number || o.id,
        orderNumber: o.order_number || o.id,
        status,
        statusHeadline: cancelled ? 'Cancelled' : customerCourierHeadline(status),
        stRawStatus: cancelled ? null : stRawStatus,
        cancelled,
        awaitingConfirmation: false,
        currentStep,
        steps: CUSTOMER_STEPS.map((s, i) => ({
          ...s,
          done: cancelled ? false : i <= currentStep,
          active: cancelled ? false : i === currentStep,
        })),
        awb: cancelled ? null : awb,
        trackingNumber: cancelled ? null : awb,
        courierName: o.courier_name || 'ST Courier Express',
        trackingUrl: cancelled ? null : trackingUrl,
        paymentStatus: o.payment_status,
        paymentMethod: o.payment_method || 'Prepaid',
        bill: {
          subtotal: Number(o.subtotal || o.total_amount || 0),
          discount: Number(o.discount || 0),
          shippingCharge: Number(o.shipping_charge || 0),
          totalAmount: Number(o.total_amount || 0),
          paymentMethod: o.payment_method || 'Prepaid',
          paymentStatus: o.payment_status || 'Paid',
          invoiceNumber: o.invoice_number || null,
        },
        placedAt: o.ordered_at,
        estimatedArrival: cancelled ? null : eta,
        estimatedArrivalHint: cancelled || delivered ? null : `Rough guide around ${shopEta.formattedDate}`,
        lastUpdatedAt: cancelled ? null : lastUpdatedAt,
        lastLocation: lastScan?.location || null,
        lastActivity: lastScan?.activity || null,
        customer: {
          name: isAuthorized ? (addr.name || 'Customer') : maskName(addr.name || 'Customer'),
          phone: isAuthorized ? (addr.phone || '') : maskPhone(addr.phone || ''),
          address: isAuthorized ? (addr.address || addr.street || addr.line1 || '') : '',
          city: addr.city || '',
          pincode: addr.pincode || '',
          state: addr.state || 'Tamil Nadu',
        },
        items: Array.isArray(o.items)
          ? o.items.map((it: any) => ({
              title: it.title,
              qty: Number(it.qty || 1),
              price: Number(it.price || 0),
              subtotal: Number(it.subtotal || 0),
              medium: it.medium || null,
              mrp: Number(it.mrp || it.price || 0),
            }))
          : [],
        invoiceUrl: `/api/orders/${encodeURIComponent(o.order_number || o.id)}/invoice${token ? `?t=${encodeURIComponent(token)}` : ''}`,
        trackToken: isAuthorized ? (token || null) : null,
        timeline,
        scans: cancelled ? [] : scans,
        liveSynced: !cancelled && !!(live && live.verified),
        autoUpdated: !cancelled && !!(live && live.updated),
        awbCorrected: searchedOldAwb,
        previousAwb: searchedOldAwb ? cleanId : null,
        currentAwb: o.awb_number || null,
        correctionNote: searchedOldAwb
          ? `Docket number was updated to ${o.awb_number}. Showing live tracking for the new docket.`
          : null,
      },
    }, {
      headers: {
        'Cache-Control': 'private, no-cache, no-store, max-age=0, must-revalidate',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store',
        Pragma: 'no-cache',
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Tracking failed' }, { status: 500 });
  } finally {
    releaseDbClient(client);
  }
}

export async function POST(request: Request) {
  const rl = await applyRateLimitAsync(`public-track:${clientIp(request)}`, 20, 60000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many track attempts. Wait a minute.' }, { status: 429 });
  }
  const body = await request.json().catch(() => ({}));
  return handleTrack(body.orderId, body.phone, body.token || body.t, request);
}

export async function GET(request: Request) {
  const rl = await applyRateLimitAsync(`public-track:${clientIp(request)}`, 20, 60000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many track attempts. Wait a minute.' }, { status: 429 });
  }
  const { searchParams } = new URL(request.url);
  return handleTrack(
    searchParams.get('orderId') || searchParams.get('order') || '',
    searchParams.get('phone') || '',
    searchParams.get('t') || searchParams.get('token') || '',
    request
  );
}
