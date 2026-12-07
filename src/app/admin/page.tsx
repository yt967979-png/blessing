'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Package, ShoppingCart, Users, ArrowLeft, Edit2, Check,
  Plus, Trash2, Truck, Send, ShieldCheck,
  Download, X, Search, RefreshCw, TrendingUp, IndianRupee,
  Box, Clock, CheckCircle2, LogOut, BarChart2,
  CreditCard, Smartphone, Star, AlertCircle, Tag, Upload,
} from 'lucide-react';
import { useStore } from '@/context/StoreContext';
import { authHeaders } from '@/lib/clientAuth';

import { BrandLogo } from '@/components/ui/BrandLogo';
import AdminUsersTab from '@/components/admin/AdminUsersTab';
import AdminSidebar, { AdminTab, ADMIN_TAB_KEYS } from '@/components/admin/AdminSidebar';
import { adminFulfillmentBucket, isDispatchedOrShipped } from '@/lib/orderStatus';
import AdminHeader from '@/components/admin/AdminHeader';
import OverviewSection from '@/components/admin/OverviewSection';
import OrdersSection from '@/components/admin/OrdersSection';
import CourierSection from '@/components/admin/CourierSection';
import CatalogSection from '@/components/admin/CatalogSection';
import CouponsSection from '@/components/admin/CouponsSection';
import AnalyticsSection from '@/components/admin/AnalyticsSection';
import { LiveSupportSection } from '@/components/admin/LiveSupportSection';
import AbandonedCartsSection from '@/components/admin/AbandonedCartsSection';
import AdminAuditTab from '@/components/admin/AdminAuditTab';

// ─── Types ───────────────────────────────────────────────────────────────────
interface OrderItem { title: string; qty: number; price?: number; subtotal?: number; }
interface Order {
  orderId: string; id: string; customerName: string; customerPhone: string;
  customerAltPhone?: string;
  address: string; city: string; district?: string; pincode: string; state?: string; totalAmount: number;
  paymentMethod: string; paymentStatus: string; courierStatus: string;
  trackingNumber: string; shipmentId: string; isOfficialAwb: boolean;
  trackingUrl: string; courierName: string; items: OrderItem[]; createdAt: string;
  orderedAt?: string;
  isCancelled?: boolean; orderStatus?: string;
}

function parseAdminTab(raw: string | null): AdminTab {
  if (raw && (ADMIN_TAB_KEYS as string[]).includes(raw)) return raw as AdminTab;
  return 'overview';
}
interface AnalyticsSummary {
  totalOrders: number; totalRevenue: number; avgOrderValue: number;
  paidOrders: number; todayOrders: number; todayRevenue: number;
  monthOrders?: number; monthRevenue?: number;
}
interface DailyPoint { day: string; orders: number; revenue: number; }
interface MethodBreakdown { method: string; count: number; revenue: number; }
interface StatusBreakdown { status: string; count: number; revenue: number; }
interface TopProduct { title: string; totalQty: number; totalRevenue: number; orderCount: number; }
interface Analytics {
  summary: AnalyticsSummary; daily: DailyPoint[]; paymentMethods: MethodBreakdown[];
  orderStatuses: StatusBreakdown[]; paymentStatuses: StatusBreakdown[];
  topProducts: TopProduct[]; monthlyTrend: { month: string; orders: number; revenue: number }[];
  range: number;
  error?: string;
  dbDisconnected?: boolean;
}

const fmt = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

/**
 * Synthesizes a crisp, celebratory cash-register / payment chime via Web Audio API.
 * Zero external audio assets, zero network latency, 100% reliable across browsers.
 */
function playAdminNewOrderBeep() {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const t0 = ctx.currentTime;

    // Helper for pure bell tones with smooth exponential decay
    const playBellTone = (freq: number, startDelay: number, duration: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0 + startDelay);

      gain.gain.setValueAtTime(0.0001, t0 + startDelay);
      gain.gain.exponentialRampToValueAtTime(gainPeak, t0 + startDelay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + startDelay + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(t0 + startDelay);
      osc.stop(t0 + startDelay + duration);
    };

    // Tone 1: Initial metallic register strike (988 Hz - B5)
    playBellTone(988, 0.0, 0.25, 0.22);
    playBellTone(1976, 0.0, 0.15, 0.08); // Subtle overtone

    // Tone 2: Bright ascending register chime (1319 Hz - E6)
    playBellTone(1319, 0.08, 0.35, 0.25);
    playBellTone(2638, 0.08, 0.20, 0.09); // Subtle overtone

    // Tone 3: Sparkling coin ring climax (2093 Hz - C7)
    playBellTone(2093, 0.16, 0.55, 0.28);
    playBellTone(4186, 0.16, 0.25, 0.05); // High shimmer

    // Clean up AudioContext when sound finishes
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 850);
  } catch {}
}

// ─── Main Component ───────────────────────────────────────────────────────────
function AdminPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    setIsAuthOpen,
    products: storeProducts,
    updateProductInDb,
    addNewProductToDb,
    deleteProductFromDb,
    showToast,
    logoutUser,
    refreshProducts,
  } = useStore();
  const products = storeProducts || [];

  const [activeTab, setActiveTabState] = useState<AdminTab>(() =>
    parseAdminTab(searchParams.get('tab'))
  );

  useEffect(() => {
    const fromUrl = parseAdminTab(searchParams.get('tab'));
    setActiveTabState((cur) => (cur === fromUrl ? cur : fromUrl));
  }, [searchParams]);

  const setActiveTab = useCallback(
    (tab: AdminTab) => {
      setActiveTabState(tab);
      const params = new URLSearchParams(searchParams.toString());
      if (tab === 'overview') params.delete('tab');
      else params.set('tab', tab);
      const q = params.toString();
      router.replace(q ? `/admin?${q}` : '/admin', { scroll: false });
    },
    [router, searchParams]
  );
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  // ── Orders state
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const knownOrderIdsRef = useRef<Set<string> | null>(null);
  const ordersHashRef = useRef<string>('');
  const lowStockHashRef = useRef<string>('');
  const waitingSupportRef = useRef<number>(-1);
  const soundUnlockedRef = useRef(false);

  // Auto-unlock Web Audio on first user interaction (click, touch, keydown)
  useEffect(() => {
    const unlockAudio = () => {
      soundUnlockedRef.current = true;
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // ── Analytics state
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsRange, setAnalyticsRange] = useState(30);

  // ── Support Queue State
  const [waitingSupportCount, setWaitingSupportCount] = useState(0);

  const loadWaitingSupport = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch('/api/admin/support?view=overview', { headers: authHeaders(user) });
      if (res.ok) {
        const d = await res.json();
        const count = d.stats?.waitingCount || 0;
        if (count !== waitingSupportRef.current) {
          waitingSupportRef.current = count;
          setWaitingSupportCount(count);
        }
      }
    } catch (_) {}
  }, [user]);

  // ── Low stock & holds state (Real-time live sync)
  const [lowStockAlerts, setLowStockAlerts] = useState<{ id: string; title: string; stock: number; cls?: string; subject?: string }[]>([]);
  const [activeStockHolds, setActiveStockHolds] = useState<{ count: number; totalQty: number; list?: any[] }>({ count: 0, totalQty: 0, list: [] });

  // ── Content (FAQs)
  const [faqs, setFaqs] = useState<any[]>([]);
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');

  const isAdmin = !!user && (user.role === 'admin' || user.role === 'super_admin');

  // Admin portal must always view 100% fresh database catalog (bypassing client cache)
  useEffect(() => {
    if (isAdmin && refreshProducts) {
      refreshProducts(true);
    }
  }, [isAdmin, refreshProducts]);

  const loadContent = useCallback(async () => {
    if (!user) return;
    try {
      const fRes = await fetch('/api/content?type=faq&admin=1', { headers: authHeaders(user) });
      if (fRes.ok) {
        const d = await fRes.json();
        if (Array.isArray(d)) setFaqs(d);
      }
    } catch (_) {}
  }, [user]);

  const loadLiveOrders = useCallback(async (opts?: { fromStream?: boolean; silent?: boolean; force?: boolean }) => {
    if (!user?.id) return;
    if (!opts?.silent) setOrdersLoading(true);
    setOrdersError(null);
    try {
      const res = await fetch(`/api/orders?limit=2000&_t=${Date.now()}`, {
        headers: authHeaders(user),
        credentials: 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) {
        const data = await res.json();
        const list: Order[] = Array.isArray(data) ? data : [];

        // Fast hash diff: includes customer contact and address details to avoid stale UI state
        const hash = list
          .map(
            (o) =>
              `${o.orderId || o.id}:${o.customerName || ''}:${o.customerPhone || ''}:${o.customerAltPhone || ''}:${o.city || ''}:${o.district || ''}:${o.pincode || ''}:${o.address || ''}:${o.orderStatus || o.courierStatus}:${o.paymentStatus}:${o.trackingNumber || ''}:${o.totalAmount}:${(o as any).adminEditedAt || (o as any).updatedAt || ''}`
          )
          .join('|');
        if (opts?.force || hash !== ordersHashRef.current) {
          ordersHashRef.current = hash;
          setOrders(list);
        }

        const nextIds = new Set(list.map((o) => String(o.orderId || o.id || '')).filter(Boolean));
        if (knownOrderIdsRef.current === null) {
          knownOrderIdsRef.current = nextIds;
        } else {
          const newcomers: string[] = [];
          for (const id of nextIds) {
            if (!knownOrderIdsRef.current.has(id)) newcomers.push(id);
          }
          if (newcomers.length > 0) {
            if (soundEnabled) {
              playAdminNewOrderBeep();
            }
            showToast(`🔔 New order #${newcomers[0]}${newcomers.length > 1 ? ` (+${newcomers.length - 1})` : ''}`);
            if (opts?.fromStream) setActiveTab('orders');

            // Flash tab title so admin notices immediately even if working in another tab or app
            try {
              const originalTitle = document.title;
              let flashCount = 0;
              const flashTimer = setInterval(() => {
                flashCount++;
                document.title = flashCount % 2 === 1
                  ? `🔔 (${newcomers.length}) NEW ORDER! | Blessing Admin`
                  : originalTitle;
                if (flashCount >= 10) {
                  clearInterval(flashTimer);
                  document.title = originalTitle;
                }
              }, 1000);
            } catch (_) {}
          }
          knownOrderIdsRef.current = nextIds;
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        if (!opts?.silent) {
          setOrdersError(errData.error || errData.message || `Could not load orders (${res.status})`);
          setOrders([]);
        }
      }
    } catch (e: any) {
      if (!opts?.silent) {
        setOrdersError(e?.message || 'Network error loading orders');
        setOrders([]);
      }
    } finally {
      if (!opts?.silent) setOrdersLoading(false);
    }
  }, [user, showToast, soundEnabled, setActiveTab]);

  const loadLowStock = useCallback(async () => {
    if (!user?.id) return;
    try {
      const res = await fetch('/api/admin/users?view=low_stock', {
        headers: authHeaders(user),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const data = await res.json();
        const hash = JSON.stringify(data?.alerts || []) + ':' + JSON.stringify(data?.holds || {});
        if (hash !== lowStockHashRef.current) {
          lowStockHashRef.current = hash;
          if (Array.isArray(data?.alerts)) setLowStockAlerts(data.alerts);
          if (data?.holds) setActiveStockHolds(data.holds);
        }
      }
    } catch {}
  }, [user]);

  const loadAnalytics = useCallback(async (opts?: { fresh?: boolean }) => {
    if (!user?.id) return;
    setAnalyticsLoading(true);
    try {
      const q = new URLSearchParams({
        range: String(analyticsRange),
        ...(opts?.fresh ? { fresh: 'true' } : {}),
      });
      const res = await fetch(`/api/admin/analytics?${q.toString()}`, {
        headers: authHeaders(user),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const data = await res.json();
        setAnalytics(data);
      }
    } catch {}
    finally {
      setAnalyticsLoading(false);
    }
  }, [user, analyticsRange]);

  // ── System Health / Observability
  const [systemHealth, setSystemHealth] = useState({
    healthy: true,
    deadLetterCount: 0,
    stalePendingRefunds: 0,
    dailyRefundPercent: 0,
    dailyOrdersCount: 0,
    dailyRefundsCount: 0,
    workers: [] as any[],
  });

  const loadSystemHealth = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch('/api/health?telemetry=1', {
        headers: authHeaders(user),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) {
        const data = await res.json();
        setSystemHealth({
          healthy: data.status === 'ok' || data.workersHealthy === true,
          deadLetterCount: data.pendingDeadLetterWebhooks || 0,
          stalePendingRefunds: data.stalePendingRefunds || 0,
          dailyRefundPercent: data.dailyRefundPercent || 0,
          dailyOrdersCount: data.dailyOrdersCount || 0,
          dailyRefundsCount: data.dailyRefundsCount || 0,
          workers: data.workers || [],
        });
      }
    } catch (_) {}
  }, [user]);

  // Initial load
  useEffect(() => {
    if (user && isAdmin) {
      loadLiveOrders();
      loadAnalytics();
      loadLowStock();
      loadContent();
      loadSystemHealth();
      loadWaitingSupport();
    }
  }, [user, isAdmin, loadLiveOrders, loadAnalytics, loadLowStock, loadContent, loadSystemHealth, loadWaitingSupport]);

  // Real-time synchronization for stock, orders, and checkout holds
  useEffect(() => {
    if (!user || !isAdmin) return;

    let active = true;
    let esStock: EventSource | null = null;
    let esOrders: EventSource | null = null;

    const connectStockStream = () => {
      if (!active) return;
      try {
        esStock = new EventSource('/api/stock/stream');
        esStock.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'STOCK_CHANGED' || data.type === 'CATALOG_CHANGED') {
              loadLowStock();
              // NOTE: Do NOT call refreshProducts here. The StoreContext already
              // has its own SSE listener that handles STOCK_CHANGED and CATALOG_CHANGED.
              // Calling it here too causes a duplicate refresh → flickering.
            }
          } catch (_) {}
        };
        esStock.onerror = () => {
          try {
            esStock?.close();
          } catch (_) {}
          if (active) {
            setTimeout(connectStockStream, 8000);
          }
        };
      } catch (_) {}
    };
    connectStockStream();

    const connectOrdersStream = () => {
      if (!active) return;
      try {
        const streamUrl = '/api/orders/stream';
        esOrders = new EventSource(streamUrl);
        esOrders.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'ORDER_CREATED' || data.type === 'ORDER_UPDATED' || data.type === 'REFRESH') {
              loadLiveOrders({ fromStream: true, silent: true });
              loadLowStock();
              loadAnalytics();
              // Don't call refreshProducts here — StoreContext handles product state via its SSE.
            }
          } catch (_) {}
        };
        esOrders.onerror = () => {
          try {
            esOrders?.close();
          } catch (_) {}
          if (active) {
            setTimeout(connectOrdersStream, 4000);
          }
        };
      } catch (_) {}
    };
    connectOrdersStream();

    // Cross-tab and multi-window order live sync bus
    let bcOrders: BroadcastChannel | null = null;
    try {
      if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
        bcOrders = new BroadcastChannel('bpg_orders_bus');
        bcOrders.onmessage = () => {
          loadLiveOrders({ fromStream: true, silent: true });
          loadLowStock();
          loadAnalytics();
        };
      }
    } catch (_) {}

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'bpg_orders_sync_signal') {
        loadLiveOrders({ fromStream: true, silent: true });
        loadLowStock();
        loadAnalytics();
      }
    };
    window.addEventListener('storage', handleStorage);

    // Guaranteed safety-net dual sync:
    // Silent 8-second poll ensures admin never misses an order even if SSE stream was suspended or closed
    const pollInterval = setInterval(() => {
      loadLowStock();
      loadLiveOrders({ fromStream: true, silent: true });
    }, 8000);

    // Instant sync when administrator focuses or returns to the dashboard tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadLiveOrders({ fromStream: true, silent: true });
        loadLowStock();
        loadWaitingSupport();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleVisibilityChange);

    return () => {
      active = false;
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleVisibilityChange);
      window.removeEventListener('storage', handleStorage);
      try { bcOrders?.close(); } catch (_) {}
      if (esStock) esStock.close();
      if (esOrders) esOrders.close();
    };
  }, [user, isAdmin, loadLowStock, loadLiveOrders, loadAnalytics, loadWaitingSupport]);

  const broadcastOrderSignal = (detail?: any) => {
    if (typeof window === 'undefined') return;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('bpg_orders_bus');
        bc.postMessage({ type: 'ORDER_MUTATED', detail, timestamp: Date.now() });
        bc.close();
      }
      localStorage.setItem('bpg_orders_sync_signal', Date.now().toString());
    } catch (_) {}
  };

  // Manual stock hold release handler (Restores reserved stock immediately)
  const handleReleaseHold = async (holdGroupId: string, bookTitle: string) => {
    if (!user) return;
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(user) },
        body: JSON.stringify({ action: 'release_hold', holdGroupId }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`🔓 Hold released for "${bookTitle}". Copies restored to rack!`);
        loadLowStock();
      } else {
        showToast(`❌ ${data.error || 'Failed to release hold'}`);
      }
    } catch {
      showToast('❌ Network error releasing hold');
    }
  };

  // Order status update handler
  const handleUpdateOrderStatus = async (order: Order, newStatus: string, displayLabel?: string) => {
    if (!user) return;
    try {
      const res = await fetch('/api/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(user) },
        body: JSON.stringify({
          orderId: order.orderId || order.id,
          status: newStatus,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`✅ Order #${order.orderId} marked as ${displayLabel || newStatus}`);
        broadcastOrderSignal({ orderId: order.orderId || order.id, status: newStatus });
        loadLiveOrders();
      } else {
        showToast(`❌ ${data.error || 'Update failed'}`);
      }
    } catch {
      showToast('❌ Network error updating order status');
    }
  };

  // AWB assignment & correction handler
  const handleAssignAwb = async (orderId: string, awb: string) => {
    if (!user) return false;
    const cleanAwb = awb.trim().toUpperCase();
    if (!cleanAwb) {
      showToast('Please enter an ST Courier docket number');
      return false;
    }
    const currentOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
    const isAdvanced =
      currentOrder &&
      (currentOrder.orderStatus === 'In Transit' ||
        currentOrder.orderStatus === 'Out for Delivery' ||
        currentOrder.orderStatus === 'Delivered');
    const targetStatus = isAdvanced ? currentOrder.orderStatus : 'Dispatched';

    try {
      const res = await fetch('/api/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(user) },
        body: JSON.stringify({
          orderId,
          awbNumber: cleanAwb,
          trackingNumber: cleanAwb,
          courierName: 'ST Courier Express',
          trackingUrl: `https://stcourier.com/track/shipment?docket=${encodeURIComponent(cleanAwb)}`,
          status: targetStatus,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.isAwbCorrection) {
          showToast(`✏️ AWB corrected to ${cleanAwb} for Order #${currentOrder?.orderId || orderId}`);
        } else {
          showToast(`🚚 ST Courier AWB ${cleanAwb} assigned & dispatched`);
        }
        broadcastOrderSignal({ orderId, awb: cleanAwb, status: targetStatus });
        // Optimistically update orders list immediately so UI changes without network wait
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId || o.orderId === orderId
              ? {
                  ...o,
                  trackingNumber: cleanAwb,
                  awbNumber: cleanAwb,
                  trackingUrl: `https://stcourier.com/track/shipment?docket=${encodeURIComponent(cleanAwb)}`,
                  orderStatus: targetStatus,
                }
              : o
          )
        );
        loadLiveOrders({ silent: true });
        return true;
      } else {
        const errorMsg = data?.error || 'Failed to assign AWB';
        showToast(`❌ ${errorMsg}`);
        const err = new Error(errorMsg);
        (err as any).isHandled = true;
        throw err;
      }
    } catch (e: any) {
      if (!e?.isHandled) {
        showToast(`❌ Network error assigning AWB: ${e?.message || 'Check connection'}`);
      }
      throw e;
    }
  };

  // Dedicated AWB clear handler (for misassigned dockets or swaps)
  const handleClearAwb = async (orderId: string) => {
    if (!user) return false;
    try {
      const res = await fetch('/api/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders(user) },
        body: JSON.stringify({
          orderId,
          clearAwb: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(`🗑️ AWB unassigned/cleared for Order #${orderId}`);
        broadcastOrderSignal({ orderId, awb: '', status: 'Packed' });
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId || o.orderId === orderId
              ? {
                  ...o,
                  trackingNumber: '',
                  awbNumber: '',
                  trackingUrl: '',
                }
              : o
          )
        );
        loadLiveOrders({ silent: true });
        return true;
      } else {
        showToast(`❌ ${data?.error || 'Failed to clear AWB'}`);
        return false;
      }
    } catch (e: any) {
      showToast(`❌ Network error clearing AWB: ${e?.message || 'Check connection'}`);
      return false;
    }
  };

  // Cancel order handler
  const handleCancelOrder = async (orderId: string, reason?: string) => {
    if (!user) return false;
    const cancelReason = reason || prompt('Please enter cancellation reason for student records:');
    if (!cancelReason) return false;
    try {
      const res = await fetch('/api/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(user) },
        body: JSON.stringify({ orderId, reason: cancelReason }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`🛑 Order #${orderId} cancelled & stock released`);
        broadcastOrderSignal({ orderId, status: 'CANCELLED' });
        loadLiveOrders();
        return true;
      } else {
        showToast(`❌ ${data.error || 'Failed to cancel order'}`);
        return false;
      }
    } catch {
      showToast('❌ Network error cancelling order');
      return false;
    }
  };

  // Return order handler (Delivered or In-Transit order returns & RTO)
  const handleReturnOrder = async (
    orderId: string,
    reason?: string,
    refund: boolean = true,
    restoreStock: boolean = true
  ) => {
    if (!user) return false;
    try {
      const res = await fetch('/api/orders/return', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(user) },
        body: JSON.stringify({
          orderId,
          reason: reason || 'Admin processed return / RTO',
          refund,
          restoreStock,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(`↩️ Order #${orderId} marked as Returned (${data.refunded ? 'Refunded via Razorpay' : 'No refund'})`);
        loadLiveOrders();
        return true;
      } else {
        showToast(`❌ ${data.error || 'Failed to process return'}`);
        return false;
      }
    } catch {
      showToast('❌ Network error processing return');
      return false;
    }
  };

  // CSV Export for GST & Audit
  const handleExportCsv = () => {
    if (!orders || orders.length === 0) {
      showToast('No orders to export');
      return;
    }
    const headers = ['Order ID', 'Date & Time (IST)', 'Customer Name', 'Phone', 'City', 'Pincode', 'Amount (INR)', 'Payment Method', 'Payment Status', 'Courier Status', 'ST Courier AWB'];
    const rows = orders.map((o) => [
      `"${o.orderId}"`,
      `"${o.createdAt || ''}"`,
      `"${o.customerName.replace(/"/g, '""')}"`,
      `"${o.customerPhone}"`,
      `"${o.city}"`,
      `"${o.pincode}"`,
      o.totalAmount,
      `"${o.paymentMethod}"`,
      `"${o.paymentStatus}"`,
      `"${o.courierStatus}"`,
      `"${o.trackingNumber || ''}"`,
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Blessing_Power_Guide_GST_Ledger_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('📥 GST Ledger CSV exported successfully');
  };

  // Pending count for sidebar badge
  const pendingCount = useMemo(() => {
    return orders.filter((o) => adminFulfillmentBucket(o) === 'pending').length;
  }, [orders]);

  if (!user || !isAdmin) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex flex-col items-center justify-center p-4">
        <div className="bg-white p-8 rounded-3xl border border-slate-200 max-w-md w-full text-center space-y-4 shadow-xl">
          <BrandLogo size={56} className="mx-auto shadow-md" />
          <h1 className="font-bold text-xl text-slate-900">Blessing Power Guide — Staff Portal</h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            Administrator authentication required to manage bookstore orders, book inventory, and courier dispatches.
          </p>
          <button
            type="button"
            onClick={() => setIsAuthOpen(true)}
            className="w-full py-3 bg-[#2874f0] hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-md"
          >
            Sign In with Staff Account
          </button>
          <button
            type="button"
            onClick={() => router.push('/')}
            className="text-xs text-slate-500 hover:text-slate-900 font-medium block mx-auto cursor-pointer"
          >
            ← Return to Bookstore
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 flex">
      {/* ─── Sidebar ─────────────────────────────────────────────────────────── */}
      <AdminSidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        pendingOrdersCount={pendingCount}
        lowStockCount={lowStockAlerts.length}
        waitingSupportCount={waitingSupportCount}
        isOpenMobile={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
        onLogout={() => {
          logoutUser();
          router.push('/');
        }}
      />

      {/* ─── Main Content Canvas ─────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Sticky Header */}
        <AdminHeader
          activeTab={activeTab}
          soundEnabled={soundEnabled}
          onToggleSound={() => {
            const next = !soundEnabled;
            setSoundEnabled(next);
            soundUnlockedRef.current = next;
            if (next) playAdminNewOrderBeep();
            showToast(next ? '🔔 Order chime ON (Played test chime)' : '🔕 Sound notifications muted');
          }}
          onRefresh={() => {
            void loadLiveOrders();
            void loadAnalytics();
            void loadLowStock();
            void loadContent();
            void loadWaitingSupport();
            showToast('🔄 Store records refreshed');
          }}
          isRefreshing={ordersLoading || analyticsLoading}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
          userEmail={user?.email}
        />

        {/* Dynamic Section Views */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {/* SECTION A: OVERVIEW */}
          {activeTab === 'overview' && (
            <OverviewSection
              analytics={analytics}
              orders={orders}
              lowStockItems={lowStockAlerts}
              activeStockHolds={activeStockHolds}
              onNavigate={(tab) => setActiveTab(tab)}
              onReleaseHold={handleReleaseHold}
            />
          )}

          {/* SECTION: LIVE CUSTOMER SUPPORT */}
          {activeTab === 'support' && (
            <LiveSupportSection
              user={user}
              onShowToast={showToast}
              playChime={playAdminNewOrderBeep}
            />
          )}

          {/* SECTION B: ORDERS */}
          {activeTab === 'orders' && (
            <OrdersSection
              orders={orders}
              ordersLoading={ordersLoading}
              products={products}
              onRefreshOrders={loadLiveOrders}
              onOrderUpdated={(updated) => {
                setOrders((prev) =>
                  prev.map((o) =>
                    o.id === updated.id ||
                    o.orderId === updated.orderId ||
                    (updated.orderId && o.id === updated.orderId) ||
                    (updated.id && o.orderId === updated.id)
                      ? { ...o, ...updated }
                      : o
                  )
                );
                ordersHashRef.current = '';
              }}
              onUpdateStatus={async (orderId, newStatus) => {
                const o = orders.find((x) => x.orderId === orderId || x.id === orderId);
                if (o) {
                  const isUnpack = newStatus.toLowerCase().includes('confirm') || newStatus.toLowerCase().includes('unpack');
                  const isPack = newStatus.toLowerCase().includes('pack');
                  if ((isUnpack || isPack) && isDispatchedOrShipped(o)) {
                    showToast(`❌ Order #${o.orderId} is already dispatched. Dispatched orders cannot be changed to ${newStatus}.`);
                    return;
                  }
                  const label = isUnpack ? 'Unpacked (Confirmed)' : newStatus;
                  await handleUpdateOrderStatus(
                    o,
                    newStatus,
                    label
                  );
                }
              }}
              onAssignAwb={handleAssignAwb}
              onClearAwb={handleClearAwb}
              onCancelOrder={handleCancelOrder}
              onShowToast={showToast}
            />
          )}

          {/* SECTION: ABANDONED CARTS */}
          {activeTab === 'abandoned' && (
            <AbandonedCartsSection
              authHeaders={authHeaders(user)}
              onShowToast={showToast}
            />
          )}

          {/* SECTION C: COURIER & LOGISTICS */}
          {activeTab === 'courier' && (
            <CourierSection
              orders={orders}
              onRefresh={loadLiveOrders}
              onShowToast={showToast}
              authHeaders={authHeaders(user)}
            />
          )}

          {/* SECTION D: CATALOG & STOCK */}
          {activeTab === 'catalog' && (
            <CatalogSection
              products={products}
              activeStockHolds={activeStockHolds}
              onReleaseHold={handleReleaseHold}
              onUpdateProduct={updateProductInDb}
              onAddNewProduct={addNewProductToDb}
              onDeleteProduct={deleteProductFromDb}
              onShowToast={showToast}
              authHeaders={authHeaders(user)}
            />
          )}

          {/* SECTION: COUPONS & DISCOUNTS */}
          {activeTab === 'coupons' && (
            <CouponsSection />
          )}

          {/* SECTION E: CUSTOMERS */}
          {activeTab === 'users' && user && (
            <AdminUsersTab user={user} showToast={showToast} />
          )}

          {/* SECTION F: STORE FAQS & NOTICES */}
          {activeTab === 'reviews' && (
            <div className="space-y-6">
              {/* FAQs & Store Notices */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-base text-slate-900">Student FAQs & Store Notices</h3>
                    <p className="text-xs text-slate-500 mt-0.5">Edit help center questions and student guide announcements</p>
                  </div>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const r = await fetch('/api/content', {
                      method: 'POST',
                      headers: authHeaders(user),
                      body: JSON.stringify({ question: newFaqQ, answer: newFaqA, display_order: faqs.length + 1 }),
                    });
                    if (r.ok) {
                      showToast('✅ FAQ published to storefront');
                      setNewFaqQ('');
                      setNewFaqA('');
                      loadContent();
                    } else {
                      const d = await r.json();
                      showToast(`❌ ${d.error || 'Failed'}`);
                    }
                  }}
                  className="space-y-3 text-xs"
                >
                  <input
                    value={newFaqQ}
                    onChange={(e) => setNewFaqQ(e.target.value)}
                    placeholder="Question or Notice Title (e.g. When will Class 10 Tamil guide dispatch?)"
                    required
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#2874f0] focus:bg-white transition-all text-slate-900"
                  />
                  <textarea
                    value={newFaqA}
                    onChange={(e) => setNewFaqA(e.target.value)}
                    placeholder="Clear answer or delivery explanation..."
                    required
                    rows={3}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#2874f0] focus:bg-white transition-all text-slate-900"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2.5 text-xs font-bold text-white bg-[#2874f0] hover:bg-blue-700 rounded-xl transition-colors cursor-pointer shadow-xs"
                  >
                    Publish FAQ
                  </button>
                </form>

                <div className="space-y-2 max-h-80 overflow-y-auto custom-scrollbar pt-2">
                  {faqs.map((f) => (
                    <div key={f.id} className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 hover:bg-slate-50 transition-colors">
                      <div className="flex justify-between gap-3">
                        <p className="text-xs font-bold text-slate-900">{f.question}</p>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!confirm('Delete this FAQ from website?')) return;
                            await fetch(`/api/content?id=${encodeURIComponent(f.id)}`, { method: 'DELETE', headers: authHeaders(user) });
                            loadContent();
                            showToast('🗑️ FAQ deleted');
                          }}
                          className="text-xs font-bold text-red-600 hover:underline cursor-pointer shrink-0"
                        >
                          Delete
                        </button>
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">{f.answer}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* SECTION G: REVENUE & GST REPORTS */}
          {activeTab === 'analytics' && (
            <AnalyticsSection
              analytics={analytics}
              analyticsLoading={analyticsLoading}
              analyticsRange={analyticsRange}
              onSetRange={setAnalyticsRange}
              onRefresh={() => void loadAnalytics({ fresh: true })}
              onExportCsv={handleExportCsv}
              orders={orders}
              onToast={showToast}
            />
          )}

          {/* SECTION H: SECURITY & AUDIT TRAIL */}
          {activeTab === 'audit' && user && (
            <AdminAuditTab user={user} showToast={showToast} />
          )}
        </main>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={null}>
      <AdminPageInner />
    </Suspense>
  );
}
