import { NextResponse } from 'next/server';
import { getDbClient, releaseDbClient } from '@/lib/db';
import { verifyAdminRequest, forbiddenResponse, unauthorizedResponse } from '@/lib/serverSecurity';
import { generateTrackingToken } from '@/lib/trackToken';
import { generateNextGstInvoiceNumber } from '@/lib/invoiceGenerator';
import { priceCartItems } from '@/lib/orderPricing';
import {
  MIN_BOOKS_PER_ORDER,
  deliveryFeeForQty,
  FREE_DELIVERY_AT_QTY,
  cartHasCombo,
  effectiveBookCount,
  isMoqSatisfied,
} from '@/lib/deliveryRules';
import { publicSiteOrigin } from '@/lib/publicSiteUrl';
import { normalizeRequiredAlternateMobile } from '@/lib/authValidation';
import { notifyStockChanged } from '@/app/api/stock/stream/route';

export async function POST(request: Request) {
  const auth = await verifyAdminRequest(request);
  if (!auth.isAdmin) {
    if (!auth.user) return unauthorizedResponse('Admin login required');
    return forbiddenResponse('Admin privileges required to create custom orders');
  }

  const client = await getDbClient();
  if (!client) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const {
      customerName,
      studentName,
      parentName = '',
      customerPhone,
      phone,
      customerAltPhone,
      alternatePhone,
      email = '',
      whatsappNumber = '',
      alternateEmail = '',
      doorNo = '',
      buildingName = '',
      floorNo = '',
      streetName = '',
      address,
      areaLocality = '',
      landmark,
      near_landmark,
      city,
      townCity,
      taluk = '',
      district,
      state = 'Tamil Nadu',
      pincode,
      deliveryInstructions = '',
      items = [],
      paymentMethod = 'WhatsApp UPI',
      paymentStatus = 'Paid / Confirmed',
      orderStatus = 'Confirmed',
      adminNotes = '',
    } = body;

    const cleanName = String(studentName || customerName || '').trim();
    const cleanParentName = String(parentName || '').trim();
    const cleanPhone = String(phone || customerPhone || '').replace(/\D/g, '').slice(-10);
    const cleanEmail = String(email || '').trim();
    const cleanWhatsAppNumber = String(whatsappNumber || '').replace(/\D/g, '').slice(-10);
    const cleanAlternateEmail = String(alternateEmail || '').trim();
    const cleanDoorNo = String(doorNo || '').trim();
    const cleanBuildingName = String(buildingName || '').trim();
    const cleanFloorNo = String(floorNo || '').trim();
    const cleanStreetName = String(streetName || '').trim();
    const cleanAreaLocality = String(areaLocality || '').trim();
    const cleanCity = String(townCity || city || 'Chennai').trim();
    const cleanTaluk = String(taluk || '').trim();
    const cleanDistrict = String(district || cleanCity || 'Tamil Nadu').trim();
    const cleanState = String(state || 'Tamil Nadu').trim();
    const cleanPincode = String(pincode || '').replace(/\D/g, '').slice(0, 6);
    const cleanLandmark = String(landmark || near_landmark || '').trim();
    const cleanDeliveryInstructions = String(deliveryInstructions || '').trim();

    const payMethod = String(paymentMethod || 'WhatsApp UPI');
    if (/\bcod\b|cash on delivery/i.test(payMethod)) {
      return NextResponse.json(
        { error: 'Cash on Delivery is not allowed. Record UPI, bank transfer, or pickup only.' },
        { status: 400 }
      );
    }

    if (!cleanName) {
      return NextResponse.json({ error: 'Customer / Student name is required.' }, { status: 400 });
    }
    if (!cleanPhone || cleanPhone.length !== 10) {
      return NextResponse.json({ error: 'Valid 10-digit primary mobile number is required.' }, { status: 400 });
    }
    const rawAlt = alternatePhone || customerAltPhone;
    const altPhone = normalizeRequiredAlternateMobile(rawAlt, cleanPhone);
    if (!altPhone.ok) {
      return NextResponse.json({ error: altPhone.error }, { status: 400 });
    }
    if ((!address && !cleanStreetName) || !cleanPincode) {
      return NextResponse.json({ error: 'Delivery address and 6-digit pincode are required.' }, { status: 400 });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Please select guidebooks for this order.' }, { status: 400 });
    }

    // ── Duplicate Order Protection (Prevents double shipping / courier return loss) ──
    let duplicateNote = '';
    const dupCheck = await client.query(
      `SELECT id, order_number, total_amount, order_status, awb_number, ordered_at 
       FROM orders 
       WHERE shipping_address::text ILIKE '%' || $1 || '%'
       AND (COALESCE(order_status, '') NOT ILIKE '%cancel%' AND COALESCE(order_status, '') NOT ILIKE '%refund%')
       AND ordered_at >= NOW() - INTERVAL '14 days'
       ORDER BY ordered_at DESC 
       LIMIT 1`,
      [cleanPhone]
    );

    if (dupCheck.rows && dupCheck.rows.length > 0) {
      const dup = dupCheck.rows[0];
      const dupDateStr = dup.ordered_at ? new Date(dup.ordered_at).toLocaleDateString('en-IN') : 'recently';
      if (!body.allowDuplicate) {
        return NextResponse.json(
          {
            error: `An order (#${dup.order_number}) already exists for this mobile number (+91 ${cleanPhone}) placed on ${dupDateStr}. Please verify with the customer before creating a duplicate order.`,
            duplicateDetected: true,
            existingOrder: {
              orderNumber: dup.order_number,
              id: dup.id,
              totalAmount: dup.total_amount,
              orderStatus: dup.order_status,
              awbNumber: dup.awb_number,
              createdAt: dup.ordered_at,
            },
          },
          { status: 409 }
        );
      } else {
        duplicateNote = ` [DUPLICATE ACKNOWLEDGED BY ADMIN: Prior order #${dup.order_number} (${dup.order_status}) exists for ${cleanPhone}]`;
      }
    }

    const priced = await priceCartItems(client, items);
    if (!priced.ok) {
      return NextResponse.json({ error: priced.error }, { status: priced.status });
    }
    const { total: calculatedSubtotal, verifiedItems } = priced;
    const bookQty = verifiedItems.reduce((s, i) => s + Number(i.qty || 0), 0);
    const hasCombo = cartHasCombo(verifiedItems);
    const effQty = effectiveBookCount(verifiedItems);
    
    // For admin-recorded custom orders: free shipping on combo pack or 5+ books, else standard delivery fee
    const shippingFee = (hasCombo || effQty >= FREE_DELIVERY_AT_QTY) ? 0 : deliveryFeeForQty(effQty, hasCombo);
    const totalAmount = calculatedSubtotal + shippingFee;

    const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    const orderNumber = `BPG-WA-${randomSuffix}`;
    const id = `ord-${Date.now()}-${randomSuffix}`;
    const internalShipmentId = `SHP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomSuffix}`;

    // Construct full delivery address line from 14-field components
    const addressParts = [
      cleanDoorNo,
      cleanBuildingName,
      cleanFloorNo,
      cleanStreetName,
      cleanAreaLocality,
      cleanLandmark ? `Near ${cleanLandmark}` : '',
      cleanCity,
      cleanTaluk,
      cleanDistrict && cleanDistrict !== cleanCity ? cleanDistrict : '',
      `${cleanState} - ${cleanPincode}`,
    ].filter(Boolean);
    const explicitAddress = String(address || '').trim();
    const resolvedAddress =
      explicitAddress.length > 5 ? explicitAddress : addressParts.length > 2 ? addressParts.join(', ') : explicitAddress;

    const shippingAddressObj = JSON.stringify({
      name: cleanName,
      studentName: cleanName,
      parentName: cleanParentName,
      phone: cleanPhone,
      alternatePhone: altPhone.value,
      email: cleanEmail,
      whatsappNumber: cleanWhatsAppNumber,
      alternateEmail: cleanAlternateEmail,
      doorNo: cleanDoorNo,
      buildingName: cleanBuildingName,
      floorNo: cleanFloorNo,
      streetName: cleanStreetName,
      areaLocality: cleanAreaLocality,
      townCity: cleanCity,
      city: cleanCity,
      taluk: cleanTaluk,
      district: cleanDistrict,
      deliveryInstructions: cleanDeliveryInstructions,
      state: cleanState,
      pincode: cleanPincode,
      landmark: cleanLandmark,
      near_landmark: cleanLandmark,
      address: resolvedAddress,
      source: 'whatsapp_custom_order',
      adminNotes: (String(adminNotes || '').trim() + duplicateNote).trim() || null,
      shippingFee,
      bookQty,
    });

    await client.query('BEGIN');

    const invoiceNumber = await generateNextGstInvoiceNumber(client);

    await client.query(
      `INSERT INTO orders (
        id, order_number, user_id, subtotal, discount, shipping_charge, total_amount, payment_method,
        payment_status, order_status, courier_name, shipment_id, awb_number,
        shipping_address, idempotency_key, invoice_number, created_at, ordered_at
      ) VALUES (
        $1, $2, $3, $4, 0, $5, $6, $7,
        $8, $9, 'ST Courier Express', $10, NULL,
        $11, $12, $13, NOW(), NOW()
      )`,
      [
        id,
        orderNumber,
        `wa_${cleanPhone}`,
        calculatedSubtotal,
        shippingFee,
        totalAmount,
        payMethod,
        paymentStatus,
        orderStatus,
        internalShipmentId,
        shippingAddressObj,
        `custom-${orderNumber}`,
        invoiceNumber,
      ]
    );

    const updatedBookIds: string[] = [];
    for (const item of verifiedItems) {
      const lowerMed = String(item.medium || item.selectedMedium || '').toLowerCase();
      const isTamil = lowerMed.includes('tamil');
      const isEnglish = lowerMed.includes('english');
      const isCombo = lowerMed.includes('combo') || (!isTamil && !isEnglish);

      const stockRes = await client.query(
        `UPDATE books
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
             status = CASE WHEN COALESCE(stock, 0) - $1 <= 0 THEN 'out_of_stock' ELSE status END,
             updated_at = NOW()
         WHERE id = $2 AND COALESCE(stock, 0) >= $1
         RETURNING id, title`,
        [item.qty, item.id, isTamil, isEnglish, isCombo]
      );
      if (!stockRes.rows?.length) {
        throw new Error(`"${item.title}" went out of stock while saving this order.`);
      }

      updatedBookIds.push(item.id);

      const itemId = `item-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      await client.query(
        `INSERT INTO order_items (id, order_id, book_id, book_title, book_price, quantity, subtotal, medium)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [itemId, id, item.id, item.title, item.price, item.qty, item.subtotal, item.medium || item.selectedMedium || null]
      );
    }

    const eventId = `TL-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    await client.query(
      `INSERT INTO order_timeline (id, order_id, status, remarks, hub_city, created_at)
       VALUES ($1, $2, 'Order Confirmed', 'Custom WhatsApp order registered and confirmed by Store Admin.', $3, NOW())`,
      [eventId, id, String(city || 'Tamil Nadu').trim()],
    );

    await client.query('COMMIT');

    // Purge any open abandoned cart for this customer phone
    await client.query(
      `DELETE FROM abandoned_carts WHERE phone = $1 OR id = $2`,
      [cleanPhone, `ac-${cleanPhone}`]
    ).catch(() => {});

    if (updatedBookIds.length > 0) {
      try {
        await notifyStockChanged(updatedBookIds);
      } catch (_) {}
    }

    const token = generateTrackingToken(orderNumber, cleanPhone);
    const appOrigin = publicSiteOrigin();
    const trackingUrl = `${appOrigin}/track?orderId=${encodeURIComponent(orderNumber)}&phone=${cleanPhone}&t=${token}`;
    const itemsSummary = verifiedItems.map((it: any) => `• ${it.title} (Qty: ${it.qty || 1})`).join('\n');
    const deliveryCity = String(city || '').trim();
    const deliveryLine = [
      String(address || '').trim(),
      landmark ? String(landmark).trim() : '',
      deliveryCity,
      pincode ? `PIN ${pincode}` : '',
      'Tamil Nadu',
    ]
      .filter(Boolean)
      .join(', ');
    const deliveryChargeLine =
      shippingFee === 0
        ? '🚚 Delivery: FREE Doorstep Delivery via ST Courier'
        : `🚚 Delivery: ₹${shippingFee} (ST Courier Express)`;

    const whatsappMessage = [
      `Dear ${cleanName},`,
      '',
      'Thank you for your order with Blessing Power Guide. 🙏',
      '',
      `📋 *Order ID*: #${orderNumber}`,
      `💰 *Total Amount*: ₹${Number(totalAmount).toLocaleString('en-IN')} (Prepaid)`,
      `💳 *Payment*: ${payMethod} (${paymentStatus})`,
      deliveryChargeLine,
      '',
      `📚 *Order Items*:`,
      itemsSummary,
      '',
      `🏠 *Delivery Address*:`,
      resolvedAddress || deliveryLine,
      '',
      `📍 *Live Order Tracking*:`,
      trackingUrl,
      '',
      'Our packaging hub will dispatch your parcel via ST Courier Express.',
      '📞 *Helpline & Support*: +91 94860 17820 / +91 63829 63350',
      'Blessing Power Guide · Chennai',
    ].join('\n');
    const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(whatsappMessage)}`;

    const event = {
      type: 'ORDER_CREATED',
      orderId: orderNumber,
      status: 'Confirmed',
      userId: `wa_${cleanPhone}`,
      timestamp: Date.now(),
    };
    try {
      const { broadcastOrderChange, notifyOrderChanged } = await import('@/app/api/orders/stream/route');
      broadcastOrderChange(event);
      await notifyOrderChanged(event);
    } catch (_) {}
    try {
      const { notifyStockChanged } = await import('@/app/api/stock/stream/route');
      void notifyStockChanged(verifiedItems.map((i: any) => i.id));
    } catch (_) {}
    try {
      const { logOrderStateTransition } = await import('@/lib/orderStatus');
      logOrderStateTransition({
        orderNumber,
        fromStatus: null,
        toStatus: 'Confirmed',
        actor: 'admin',
        amount: totalAmount,
        details: { itemsCount: verifiedItems.length, paymentMethod: payMethod, channel: 'whatsapp_custom' },
      });
    } catch (_) {}

    return NextResponse.json({
      ok: true,
      success: true,
      orderNumber,
      orderId: id,
      invoiceNumber,
      totalAmount,
      trackingUrl,
      whatsappUrl,
      whatsappMessage,
    });
  } catch (err: any) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    console.error('Failed to create custom order:', err?.message || err);
    return NextResponse.json({ error: err?.message || 'Failed to create order' }, { status: 500 });
  } finally {
    releaseDbClient(client);
  }
}
