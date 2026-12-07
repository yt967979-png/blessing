'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  CheckSquare,
  Square,
  Package,
  PackageOpen,
  Truck,
  Printer,
  X,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  User,
  Phone,
  MapPin,
  Calendar,
  IndianRupee,
  FileText,
  AlertTriangle,
  RotateCcw,
  Clock,
  Plus,
  MessageCircle,
  ScanLine,
  Pencil,
  Trash2,
} from 'lucide-react';
import OrderStatusStamp from './OrderStatusStamp';
import { openShippingLabelPrint } from '@/lib/shippingLabel';
import { CreateCustomOrderModal } from './CreateCustomOrderModal';
import { EditOrderAddressModal } from './EditOrderAddressModal';
import { PackingPickListModal } from './PackingPickListModal';
import { CustomerPhoneLookupModal } from './CustomerPhoneLookupModal';
import { QuickDispatchScanner } from './QuickDispatchScanner';
import type { Product } from '@/context/StoreContext';
import {
  adminFulfillmentBucket,
  fulfillmentStatus,
  isRecordCancelled,
  isParcelDelivered,
  isDispatchedOrShipped,
  isOrderDispatched,
} from '@/lib/orderStatus';
import { formatIndianDateTime } from '@/lib/indianTime';

interface OrderItem {
  title: string;
  qty: number;
  price?: number;
  subtotal?: number;
  medium?: string;
}

interface Order {
  orderId: string;
  id: string;
  customerName: string;
  customerPhone: string;
  customerAltPhone?: string;
  address: string;
  city: string;
  district?: string;
  pincode: string;
  state?: string;
  totalAmount: number;
  paymentMethod: string;
  paymentStatus: string;
  courierStatus: string;
  trackingNumber: string;
  shipmentId: string;
  isOfficialAwb: boolean;
  trackingUrl: string;
  courierName: string;
  items: OrderItem[];
  createdAt: string;
  orderedAt?: string;
  isCancelled?: boolean;
  orderStatus?: string;
  orderSource?: string;
}

/** Formats or returns the customer order placement date and time in IST */
function displayOrderDate(order: { createdAt?: string | null; orderedAt?: string | null }): string {
  if (order.orderedAt) {
    const formatted = formatIndianDateTime(order.orderedAt);
    if (formatted && formatted !== '—') return formatted;
  }
  const raw = String(order.createdAt || '').trim();
  if (!raw) return '—';
  if (raw.includes('IST') || raw.includes(',') || /[A-Za-z]{3}/.test(raw)) {
    return raw;
  }
  const formatted = formatIndianDateTime(raw);
  return formatted && formatted !== '—' ? formatted : raw;
}

/** Formats Date as YYYY-MM-DD in Asia/Kolkata timezone */
function formatIstDateKey(date: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

/** Extracts YYYY-MM-DD in IST from an order for strict date-range comparison */
function getOrderDateKey(order: { createdAt?: string | null; orderedAt?: string | null }): string {
  if (order.orderedAt) {
    const t = new Date(order.orderedAt).getTime();
    if (!isNaN(t) && t > 0) {
      return formatIstDateKey(new Date(t));
    }
  }

  const raw = String(order.createdAt || '').trim();
  if (!raw) return '';

  const t = new Date(raw).getTime();
  if (!isNaN(t) && t > 0) {
    return formatIstDateKey(new Date(t));
  }

  const months: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
  };
  const match = raw.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (match) {
    const day = match[1].padStart(2, '0');
    const month = months[match[2].toLowerCase()] || '01';
    const year = match[3];
    return `${year}-${month}-${day}`;
  }

  return '';
}

interface OrdersSectionProps {
  orders: Order[];
  ordersLoading: boolean;
  products?: Product[];
  onUpdateStatus: (orderId: string, newStatus: string) => Promise<void>;
  onAssignAwb: (orderId: string, awb: string) => Promise<boolean | void>;
  onClearAwb?: (orderId: string) => Promise<boolean | void>;
  onCancelOrder?: (orderId: string, reason?: string) => Promise<boolean | void>;
  onRefreshOrders?: (opts?: { force?: boolean }) => void;
  onOrderUpdated?: (order: Order) => void;
  onShowToast: (msg: string) => void;
}

import { buildWhatsAppAwbShareUrl, buildWhatsAppOrderSummaryUrl } from '@/lib/whatsappTracking';
export { buildWhatsAppAwbShareUrl };

const fmt = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

/**
 * Builds prefilled WhatsApp order summary or AWB tracking link
 */
export function getWhatsAppShareUrl(order: Order): string {
  const currentFulfillment = fulfillmentStatus(order) || order.courierStatus || 'Processing';
  return buildWhatsAppOrderSummaryUrl({
    orderNumber: order.orderId || order.id,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    trackingNumber: order.trackingNumber,
    items: order.items,
    address: order.address,
    city: order.city,
    pincode: order.pincode,
    state: order.state,
    totalAmount: order.totalAmount,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    status: currentFulfillment,
  });
}

export const OrdersSection: React.FC<OrdersSectionProps> = ({
  orders,
  ordersLoading,
  products = [],
  onUpdateStatus,
  onAssignAwb,
  onClearAwb,
  onCancelOrder,
  onRefreshOrders,
  onOrderUpdated,
  onShowToast,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState<'all' | 'razorpay' | 'whatsapp'>('all');
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [dateFilterPreset, setDateFilterPreset] = useState<'all' | 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'custom'>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number | 'all'>(50);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeDrawerOrder, setActiveDrawerOrder] = useState<Order | null>(null);
  const [batchActionLoading, setBatchActionLoading] = useState(false);
  const [awbInputs, setAwbInputs] = useState<Record<string, string>>({});
  const [awbSaving, setAwbSaving] = useState<Record<string, boolean>>({});
  const [showCustomOrderModal, setShowCustomOrderModal] = useState(false);
  const [showPickListModal, setShowPickListModal] = useState(false);
  const [showCustomerLookupModal, setShowCustomerLookupModal] = useState(false);
  const [customerLookupQuery, setCustomerLookupQuery] = useState('');
  const [showScannerModal, setShowScannerModal] = useState(false);
  const [orderToEdit, setOrderToEdit] = useState<Order | null>(null);

  // ── AWB Editing & Correction State ──────────────────────────────────────────
  const [editingAwbOrderId, setEditingAwbOrderId] = useState<string | null>(null);
  const [editingAwbValue, setEditingAwbValue] = useState('');
  const [drawerEditingAwb, setDrawerEditingAwb] = useState(false);
  const [drawerAwbInput, setDrawerAwbInput] = useState('');
  const [orderToEditAwb, setOrderToEditAwb] = useState<Order | null>(null);
  const [modalAwbInput, setModalAwbInput] = useState('');
  const [modalOpenWhatsApp, setModalOpenWhatsApp] = useState(true);

  const handleOrderAddressUpdated = (updatedOrder: Order) => {
    if (
      activeDrawerOrder &&
      (activeDrawerOrder.id === updatedOrder.id ||
        activeDrawerOrder.orderId === updatedOrder.orderId ||
        (updatedOrder.orderId && activeDrawerOrder.id === updatedOrder.orderId) ||
        (updatedOrder.id && activeDrawerOrder.orderId === updatedOrder.id))
    ) {
      setActiveDrawerOrder(updatedOrder);
    }
    if (onOrderUpdated) {
      onOrderUpdated(updatedOrder);
    }
    if (onRefreshOrders) {
      onRefreshOrders({ force: true });
    }
  };

  // ── Modal state for Pre-AWB Cancel & Refund ──────────────────────────────────
  const [orderToCancel, setOrderToCancel] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);

  const handleConfirmCancel = async () => {
    if (!orderToCancel) return;
    const targetOrder = orderToCancel;
    setCancelLoading(true);
    try {
      if (onCancelOrder) {
        await onCancelOrder(targetOrder.orderId, cancelReason || 'Cancelled prior to ST Courier dispatch');
      } else {
        const res = await fetch('/api/orders/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: targetOrder.orderId,
            reason: cancelReason || 'Cancelled prior to ST Courier dispatch',
          }),
        });
        const data = await res.json();
        if (res.ok) {
          onShowToast(`🛑 Order #${targetOrder.orderId} cancelled & 100% refund issued`);
          onRefreshOrders?.();
        } else {
          onShowToast(`❌ ${data.error || 'Failed to cancel order'}`);
        }
      }
      setOrderToCancel(null);
      setCancelReason('');
      if (activeDrawerOrder?.id === targetOrder.id) {
        setActiveDrawerOrder(null);
      }
    } catch {
      onShowToast('❌ Network error cancelling order');
    } finally {
      setCancelLoading(false);
    }
  };

  // ── Status counts for filter pills ──────────────────────────────────────────
  const counts = useMemo(() => {
    const res = { all: orders.length, pending: 0, packed: 0, dispatched: 0, delivered: 0, cancelled: 0 };
    orders.forEach((o) => {
      const bucket = adminFulfillmentBucket(o);
      if (bucket === 'cancelled') res.cancelled++;
      else if (bucket === 'delivered') res.delivered++;
      else if (bucket === 'dispatched') res.dispatched++;
      else if (bucket === 'packed') res.packed++;
      else res.pending++;
    });
    return res;
  }, [orders]);

  // ── Channel Breakdown Stats (Razorpay vs WhatsApp vs Cancelled) ───────────
  const channelStats = useMemo(() => {
    let razorpayCount = 0;
    let razorpayTotal = 0;
    let whatsappCount = 0;
    let whatsappTotal = 0;
    let cancelledCount = 0;
    let cancelledTotal = 0;

    orders.forEach((o) => {
      const isCancelled = isRecordCancelled(o);
      const isWa = o.orderSource === 'whatsapp' || String(o.orderId || '').includes('BPG-WA-');
      if (isCancelled) {
        cancelledCount++;
        cancelledTotal += Number(o.totalAmount || 0);
      } else if (isWa) {
        whatsappCount++;
        whatsappTotal += Number(o.totalAmount || 0);
      } else {
        razorpayCount++;
        razorpayTotal += Number(o.totalAmount || 0);
      }
    });

    return {
      razorpayCount,
      razorpayTotal,
      whatsappCount,
      whatsappTotal,
      cancelledCount,
      cancelledTotal,
    };
  }, [orders]);

  // ── Date Preset and Boundaries (Asia/Kolkata IST) ──────────────────────────
  const { targetStartDate, targetEndDate } = useMemo(() => {
    const now = new Date();
    const todayKey = formatIstDateKey(now);

    if (dateFilterPreset === 'today') {
      return { targetStartDate: todayKey, targetEndDate: todayKey };
    }
    if (dateFilterPreset === 'yesterday') {
      const yKey = formatIstDateKey(new Date(now.getTime() - 24 * 3600 * 1000));
      return { targetStartDate: yKey, targetEndDate: yKey };
    }
    if (dateFilterPreset === 'last7') {
      const l7Key = formatIstDateKey(new Date(now.getTime() - 6 * 24 * 3600 * 1000));
      return { targetStartDate: l7Key, targetEndDate: todayKey };
    }
    if (dateFilterPreset === 'thisMonth') {
      const mKey = `${todayKey.slice(0, 8)}01`;
      return { targetStartDate: mKey, targetEndDate: todayKey };
    }
    if (dateFilterPreset === 'custom') {
      return {
        targetStartDate: customStartDate || null,
        targetEndDate: customEndDate || null,
      };
    }
    return { targetStartDate: null, targetEndDate: null };
  }, [dateFilterPreset, customStartDate, customEndDate]);

  // ── Order counts per date preset ───────────────────────────────────────────
  const dateCounts = useMemo(() => {
    const now = new Date();
    const todayKey = formatIstDateKey(now);
    const yKey = formatIstDateKey(new Date(now.getTime() - 24 * 3600 * 1000));
    const l7Key = formatIstDateKey(new Date(now.getTime() - 6 * 24 * 3600 * 1000));
    const mKey = `${todayKey.slice(0, 8)}01`;

    let today = 0;
    let yesterday = 0;
    let last7 = 0;
    let thisMonth = 0;

    orders.forEach((o) => {
      const k = getOrderDateKey(o);
      if (!k) return;
      if (k === todayKey) today++;
      if (k === yKey) yesterday++;
      if (k >= l7Key && k <= todayKey) last7++;
      if (k >= mKey && k <= todayKey) thisMonth++;
    });

    return { today, yesterday, last7, thisMonth };
  }, [orders]);

  // ── Duplicate Phone Groups (Active orders sharing customer phone) ───────────
  const duplicatePhoneGroups = useMemo(() => {
    const groups = new Map<string, Order[]>();
    for (const o of orders) {
      if (isRecordCancelled(o)) continue;
      const p = String(o.customerPhone || '').replace(/\D/g, '').slice(-10);
      if (p.length === 10) {
        const list = groups.get(p) || [];
        list.push(o);
        groups.set(p, list);
      }
    }
    const dups = new Map<string, Order[]>();
    for (const [phone, list] of groups.entries()) {
      if (list.length > 1) {
        dups.set(phone, list);
      }
    }
    return dups;
  }, [orders]);

  // ── Filtered orders ─────────────────────────────────────────────────────────
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const q = search.trim().toLowerCase();
      const bucket = adminFulfillmentBucket(o);
      const isWa = o.orderSource === 'whatsapp' || String(o.orderId || '').includes('BPG-WA-');

      // Duplicate phone filter
      if (onlyDuplicates) {
        const p = String(o.customerPhone || '').replace(/\D/g, '').slice(-10);
        if (!duplicatePhoneGroups.has(p)) return false;
      }

      // Channel filter
      if (channelFilter === 'razorpay' && isWa) return false;
      if (channelFilter === 'whatsapp' && !isWa) return false;

      // Date Range filter
      if (targetStartDate || targetEndDate) {
        const k = getOrderDateKey(o);
        if (!k) return false;
        if (targetStartDate && k < targetStartDate) return false;
        if (targetEndDate && k > targetEndDate) return false;
      }

      // Search match: Order #, Name, Phone, City, District, PIN code, State, Address, AWB, Date
      const cleanDigits = q.replace(/\D/g, '');
      const matchPincode = cleanDigits.length >= 3 && String(o.pincode || '').includes(cleanDigits);
      const matchDate =
        q.length >= 3 &&
        (displayOrderDate(o).toLowerCase().includes(q) || getOrderDateKey(o).includes(q));

      const matchSearch =
        !q ||
        o.orderId.toLowerCase().includes(q) ||
        o.id.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.includes(q) ||
        String(o.customerAltPhone || '').includes(q) ||
        o.city.toLowerCase().includes(q) ||
        String(o.district || '').toLowerCase().includes(q) ||
        String(o.pincode || '').toLowerCase().includes(q) ||
        matchPincode ||
        String(o.state || '').toLowerCase().includes(q) ||
        String(o.address || '').toLowerCase().includes(q) ||
        o.trackingNumber?.toLowerCase().includes(q) ||
        matchDate;

      const matchStatus = statusFilter === 'all' || bucket === statusFilter;

      return matchSearch && matchStatus;
    });
  }, [orders, search, statusFilter, channelFilter, targetStartDate, targetEndDate, onlyDuplicates, duplicatePhoneGroups]);

  // Reset page when filter or search changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, channelFilter, dateFilterPreset, customStartDate, customEndDate, pageSize, onlyDuplicates]);

  const totalPages = useMemo(() => {
    if (pageSize === 'all') return 1;
    return Math.max(1, Math.ceil(filteredOrders.length / (typeof pageSize === 'number' ? pageSize : 50)));
  }, [filteredOrders.length, pageSize]);

  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedOrders = useMemo(() => {
    if (pageSize === 'all') return filteredOrders;
    const start = (safeCurrentPage - 1) * pageSize;
    return filteredOrders.slice(start, start + pageSize);
  }, [filteredOrders, safeCurrentPage, pageSize]);

  const startItem = filteredOrders.length === 0 ? 0 : (safeCurrentPage - 1) * (pageSize === 'all' ? filteredOrders.length : pageSize) + 1;
  const endItem = pageSize === 'all' ? filteredOrders.length : Math.min(safeCurrentPage * (typeof pageSize === 'number' ? pageSize : filteredOrders.length), filteredOrders.length);

  const getPageNumbers = () => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | '...')[] = [1];
    const left = Math.max(2, safeCurrentPage - 1);
    const right = Math.min(totalPages - 1, safeCurrentPage + 1);

    if (left > 2) pages.push('...');
    for (let i = left; i <= right; i++) {
      pages.push(i);
    }
    if (right < totalPages - 1) pages.push('...');
    pages.push(totalPages);
    return pages;
  };

  // ── Multi-select helpers ───────────────────────────────────────────────────
  const allPageSelected =
    paginatedOrders.length > 0 &&
    paginatedOrders.every((o) => selectedIds.has(o.id));

  const toggleSelectAll = () => {
    if (allPageSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        paginatedOrders.forEach((o) => next.delete(o.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        paginatedOrders.forEach((o) => next.add(o.id));
        return next;
      });
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ── Batch Actions ──────────────────────────────────────────────────────────
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const handleBatchMarkPacked = async () => {
    const selectedOrders = orders.filter((o) => selectedIds.has(o.id) && !isRecordCancelled(o));
    const eligible = selectedOrders.filter((o) => !isDispatchedOrShipped(o));
    if (eligible.length === 0) {
      onShowToast('Dispatched or cancelled orders cannot be marked as Packed.');
      return;
    }
    setBatchActionLoading(true);
    let successCount = 0;
    try {
      for (const o of eligible) {
        await onUpdateStatus(o.id, 'Packed');
        successCount++;
      }
      onShowToast(`✅ Marked ${successCount} order(s) as Packed`);
      setSelectedIds(new Set());
    } catch {
      onShowToast('❌ Batch pack encountered an issue');
    } finally {
      setBatchActionLoading(false);
    }
  };

  const handleBatchMarkUnpacked = async () => {
    const selectedOrders = orders.filter((o) => selectedIds.has(o.id) && !isRecordCancelled(o));
    const eligible = selectedOrders.filter((o) => !isDispatchedOrShipped(o));
    if (eligible.length === 0) {
      onShowToast('Dispatched orders cannot be unpacked.');
      return;
    }
    setBatchActionLoading(true);
    let successCount = 0;
    try {
      for (const o of eligible) {
        await onUpdateStatus(o.id, 'Confirmed');
        successCount++;
      }
      onShowToast(`📦 Unpacked ${successCount} order(s) — returned to Unpacked queue`);
      setSelectedIds(new Set());
    } catch {
      onShowToast('❌ Batch unpack encountered an issue');
    } finally {
      setBatchActionLoading(false);
    }
  };

  const handleSelectAllUnpacked = () => {
    const unpacked = filteredOrders.filter(
      (o) => adminFulfillmentBucket(o) === 'pending' && !isRecordCancelled(o) && !isDispatchedOrShipped(o)
    );
    if (unpacked.length === 0) {
      onShowToast('No unpacked orders found in this view.');
      return;
    }
    setSelectedIds(new Set(unpacked.map((o) => o.id)));
    onShowToast(`Selected ${unpacked.length} unpacked order(s) for batch printing.`);
  };

  const handleSelectAllPacked = () => {
    const packed = filteredOrders.filter(
      (o) => adminFulfillmentBucket(o) === 'packed' && !isRecordCancelled(o) && !isDispatchedOrShipped(o)
    );
    if (packed.length === 0) {
      onShowToast('No un-dispatched packed orders found in this view.');
      return;
    }
    setSelectedIds(new Set(packed.map((o) => o.id)));
    onShowToast(`Selected ${packed.length} packed order(s).`);
  };

  const handleUnpackSingleOrder = async (order: Order) => {
    if (isDispatchedOrShipped(order)) {
      onShowToast(`❌ Order #${order.orderId} is dispatched with ST Courier and cannot be unpacked.`);
      return;
    }
    if (actionLoadingId) return;
    setActionLoadingId(order.id);
    try {
      await onUpdateStatus(order.id, 'Confirmed');
      onShowToast(`📦 Order #${order.orderId} unpacked (moved to Unpacked queue)`);
      if (activeDrawerOrder?.id === order.id) {
        setActiveDrawerOrder((prev) => (prev ? { ...prev, orderStatus: 'Confirmed', status: 'Confirmed' } : null));
      }
    } catch {
      onShowToast('❌ Failed to unpack order');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handlePackSingleOrder = async (order: Order) => {
    if (isDispatchedOrShipped(order)) {
      onShowToast(`❌ Order #${order.orderId} is already dispatched and cannot be changed back to Packed.`);
      return;
    }
    if (actionLoadingId) return;
    setActionLoadingId(order.id);
    try {
      await onUpdateStatus(order.id, 'Packed');
      onShowToast(`✅ Order #${order.orderId} marked as Packed`);
      if (activeDrawerOrder?.id === order.id) {
        setActiveDrawerOrder((prev) => (prev ? { ...prev, orderStatus: 'Packed', status: 'Packed' } : null));
      }
    } catch {
      onShowToast('❌ Failed to pack order');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleBatchPrintSlips = (size: 'thermal4x6' | 'a4' = 'thermal4x6') => {
    const selectedOrders = orders.filter((o) => selectedIds.has(o.id) && !isRecordCancelled(o));
    if (selectedOrders.length === 0) {
      onShowToast('Please select at least one active order to print labels.');
      return;
    }
    openShippingLabelPrint(selectedOrders, size);
    onShowToast(`🖨️ Opening print window for ${selectedOrders.length} shipping label(s)...`);
  };

  const handleInlineSaveAwb = async (orderId: string) => {
    const docket = (awbInputs[orderId] || '').trim().toUpperCase();
    if (!docket) {
      onShowToast('Please enter an ST Courier docket number');
      return;
    }
    setAwbSaving((prev) => ({ ...prev, [orderId]: true }));
    try {
      await onAssignAwb(orderId, docket);
      setAwbInputs((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });

      // Directly open prefilled WhatsApp message with ST Courier & site tracking links
      const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
      if (targetOrder) {
        const waUrl = buildWhatsAppAwbShareUrl({
          orderNumber: targetOrder.orderId || targetOrder.id,
          customerName: targetOrder.customerName,
          customerPhone: targetOrder.customerPhone,
          customerAltPhone: targetOrder.customerAltPhone,
          trackingNumber: docket,
          courierName: targetOrder.courierName || 'ST Courier Express',
          items: targetOrder.items,
          address: targetOrder.address,
          city: targetOrder.city,
          pincode: targetOrder.pincode,
          state: targetOrder.state,
          totalAmount: targetOrder.totalAmount,
          paymentMethod: targetOrder.paymentMethod,
          paymentStatus: targetOrder.paymentStatus,
        });
        window.open(waUrl, '_blank', 'noopener,noreferrer');
        onShowToast(`🚚 ST Courier AWB ${docket} saved! WhatsApp customer message opened.`);
      }
    } finally {
      setAwbSaving((prev) => ({ ...prev, [orderId]: false }));
    }
  };

  // ── Core AWB Update & Correction Logic ─────────────────────────────────────
  const handleUpdateAwb = async (orderId: string, newAwb: string, openWhatsApp = true) => {
    const docket = newAwb.trim().toUpperCase();
    if (!docket) {
      onShowToast('Please enter an ST Courier docket number');
      return false;
    }
    const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
    const prevAwb = targetOrder?.trackingNumber;
    const isCorrection = Boolean(prevAwb && prevAwb.toUpperCase() !== docket);

    if (prevAwb && prevAwb.toUpperCase() === docket) {
      onShowToast(`AWB ${docket} is already assigned (no change).`);
      return true;
    }

    setAwbSaving((prev) => ({ ...prev, [orderId]: true }));
    try {
      await onAssignAwb(orderId, docket);

      // Optimistically update active drawer order if open
      if (activeDrawerOrder && (activeDrawerOrder.id === orderId || activeDrawerOrder.orderId === orderId)) {
        setActiveDrawerOrder((prev) =>
          prev
            ? {
                ...prev,
                trackingNumber: docket,
                trackingUrl: `https://stcourier.com/track/shipment?docket=${encodeURIComponent(docket)}`,
                courierStatus: 'Dispatched',
                orderStatus: prev.orderStatus || 'Dispatched',
              }
            : null
        );
      }

      if (openWhatsApp && targetOrder) {
        const waUrl = buildWhatsAppAwbShareUrl({
          orderNumber: targetOrder.orderId || targetOrder.id,
          customerName: targetOrder.customerName,
          customerPhone: targetOrder.customerPhone,
          customerAltPhone: targetOrder.customerAltPhone,
          trackingNumber: docket,
          courierName: targetOrder.courierName || 'ST Courier Express',
          items: targetOrder.items,
          address: targetOrder.address,
          city: targetOrder.city,
          pincode: targetOrder.pincode,
          state: targetOrder.state,
          totalAmount: targetOrder.totalAmount,
          paymentMethod: targetOrder.paymentMethod,
          paymentStatus: targetOrder.paymentStatus,
        });
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      }

      onShowToast(
        isCorrection
          ? `✏️ AWB corrected to ${docket} for Order #${targetOrder?.orderId || orderId}!`
          : `🚚 ST Courier AWB ${docket} saved!`
      );
      return true;
    } catch {
      return false;
    } finally {
      setAwbSaving((prev) => ({ ...prev, [orderId]: false }));
    }
  };

  const handleStartEditAwb = (order: Order) => {
    setEditingAwbOrderId(order.id);
    setEditingAwbValue(order.trackingNumber || '');
  };

  const handleCancelEditAwb = () => {
    setEditingAwbOrderId(null);
    setEditingAwbValue('');
  };

  const handleSaveInlineEditAwb = async (orderId: string) => {
    const success = await handleUpdateAwb(orderId, editingAwbValue, false);
    if (success) {
      handleCancelEditAwb();
    }
  };

  const handleSaveDrawerEditedAwb = async () => {
    if (!activeDrawerOrder) return;
    const success = await handleUpdateAwb(activeDrawerOrder.id, drawerAwbInput, true);
    if (success) {
      setDrawerEditingAwb(false);
    }
  };

  const handleSaveModalEditedAwb = async () => {
    if (!orderToEditAwb) return;
    const success = await handleUpdateAwb(orderToEditAwb.id, modalAwbInput, modalOpenWhatsApp);
    if (success) {
      setOrderToEditAwb(null);
    }
  };

  const handleClearModalAwb = async () => {
    if (!orderToEditAwb || !onClearAwb) return;
    const ok = window.confirm(
      `Are you sure you want to clear/unassign ST Courier AWB "${orderToEditAwb.trackingNumber}" from Order #${orderToEditAwb.orderId}?\n\nThis will remove the docket number so you can reassign it or correct it.`
    );
    if (!ok) return;
    setAwbSaving((prev) => ({ ...prev, [orderToEditAwb.id]: true }));
    try {
      const res = await onClearAwb(orderToEditAwb.id);
      if (res !== false) {
        setOrderToEditAwb(null);
      }
    } finally {
      setAwbSaving((prev) => ({ ...prev, [orderToEditAwb.id]: false }));
    }
  };

  const handleClearDrawerAwb = async () => {
    if (!activeDrawerOrder || !onClearAwb) return;
    const ok = window.confirm(
      `Are you sure you want to clear/unassign ST Courier AWB "${activeDrawerOrder.trackingNumber}" from Order #${activeDrawerOrder.orderId}?\n\nThis will remove the docket number so you can reassign it or correct it.`
    );
    if (!ok) return;
    setAwbSaving((prev) => ({ ...prev, [activeDrawerOrder.id]: true }));
    try {
      const res = await onClearAwb(activeDrawerOrder.id);
      if (res !== false) {
        setActiveDrawerOrder((prev) =>
          prev ? { ...prev, trackingNumber: '', trackingUrl: '', courierStatus: '' } : null
        );
        setDrawerEditingAwb(false);
      }
    } finally {
      setAwbSaving((prev) => ({ ...prev, [activeDrawerOrder.id]: false }));
    }
  };

  return (
    <div className="space-y-4">
      {/* ─── Filter Tabs & Search Controls ───────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3.5">
        {/* Status Filter Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-100 pb-3 text-xs font-semibold">
          {[
            { key: 'all', label: 'ALL ORDERS', count: counts.all },
            { key: 'pending', label: 'UNPACKED', count: counts.pending, color: 'text-blue-600' },
            { key: 'packed', label: 'PACKED', count: counts.packed, color: 'text-amber-600' },
            { key: 'dispatched', label: 'IN TRANSIT / RETRY', count: counts.dispatched, color: 'text-purple-600' },
            { key: 'delivered', label: 'DELIVERED', count: counts.delivered, color: 'text-emerald-600' },
            { key: 'cancelled', label: 'CANCELLED', count: counts.cancelled, color: 'text-red-600' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-3.5 py-1.5 rounded-xl font-bold transition-all flex items-center gap-2 cursor-pointer ${
                statusFilter === tab.key
                  ? 'bg-[#2874f0] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                  statusFilter === tab.key
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Channel / Gateway Reconciliation & Filter Sub-Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">Channel:</span>
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                channelFilter === 'all'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All Channels ({channelStats.razorpayCount + channelStats.whatsappCount})
            </button>
            <button
              type="button"
              onClick={() => setChannelFilter('razorpay')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                channelFilter === 'razorpay'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
              title="Filter only online payments processed through Razorpay Gateway"
            >
              <span>🌐 Razorpay Online</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${channelFilter === 'razorpay' ? 'bg-white/20 text-white' : 'bg-blue-200 text-blue-800'}`}>
                {channelStats.razorpayCount} (₹{channelStats.razorpayTotal.toLocaleString('en-IN')})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setChannelFilter('whatsapp')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                channelFilter === 'whatsapp'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
              title="Filter only phone/direct orders created manually via WhatsApp"
            >
              <span>💬 WhatsApp Manual</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${channelFilter === 'whatsapp' ? 'bg-white/20 text-white' : 'bg-emerald-200 text-emerald-900'}`}>
                {channelStats.whatsappCount} (₹{channelStats.whatsappTotal.toLocaleString('en-IN')})
              </span>
            </button>

            {duplicatePhoneGroups.size > 0 && (
              <button
                type="button"
                onClick={() => setOnlyDuplicates((prev) => !prev)}
                className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  onlyDuplicates
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-300'
                }`}
                title="Filter orders sharing the same customer phone number (prevents double parcel dispatch)"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                <span>🚨 Potential Duplicates</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${onlyDuplicates ? 'bg-white/20 text-white' : 'bg-amber-200 text-amber-900'}`}>
                  {duplicatePhoneGroups.size} phone{duplicatePhoneGroups.size === 1 ? '' : 's'}
                </span>
              </button>
            )}
          </div>

          {channelStats.cancelledCount > 0 && (
            <div className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-xl flex items-center gap-1.5">
              <span>✕ {channelStats.cancelledCount} Cancelled Order (₹{channelStats.cancelledTotal.toLocaleString('en-IN')}) excluded</span>
            </div>
          )}
        </div>

        {/* Date Filter Sub-Bar (Today, Yesterday, Last 7 Days, This Month, Custom Range) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1.5 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>Date:</span>
            </span>

            {/* All Time */}
            <button
              type="button"
              onClick={() => {
                setDateFilterPreset('all');
                setCustomStartDate('');
                setCustomEndDate('');
              }}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                dateFilterPreset === 'all'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All Time
            </button>

            {/* Today */}
            <button
              type="button"
              onClick={() => setDateFilterPreset('today')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                dateFilterPreset === 'today'
                  ? 'bg-[#2874f0] text-white shadow-xs'
                  : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
              title="Filter orders placed today (IST)"
            >
              <span>Today</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${dateFilterPreset === 'today' ? 'bg-white/20 text-white' : 'bg-blue-200 text-blue-800'}`}>
                {dateCounts.today}
              </span>
            </button>

            {/* Yesterday */}
            <button
              type="button"
              onClick={() => setDateFilterPreset('yesterday')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                dateFilterPreset === 'yesterday'
                  ? 'bg-slate-800 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              title="Filter orders placed yesterday (IST)"
            >
              <span>Yesterday</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${dateFilterPreset === 'yesterday' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
                {dateCounts.yesterday}
              </span>
            </button>

            {/* Last 7 Days */}
            <button
              type="button"
              onClick={() => setDateFilterPreset('last7')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                dateFilterPreset === 'last7'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              }`}
              title="Filter orders placed in the past 7 days"
            >
              <span>Last 7 Days</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${dateFilterPreset === 'last7' ? 'bg-white/20 text-white' : 'bg-indigo-200 text-indigo-800'}`}>
                {dateCounts.last7}
              </span>
            </button>

            {/* This Month */}
            <button
              type="button"
              onClick={() => setDateFilterPreset('thisMonth')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                dateFilterPreset === 'thisMonth'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
              }`}
              title="Filter orders placed this calendar month"
            >
              <span>This Month</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${dateFilterPreset === 'thisMonth' ? 'bg-white/20 text-white' : 'bg-purple-200 text-purple-800'}`}>
                {dateCounts.thisMonth}
              </span>
            </button>

            {/* Custom Range */}
            <button
              type="button"
              onClick={() => setDateFilterPreset(dateFilterPreset === 'custom' ? 'all' : 'custom')}
              className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                dateFilterPreset === 'custom'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
              }`}
              title="Select custom start and end dates"
            >
              <span>📅 Custom Range</span>
              {(customStartDate || customEndDate) && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full font-black bg-white/25 text-white">
                  Active
                </span>
              )}
            </button>
          </div>

          {/* Active Date Filter Reset Button */}
          {dateFilterPreset !== 'all' && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-xl">
                Filtered: {filteredOrders.length} order{filteredOrders.length === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDateFilterPreset('all');
                  setCustomStartDate('');
                  setCustomEndDate('');
                }}
                className="text-[11px] font-bold text-slate-500 hover:text-slate-800 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-lg transition-colors cursor-pointer"
                title="Reset to All Time"
              >
                ✕ Reset Date
              </button>
            </div>
          )}
        </div>

        {/* Custom Date Pickers Drawer (when Custom Range selected) */}
        {dateFilterPreset === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 py-2 px-3.5 bg-amber-50/70 rounded-xl border border-amber-200 text-xs">
            <span className="font-bold text-amber-900 text-xs flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-amber-700" />
              <span>Select Date Range:</span>
            </span>
            <div className="flex items-center gap-1.5">
              <label className="text-[11px] font-bold text-amber-800 uppercase">From:</label>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:border-amber-600 shadow-2xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <label className="text-[11px] font-bold text-amber-800 uppercase">To:</label>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:border-amber-600 shadow-2xs"
              />
            </div>
            {(customStartDate || customEndDate) && (
              <button
                type="button"
                onClick={() => {
                  setCustomStartDate('');
                  setCustomEndDate('');
                }}
                className="text-amber-700 hover:text-amber-900 font-bold text-[11px] underline cursor-pointer ml-1"
              >
                Clear Dates
              </button>
            )}
          </div>
        )}

        {/* Search Bar & Multi-Select Action Bar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
          <div className="relative w-full xl:w-[420px] shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search by Order #, Name, Phone, District, PIN, City, Date..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`w-full pl-10 ${
                search && /\d{5,}/.test(search) ? 'pr-28' : search ? 'pr-8' : 'pr-4'
              } py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-[#2874f0] focus:bg-white text-slate-900 font-bold placeholder:text-slate-400 placeholder:font-normal shadow-inner transition-all`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className={`absolute ${
                  search && /\d{5,}/.test(search) ? 'right-24' : 'right-2.5'
                } top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-full hover:bg-slate-200 transition-colors cursor-pointer text-xs`}
                title="Clear search"
              >
                ✕
              </button>
            )}
            {search && /\d{5,}/.test(search) && (
              <button
                type="button"
                onClick={() => {
                  setCustomerLookupQuery(search);
                  setShowCustomerLookupModal(true);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-[10px] font-black px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                title="Lookup customer intelligence for this phone number"
              >
                <Phone className="w-3 h-3 text-emerald-700" />
                <span>Phone Lookup</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap xl:justify-end">
            {/* 0. Fast Camera Dispatch Scanner */}
            <button
              type="button"
              onClick={() => setShowScannerModal(true)}
              className="px-3.5 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 transition-all shadow-md shadow-blue-500/20 cursor-pointer"
              title="Quick Scan & Dispatch: Scan Order Label Barcode, then Scan ST Courier AWB Barcode"
            >
              <ScanLine className="w-4 h-4 text-amber-300 animate-pulse" />
              <span>⚡ Quick Dispatch</span>
            </button>

            {/* 1. Daily Packing Pick-List (Feature 1) */}
            <button
              type="button"
              onClick={() => setShowPickListModal(true)}
              className="px-3.5 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer"
              title="Open Daily Packing Pick-List & Warehouse Shelf Manifest"
            >
              <FileText className="w-3.5 h-3.5 text-blue-600" />
              <span>📋 Packing Pick-List {counts.pending > 0 ? `(${counts.pending})` : ''}</span>
            </button>

            {/* 2. Customer Phone Lookup (Feature 3) */}
            <button
              type="button"
              onClick={() => {
                setCustomerLookupQuery(search);
                setShowCustomerLookupModal(true);
              }}
              className="px-3.5 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer"
              title="Lookup student or parent by phone number, past orders & 1-click WhatsApp"
            >
              <Phone className="w-3.5 h-3.5 text-emerald-600" />
              <span>🔍 Phone Lookup</span>
            </button>

            {/* 3. Batch Print All Unpacked (Feature 4) */}
            {counts.pending > 0 && selectedIds.size === 0 && (
              <div className="inline-flex rounded-xl shadow-2xs">
                <button
                  type="button"
                  onClick={handleSelectAllUnpacked}
                  className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-l-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                  title="Select all unpacked orders for batch operations"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-amber-600" />
                  <span>Select All ({counts.pending})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const unpacked = filteredOrders.filter(
                      (o) => adminFulfillmentBucket(o) === 'pending' && !isRecordCancelled(o)
                    );
                    if (unpacked.length === 0) {
                      onShowToast('No unpacked orders found.');
                      return;
                    }
                    openShippingLabelPrint(unpacked, 'thermal4x6');
                    onShowToast(`🖨️ Printing ${unpacked.length} shipping labels...`);
                  }}
                  className="px-2.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border-t border-b border-r border-amber-200 rounded-r-xl text-xs font-bold flex items-center gap-1 transition-all cursor-pointer"
                  title="Direct 1-click print for all unpacked orders"
                >
                  <Printer className="w-3.5 h-3.5 text-amber-600" />
                  <span>Print All</span>
                </button>
              </div>
            )}

            {/* 3b. Batch Select / Unpack All Packed */}
            {statusFilter === 'packed' && counts.packed > 0 && selectedIds.size === 0 && (
              <div className="inline-flex rounded-xl shadow-2xs">
                <button
                  type="button"
                  onClick={handleSelectAllPacked}
                  className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-l-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                  title="Select all packed orders for batch operations"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-amber-600" />
                  <span>Select All Packed ({counts.packed})</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const packed = filteredOrders.filter(
                      (o) => adminFulfillmentBucket(o) === 'packed' && !isRecordCancelled(o) && !isDispatchedOrShipped(o)
                    );
                    if (packed.length === 0) {
                      onShowToast('No packed (un-dispatched) orders found to unpack.');
                      return;
                    }
                    if (!confirm(`Are you sure you want to unpack all ${packed.length} packed orders?`)) return;
                    setBatchActionLoading(true);
                    let count = 0;
                    try {
                      for (const o of packed) {
                        await onUpdateStatus(o.id, 'Confirmed');
                        count++;
                      }
                      onShowToast(`📦 Unpacked all ${count} order(s) — returned to Unpacked queue!`);
                    } catch {
                      onShowToast('❌ Issue unpacking orders');
                    } finally {
                      setBatchActionLoading(false);
                    }
                  }}
                  className="px-2.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border-t border-b border-r border-amber-200 rounded-r-xl text-xs font-bold flex items-center gap-1 transition-all cursor-pointer"
                  title="Unpack all packed orders in this view"
                >
                  <PackageOpen className="w-3.5 h-3.5 text-amber-700" />
                  <span>Unpack All</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowCustomOrderModal(true)}
              className="px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition-all shadow-md active:scale-95 cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>New WhatsApp Order</span>
            </button>
          </div>

          {/* Batch Action Buttons (When items selected) */}
          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 bg-blue-50 p-1.5 rounded-xl border border-blue-200 animate-fade-slide-up w-full sm:w-auto">
              <span className="text-xs font-bold text-[#2874f0] px-2">
                {selectedIds.size} Selected
              </span>
              <button
                type="button"
                disabled={batchActionLoading}
                onClick={handleBatchMarkPacked}
                className="px-3.5 py-1.5 bg-[#2874f0] hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              >
                <Package className="w-3.5 h-3.5" />
                <span>Mark Packed</span>
              </button>
              <button
                type="button"
                disabled={batchActionLoading}
                onClick={handleBatchMarkUnpacked}
                className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              >
                <PackageOpen className="w-3.5 h-3.5" />
                <span>Mark Unpacked</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchPrintSlips('thermal4x6')}
                className="px-3.5 py-1.5 bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                title="Print 4×6 inch thermal sticker rolls"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print 4×6&quot; Labels</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchPrintSlips('a4')}
                className="px-3.5 py-1.5 bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                title="Print standard A4 sheet"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>A4 Sheet</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-2 py-1.5 text-slate-400 hover:text-slate-700 text-xs font-semibold cursor-pointer"
                title="Clear selection"
              >
                ✕ Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ─── Orders Presentation (Desktop Table + Mobile Cards) ──────────────── */}
      {ordersLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-400 text-xs font-medium">
          Loading orders...
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 space-y-2">
          <Package className="w-8 h-8 mx-auto text-slate-300" />
          <p className="font-bold text-sm text-slate-800">
            {orders.length === 0
              ? 'Waiting for the first Razorpay order'
              : dateFilterPreset !== 'all'
              ? 'No orders found for the selected date range'
              : 'No orders match this filter'}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {orders.length === 0
              ? 'Paid checkouts appear here automatically. Use New WhatsApp Order for phone orders.'
              : dateFilterPreset !== 'all'
              ? 'Try switching to "All Time" or adjusting your search / custom dates.'
              : 'Try All Orders, or clear the search box.'}
          </p>
          {dateFilterPreset !== 'all' && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setDateFilterPreset('all');
                  setCustomStartDate('');
                  setCustomEndDate('');
                }}
                className="px-3.5 py-1.5 bg-[#2874f0] hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Show All Time Orders</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Data-Dense Table */}
          <div className="hidden lg:block bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="p-3.5 w-10 text-center">
                      <button
                        type="button"
                        onClick={toggleSelectAll}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {allPageSelected ? (
                          <CheckSquare className="w-4 h-4 text-[#2874f0]" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                    <th className="p-3.5">Order #</th>
                    <th className="p-3.5">Student & Destination</th>
                    <th className="p-3.5">Order Items & Total</th>
                    <th className="p-3.5">Fulfillment Status</th>
                    <th className="p-3.5">ST Courier AWB</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-sans">
                  {paginatedOrders.map((order) => {
                    const isSelected = selectedIds.has(order.id);
                    const hasAwb = Boolean(order.trackingNumber && !order.trackingNumber.startsWith('SHP-') && !order.trackingNumber.includes('Pending'));
                    const isCancelled = isRecordCancelled(order);
                    const stampStatus = fulfillmentStatus(order);

                    return (
                      <tr
                        key={order.id}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          isSelected ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        {/* Checkbox */}
                        <td className="p-3.5 text-center">
                          <button
                            type="button"
                            onClick={() => toggleSelectRow(order.id)}
                            className="text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-4 h-4 text-[#2874f0]" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </td>

                        {/* Order ID & Date */}
                        <td className="p-3.5 font-mono">
                          <span className="font-bold text-slate-900 block text-xs">
                            #{order.orderId}
                          </span>
                          <div className="flex items-center gap-1 text-[10.5px] text-slate-600 font-sans mt-0.5 whitespace-nowrap" title="Order Placement Date & Time">
                            <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="font-semibold text-slate-700">{displayOrderDate(order)}</span>
                          </div>
                          <div className="mt-1">
                            {order.orderSource === 'whatsapp' || String(order.orderId || '').includes('BPG-WA-') ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-[#25D366]/20 text-[#075E54] border border-[#25D366]/50 shadow-2xs">
                                💬 WhatsApp
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-50 text-blue-700 border border-blue-200">
                                🌐 Razorpay
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Customer & Destination (City, District, PIN) */}
                        <td className="p-3.5">
                          <span className="font-bold text-slate-900 block truncate max-w-[200px]">
                            {order.customerName}
                          </span>
                          <span className="text-slate-600 text-[11px] block truncate max-w-[220px]">
                            <MapPin className="w-3 h-3 text-slate-400 inline mr-0.5 -mt-0.5" />
                            {order.city}
                            {order.district && order.district.toLowerCase() !== order.city.toLowerCase() ? `, ${order.district}` : ''}
                            {order.pincode ? ` (${order.pincode})` : ''}
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                            <span className="text-slate-500 text-[10.5px]">
                              ☎ {order.customerPhone}
                            </span>
                            {(() => {
                              const cleanDigits = String(order.customerPhone || '').replace(/\D/g, '').slice(-10);
                              const related = duplicatePhoneGroups.get(cleanDigits);
                              if (!related || related.length <= 1) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSearch(cleanDigits);
                                  }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9.5px] font-black bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 transition-colors cursor-pointer shadow-2xs"
                                  title={`Duplicate phone detected! ${related.length} active orders share this phone. Click to filter.`}
                                >
                                  <span>⚠️ Dup Phone ({related.length})</span>
                                </button>
                              );
                            })()}
                          </div>
                        </td>

                        {/* Order Items & Total */}
                        <td className="p-3.5">
                          <span className="font-bold text-slate-900 font-mono block">
                            {fmt(order.totalAmount)}
                          </span>
                          <span className="text-[10px] text-slate-500 block truncate max-w-[180px]">
                            {order.items?.map((i) => `${i.qty}x ${i.title}`).join(', ') || 'Guide Books'}
                          </span>
                        </td>

                        {/* Status Stamp */}
                        <td className="p-3.5">
                          <OrderStatusStamp status={stampStatus} size="sm" />
                        </td>

                        {/* ST Courier AWB */}
                        <td className="p-3.5 font-mono">
                          {editingAwbOrderId === order.id ? (
                            <div className="flex items-center gap-1 max-w-[210px] animate-fade-slide-up">
                              <input
                                type="text"
                                placeholder="Correct AWB"
                                value={editingAwbValue}
                                onChange={(e) => setEditingAwbValue(e.target.value.toUpperCase())}
                                className="w-28 px-2 py-1 text-[11px] font-mono font-bold bg-white border-2 border-[#2874f0] rounded-lg outline-none text-slate-900 shadow-2xs"
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveInlineEditAwb(order.id);
                                  if (e.key === 'Escape') handleCancelEditAwb();
                                }}
                              />
                              <button
                                type="button"
                                disabled={awbSaving[order.id]}
                                onClick={() => handleSaveInlineEditAwb(order.id)}
                                className="px-2 py-1 bg-[#2874f0] hover:bg-blue-700 text-white text-[10px] font-bold rounded-lg transition-colors cursor-pointer"
                                title="Save corrected AWB"
                              >
                                {awbSaving[order.id] ? '...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                disabled={awbSaving[order.id]}
                                onClick={handleCancelEditAwb}
                                className="p-1 text-slate-400 hover:text-slate-700 text-xs rounded-lg hover:bg-slate-100 cursor-pointer"
                                title="Cancel"
                              >
                                ✕
                              </button>
                            </div>
                          ) : hasAwb ? (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <a
                                href={order.trackingUrl || `https://stcourier.com/track/shipment?docket=${encodeURIComponent(order.trackingNumber)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline inline-flex items-center gap-1"
                                title="Open official ST Courier tracking"
                              >
                                <span>{order.trackingNumber}</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                              <button
                                type="button"
                                onClick={() => handleStartEditAwb(order)}
                                className="p-1 rounded-md bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-800 border border-slate-200 hover:border-amber-300 transition-all inline-flex items-center justify-center cursor-pointer shadow-2xs"
                                title={`Edit / Correct AWB #${order.trackingNumber} for Order #${order.orderId}`}
                              >
                                <Pencil className="w-3 h-3 text-amber-600" />
                              </button>
                              <a
                                href={getWhatsAppShareUrl(order)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 rounded-md bg-[#25D366]/15 hover:bg-[#25D366]/30 text-[#128C7E] border border-[#25D366]/30 transition-all inline-flex items-center justify-center cursor-pointer shadow-2xs"
                                title={`Share AWB ${order.trackingNumber} on WhatsApp`}
                              >
                                <MessageCircle className="w-3.5 h-3.5 text-[#25D366] fill-[#25D366]/20" />
                              </a>
                            </div>
                          ) : isCancelled ? (
                            <span className="text-slate-400 text-[11px]">—</span>
                          ) : (
                            <div className="flex items-center gap-1 max-w-[170px]">
                              <input
                                type="text"
                                placeholder="Enter STC AWB"
                                value={awbInputs[order.id] || ''}
                                onChange={(e) =>
                                  setAwbInputs((prev) => ({ ...prev, [order.id]: e.target.value }))
                                }
                                className="w-24 px-2 py-1 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-[#2874f0]"
                              />
                              <button
                                type="button"
                                disabled={awbSaving[order.id]}
                                onClick={() => handleInlineSaveAwb(order.id)}
                                className="px-2 py-1 bg-[#2874f0] hover:bg-blue-700 text-white text-[10px] font-bold rounded-lg transition-colors cursor-pointer"
                              >
                                {awbSaving[order.id] ? '...' : 'Save'}
                              </button>
                            </div>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="p-3.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Pack / Unpack action button */}
                            {adminFulfillmentBucket(order) === 'packed' && !hasAwb && !isDispatchedOrShipped(order) && (
                              <button
                                type="button"
                                disabled={actionLoadingId === order.id}
                                onClick={() => handleUnpackSingleOrder(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-[11px] font-bold transition-all shadow-2xs hover:shadow-xs cursor-pointer"
                                title={`Unpack Order #${order.orderId} and return to Unpacked queue`}
                              >
                                <PackageOpen className="w-3.5 h-3.5 text-amber-700" />
                                <span>Unpack</span>
                              </button>
                            )}
                            {adminFulfillmentBucket(order) === 'pending' && !isRecordCancelled(order) && !isDispatchedOrShipped(order) && (
                              <button
                                type="button"
                                disabled={actionLoadingId === order.id}
                                onClick={() => handlePackSingleOrder(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-[11px] font-bold transition-all shadow-2xs hover:shadow-xs cursor-pointer"
                                title={`Mark Order #${order.orderId} as Packed`}
                              >
                                <Package className="w-3.5 h-3.5 text-blue-600" />
                                <span>Pack</span>
                              </button>
                            )}

                            <a
                              href={getWhatsAppShareUrl(order)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#25D366]/10 hover:bg-[#25D366]/20 text-[#128C7E] border border-[#25D366]/30 rounded-lg text-[11px] font-bold transition-all shadow-2xs hover:shadow-xs cursor-pointer"
                              title={`Share Order #${order.orderId} via WhatsApp`}
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-[#25D366] fill-[#25D366]/20" />
                              <span>Share</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => setOrderToEdit(order)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-bold transition-all shadow-2xs cursor-pointer"
                              title={`Edit Address & Phone for Order #${order.orderId}`}
                            >
                              <Pencil className="w-3 h-3 text-amber-600" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveDrawerOrder(order)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors inline-block cursor-pointer"
                              title="View Order Details"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Packing Cards */}
          <div className="lg:hidden space-y-3">
            {paginatedOrders.map((order) => {
              const isSelected = selectedIds.has(order.id);
              const hasAwb = Boolean(order.trackingNumber && !order.trackingNumber.startsWith('SHP-') && !order.trackingNumber.includes('Pending'));
              const stampStatus = fulfillmentStatus(order);

              return (
                <div
                  key={order.id}
                  className={`bg-white rounded-2xl border p-4 shadow-xs space-y-3 transition-colors ${
                    isSelected ? 'border-[#2874f0] bg-blue-50/20' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleSelectRow(order.id)}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-[#2874f0]" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <span className="font-mono font-bold text-xs text-slate-900">
                        #{order.orderId}
                      </span>
                      {order.orderSource === 'whatsapp' || String(order.orderId || '').includes('BPG-WA-') ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-black bg-[#25D366]/20 text-[#075E54] border border-[#25D366]/50">
                          💬 WhatsApp
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-black bg-blue-50 text-blue-700 border border-blue-200">
                          🌐 Razorpay
                        </span>
                      )}
                    </div>
                    <OrderStatusStamp status={stampStatus} size="sm" />
                  </div>

                  {/* Ordered Date Badge */}
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-600 font-medium bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-100">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Ordered: <strong className="text-slate-800 font-semibold">{displayOrderDate(order)}</strong></span>
                  </div>

                  <div className="border-t border-slate-100 pt-2 text-xs space-y-1">
                    <div className="font-bold text-slate-900">{order.customerName}</div>
                    <div className="text-slate-500 text-[11px] flex items-center gap-1 flex-wrap">
                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>
                        {order.city}
                        {order.district && order.district.toLowerCase() !== order.city.toLowerCase() ? `, ${order.district}` : ''}
                        {order.pincode ? ` — ${order.pincode}` : ''}
                      </span>
                      <span>• ☎ {order.customerPhone}</span>
                      {(() => {
                        const cleanDigits = String(order.customerPhone || '').replace(/\D/g, '').slice(-10);
                        const related = duplicatePhoneGroups.get(cleanDigits);
                        if (!related || related.length <= 1) return null;
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSearch(cleanDigits);
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9.5px] font-black bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 transition-colors cursor-pointer shadow-2xs"
                            title={`Duplicate phone detected! ${related.length} orders found. Click to filter.`}
                          >
                            <span>⚠️ Dup ({related.length})</span>
                          </button>
                        );
                      })()}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {order.items?.map((i) => `${i.qty}x ${i.title}`).join(', ')}
                    </div>
                  </div>

                  {/* ST Courier AWB Tracking & Edit Badge (Mobile) */}
                  {hasAwb && (
                    <div className="flex items-center justify-between bg-purple-50/80 border border-purple-200/80 px-2.5 py-1.5 rounded-xl text-xs">
                      <div className="flex items-center gap-1.5 text-purple-900 font-mono font-bold">
                        <Truck className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                        <span>AWB: {order.trackingNumber}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={order.trackingUrl || `https://stcourier.com/track/shipment?docket=${encodeURIComponent(order.trackingNumber)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2 py-0.5 text-purple-700 hover:text-purple-900 bg-white border border-purple-200 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-0.5"
                          title="Track on ST Courier"
                        >
                          <span>Track</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setOrderToEditAwb(order);
                            setModalAwbInput(order.trackingNumber || '');
                            setModalOpenWhatsApp(true);
                          }}
                          className="px-2 py-0.5 bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          title="Edit / Correct AWB Docket Number"
                        >
                          <Pencil className="w-2.5 h-2.5 text-amber-600" />
                          <span>Edit AWB</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-2 flex items-center justify-between text-xs">
                    <span className="font-mono font-bold text-slate-900">{fmt(order.totalAmount)}</span>
                    <div className="flex items-center gap-1.5">
                      {adminFulfillmentBucket(order) === 'packed' && !hasAwb && !isDispatchedOrShipped(order) && (
                        <button
                          type="button"
                          disabled={actionLoadingId === order.id}
                          onClick={() => handleUnpackSingleOrder(order)}
                          className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                          title="Unpack Order"
                        >
                          <PackageOpen className="w-3.5 h-3.5 text-amber-700" />
                          <span>Unpack</span>
                        </button>
                      )}
                      {adminFulfillmentBucket(order) === 'pending' && !isRecordCancelled(order) && !isDispatchedOrShipped(order) && (
                        <button
                          type="button"
                          disabled={actionLoadingId === order.id}
                          onClick={() => handlePackSingleOrder(order)}
                          className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                          title="Mark as Packed"
                        >
                          <Package className="w-3.5 h-3.5 text-blue-600" />
                          <span>Pack</span>
                        </button>
                      )}
                      <a
                        href={getWhatsAppShareUrl(order)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 bg-[#25D366]/10 hover:bg-[#25D366]/20 text-[#128C7E] border border-[#25D366]/30 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                        title="Share on WhatsApp"
                      >
                        <MessageCircle className="w-3.5 h-3.5 text-[#25D366] fill-[#25D366]/20" />
                        <span>Share</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => setOrderToEdit(order)}
                        className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                        title="Edit Customer Details"
                      >
                        <Pencil className="w-3 h-3 text-amber-600" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveDrawerOrder(order)}
                        className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                      >
                        View Details →
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Orders Pagination Footer */}
          {filteredOrders.length > 0 && (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
              {/* Left: Summary & Per Page Selector */}
              <div className="flex flex-wrap items-center gap-3 text-slate-600">
                <span>
                  Showing <strong className="text-slate-900 font-bold">{startItem}–{endItem}</strong> of{' '}
                  <strong className="text-slate-900 font-bold">{filteredOrders.length}</strong> orders
                </span>

                <div className="flex items-center gap-1.5 pl-2 sm:border-l sm:border-slate-200">
                  <span className="text-[11px] text-slate-400 font-semibold">Per page:</span>
                  {([25, 50, 100, 'all'] as const).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setPageSize(size)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        pageSize === size
                          ? 'bg-[#2874f0] text-white shadow-2xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {size === 'all' ? 'All' : size}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right: Page Numbers & Navigation */}
              {pageSize !== 'all' && totalPages > 1 && (
                <div className="flex items-center gap-1">
                  {/* First Page */}
                  <button
                    type="button"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => setCurrentPage(1)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                    title="First Page"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </button>

                  {/* Prev Page */}
                  <button
                    type="button"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer flex items-center gap-1"
                    title="Previous Page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span className="hidden md:inline font-semibold">Prev</span>
                  </button>

                  {/* Page Numbers */}
                  <div className="flex items-center gap-1 px-1">
                    {getPageNumbers().map((p, idx) =>
                      p === '...' ? (
                        <span key={`dots-${idx}`} className="px-1 text-slate-400 font-bold select-none">
                          ...
                        </span>
                      ) : (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setCurrentPage(p as number)}
                          className={`min-w-8 h-8 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            safeCurrentPage === p
                              ? 'bg-[#2874f0] text-white shadow-xs'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200/80'
                          }`}
                        >
                          {p}
                        </button>
                      )
                    )}
                  </div>

                  {/* Next Page */}
                  <button
                    type="button"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer flex items-center gap-1"
                    title="Next Page"
                  >
                    <span className="hidden md:inline font-semibold">Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  {/* Last Page */}
                  <button
                    type="button"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => setCurrentPage(totalPages)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                    title="Last Page"
                  >
                    <ChevronsRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ─── Slide-over Drawer for Selected Order Details ─────────────────────── */}
      {activeDrawerOrder && (
        <>
          <div
            onClick={() => setActiveDrawerOrder(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 animate-fade-in"
          />
          <div className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-slate-50 z-50 shadow-2xl flex flex-col animate-slide-left border-l border-slate-200">
            {/* Drawer Header */}
            <div className="p-4 bg-white border-b border-slate-200 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
                  Order Details
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <h3 className="font-bold text-base text-slate-900 font-mono">
                    #{activeDrawerOrder.orderId}
                  </h3>
                  {activeDrawerOrder.orderSource === 'whatsapp' || String(activeDrawerOrder.orderId || '').includes('BPG-WA-') ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-[#25D366]/20 text-[#075E54] border border-[#25D366]/50 shadow-2xs">
                      💬 WhatsApp Order
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-50 text-blue-700 border border-blue-200">
                      🌐 Razorpay Online
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveDrawerOrder(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs custom-scrollbar">
              {/* Status Section */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center justify-between shadow-xs">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">
                    Current Status
                  </span>
                  <span className="font-bold text-slate-900">
                    {fulfillmentStatus(activeDrawerOrder) || activeDrawerOrder.paymentStatus}
                  </span>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-600 font-medium mt-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Ordered: <strong className="text-slate-800 font-semibold">{displayOrderDate(activeDrawerOrder)}</strong></span>
                  </div>
                </div>
                <OrderStatusStamp status={fulfillmentStatus(activeDrawerOrder)} />
              </div>

              {/* Duplicate phone warning in Drawer */}
              {(() => {
                const p = String(activeDrawerOrder.customerPhone || '').replace(/\D/g, '').slice(-10);
                const related = duplicatePhoneGroups.get(p) || [];
                if (related.length <= 1) return null;
                return (
                  <div className="bg-amber-50 border-2 border-amber-400 p-3.5 rounded-2xl text-xs space-y-2 shadow-xs">
                    <div className="flex items-center gap-2 font-black text-amber-950">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Duplicate Warning: {related.length} Orders for Phone +91 {p}</span>
                    </div>
                    <p className="text-[11px] text-amber-900 leading-relaxed">
                      This customer has multiple orders. Verify whether this order is already being shipped under another order number to avoid sending double parcels.
                    </p>
                    <div className="space-y-1.5 pt-1">
                      {related.map((ro) => (
                        <div
                          key={ro.id}
                          onClick={() => setActiveDrawerOrder(ro)}
                          className={`p-2 rounded-xl text-[11px] flex items-center justify-between cursor-pointer border transition-colors ${
                            ro.id === activeDrawerOrder.id
                              ? 'bg-amber-200/80 border-amber-500 font-bold text-amber-950'
                              : 'bg-white hover:bg-amber-100/70 border-amber-200 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 truncate">
                            <span className="font-mono font-bold">#{ro.orderId || ro.id}</span>
                            <span className="text-[10px] text-slate-500">
                              ({ro.orderSource === 'whatsapp' || String(ro.orderId || '').includes('BPG-WA-') ? 'WhatsApp' : 'Website'})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-bold">₹{ro.totalAmount}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                              {ro.trackingNumber ? `AWB: ${ro.trackingNumber}` : ro.courierStatus || ro.orderStatus}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Customer & Shipping Address */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <h4 className="font-bold text-xs text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#2874f0]" />
                    <span>Student & Shipping Address</span>
                  </h4>
                  <button
                    type="button"
                    onClick={() => setOrderToEdit(activeDrawerOrder)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[10px] font-bold transition-all shadow-2xs cursor-pointer"
                    title="Edit student name, phone number, pincode, or street address"
                  >
                    <Pencil className="w-3 h-3 text-amber-600" />
                    <span>Edit Details</span>
                  </button>
                </div>
                <div className="space-y-1">
                  <p className="font-bold text-slate-900">{activeDrawerOrder.customerName}</p>
                  <p className="text-slate-600 leading-relaxed">{activeDrawerOrder.address}</p>
                  <p className="text-slate-600">
                    {activeDrawerOrder.city}
                    {activeDrawerOrder.district && activeDrawerOrder.district.toLowerCase() !== activeDrawerOrder.city.toLowerCase() ? `, ${activeDrawerOrder.district}` : ''}
                    {' — '}<strong className="text-slate-900">{activeDrawerOrder.pincode}</strong>
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <p className="text-blue-700 font-bold">
                      ☎ +91 {activeDrawerOrder.customerPhone}
                      {activeDrawerOrder.customerAltPhone ? ` • Alt: +91 ${activeDrawerOrder.customerAltPhone}` : ''}
                    </p>
                    <a
                      href={getWhatsAppShareUrl(activeDrawerOrder)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 bg-[#25D366]/10 hover:bg-[#25D366]/20 text-[#128C7E] border border-[#25D366]/30 rounded text-[11px] font-bold transition-colors cursor-pointer"
                      title="Send message to customer on WhatsApp"
                    >
                      <MessageCircle className="w-3 h-3 text-[#25D366] fill-[#25D366]/20" />
                      <span>WhatsApp</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Items List */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 shadow-xs">
                <h4 className="font-bold text-xs text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1.5 flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-[#2874f0]" />
                  <span>Order Items ({activeDrawerOrder.items?.length || 0})</span>
                </h4>
                <div className="divide-y divide-slate-100">
                  {activeDrawerOrder.items?.map((item, idx) => (
                    <div key={idx} className="py-2 flex justify-between items-center">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 block">{item.title}</span>
                          {item.medium && (
                            <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-blue-100 text-blue-900">
                              {item.medium}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-500 font-mono">
                          Qty: {item.qty} {item.price ? `• ₹${item.price} each` : ''}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-slate-900">
                        {item.subtotal ? fmt(item.subtotal) : ''}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between items-center font-mono font-black text-sm text-slate-900">
                  <span>Total Amount Paid</span>
                  <span>{fmt(activeDrawerOrder.totalAmount)}</span>
                </div>
              </div>

              {/* Courier & AWB Assignment */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 shadow-xs">
                <h4 className="font-bold text-xs text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1.5 flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-[#2874f0]" />
                  <span>ST Courier Logistics</span>
                </h4>
                {isRecordCancelled(activeDrawerOrder) ? (
                  <p className="text-xs text-red-600 font-semibold">
                    Cancelled — do not ship. AWB assignment is locked.
                  </p>
                ) : activeDrawerOrder.trackingNumber ? (
                  drawerEditingAwb ? (
                    <div className="space-y-2.5 p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl animate-fade-slide-up">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                          <Pencil className="w-3.5 h-3.5 text-amber-600" />
                          <span>Correct / Edit AWB Number</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setDrawerEditingAwb(false)}
                          className="text-slate-400 hover:text-slate-700 text-xs p-1 rounded hover:bg-amber-100 cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                      <p className="text-[11px] text-amber-800 leading-relaxed">
                        If a wrong or mismatched docket was typed or scanned, enter the corrected ST Courier docket below:
                      </p>
                      <div className="space-y-2">
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="e.g. 64403021525"
                            value={drawerAwbInput}
                            onChange={(e) => setDrawerAwbInput(e.target.value.toUpperCase())}
                            className="flex-1 px-3 py-2 bg-white border-2 border-amber-400 rounded-lg text-xs font-mono font-bold uppercase outline-none focus:border-amber-600 shadow-2xs"
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveDrawerEditedAwb();
                              if (e.key === 'Escape') setDrawerEditingAwb(false);
                            }}
                          />
                          <button
                            type="button"
                            disabled={awbSaving[activeDrawerOrder.id]}
                            onClick={handleSaveDrawerEditedAwb}
                            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-mono font-bold text-xs rounded-lg transition-colors cursor-pointer shadow-xs"
                          >
                            {awbSaving[activeDrawerOrder.id] ? 'Saving...' : 'Update AWB'}
                          </button>
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          {onClearAwb && activeDrawerOrder.trackingNumber ? (
                            <button
                              type="button"
                              disabled={awbSaving[activeDrawerOrder.id]}
                              onClick={handleClearDrawerAwb}
                              className="text-[11px] text-red-600 hover:text-red-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                              title="Unassign/remove AWB from this order"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Clear AWB</span>
                            </button>
                          ) : <div />}
                          <button
                            type="button"
                            onClick={() => setDrawerEditingAwb(false)}
                            className="text-[11px] text-slate-500 hover:text-slate-800 font-semibold underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <p className="font-mono text-xs">
                          Docket: <strong className="text-blue-700 font-bold">{activeDrawerOrder.trackingNumber}</strong>
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setDrawerAwbInput(activeDrawerOrder.trackingNumber || '');
                            setDrawerEditingAwb(true);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 px-2.5 py-1 rounded-lg transition-colors cursor-pointer shadow-2xs"
                          title="Edit or correct this AWB"
                        >
                          <Pencil className="w-3 h-3 text-amber-600" />
                          <span>Edit AWB</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-3 pt-0.5">
                        <a
                          href={activeDrawerOrder.trackingUrl || `https://stcourier.com/track/view?docket=${encodeURIComponent(activeDrawerOrder.trackingNumber)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-mono font-bold text-blue-600 hover:underline"
                        >
                          <span>Track on ST Courier Portal</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        <a
                          href={getWhatsAppShareUrl(activeDrawerOrder)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#128C7E] hover:underline"
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                          <span>Share on WhatsApp</span>
                        </a>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="space-y-2">
                    <label className="block text-[11px] text-slate-500 font-mono">
                      Assign ST Courier Docket:
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="e.g. STC241568974"
                        value={awbInputs[activeDrawerOrder.id] || ''}
                        onChange={(e) =>
                          setAwbInputs((prev) => ({ ...prev, [activeDrawerOrder.id]: e.target.value }))
                        }
                        className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono uppercase outline-none focus:border-[#2874f0]"
                      />
                      <button
                        type="button"
                        disabled={awbSaving[activeDrawerOrder.id]}
                        onClick={() => handleInlineSaveAwb(activeDrawerOrder.id)}
                        className="px-4 py-2 bg-[#2874f0] hover:bg-blue-700 text-white font-mono font-bold text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        {awbSaving[activeDrawerOrder.id] ? 'Saving...' : 'Assign'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Order Cancellation & Refund Policy: Strict Pre-AWB Only */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 shadow-xs">
                <h4 className="font-bold text-xs text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-1.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-slate-600" />
                    <span>Order Actions & Cancellation Policy</span>
                  </div>
                </h4>

                {(() => {
                  const hasAwb = Boolean(
                    activeDrawerOrder.trackingNumber &&
                    !activeDrawerOrder.trackingNumber.startsWith('SHP-') &&
                    !activeDrawerOrder.trackingNumber.toLowerCase().includes('pending')
                  );
                  const isDispatched = hasAwb || isDispatchedOrShipped(activeDrawerOrder);

                  if (isRecordCancelled(activeDrawerOrder)) {
                    return (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                        <div>
                          <p className="font-bold">Order Cancelled & Refunded</p>
                          <p className="text-[11px] text-red-700">Stock released back to inventory. 100% Razorpay refund issued.</p>
                        </div>
                      </div>
                    );
                  }

                  if (isDispatched) {
                    return (
                      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 text-xs space-y-1.5">
                        <div className="flex items-center gap-2 text-slate-900 font-bold">
                          <Truck className="w-4 h-4 text-[#2874f0] shrink-0" />
                          <span>Handed to ST Courier — Dispatched & Locked</span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          ST Courier AWB <strong className="font-mono text-slate-800">{activeDrawerOrder.trackingNumber || 'Assigned'}</strong> is active.
                          Because this parcel has been dispatched, it cannot be unpacked, reverted to packed, cancelled, or refunded.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-2">
                      <div className="p-2.5 bg-blue-50/70 border border-blue-100 rounded-xl text-[11px] text-blue-900 leading-relaxed">
                        ℹ️ <strong>Pre-Dispatch Window:</strong> ST Courier AWB has not been assigned yet. Order can be packed, unpacked, or cancelled with a 100% Razorpay refund to the student.
                      </div>
                      {adminFulfillmentBucket(activeDrawerOrder) === 'packed' && (
                        <button
                          type="button"
                          disabled={actionLoadingId === activeDrawerOrder.id}
                          onClick={() => handleUnpackSingleOrder(activeDrawerOrder)}
                          className="w-full py-2.5 px-3 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          <PackageOpen className="w-4 h-4 text-amber-700" />
                          <span>Unpack Order (Return to Unpacked Queue)</span>
                        </button>
                      )}
                      {adminFulfillmentBucket(activeDrawerOrder) === 'pending' && (
                        <button
                          type="button"
                          disabled={actionLoadingId === activeDrawerOrder.id}
                          onClick={() => handlePackSingleOrder(activeDrawerOrder)}
                          className="w-full py-2.5 px-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          <Package className="w-4 h-4 text-blue-600" />
                          <span>Mark Order as Packed</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setOrderToCancel(activeDrawerOrder);
                          setCancelReason('');
                        }}
                        className="w-full py-2.5 px-3 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                        <span>Cancel Order & Refund Student (Pre-AWB Only)</span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Drawer Footer Actions */}
            <div className="p-4 bg-white border-t border-slate-200 flex flex-col gap-2.5">
              <a
                href={getWhatsAppShareUrl(activeDrawerOrder)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 bg-[#25D366] hover:bg-[#20ba5a] text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs hover:shadow-md"
              >
                <MessageCircle className="w-4 h-4 fill-white" />
                <span>Share Order Details via WhatsApp</span>
              </a>
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openShippingLabelPrint(activeDrawerOrder, 'thermal4x6')}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-[#2874f0]" />
                  <span>4×6&quot; Thermal Label</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.open(`/api/orders/${activeDrawerOrder.id}/invoice`, '_blank');
                  }}
                  className="flex-1 py-2.5 bg-[#2874f0] hover:bg-blue-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                >
                  <FileText className="w-4 h-4" />
                  <span>Bill of Supply</span>
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ─── Cancel Order Modal (Pre-AWB Only) ────────────────────────── */}
      {orderToCancel && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-red-600 font-bold text-base">
                <AlertTriangle className="w-5 h-5" />
                <span>Cancel Order #{orderToCancel.orderId}</span>
              </div>
              <button
                type="button"
                onClick={() => setOrderToCancel(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-800 space-y-1">
              <p className="font-bold">⚠️ Pre-AWB Cancellation & Full Refund</p>
              <p className="text-[11px] leading-relaxed">
                Because this parcel has <strong>not yet been given an ST Courier AWB</strong>, you may cancel it. Cancelling will release all reserved inventory for{' '}
                <strong>{orderToCancel.customerName}</strong> and trigger an automatic 100% Razorpay refund of{' '}
                <strong>{fmt(orderToCancel.totalAmount)}</strong>.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Cancellation Reason (Required for audit log):
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Student requested cancellation prior to ST Courier dispatch"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-red-500 focus:bg-white"
              />
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setOrderToCancel(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer transition-colors"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={cancelLoading}
                onClick={handleConfirmCancel}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl cursor-pointer shadow-md transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {cancelLoading ? 'Cancelling...' : 'Confirm Pre-AWB Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}

      <CreateCustomOrderModal
        isOpen={showCustomOrderModal}
        onClose={() => setShowCustomOrderModal(false)}
        products={products}
        existingOrders={orders}
        onOrderCreated={() => onRefreshOrders?.()}
        onShowToast={onShowToast}
      />

      {/* ─── Packing Pick-List Modal (Feature 1) ────────────────────────────── */}
      {showPickListModal && (
        <PackingPickListModal
          orders={orders}
          onClose={() => setShowPickListModal(false)}
          onShowToast={onShowToast}
        />
      )}

      {/* ─── Customer Phone Lookup Modal (Feature 3) ────────────────────────── */}
      {showCustomerLookupModal && (
        <CustomerPhoneLookupModal
          orders={orders}
          initialQuery={customerLookupQuery}
          onClose={() => setShowCustomerLookupModal(false)}
          onShowToast={onShowToast}
        />
      )}

      {/* ─── Quick Dispatch Scanner Modal ─────────────────────────────── */}
      <QuickDispatchScanner
        isOpen={showScannerModal}
        onClose={() => setShowScannerModal(false)}
        onOrderDispatched={() => {
          onRefreshOrders?.();
        }}
        onShowToast={onShowToast}
      />

      {/* ─── Edit Order Shipping Details Modal ───────────────────────────── */}
      <EditOrderAddressModal
        isOpen={Boolean(orderToEdit)}
        onClose={() => setOrderToEdit(null)}
        order={orderToEdit}
        onOrderUpdated={handleOrderAddressUpdated}
        onShowToast={onShowToast}
      />

      {/* ─── Edit / Correct ST Courier AWB Modal ───────────────────────── */}
      {orderToEditAwb && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                <Truck className="w-5 h-5 text-[#2874f0]" />
                <span>Edit ST Courier AWB</span>
              </div>
              <button
                type="button"
                onClick={() => setOrderToEditAwb(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Fixing Wrong or Mismatched Docket Number</span>
              </p>
              <p className="text-[11px] leading-relaxed text-amber-800">
                If the wrong ST Courier barcode sticker was scanned or typed during dispatch, enter the correct docket number below. The customer&apos;s tracking link and order timeline will be updated immediately.
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Order Number:</span>
                <span className="font-mono font-bold text-slate-900">#{orderToEditAwb.orderId}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Student:</span>
                <span className="font-bold text-slate-900">{orderToEditAwb.customerName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-semibold">Current AWB:</span>
                <span className="font-mono font-bold text-red-600 line-through">
                  {orderToEditAwb.trackingNumber || 'None'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Corrected ST Courier Docket Number:
              </label>
              <input
                type="text"
                value={modalAwbInput}
                onChange={(e) => setModalAwbInput(e.target.value.toUpperCase())}
                placeholder="e.g. 64403021525 or STC241568974"
                className="w-full px-3.5 py-2.5 bg-white border-2 border-[#2874f0] rounded-xl text-sm font-mono font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-100 shadow-inner"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveModalEditedAwb();
                  if (e.key === 'Escape') setOrderToEditAwb(null);
                }}
              />
              <p className="text-[10.5px] text-slate-500">
                Must match the physical barcode sticker affixed to the parcel box.
              </p>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="modalOpenWhatsApp"
                checked={modalOpenWhatsApp}
                onChange={(e) => setModalOpenWhatsApp(e.target.checked)}
                className="w-4 h-4 rounded text-[#2874f0] border-slate-300 focus:ring-blue-500 cursor-pointer"
              />
              <label htmlFor="modalOpenWhatsApp" className="text-xs text-slate-700 font-medium cursor-pointer">
                Open WhatsApp with updated tracking link after saving
              </label>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              {onClearAwb && orderToEditAwb.trackingNumber ? (
                <button
                  type="button"
                  disabled={awbSaving[orderToEditAwb.id]}
                  onClick={handleClearModalAwb}
                  className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold rounded-xl flex items-center gap-1 transition-colors cursor-pointer"
                  title="Unassign/remove AWB from this order"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear AWB</span>
                </button>
              ) : <div />}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOrderToEditAwb(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={awbSaving[orderToEditAwb.id]}
                  onClick={handleSaveModalEditedAwb}
                  className="px-4 py-2 bg-[#2874f0] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all shadow-md cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{awbSaving[orderToEditAwb.id] ? 'Updating...' : 'Save Corrected AWB'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrdersSection;
