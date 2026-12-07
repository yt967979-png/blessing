import { NextResponse, NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
import { getDbClient, releaseDbClient } from '@/lib/db';
import { broadcastOrderChange, notifyOrderChanged } from '@/app/api/orders/stream/route';
import { notifyStockChanged } from '@/app/api/stock/stream/route';
import {
  verifyAdminRequest,
  forbiddenResponse,
  getAuthenticatedUser,
  unauthorizedResponse,
  applyRateLimitAsync,
  clientIp,
} from '@/lib/serverSecurity';
import { verifyRazorpayPayment } from '@/lib/orderPricing';
import { priceCheckoutOrder } from '@/lib/checkoutPricing';
import { consumeCouponUsage, recordCouponRedemption } from '@/lib/coupons';
import { blocksShippingActions, isOrderCancelled, isParcelDelivered, logOrderStateTransition, canTransitionOrderStatus } from '@/lib/orderStatus';
import { refundRazorpayPayment } from '@/lib/razorpayRefund';
import { confirmStockHolds, recordConfirmedSale, shrinkConfirmedHold, releaseStockHolds } from '@/lib/stockHold';
import { isValidMobileNumber, normalizeRequiredAlternateMobile } from '@/lib/authValidation';
import { recordSystemError } from '@/lib/errorMonitor';
import { isCheckoutPausedAsync } from '@/lib/checkoutControl';
import { formatIndianDateTime } from '@/lib/indianTime';

/**
 * Money-safety net: payment is captured by Razorpay client-side BEFORE this
 * route runs. If we've verified that capture but then can't complete the
 * order (stock lost the race, DB error, etc.), the money must not sit
 * captured with nothing to show for it — refund immediately and tell the
 * customer plainly. Idempotent: refundRazorpayPayment no-ops if Razorpay
 * already shows the payment refunded (e.g. a retry, or webhook got there first).
 */
async function refundOrphanedCapture(
  client: any,
  opts: {
    paymentId: string;
    orderNumberAttempt?: string;
    amountRupees: number;
    reason: string;
    razorpayOrderId?: string | null;
  }
): Promise<{ refunded: boolean; refundId?: string; error?: string }> {
  const refund = await refundRazorpayPayment({
    paymentId: opts.paymentId,
    orderNumber: opts.orderNumberAttempt,
  });

  // Audit trail so admin can reconcile — mirrors the webhook's ORPHAN_CAPTURED
  // bookkeeping, but resolved immediately here since we already know the outcome.
  try {
    const existing = await client.query(`SELECT id FROM payments WHERE payment_id = $1 LIMIT 1`, [
      opts.paymentId,
    ]);
    const status = refund.ok ? 'REFUNDED' : 'ORPHAN_CAPTURED';
    if (existing.rows.length) {
      await client.query(`UPDATE payments SET status = $2 WHERE payment_id = $1`, [
        opts.paymentId,
        status,
      ]);
    } else {
      await client.query(
        `INSERT INTO payments (id, order_id, payment_id, transaction_id, amount, status)
         VALUES ($1, NULL, $2, $3, $4, $5)`,
        [
          `pay-orphan-${Date.now()}`,
          opts.paymentId,
          opts.razorpayOrderId || opts.paymentId,
          opts.amountRupees,
          status,
        ]
      );
    }
  } catch (e: any) {
    console.error('[orders] could not record orphan payment audit row:', e?.message || e);
  }

  if (refund.ok) {
    if (opts.razorpayOrderId) {
      try {
        await releaseStockHolds(
          { razorpayOrderId: opts.razorpayOrderId, includeConfirmed: true },
          `checkout_refund:${opts.reason}`.slice(0, 100),
          client
        );
      } catch (e: any) {
        console.warn('[orders] releaseStockHolds after refund failed:', e?.message || e);
      }
    }
    console.warn(
      `[orders] Auto-refunded captured payment ${opts.paymentId} after checkout failure (${opts.reason}). refundId=${refund.refundId}`
    );
    return { refunded: true, refundId: refund.refundId };
  }

  console.error(
    `[orders] CRITICAL: could not auto-refund captured payment ${opts.paymentId} after checkout failure (${opts.reason}): ${refund.error}`
  );
  return { refunded: false, error: refund.error };
}
function mapOrderRow(o: any) {
  let addrObj: any = {};
  if (o.shipping_address) {
    if (typeof o.shipping_address === 'object') {
      addrObj = o.shipping_address;
    } else if (typeof o.shipping_address === 'string') {
      try {
        addrObj = JSON.parse(o.shipping_address);
      } catch {
        addrObj = { address: o.shipping_address };
      }
    }
  }

  const rawAwb = String(o.awb_number || '').trim();
  const isOfficialAwb = Boolean(rawAwb && !rawAwb.startsWith('SHP-') && (rawAwb.startsWith('STC') || rawAwb.length >= 8));
  const trackingNumber = isOfficialAwb ? rawAwb : null;
  const trackingUrl = isOfficialAwb
    ? `https://stcourier.com/track/shipment?docket=${encodeURIComponent(rawAwb)}`
    : null;

  const isWhatsApp =
    o.order_source === 'whatsapp' ||
    addrObj?.source === 'whatsapp_custom_order' ||
    String(o.order_number || '').startsWith('BPG-WA-') ||
    String(o.user_id || '').startsWith('wa_') ||
    String(o.user_id || '').startsWith('wa-') ||
    String(o.payment_method || '').toLowerCase().includes('whatsapp');

  return {
    id: o.id,
    orderId: o.order_number || o.id,
    customerName: addrObj.studentName || addrObj.name || o.user_id || 'Customer',
    customerPhone: addrObj.phone || '',
    customerAltPhone: addrObj.alternatePhone || addrObj.alternate_phone || '',
    address: addrObj.address || addrObj.streetName || '',
    city: addrObj.city || addrObj.townCity || addrObj.district || '',
    pincode: addrObj.pincode || '',
    state: addrObj.state || 'Tamil Nadu',
    landmark: addrObj.landmark || addrObj.near_landmark || '',
    parentName: addrObj.parentName || addrObj.parent_name || '',
    email: addrObj.email || addrObj.primary_email || '',
    doorNo: addrObj.doorNo || addrObj.door_no || '',
    floorNo: addrObj.floorNo || addrObj.floor_no || '',
    streetName: addrObj.streetName || addrObj.street_name || '',
    areaLocality: addrObj.areaLocality || addrObj.area_locality || '',
    district: addrObj.district || addrObj.city || '',
    shippingAddress: addrObj,
    totalAmount: Number(o.total_amount || 0),
    paymentMethod: o.payment_method || (isWhatsApp ? 'WhatsApp UPI' : 'Razorpay'),
    paymentStatus: o.payment_status || 'Pending',
    razorpayRefundId: o.razorpay_refund_id || null,
    courierStatus: o.order_status || 'Order Placed',
    orderStatus: o.order_status || 'Order Placed',
    isCancelled: isOrderCancelled(o.order_status),
    shipmentId: o.shipment_id || `SHP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-000101`,
    trackingNumber,
    isOfficialAwb,
    trackingUrl,
    courierName: o.courier_name || 'ST Courier Express',
    orderSource: isWhatsApp ? 'whatsapp' : 'website',
    items: Array.isArray(o.items) ? o.items : [],
    packedAt: o.packed_at ? formatIndianDateTime(o.packed_at) : null,
    shippedAt: o.shipped_at ? formatIndianDateTime(o.shipped_at) : null,
    deliveredAt: o.delivered_at ? formatIndianDateTime(o.delivered_at) : null,
    createdAt: formatIndianDateTime(o.ordered_at || Date.now()),
    orderedAt: o.ordered_at ? new Date(o.ordered_at).toISOString() : null,
    updatedAt: o.updated_at ? new Date(o.updated_at).toISOString() : null,
    adminEditedAt: addrObj?.admin_edited_at || null,
  };
}

export async function GET(request: Request) {
  const session = await getAuthenticatedUser(request);
  if (!session) {
    return unauthorizedResponse('Please login to view orders.');
  }

  try {
    const { searchParams } = new URL(request.url);
    const orderNumberParam = searchParams.get('orderId');
    const adminCheck = await verifyAdminRequest(request);
    const isAdminRequest = adminCheck.isAdmin;

    let query = `
      SELECT o.*,
             COALESCE(
               json_agg(
                 json_build_object(
                   'id', oi.book_id,
                   'title', oi.book_title,
                   'price', oi.book_price,
                   'qty', oi.quantity,
                   'subtotal', oi.subtotal,
                   'medium', oi.medium
                 )
               ) FILTER (WHERE oi.id IS NOT NULL), '[]'
             ) as items
      FROM orders o
      LEFT JOIN order_items oi ON o.id = oi.order_id
    `;
    const params: any[] = [];
    const whereClauses: string[] = [];

    if (orderNumberParam) {
      params.push(orderNumberParam);
      whereClauses.push(`(o.order_number = $${params.length} OR o.id = $${params.length})`);
    }

    if (!isAdminRequest) {
      const { queryDb } = await import('@/lib/db');
      const uRes = await queryDb(`SELECT email, phone FROM users WHERE id = $1 LIMIT 1`, [session.userId]);
      const uEmail = (uRes.rows[0]?.email || '').trim().toLowerCase();
      const uPhone = (uRes.rows[0]?.phone || '').replace(/\D/g, '').slice(-10);

      params.push(session.userId);
      const userIdx = params.length;

      let userMatchCondition = `(o.user_id = $${userIdx}`;
      if (uPhone) {
        params.push(`wa-${uPhone}`);
        userMatchCondition += ` OR o.user_id = $${params.length}`;
        params.push(`%${uPhone}%`);
        userMatchCondition += ` OR o.shipping_address ILIKE $${params.length}`;
      }
      if (uEmail && !uEmail.includes('@blessingpowerguide.in')) {
        params.push(`%${uEmail}%`);
        userMatchCondition += ` OR o.shipping_address ILIKE $${params.length}`;
      }
      userMatchCondition += `)`;
      whereClauses.push(userMatchCondition);
    }

    if (whereClauses.length === 0 && !isAdminRequest) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Non-admin without filters still scoped to self above; admin with no filters gets all
    if (whereClauses.length > 0) {
      query += ` WHERE ${whereClauses.join(' AND ')}`;
    } else if (!isAdminRequest) {
      return NextResponse.json([]);
    }

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const defaultLimit = isAdminRequest ? 2000 : 25;
    const requestedLimit = parseInt(searchParams.get('limit') || String(defaultLimit), 10) || defaultLimit;
    const limit = Math.min(Math.max(1, requestedLimit), isAdminRequest ? 5000 : 50);
    const offset = (page - 1) * limit;

    query += ` GROUP BY o.id ORDER BY o.ordered_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const { queryDb } = await import('@/lib/db');
    const res = await queryDb(query, params);
    return NextResponse.json(res.rows.map(mapOrderRow), {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      },
    });
  } catch (err: any) {
    console.error('Error fetching orders from DB:', err);
    return NextResponse.json({ error: 'Could not load orders' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const checkoutStatus = await isCheckoutPausedAsync();
  if (checkoutStatus.paused) {
    return NextResponse.json({ error: checkoutStatus.message, blocked: true }, { status: 503 });
  }

  const session = await getAuthenticatedUser(request);
  if (!session) {
    return unauthorizedResponse('Please sign in with Google to place an order.');
  }

  const rl = await applyRateLimitAsync(`orders:${session.userId}:${clientIp(request)}`, 10, 60000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many orders. Please wait a minute.' }, { status: 429 });
  }

  const client = await getDbClient();
  // Hoisted out of the try block so the catch handler can still see them —
  // needed to know whether a captured payment must be refunded on failure.
  let paymentAlreadyVerified = false;
  let capturedPaymentId: string | null = null;
  let capturedRazorpayOrderId: string | null = null;
  let capturedAmountForRefund = 0;
  let capturedOrderNumber = '';
  try {
    const body = await request.json().catch(() => ({}));
    const {
      customerName,
      customerPhone,
      alternatePhone,
      address,
      city,
      pincode,
      items,
      paymentMethod,
      razorpayPaymentId,
      razorpayOrderId,
      razorpaySignature,
      idempotencyKey,
      couponCode,
    } = body;
    capturedPaymentId = razorpayPaymentId || null;
    capturedRazorpayOrderId = razorpayOrderId || null;

    const altPhone = normalizeRequiredAlternateMobile(alternatePhone, customerPhone);
    if (!String(customerName || '').trim() || !String(address || '').trim()) {
      return NextResponse.json(
        { error: 'Select a delivery address before paying. Name and street address are required.' },
        { status: 400 }
      );
    }
    if (!isValidMobileNumber(String(customerPhone || ''))) {
      return NextResponse.json({ error: 'Enter a valid 10-digit primary mobile number on the address.' }, { status: 400 });
    }
    if (!altPhone.ok) {
      return NextResponse.json({ error: altPhone.error }, { status: 400 });
    }
    const pinDigits = String(pincode || '').replace(/\D/g, '').slice(0, 6);
    if (pinDigits.length !== 6) {
      return NextResponse.json({ error: 'Enter a valid 6-digit delivery pincode.' }, { status: 400 });
    }

    const userId = session.userId;
    const isRazorpay = String(paymentMethod || '').toLowerCase().includes('razorpay');

    if (!isRazorpay) {
      return NextResponse.json(
        { error: 'Only Razorpay online payments are accepted. Cash on Delivery is disabled.' },
        { status: 400 }
      );
    }

    if (!razorpayPaymentId || !razorpayOrderId || !razorpaySignature) {
      return NextResponse.json({ error: 'Payment details required for online checkout.' }, { status: 400 });
    }

    const checkout = await priceCheckoutOrder(client, {
      items,
      userId,
      couponCode,
    });

    if (!checkout.ok) {
      return NextResponse.json({ error: checkout.error }, { status: checkout.status });
    }

    const {
      subtotal: calculatedSubtotal,
      discountAmount,
      shippingFee,
      totalAmount,
      verifiedItems,
      appliedCoupon,
    } = checkout;
    capturedAmountForRefund = totalAmount;

    const idemKey = String(idempotencyKey || '').trim().slice(0, 80) || null;

    if (idemKey) {
      const byKey = await client.query(
        `SELECT order_number, total_amount FROM orders WHERE idempotency_key = $1 LIMIT 1`,
        [idemKey]
      );
      if (byKey.rows.length) {
        const existing = byKey.rows[0];
        return NextResponse.json({
          orderId: existing.order_number,
          duplicate: true,
          totalAmount: Number(existing.total_amount || totalAmount),
          message: 'Order already placed.',
        });
      }
    }

    const dupPay = await client.query(
      `SELECT order_number, id, total_amount FROM orders WHERE razorpay_payment_id = $1 OR razorpay_order_id = $2 LIMIT 1`,
      [razorpayPaymentId, razorpayOrderId]
    );
    if (dupPay.rows.length) {
      const existing = dupPay.rows[0];
      return NextResponse.json({
        orderId: existing.order_number,
        duplicate: true,
        totalAmount: Number(existing.total_amount || totalAmount),
        message: 'Payment already processed — returning your existing order.',
      });
    }

    // Verify payment with Razorpay API (with bounded timeout) BEFORE opening database transaction
    const verified = await verifyRazorpayPayment({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      expectedRupees: totalAmount,
      userId,
    });
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error }, { status: 400 });
    }

    // From here on, Razorpay has confirmed the money is captured. Any failure
    // past this point MUST refund — never let a confirmed capture sit orphaned.
    paymentAlreadyVerified = true;

    // NOW acquire exclusive transactional lock to persist the order atomically
    await client.query('BEGIN');

    // Concurrency defense: re-check idempotency key and duplicate payments inside transaction
    if (idemKey) {
      const txByKey = await client.query(
        `SELECT order_number, total_amount FROM orders WHERE idempotency_key = $1 FOR UPDATE`,
        [idemKey]
      );
      if (txByKey.rows.length) {
        await client.query('ROLLBACK');
        const existing = txByKey.rows[0];
        return NextResponse.json({
          orderId: existing.order_number,
          duplicate: true,
          totalAmount: Number(existing.total_amount || totalAmount),
          message: 'Order already placed.',
        });
      }
    }

    const txDupPay = await client.query(
      `SELECT order_number, id, total_amount FROM orders WHERE razorpay_payment_id = $1 OR razorpay_order_id = $2 FOR UPDATE`,
      [razorpayPaymentId, razorpayOrderId]
    );
    if (txDupPay.rows.length) {
      await client.query('ROLLBACK');
      const existing = txDupPay.rows[0];
      return NextResponse.json({
        orderId: existing.order_number,
        duplicate: true,
        totalAmount: Number(existing.total_amount || totalAmount),
        message: 'Payment already processed — returning your existing order.',
      });
    }

    if (appliedCoupon?.id) {
      const consumed = await consumeCouponUsage(client, appliedCoupon.id);
      if (!consumed) {
        throw new Error('Coupon no longer available after payment — refunding.');
      }
    }

    const payStat = 'Payment Confirmed';
    const id = `ord-${Date.now()}`;
    // Collision-resistant: timestamp (ms) + random suffix gives ~2.8 trillion unique values.
    // Old code (Math.random() * 9000) had only 9000 values — birthday collision at ~6000 orders.
    const orderNumber = 'BPG-' + Date.now().toString(36).toUpperCase().slice(-5) + Math.random().toString(36).slice(2, 5).toUpperCase();
    capturedOrderNumber = orderNumber;
    const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const internalShipmentId = `SHP-${ymd}-${Math.floor(100000 + Math.random() * 900000)}`;
    const initialStatus = 'Confirmed';

    const rawShippingAddr = typeof body.shippingAddress === 'object' && body.shippingAddress ? body.shippingAddress : {};
    const shippingAddressObj = JSON.stringify({
      name: customerName,
      studentName: body.studentName || rawShippingAddr.studentName || customerName,
      parentName: body.parentName || rawShippingAddr.parentName || '',
      phone: customerPhone,
      alternatePhone: altPhone.value,
      whatsappNumber: body.whatsappNumber || rawShippingAddr.whatsappNumber || '',
      email: body.email || body.primaryEmail || rawShippingAddr.email || '',
      alternateEmail: body.alternateEmail || rawShippingAddr.alternateEmail || '',
      doorNo: body.doorNo || rawShippingAddr.doorNo || '',
      floorNo: body.floorNo || rawShippingAddr.floorNo || '',
      buildingName: body.buildingName || rawShippingAddr.buildingName || '',
      streetName: body.streetName || rawShippingAddr.streetName || '',
      areaLocality: body.areaLocality || rawShippingAddr.areaLocality || '',
      townCity: body.townCity || rawShippingAddr.townCity || '',
      taluk: body.taluk || rawShippingAddr.taluk || '',
      district: body.district || rawShippingAddr.district || city || 'Chennai',
      state: body.state || rawShippingAddr.state || 'Tamil Nadu',
      address: address || rawShippingAddr.address || '',
      city: city || 'Chennai',
      pincode: pinDigits,
      landmark: body.landmark || rawShippingAddr.landmark || '',
      deliveryInstructions: body.deliveryInstructions || rawShippingAddr.deliveryInstructions || '',
      ...rawShippingAddr,
    });

    const { generateNextGstInvoiceNumber } = await import('@/lib/invoiceGenerator');
    const invoiceNumber = await generateNextGstInvoiceNumber(client);

    await client.query(
      `INSERT INTO orders (id, order_number, user_id, subtotal, discount, shipping_charge, total_amount, payment_method, payment_status, order_status,
        courier_name, shipment_id, awb_number, shipping_address, razorpay_order_id, razorpay_payment_id, razorpay_signature, coupon_code, coupon_id, idempotency_key, invoice_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ST Courier Express', $11, NULL, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        id,
        orderNumber,
        userId,
        calculatedSubtotal,
        discountAmount,
        shippingFee,
        totalAmount,
        paymentMethod || 'Razorpay UPI',
        payStat,
        initialStatus,
        internalShipmentId,
        shippingAddressObj,
        razorpayOrderId || null,
        razorpayPaymentId || null,
        razorpaySignature || null,
        appliedCoupon?.code || null,
        appliedCoupon?.id || null,
        idemKey,
        invoiceNumber,
      ]
    );

    if (appliedCoupon?.id) {
      const recorded = await recordCouponRedemption(client, {
        couponId: appliedCoupon.id,
        userId,
        orderId: id,
      });
      if (!recorded) {
        throw new Error('This coupon was already used on your account — refunding.');
      }
    }

    // Convert the Razorpay order's held stock into a real sale (no second
    // decrement). Idempotent across webhook races — confirmStockHolds returns
    // already-confirmed rows when the webhook flipped them first.
    const confirmedHolds = await confirmStockHolds(razorpayOrderId, client);
    const heldQtyByBook = new Map<string, number>();
    for (const h of confirmedHolds) {
      heldQtyByBook.set(h.bookId, (heldQtyByBook.get(h.bookId) || 0) + h.qty);
    }

    for (const item of verifiedItems) {
      const itemId = `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const rawMatch = Array.isArray(items) ? items.find((ri: any) => String(ri.id) === String(item.id)) : null;
      let med = rawMatch?.selectedMedium || rawMatch?.medium || null;
      const baseTitle = String(item.title || 'Educational Guide');
      if (!med) {
        if (baseTitle.toLowerCase().includes('english')) {
          med = 'English Medium';
        } else if (baseTitle.toLowerCase().includes('tamil')) {
          med = 'Tamil Medium';
        }
      }
      const titleWithMed = med && !baseTitle.includes(med) ? `${baseTitle} (${med})` : baseTitle;

      await client.query(
        `INSERT INTO order_items (id, order_id, book_id, book_title, book_price, quantity, subtotal, medium)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [itemId, id, item.id, titleWithMed, item.price, item.qty, item.subtotal, med]
      );

      const heldQty = heldQtyByBook.get(String(item.id)) || 0;

      if (heldQty > item.qty) {
        // Cart shrank between "Pay" (hold created) and confirm — give the
        // extra reserved units back to the shelf and shrink the ledger row.
        const excess = heldQty - item.qty;
        const lowerMed = String(med || '').toLowerCase();
        let excessSql = `
          UPDATE books
          SET stock = COALESCE(stock, 0) + $1,
              status = CASE WHEN status = 'out_of_stock' AND COALESCE(stock, 0) + $1 > 0 THEN 'published' ELSE status END,
              updated_at = NOW()
          WHERE id = $2
        `;
        if (lowerMed.includes('tamil')) {
          excessSql = `
            UPDATE books
            SET stock = COALESCE(stock, 0) + $1,
                stock_tamil = CASE WHEN stock_tamil IS NOT NULL THEN stock_tamil + $1 ELSE stock_tamil END,
                status = CASE WHEN status = 'out_of_stock' AND COALESCE(stock, 0) + $1 > 0 THEN 'published' ELSE status END,
                updated_at = NOW()
            WHERE id = $2
          `;
        } else if (lowerMed.includes('english')) {
          excessSql = `
            UPDATE books
            SET stock = COALESCE(stock, 0) + $1,
                stock_english = CASE WHEN stock_english IS NOT NULL THEN stock_english + $1 ELSE stock_english END,
                status = CASE WHEN status = 'out_of_stock' AND COALESCE(stock, 0) + $1 > 0 THEN 'published' ELSE status END,
                updated_at = NOW()
            WHERE id = $2
          `;
        }
        await client.query(excessSql, [excess, item.id]);
        await shrinkConfirmedHold(client, { razorpayOrderId, bookId: item.id, newQty: item.qty });
      } else if (heldQty < item.qty) {
        // Fail-safe: no hold (legacy flow) or the hold covered fewer units
        // than this order needs — decrement the shortfall directly, same
        // race-safe guard as before.
        const shortfall = item.qty - heldQty;
        const lowerMed = String(med || '').toLowerCase();
        const isTamil = lowerMed.includes('tamil');
        const isEnglish = lowerMed.includes('english');
        const isCombo = lowerMed.includes('combo') || (!isTamil && !isEnglish);

        const shortfallSql = `
          UPDATE books
          SET stock = GREATEST(0, COALESCE(stock, 0) - $1),
              stock_tamil = CASE 
                WHEN stock_tamil IS NOT NULL AND ($3::boolean OR ($5::boolean AND stock_english IS NULL))
                THEN GREATEST(0, stock_tamil - $1)
                ELSE stock_tamil
              END,
              stock_english = CASE 
                WHEN stock_english IS NOT NULL AND ($4::boolean OR ($5::boolean AND stock_tamil IS NULL))
                THEN GREATEST(0, stock_english - $1)
                ELSE stock_english
              END,
              status = CASE WHEN GREATEST(0, COALESCE(stock, 0) - $1) <= 0 THEN 'out_of_stock' ELSE status END,
              updated_at = NOW()
          WHERE id = $2 
            AND COALESCE(stock, 0) >= $1
            AND (NOT ($3::boolean AND stock_tamil IS NOT NULL) OR stock_tamil >= $1)
            AND (NOT ($4::boolean AND stock_english IS NOT NULL) OR stock_english >= $1)
          RETURNING id, title, stock, stock_tamil, stock_english
        `;
        const stockRes = await client.query(shortfallSql, [shortfall, item.id, isTamil, isEnglish, isCombo]);
        if (stockRes.rowCount === 0) {
          await client.query('ROLLBACK');
          // Someone else's order won this stock race after our payment was
          // already captured — refund immediately, don't let money sit taken.
          const refund = await refundOrphanedCapture(client, {
            paymentId: razorpayPaymentId,
            orderNumberAttempt: orderNumber,
            amountRupees: totalAmount,
            reason: `stock conflict on "${item.title}"`,
            razorpayOrderId,
          });
          const message = refund.refunded
            ? `"${item.title}" went out of stock while your payment was processing. Your payment of ₹${totalAmount} has been refunded automatically — it will reflect in your original payment method within 5-7 business days.`
            : `"${item.title}" went out of stock while your payment was processing. We could not auto-refund immediately — our team has been notified and will refund your payment of ₹${totalAmount} within 24 hours. Please contact us with payment ID ${razorpayPaymentId} if you don't see it.`;
          return NextResponse.json(
            { error: message, refunded: refund.refunded, refundId: refund.refundId },
            { status: 409 }
          );
        }
        await recordConfirmedSale(client, {
          razorpayOrderId,
          bookId: item.id,
          userId,
          qty: shortfall,
        });
      }
      // heldQty === item.qty: fully covered by the hold already decremented
      // at Razorpay-order-create time — nothing left to do for this item.
    }

    if (razorpayPaymentId) {
      await client.query(
        `INSERT INTO payments (id, order_id, payment_id, transaction_id, amount, status)
         VALUES ($1, $2, $3, $4, $5, 'SUCCESS')`,
        [`pay-${Date.now()}`, id, razorpayPaymentId, razorpayOrderId || razorpayPaymentId, totalAmount]
      );
    }

    await client.query(
      `INSERT INTO order_timeline (id, order_id, status, remarks) VALUES ($1, $2, 'Confirmed', 'Order placed successfully')`,
      [`tl-${Date.now()}`, id]
    );

    // Immediately empty customer's cart in DB within the transaction so purchased items never resurrect
    if (userId) {
      try {
        await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [`cart-${userId}`]);
      } catch (_) {}
    }

    await client.query('COMMIT');

    try {
      const phoneDigits = String(customerPhone || '').replace(/\D/g, '').slice(-10);
      if (phoneDigits.length === 10) {
        // If this cart was reminded (contacted by admin), leave it as reminded so it counts as recovered!
        // If this cart was NOT reminded, delete it so it doesn't linger as an abandoned cart nor falsely count as recovered.
        await client.query(
          `DELETE FROM abandoned_carts 
           WHERE (id = $1 OR phone = $2 OR (user_id IS NOT NULL AND user_id = $3))
             AND (reminded = FALSE OR reminded IS NULL)`,
          [`ac-${phoneDigits}`, phoneDigits, userId ? String(userId) : null]
        ).catch(() => {});

        await client.query(
          `UPDATE abandoned_carts 
           SET updated_at = NOW()
           WHERE (id = $1 OR phone = $2 OR (user_id IS NOT NULL AND user_id = $3))
             AND reminded = TRUE`,
          [`ac-${phoneDigits}`, phoneDigits, userId ? String(userId) : null]
        ).catch(() => {});
      }
    } catch {
      /* table may not exist yet */
    }

    const event = {
      type: 'ORDER_CREATED',
      orderId: orderNumber,
      status: initialStatus,
      userId: String(userId),
      timestamp: Date.now(),
    };
    try {
      broadcastOrderChange(event);
      await notifyOrderChanged(event);
    } catch (_) {}
    
    logOrderStateTransition({
      orderNumber,
      fromStatus: null,
      toStatus: initialStatus,
      actor: 'customer',
      amount: totalAmount,
      details: { itemsCount: verifiedItems.length, paymentMethod },
    });

    try {
      const { recordAdminAudit } = await import('@/lib/adminAudit');
      void recordAdminAudit(
        {
          actorId: String(userId || customerPhone || 'customer'),
          action: 'ORDER_PLACED',
          targetType: 'order',
          targetId: orderNumber,
          details: {
            orderId: id,
            orderNumber,
            amount: totalAmount,
            itemsCount: verifiedItems.length,
            paymentMethod,
            customerName,
            customerPhone,
          },
        },
        request
      );
    } catch (_) {}
    // Order confirm may have adjusted stock beyond the hold (excess return /
    // fail-safe shortfall decrement above) — push a fresh snapshot for every
    // purchased book so shoppers browsing right now see it instantly.
    void notifyStockChanged(verifiedItems.map((i: any) => i.id));

    return NextResponse.json(
      {
        orderId: orderNumber,
        shipmentId: internalShipmentId,
        totalAmount,
        subtotal: calculatedSubtotal,
        discount: discountAmount,
        status: initialStatus,
        paymentMethod,
        paymentStatus: payStat,
      },
      { status: 201 }
    );
  } catch (err: any) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}

    // Payment was verified as captured before this exception hit — refund
    // rather than leaving the customer paid with no order.
    if (paymentAlreadyVerified && capturedPaymentId) {
      const refund = await refundOrphanedCapture(client, {
        paymentId: capturedPaymentId,
        orderNumberAttempt: capturedOrderNumber,
        amountRupees: capturedAmountForRefund,
        reason: `order creation error: ${err?.message || 'unknown'}`,
        razorpayOrderId: capturedRazorpayOrderId || null,
      });
      const message = refund.refunded
        ? 'We could not complete your order due to a system error, but your payment has been refunded automatically — it will reflect in your original payment method within 5-7 business days.'
        : `We could not complete your order due to a system error. We could not auto-refund immediately — our team has been notified and will refund you within 24 hours. Please contact us with payment ID ${capturedPaymentId} if needed.`;
      return NextResponse.json(
        { error: message, refunded: refund.refunded, refundId: refund.refundId },
        { status: 500 }
      );
    }

    void recordSystemError({
      endpoint: '/api/orders [POST]',
      status: 500,
      message: err.message || 'Order creation failed',
      isPaymentFailure: Boolean(paymentAlreadyVerified),
    });

    return NextResponse.json({ error: 'Order could not be processed. Please try again or contact support.' }, { status: 500 });
  } finally {
    releaseDbClient(client);
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await verifyAdminRequest(request);
  if (!auth.isAdmin) return forbiddenResponse(auth.error);

  let client: any = null;
  try {
    const body = await request.json().catch(() => ({}));
    const { orderId, status } = body;
    const rawAwb = body.awbNumber || body.trackingNumber || body.awb || body.docket || '';
    const awbNumber = rawAwb ? String(rawAwb).replace(/\s+/g, '').toUpperCase() : null;
    const courierName = String(body.courierName || 'ST Courier Express').trim();

    if (!orderId) {
      return NextResponse.json({ error: 'orderId is required' }, { status: 400 });
    }

    client = await getDbClient();

    const existing = await client.query(
      `SELECT id, order_status, user_id, order_number, awb_number FROM orders WHERE order_number = $1 OR id = $1 LIMIT 1`,
      [orderId]
    );
    if (!existing.rows.length) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    const currentStatus = existing.rows[0].order_status;
    if (blocksShippingActions(currentStatus)) {
      return NextResponse.json(
        {
          error: isOrderCancelled(currentStatus)
            ? 'Cannot update status or AWB on a cancelled order.'
            : 'Cannot update status or AWB — order is not confirmed yet.',
        },
        { status: 409 }
      );
    }

    // ── Dedicated AWB Clearing Action ──────────────────────────────────────────
    if (body.clearAwb === true || (rawAwb === '' && body.action === 'clear_awb')) {
      const prevAwb = existing.rows[0].awb_number;
      await client.query(
        `UPDATE orders
         SET awb_number = NULL,
             tracking_url = NULL,
             courier_status = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [existing.rows[0].id]
      );
      try {
        await client.query(
          `INSERT INTO order_timeline (id, order_id, status, remarks, awb_number, hub_city, created_at)
           VALUES ($1, $2, $3, $4, NULL, $5, NOW())`,
          [
            `tl-${Date.now()}`,
            existing.rows[0].id,
            currentStatus,
            `Admin unassigned / cleared AWB docket [${prevAwb || 'None'}] for re-assignment`,
            'Chennai Hub',
          ]
        );
      } catch (_) {}

      const event = {
        type: 'ORDER_UPDATED',
        orderId: existing.rows[0].order_number || orderId,
        status: currentStatus,
        awbNumber: null,
        userId: existing.rows[0].user_id ? String(existing.rows[0].user_id) : null,
        timestamp: Date.now(),
      };
      try {
        broadcastOrderChange(event);
        await notifyOrderChanged(event);
      } catch (_) {}

      return NextResponse.json({
        success: true,
        orderId,
        clearedAwb: true,
        previousAwb: prevAwb || null,
        status: currentStatus,
      });
    }

    const prevAwb = existing.rows[0].awb_number;
    const isAwbCorrection = Boolean(prevAwb && awbNumber && prevAwb.toUpperCase() !== awbNumber.toUpperCase());

    const isCurrentlyAdvanced =
      currentStatus === 'In Transit' ||
      currentStatus === 'Out for Delivery' ||
      currentStatus === 'Delivered';

    const rawNewStatus = status || (awbNumber ? 'Dispatched' : 'Handed to ST Courier');
    // If correcting AWB on an already dispatched/transit/delivered order, preserve current progress
    const newStatus =
      isAwbCorrection && isCurrentlyAdvanced && (!status || status === 'Dispatched')
        ? currentStatus
        : rawNewStatus;

    if (isOrderCancelled(newStatus)) {
      return NextResponse.json(
        { error: 'Use POST /api/orders/cancel (admin only; Razorpay refund for paid orders).' },
        { status: 400 }
      );
    }

    if (String(newStatus).toLowerCase() === 'returned') {
      releaseDbClient(client);
      client = null;
      const { executeOrderReturn } = await import('@/lib/orderCancel');
      const retRes = await executeOrderReturn({
        orderId: existing.rows[0].order_number || orderId,
        reason: body.reason || 'Admin marked as Returned',
        actor: 'admin',
        refund: body.refund !== false,
        restoreStock: body.restoreStock !== false,
      });
      if (!retRes.ok) {
        return NextResponse.json({ error: retRes.error }, { status: retRes.status || 500 });
      }
      return NextResponse.json({
        success: true,
        orderId,
        status: 'Returned',
        refunded: retRes.refunded,
        refundId: retRes.refundId,
      });
    }

    const transitionCheck = canTransitionOrderStatus(currentStatus, newStatus, existing.rows[0].awb_number);
    if (!transitionCheck.allowed) {
      return NextResponse.json(
        { error: transitionCheck.reason },
        { status: 409 }
      );
    }

    if (awbNumber && String(awbNumber).trim()) {
      const cleanAwb = String(awbNumber).replace(/\s+/g, '').toUpperCase();
      if (!cleanAwb.startsWith('SHP-')) {
        const dupCheck = await client.query(
          `SELECT id, order_number FROM orders
           WHERE UPPER(REPLACE(awb_number, ' ', '')) = $1
             AND id <> $2
             AND order_number <> $3
             AND order_status NOT ILIKE '%cancel%'
           LIMIT 1`,
          [cleanAwb, existing.rows[0].id, existing.rows[0].order_number]
        );
        if (dupCheck.rows.length > 0) {
          return NextResponse.json(
            {
              error: `AWB ${awbNumber} is already assigned to active Order #${dupCheck.rows[0].order_number}. Each shipment requires a unique ST Courier AWB. Clear or edit it on #${dupCheck.rows[0].order_number} first if swapping.`,
            },
            { status: 409 }
          );
        }
      }
    }

    const isOfficial = awbNumber && (awbNumber.startsWith('STC') || !awbNumber.startsWith('SHP-'));
    const trackingUrl = isOfficial
      ? `https://stcourier.com/track/shipment?docket=${encodeURIComponent(awbNumber)}`
      : (body.trackingUrl || 'https://stcourier.com');

    let timestampUpdate = '';
    const norm = String(newStatus).toLowerCase();
    let canonicalStatus = newStatus;

    if (norm === 'packed') {
      canonicalStatus = 'PACKED';
      timestampUpdate = ', packed_at = NOW()';
    } else if (norm === 'unpacked' || norm === 'confirmed' || norm === 'order placed') {
      canonicalStatus = 'Confirmed';
      timestampUpdate = ', packed_at = NULL';
    } else if (norm.includes('dispatch') || norm.includes('transit') || norm.includes('handed')) {
      timestampUpdate = ', shipped_at = COALESCE(shipped_at, NOW())';
    } else if (norm === 'delivered') {
      timestampUpdate = ', delivered_at = COALESCE(delivered_at, NOW())';
    }

    await client.query(
      `UPDATE orders 
       SET order_status = $1, 
           awb_number = COALESCE($2, awb_number), 
           courier_name = COALESCE($3, courier_name, 'ST Courier Express'),
           tracking_url = COALESCE($4, tracking_url), 
           updated_at = NOW() ${timestampUpdate}
       WHERE order_number = $5 OR id = $5`,
      [canonicalStatus, awbNumber || null, courierName, trackingUrl, orderId]
    );

    const isUnpackAction = norm === 'unpacked' || (norm === 'confirmed' && String(currentStatus).toLowerCase().includes('pack'));
    const timelineRemarks = isAwbCorrection
      ? `Admin corrected AWB from [${prevAwb || 'None'}] to [${awbNumber}]`
      : awbNumber
      ? `Dispatched via ${courierName} (AWB: ${awbNumber})`
      : isUnpackAction
      ? `Admin unpacked parcel (reverted to Confirmed queue)`
      : `Admin updated status to [${canonicalStatus}]`;

    try {
      await client.query(
        `INSERT INTO order_timeline (id, order_id, status, remarks, awb_number, hub_city, created_at) 
         VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
        [
          `tl-${Date.now()}`,
          existing.rows[0].id,
          canonicalStatus,
          timelineRemarks,
          awbNumber || existing.rows[0].awb_number || null,
          'Chennai Hub',
        ]
      );
    } catch (_) {}

    const event = {
      type: 'ORDER_UPDATED',
      orderId: existing.rows[0].order_number || orderId,
      status: canonicalStatus,
      awbNumber: awbNumber || existing.rows[0].awb_number,
      userId: existing.rows[0].user_id ? String(existing.rows[0].user_id) : null,
      timestamp: Date.now(),
    };
    try {
      broadcastOrderChange(event);
      await notifyOrderChanged(event);
    } catch (_) {}

    logOrderStateTransition({
      orderNumber: existing.rows[0].order_number || orderId,
      fromStatus: currentStatus,
      toStatus: canonicalStatus,
      actor: 'admin',
      details: { awbNumber: awbNumber || null },
    });

    try {
      const { recordAdminAudit } = await import('@/lib/adminAudit');
      void recordAdminAudit(
        {
          actorId: auth.user?.userId || 'admin',
          action: 'ORDER_STATUS_UPDATED',
          targetType: 'order',
          targetId: existing.rows[0].order_number || orderId,
          details: {
            fromStatus: currentStatus,
            toStatus: newStatus,
            awbNumber: awbNumber || null,
            trackingUrl,
          },
        },
        request
      );
    } catch (_) {}

    if (isOfficial && awbNumber) {
      import('@/lib/stCourier').then(({ syncOrderByAwb }) => {
        void syncOrderByAwb(awbNumber);
      }).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      orderId,
      status: newStatus,
      awbNumber,
      trackingUrl,
      isAwbCorrection,
      previousAwb: prevAwb || null,
    });
  } catch (err: any) {
    void recordSystemError({
      endpoint: '/api/orders [PATCH]',
      status: 500,
      message: err.message || 'Order update failed',
    });
    return NextResponse.json({ error: 'Failed to update order status' }, { status: 500 });
  } finally {
    releaseDbClient(client);
  }
}
