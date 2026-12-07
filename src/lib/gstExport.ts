/**
 * Official GSTR-1 GST Return CSV Export Helpers for Blessing Power Guide
 * Generates GST-portal & GST Offline Tool compliant CSVs:
 * 1. HSN Summary CSV (Table 12 — HSN 4901 Printed Books, 0% Exempt)
 * 2. B2CS Summary CSV (Table 7 — OE supplies aggregated by Place Of Supply & Rate)
 * 3. Detailed Sales Ledger CSV (Order-by-order CA audit trail)
 */

import {
  isRecordCancelled,
  isPaymentRefunded,
  isParcelDelivered,
  OrderStatusLike,
} from '@/lib/orderStatus';
import { isPuducherryPincode, normalizePincode } from '@/lib/pincode';

/** Pure client-safe GST invoice number formatter matching invoiceGenerator.ts */
function formatClientGstInvoiceNumber(orderId: string, createdAt?: string | Date, storedInvoiceNumber?: string | null): string {
  if (storedInvoiceNumber && storedInvoiceNumber.startsWith('BPG/')) {
    return storedInvoiceNumber;
  }
  const d = createdAt ? new Date(createdAt) : new Date();
  const safeD = isNaN(d.getTime()) ? new Date() : d;
  const month = safeD.getMonth();
  const year = safeD.getFullYear();
  const startYear = month >= 3 ? year : year - 1;
  const endYear = (startYear + 1) % 100;
  const fy = `${String(startYear).slice(-2)}-${String(endYear).padStart(2, '0')}`;
  const cleanId = String(orderId || '').replace(/^BPG-?/i, '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `BPG/${fy}/${cleanId || '00001'}`;
}

export interface GstOrderItem {
  title?: string;
  qty?: number;
  price?: number;
  subtotal?: number;
}

export interface GstOrderLike extends OrderStatusLike {
  id?: string;
  orderId?: string;
  invoiceNumber?: string | null;
  customerName?: string;
  customerPhone?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  totalAmount?: number;
  paymentMethod?: string;
  paymentStatus?: string;
  courierStatus?: string;
  orderStatus?: string;
  trackingNumber?: string | null;
  createdAt?: string;
  orderedAt?: string | null;
  isCancelled?: boolean;
  items?: GstOrderItem[];
}

export type GstEligibilityScope = 'paid_active' | 'delivered_only' | 'all_active';
export type GstUqcOption = 'BOU-BOOKS' | 'NOS-NUMBERS';

export interface GstHsnSummaryRow {
  hsn: string;
  description: string;
  uqc: GstUqcOption;
  totalQuantity: number;
  totalValue: number;
  taxableValue: number;
  integratedTaxAmount: number;
  centralTaxAmount: number;
  stateUtTaxAmount: number;
  cessAmount: number;
  rate: number;
}

export interface GstB2csSummaryRow {
  type: 'OE';
  placeOfSupply: string;
  rate: number;
  applicablePctOfTaxRate: string;
  taxableValue: number;
  cessAmount: string;
  ecommerceGstin: string;
  orderCount: number;
}

/** Complete Official GST State/UT Codes matching GST Portal Dropdowns */
const GST_STATES: Array<{ code: string; name: string; aliases: string[] }> = [
  { code: '33', name: 'Tamil Nadu', aliases: ['tamil nadu', 'tamilnadu', 'tn'] },
  { code: '34', name: 'Puducherry', aliases: ['puducherry', 'pondicherry', 'py', 'pondy', 'karaikal', 'mahe', 'yanam'] },
  { code: '32', name: 'Kerala', aliases: ['kerala', 'kl'] },
  { code: '29', name: 'Karnataka', aliases: ['karnataka', 'ka', 'bengaluru', 'bangalore'] },
  { code: '37', name: 'Andhra Pradesh', aliases: ['andhra pradesh', 'andhra', 'ap'] },
  { code: '36', name: 'Telangana', aliases: ['telangana', 'ts', 'tg', 'hyderabad'] },
  { code: '27', name: 'Maharashtra', aliases: ['maharashtra', 'mh', 'mumbai', 'pune'] },
  { code: '07', name: 'Delhi', aliases: ['delhi', 'new delhi', 'dl', 'ncr'] },
  { code: '24', name: 'Gujarat', aliases: ['gujarat', 'gj'] },
  { code: '08', name: 'Rajasthan', aliases: ['rajasthan', 'rj'] },
  { code: '09', name: 'Uttar Pradesh', aliases: ['uttar pradesh', 'up'] },
  { code: '19', name: 'West Bengal', aliases: ['west bengal', 'wb', 'kolkata'] },
  { code: '23', name: 'Madhya Pradesh', aliases: ['madhya pradesh', 'mp'] },
  { code: '21', name: 'Odisha', aliases: ['odisha', 'orissa', 'od'] },
  { code: '10', name: 'Bihar', aliases: ['bihar', 'br'] },
  { code: '03', name: 'Punjab', aliases: ['punjab', 'pb'] },
  { code: '06', name: 'Haryana', aliases: ['haryana', 'hr'] },
  { code: '18', name: 'Assam', aliases: ['assam', 'as'] },
  { code: '20', name: 'Jharkhand', aliases: ['jharkhand', 'jh'] },
  { code: '22', name: 'Chhattisgarh', aliases: ['chhattisgarh', 'cg'] },
  { code: '05', name: 'Uttarakhand', aliases: ['uttarakhand', 'uk', 'ua'] },
  { code: '02', name: 'Himachal Pradesh', aliases: ['himachal pradesh', 'hp'] },
  { code: '30', name: 'Goa', aliases: ['goa', 'ga'] },
  { code: '04', name: 'Chandigarh', aliases: ['chandigarh', 'ch'] },
  { code: '01', name: 'Jammu and Kashmir', aliases: ['jammu and kashmir', 'jammu & kashmir', 'jk'] },
  { code: '38', name: 'Ladakh', aliases: ['ladakh', 'la'] },
  { code: '35', name: 'Andaman and Nicobar Islands', aliases: ['andaman and nicobar', 'andaman', 'an'] },
  { code: '11', name: 'Sikkim', aliases: ['sikkim', 'sk'] },
  { code: '12', name: 'Arunachal Pradesh', aliases: ['arunachal pradesh', 'ar'] },
  { code: '13', name: 'Nagaland', aliases: ['nagaland', 'nl'] },
  { code: '14', name: 'Manipur', aliases: ['manipur', 'mn'] },
  { code: '15', name: 'Mizoram', aliases: ['mizoram', 'mz'] },
  { code: '16', name: 'Tripura', aliases: ['tripura', 'tr'] },
  { code: '17', name: 'Meghalaya', aliases: ['meghalaya', 'ml'] },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', aliases: ['dadra', 'daman', 'diu', 'dn', 'dd'] },
  { code: '31', name: 'Lakshadweep', aliases: ['lakshadweep', 'ld'] },
];

/**
 * Resolves GST Place Of Supply in exact portal format (e.g. "33-Tamil Nadu", "34-Puducherry").
 */
export function resolveGstPlaceOfSupply(
  state?: string | null,
  pincode?: string | null,
  city?: string | null
): string {
  const pin = normalizePincode(pincode || '');

  // Pincode check first for Puducherry UT enclaves (often mislabeled Tamil Nadu in forms)
  if (pin && isPuducherryPincode(pin)) {
    return '34-Puducherry';
  }

  const stateNorm = String(state || '')
    .toLowerCase()
    .replace(/[^a-z\s&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cityNorm = String(city || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .trim();

  // Check if city/state explicitly names Puducherry
  if (cityNorm.includes('pondicherry') || cityNorm.includes('puducherry') || cityNorm.includes('karaikal')) {
    return '34-Puducherry';
  }

  // If state explicitly matches a non-default state (not just fallback 'Tamil Nadu'), match it
  if (stateNorm && stateNorm !== 'tamil nadu' && stateNorm !== 'tamilnadu' && stateNorm !== 'tn') {
    for (const s of GST_STATES) {
      if (s.aliases.some((alias) => stateNorm === alias || stateNorm.includes(alias))) {
        return `${s.code}-${s.name}`;
      }
    }
  }

  // Infer from 2-digit India Post pincode prefix if available
  if (pin.length === 6) {
    const p2 = parseInt(pin.slice(0, 2), 10);
    if (p2 >= 60 && p2 <= 66) return '33-Tamil Nadu';
    if (p2 >= 67 && p2 <= 69) return '32-Kerala';
    if (p2 >= 56 && p2 <= 59) return '29-Karnataka';
    if (p2 === 50) return '36-Telangana';
    if (p2 >= 51 && p2 <= 53) return '37-Andhra Pradesh';
    if (p2 >= 40 && p2 <= 44) return '27-Maharashtra';
    if (p2 === 11) return '07-Delhi';
    if (p2 >= 36 && p2 <= 39) return '24-Gujarat';
    if (p2 >= 30 && p2 <= 34) return '08-Rajasthan';
    if (p2 >= 20 && p2 <= 28) return '09-Uttar Pradesh';
    if (p2 >= 70 && p2 <= 74) return '19-West Bengal';
  }

  // Check remaining explicit state match (including Tamil Nadu)
  if (stateNorm) {
    for (const s of GST_STATES) {
      if (s.aliases.some((alias) => stateNorm === alias || stateNorm.includes(alias))) {
        return `${s.code}-${s.name}`;
      }
    }
  }

  return '33-Tamil Nadu';
}

/**
 * Returns IST calendar month string "YYYY-MM" for an order.
 */
export function getOrderIstMonth(order: GstOrderLike): string | null {
  if (order.orderedAt) {
    const d = new Date(order.orderedAt);
    if (!isNaN(d.getTime())) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
      }).format(d);
    }
  }

  // Fallback parse from formatted createdAt if orderedAt missing
  if (order.createdAt) {
    const m = String(order.createdAt).match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
    if (m) {
      const months: Record<string, string> = {
        jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
        jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
      };
      const mm = months[m[2].toLowerCase()];
      if (mm) return `${m[3]}-${mm}`;
    }
    const d = new Date(order.createdAt);
    if (!isNaN(d.getTime())) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
      }).format(d);
    }
  }
  return null;
}

/**
 * Formats YYYY-MM month key into readable label e.g. "Nov 2026".
 */
export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const date = new Date(Date.UTC(y, m - 1, 15));
  return new Intl.DateTimeFormat('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Collects distinct IST months sorted newest-first from orders list.
 */
export function getAvailableGstMonths(orders: GstOrderLike[]): string[] {
  const set = new Set<string>();
  for (const o of orders) {
    const m = getOrderIstMonth(o);
    if (m) set.add(m);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

function isOrderPaidOrConfirmed(o: GstOrderLike): boolean {
  const p = String(o.paymentStatus || '').toLowerCase();
  const s = String(o.courierStatus || o.orderStatus || '').toLowerCase();
  if (p.includes('fail') || p.includes('refund')) return false;
  if (
    p.includes('confirm') ||
    p.includes('paid') ||
    p.includes('captur') ||
    p.includes('settl') ||
    p.includes('success')
  ) {
    return true;
  }
  // If shipping has already started/delivered (e.g. legacy paid WhatsApp order), count it
  if (
    s.includes('packed') ||
    s.includes('ship') ||
    s.includes('transit') ||
    s.includes('deliver') ||
    s.includes('dispatch')
  ) {
    return true;
  }
  return false;
}

/**
 * Filters orders according to GST filing rules, month filter, and eligibility scope.
 */
export function filterGstEligibleOrders(
  orders: GstOrderLike[],
  monthFilter: string = 'ALL',
  scope: GstEligibilityScope = 'paid_active'
): GstOrderLike[] {
  if (!Array.isArray(orders)) return [];

  return orders.filter((o) => {
    if (isRecordCancelled(o)) return false;
    if (isPaymentRefunded(o.paymentStatus)) return false;

    if (monthFilter && monthFilter !== 'ALL') {
      const m = getOrderIstMonth(o);
      if (m !== monthFilter) return false;
    }

    if (scope === 'delivered_only') {
      return isParcelDelivered(o.courierStatus || o.orderStatus);
    }
    if (scope === 'paid_active') {
      return isOrderPaidOrConfirmed(o);
    }

    return true;
  });
}

function roundMoney(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Formats numeric amount cleanly: integers stay integers (e.g. 65000), decimals preserve 2 places (e.g. 65000.50).
 */
function formatCsvNumber(n: number): string {
  const r = roundMoney(n);
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(2);
}

/**
 * Escapes a CSV cell strictly when needed (preserving unquoted clean values for GST offline portal compatibility).
 */
function csvCell(val: string | number): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Computes HSN Table 12 Summary (HSN 4901 - Printed Books, 0% Exempt).
 */
export function computeGstHsnSummary(
  eligibleOrders: GstOrderLike[],
  uqc: GstUqcOption = 'BOU-BOOKS'
): GstHsnSummaryRow {
  let totalQuantity = 0;
  let totalValue = 0;

  for (const o of eligibleOrders) {
    totalValue += Number(o.totalAmount || 0);
    if (Array.isArray(o.items) && o.items.length > 0) {
      const orderQty = o.items.reduce((sum, it) => sum + Math.max(1, Number(it.qty || 1)), 0);
      totalQuantity += orderQty;
    } else {
      totalQuantity += 1;
    }
  }

  const cleanTotal = roundMoney(totalValue);

  return {
    hsn: '4901',
    description: 'Printed Books',
    uqc,
    totalQuantity,
    totalValue: cleanTotal,
    taxableValue: cleanTotal,
    integratedTaxAmount: 0,
    centralTaxAmount: 0,
    stateUtTaxAmount: 0,
    cessAmount: 0,
    rate: 0,
  };
}

/**
 * Generates exact GSTR-1 Table 12 HSN Summary CSV string:
 * HSN,Description,UQC,Total Quantity,Total Value,Taxable Value,Integrated Tax Amount,Central Tax Amount,State/UT Tax Amount,Cess Amount,Rate
 */
export function generateGstr1HsnCsv(
  eligibleOrders: GstOrderLike[],
  uqc: GstUqcOption = 'BOU-BOOKS'
): { csv: string; summary: GstHsnSummaryRow } {
  const summary = computeGstHsnSummary(eligibleOrders, uqc);

  const headers = [
    'HSN',
    'Description',
    'UQC',
    'Total Quantity',
    'Total Value',
    'Taxable Value',
    'Integrated Tax Amount',
    'Central Tax Amount',
    'State/UT Tax Amount',
    'Cess Amount',
    'Rate',
  ];

  const row = [
    summary.hsn,
    summary.description,
    summary.uqc,
    summary.totalQuantity,
    formatCsvNumber(summary.totalValue),
    formatCsvNumber(summary.taxableValue),
    0,
    0,
    0,
    0,
    0,
  ];

  const csv = [
    headers.join(','),
    row.map(csvCell).join(','),
  ].join('\r\n');

  return { csv, summary };
}

/**
 * Computes B2CS Table 7 State-wise Summary rows (Type: OE, Rate: 0).
 */
export function computeGstB2csSummary(eligibleOrders: GstOrderLike[]): GstB2csSummaryRow[] {
  const byState = new Map<string, { total: number; count: number }>();

  for (const o of eligibleOrders) {
    const pos = resolveGstPlaceOfSupply(o.state, o.pincode, o.city || o.district);
    const prev = byState.get(pos) || { total: 0, count: 0 };
    prev.total += Number(o.totalAmount || 0);
    prev.count += 1;
    byState.set(pos, prev);
  }

  const rows: GstB2csSummaryRow[] = Array.from(byState.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([placeOfSupply, stats]) => ({
      type: 'OE',
      placeOfSupply,
      rate: 0,
      applicablePctOfTaxRate: '',
      taxableValue: roundMoney(stats.total),
      cessAmount: '',
      ecommerceGstin: '',
      orderCount: stats.count,
    }));

  return rows;
}

/**
 * Generates exact GSTR-1 Table 7 B2CS Summary CSV string:
 * Type,Place Of Supply,Rate,Applicable % of Tax Rate,Taxable Value,Cess Amount,E-Commerce GSTIN
 */
export function generateGstr1B2csCsv(
  eligibleOrders: GstOrderLike[]
): { csv: string; rows: GstB2csSummaryRow[] } {
  const rows = computeGstB2csSummary(eligibleOrders);

  const headers = [
    'Type',
    'Place Of Supply',
    'Rate',
    'Applicable % of Tax Rate',
    'Taxable Value',
    'Cess Amount',
    'E-Commerce GSTIN',
  ];

  const dataLines = rows.map((r) =>
    [
      r.type,
      r.placeOfSupply,
      r.rate,
      '', // Column D (Applicable % of Tax Rate): Leave Blank
      formatCsvNumber(r.taxableValue),
      '', // Column F (Cess Amount): Leave Blank
      '', // Column G (E-Commerce GSTIN): Leave Blank
    ]
      .map(csvCell)
      .join(',')
  );

  const csv = [headers.join(','), ...dataLines].join('\r\n');
  return { csv, rows };
}

/**
 * Generates enhanced Detailed Sales Audit Ledger CSV for CA verification.
 */
export function generateDetailedGstLedgerCsv(eligibleOrders: GstOrderLike[]): string {
  const headers = [
    'Invoice Number',
    'Order ID',
    'Date & Time (IST)',
    'Customer Name',
    'Phone',
    'City',
    'Place Of Supply (State Code)',
    'Pincode',
    'HSN Code',
    'Books Qty',
    'Tax Rate (%)',
    'Taxable Value (INR)',
    'Total Value (INR)',
    'Payment Method',
    'Payment Status',
    'Courier Status',
    'ST Courier AWB',
  ];

  const rows = eligibleOrders.map((o) => {
    const pos = resolveGstPlaceOfSupply(o.state, o.pincode, o.city || o.district);
    const invNo = formatClientGstInvoiceNumber(o.orderId || o.id || '', o.createdAt, o.invoiceNumber);
    const qty =
      Array.isArray(o.items) && o.items.length > 0
        ? o.items.reduce((sum, it) => sum + Math.max(1, Number(it.qty || 1)), 0)
        : 1;
    const totalAmt = roundMoney(Number(o.totalAmount || 0));

    return [
      invNo,
      o.orderId || o.id || '',
      o.createdAt || '',
      o.customerName || 'Customer',
      o.customerPhone || '',
      o.city || '',
      pos,
      o.pincode || '',
      '4901',
      qty,
      0,
      formatCsvNumber(totalAmt),
      formatCsvNumber(totalAmt),
      o.paymentMethod || '',
      o.paymentStatus || '',
      o.courierStatus || o.orderStatus || '',
      o.trackingNumber || '',
    ]
      .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}

/**
 * Triggers clean browser CSV download.
 */
export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
