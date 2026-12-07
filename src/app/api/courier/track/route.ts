import { NextResponse } from 'next/server';
import {
  applyRateLimitAsync,
  clientIp,
  verifyAdminRequest,
  unauthorizedResponse,
  forbiddenResponse,
} from '@/lib/serverSecurity';
import { cleanDocket, fetchStCourierTrack, syncOrderByAwb, VALID_DOCKET_PATTERN } from '@/lib/stCourier';

/**
 * GET /api/courier/track?docket=XXX
 * - Public (docket only): verify on ST Courier; may sync status onto matching order.
 * - Admin + orderId: assign AWB to order, then sync.
 */
export async function GET(request: Request) {
  const ip = clientIp(request);
  const { allowed } = await applyRateLimitAsync(`courier-${ip}`, 40, 60000);
  if (!allowed) {
    return NextResponse.json({ error: 'Too many tracking checks. Please wait 1 minute.' }, { status: 429 });
  }

  const { searchParams } = new URL(request.url);
  const rawDocket = searchParams.get('docket') || searchParams.get('awb') || searchParams.get('trackingNumber') || '';
  const docket = cleanDocket(rawDocket);
  const orderId = searchParams.get('orderId') || '';
  const action = searchParams.get('action') || '';

  // Admin AWB clear action
  if (orderId && (action === 'clear' || searchParams.get('clear') === 'true')) {
    const admin = await verifyAdminRequest(request);
    if (!admin.isAdmin) {
      if (!admin.user) return unauthorizedResponse(admin.error || 'Unauthorized');
      return forbiddenResponse('Admin privilege required to clear AWB');
    }

    const { getDbClient, releaseDbClient } = await import('@/lib/db');
    const client = await getDbClient();
    try {
      if (client) {
        await client.query(
          `UPDATE orders
           SET awb_number = NULL,
               tracking_url = NULL,
               order_status = CASE WHEN order_status ILIKE '%handed%' OR order_status ILIKE '%transit%' THEN 'Confirmed' ELSE order_status END,
               updated_at = NOW()
           WHERE (id = $1 OR order_number = $1)`,
          [orderId]
        );
      }
    } finally {
      releaseDbClient(client);
    }

    return NextResponse.json({
      success: true,
      cleared: true,
      orderId,
      message: 'AWB cleared from order.',
    });
  }

  if (!VALID_DOCKET_PATTERN.test(docket)) {
    return NextResponse.json(
      {
        isValid: false,
        verified: false,
        error: `"${docket}" does not match ST Courier docket format. Examples: STC241568974, TN12345678.`,
        docket,
      },
      { status: 400 }
    );
  }

  // AWB assign / order mutation — admin only
  if (orderId) {
    const admin = await verifyAdminRequest(request);
    if (!admin.isAdmin) {
      if (!admin.user) return unauthorizedResponse(admin.error || 'Unauthorized');
      return forbiddenResponse('Admin privilege required to assign AWB');
    }

    // Check if order is eligible for shipping
    const { getDbClient, releaseDbClient } = await import('@/lib/db');
    const client = await getDbClient();
    try {
      if (client) {
        const ord = await client.query(
          `SELECT order_status FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1`,
          [orderId]
        );
        if (ord.rows.length) {
          const { blocksShippingActions } = await import('@/lib/orderStatus');
          const st = ord.rows[0].order_status;
          if (blocksShippingActions(st)) {
            const awaiting = String(st || '').toLowerCase().includes('awaiting');
            return NextResponse.json(
              {
                isValid: false,
                verified: false,
                error: awaiting
                  ? 'Cannot assign AWB — order is not confirmed yet.'
                  : 'Cannot assign AWB — order is cancelled.',
                docket,
              },
              { status: 409 }
            );
          }
        }
      }
    } finally {
      releaseDbClient(client);
    }

    // Try to sync with ST Courier portal, but allow saving pre-printed dockets even before initial evening hub scan
    const synced = await syncOrderByAwb(docket);

    // Save AWB to database and mark Dispatched
    const client2 = await getDbClient();
    try {
      if (client2) {
        await client2.query(
          `UPDATE orders
           SET awb_number = $1,
               tracking_url = $2,
               courier_name = 'ST Courier Express',
               order_status = CASE WHEN order_status ILIKE '%packed%' OR order_status ILIKE '%confirmed%' THEN 'Dispatched' ELSE order_status END,
               updated_at = NOW()
           WHERE (id = $3 OR order_number = $3)
             AND COALESCE(order_status, '') NOT ILIKE '%cancel%'
             AND COALESCE(order_status, '') NOT ILIKE '%awaiting confirmation%'`,
          [docket, `https://stcourier.com/track/shipment?docket=${encodeURIComponent(docket)}`, orderId]
        );
      }
    } finally {
      releaseDbClient(client2);
    }

    return NextResponse.json({
      success: true,
      isValid: true,
      verified: true,
      docket,
      courierName: 'ST Courier Express',
      status: synced.status || 'Dispatched',
      previousStatus: synced.previousStatus,
      updated: synced.updated,
      orderId: synced.orderId || orderId,
      events: synced.events || [],
      trackingUrl: synced.trackingUrl || `https://stcourier.com/track/shipment?docket=${encodeURIComponent(docket)}`,
      autoSynced: synced.updated,
      timestamp: new Date().toISOString(),
    });
  }

  // Public / customer: verify + sync status if docket is on an order
  const live = await fetchStCourierTrack(docket);
  const synced = await syncOrderByAwb(docket);

  // Check if this docket is already assigned to an order in our database
  const { getDbClient, releaseDbClient } = await import('@/lib/db');
  const dbClient = await getDbClient();
  let dbOrder: any = null;
  try {
    if (dbClient) {
      const q = await dbClient.query(
        `SELECT id, order_number, order_status, awb_number, courier_name, tracking_url, updated_at
         FROM orders WHERE UPPER(REPLACE(COALESCE(awb_number, ''), ' ', '')) = $1 LIMIT 1`,
        [docket]
      );
      if (q.rows.length) dbOrder = q.rows[0];
    }
  } finally {
    releaseDbClient(dbClient);
  }

  if (dbOrder || synced.verified || live.ok) {
    return NextResponse.json({
      success: true,
      isValid: true,
      verified: true,
      docket,
      courierName: 'ST Courier Express',
      status: (live.ok ? live.status : null) || synced.status || dbOrder?.order_status || 'Dispatched',
      orderId: synced.orderId || dbOrder?.order_number || dbOrder?.id,
      trackingUrl: (live.ok ? live.trackingUrl : null) || synced.trackingUrl || dbOrder?.tracking_url || `https://stcourier.com/track/shipment?docket=${encodeURIComponent(docket)}`,
      events: (live.ok ? live.events : synced.events) || [],
      stCourierOnline: live.ok,
      note: live.ok ? undefined : 'Shipment dispatched with ST Courier. Initial online hub scan updates activate after evening sorting (~6 PM–9 PM).',
      timestamp: new Date().toISOString(),
    });
  }

  return NextResponse.json(
    {
      isValid: false,
      verified: false,
      error: live.error || synced.error || 'ST Courier docket not found / not booked yet.',
      docket,
    },
    { status: 404 }
  );
}
