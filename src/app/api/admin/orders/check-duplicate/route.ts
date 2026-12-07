import { NextResponse } from 'next/server';
import { queryDb } from '@/lib/db';
import { verifyAdminRequest, forbiddenResponse } from '@/lib/serverSecurity';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await verifyAdminRequest(request);
  if (!auth.isAdmin) {
    return forbiddenResponse(auth.error || 'Admin privileges required');
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawPhone = searchParams.get('phone') || '';
    const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
    const rawName = (searchParams.get('name') || '').trim();

    if (!cleanPhone && (!rawName || rawName.length < 3)) {
      return NextResponse.json({
        hasDuplicate: false,
        recentOrders: [],
      });
    }

    let query = '';
    let params: any[] = [];

    if (cleanPhone && cleanPhone.length === 10) {
      query = `
        SELECT o.id, o.order_number, o.total_amount, o.order_status, o.awb_number, 
               o.courier_name, o.ordered_at, o.shipping_address,
               COALESCE(
                 (SELECT json_agg(json_build_object('title', oi.book_title, 'qty', oi.quantity, 'medium', oi.medium))
                  FROM order_items oi WHERE oi.order_id = o.id),
                 '[]'::json
               ) as items
        FROM orders o
        WHERE (
          o.shipping_address::text ILIKE '%' || $1 || '%'
        )
        AND (COALESCE(o.order_status, '') NOT ILIKE '%cancel%' AND COALESCE(o.order_status, '') NOT ILIKE '%refund%')
        AND o.ordered_at >= NOW() - INTERVAL '30 days'
        ORDER BY o.ordered_at DESC
        LIMIT 5
      `;
      params = [cleanPhone];
    } else if (rawName && rawName.length >= 3) {
      query = `
        SELECT o.id, o.order_number, o.total_amount, o.order_status, o.awb_number, 
               o.courier_name, o.ordered_at, o.shipping_address,
               COALESCE(
                 (SELECT json_agg(json_build_object('title', oi.book_title, 'qty', oi.quantity, 'medium', oi.medium))
                  FROM order_items oi WHERE oi.order_id = o.id),
                 '[]'::json
               ) as items
        FROM orders o
        WHERE (
          o.shipping_address::text ILIKE '%' || $1 || '%'
        )
        AND (COALESCE(o.order_status, '') NOT ILIKE '%cancel%' AND COALESCE(o.order_status, '') NOT ILIKE '%refund%')
        AND o.ordered_at >= NOW() - INTERVAL '14 days'
        ORDER BY o.ordered_at DESC
        LIMIT 5
      `;
      params = [rawName];
    }

    const res = await queryDb(query, params);
    const rows = res.rows || [];

    const recentOrders = rows.map((r: any) => {
      let addr: any = {};
      if (r.shipping_address) {
        if (typeof r.shipping_address === 'object') {
          addr = r.shipping_address;
        } else {
          try {
            addr = JSON.parse(r.shipping_address);
          } catch {
            addr = { address: r.shipping_address };
          }
        }
      }

      const itemsList = Array.isArray(r.items) ? r.items : [];
      const itemsSummary = itemsList
        .map((it: any) => `${it.qty || 1}x ${it.title || 'Guide'}`)
        .join(', ') || '10th Std Guides';

      return {
        id: r.id,
        orderNumber: r.order_number || r.id,
        customerName: addr.name || addr.studentName || addr.customerName || 'Student',
        customerPhone: addr.phone || addr.mobile || '',
        customerAltPhone: addr.alternatePhone || addr.alternate_phone || '',
        city: addr.townCity || addr.city || addr.town || '',
        district: addr.district || '',
        pincode: addr.pincode || '',
        totalAmount: Number(r.total_amount) || 0,
        orderStatus: r.order_status || 'Confirmed',
        awbNumber: r.awb_number || '',
        courierName: r.courier_name || 'ST Courier',
        createdAt: r.ordered_at,
        orderedAt: r.ordered_at,
        itemsSummary,
      };
    });

    return NextResponse.json({
      success: true,
      hasDuplicate: recentOrders.length > 0,
      recentOrders,
    });
  } catch (err: any) {
    console.error('Error in /api/admin/orders/check-duplicate:', err);
    return NextResponse.json(
      { success: false, hasDuplicate: false, recentOrders: [], error: err?.message || 'Check failed' },
      { status: 500 }
    );
  }
}
