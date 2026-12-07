'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  IndianRupee,
  TrendingUp,
  ShoppingCart,
  Calendar,
  Download,
  RefreshCw,
  Award,
  CreditCard,
  Clock,
  Package,
  CheckCircle2,
  FileSpreadsheet,
  ArrowUpRight,
  Zap,
  MapPin,
  Filter,
} from 'lucide-react';
import {
  GstOrderLike,
  GstEligibilityScope,
  GstUqcOption,
  getAvailableGstMonths,
  formatMonthLabel,
  filterGstEligibleOrders,
  generateGstr1HsnCsv,
  generateGstr1B2csCsv,
  generateDetailedGstLedgerCsv,
  triggerCsvDownload,
} from '@/lib/gstExport';

export interface AnalyticsSummary {
  totalOrders: number;
  totalRevenue: number;
  avgOrderValue: number;
  paidOrders: number;
  todayOrders: number;
  todayRevenue: number;
  monthOrders?: number;
  monthRevenue?: number;
  razorpayOrders?: number;
  razorpayRevenue?: number;
  whatsappOrders?: number;
  whatsappRevenue?: number;
  todayRazorpayOrders?: number;
  todayRazorpayRevenue?: number;
  todayWhatsAppOrders?: number;
  todayWhatsAppRevenue?: number;
  cancelledOrders?: number;
  cancelledRevenue?: number;
}

export interface DailyPoint {
  day: string;
  orders: number;
  revenue: number;
}

export interface MethodBreakdown {
  method: string;
  count: number;
  revenue: number;
}

export interface StatusBreakdown {
  status: string;
  count: number;
  revenue: number;
}

export interface TopProduct {
  title: string;
  totalQty: number;
  totalRevenue: number;
  orderCount: number;
}

export interface MonthlyTrendPoint {
  month: string;
  orders: number;
  revenue: number;
}

export interface HourlyPoint {
  hour: number;
  orders: number;
}

export interface AnalyticsData {
  summary: AnalyticsSummary;
  daily: DailyPoint[];
  paymentMethods: MethodBreakdown[];
  orderStatuses: StatusBreakdown[];
  paymentStatuses: StatusBreakdown[];
  topProducts: TopProduct[];
  monthlyTrend?: MonthlyTrendPoint[];
  hourly?: HourlyPoint[];
  range: number;
  error?: string;
  dbDisconnected?: boolean;
}

interface AnalyticsSectionProps {
  analytics: AnalyticsData | null;
  analyticsLoading: boolean;
  analyticsRange: number;
  onSetRange: (days: number) => void;
  onRefresh: () => void;
  onExportCsv: () => void;
  orders?: GstOrderLike[];
  onToast?: (msg: string) => void;
}

const fmt = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const formatDayLabel = (dayStr: string, opts?: Intl.DateTimeFormatOptions) => {
  if (!dayStr) return '';
  const iso = dayStr.includes('T') ? dayStr : `${dayStr}T12:00:00+05:30`;
  return new Date(iso).toLocaleDateString('en-IN', opts || { day: 'numeric', month: 'short' });
};

export default function AnalyticsSection({
  analytics,
  analyticsLoading,
  analyticsRange,
  onSetRange,
  onRefresh,
  onExportCsv,
  orders = [],
  onToast,
}: AnalyticsSectionProps) {
  const [chartMode, setChartMode] = useState<'revenue' | 'orders'>('revenue');
  const [hoveredPoint, setHoveredPoint] = useState<DailyPoint | null>(null);

  // GSTR-1 Portal Filing Filters
  const availableGstMonths = useMemo(() => getAvailableGstMonths(orders), [orders]);
  const [gstMonth, setGstMonth] = useState<string>('ALL');
  const [gstScope, setGstScope] = useState<GstEligibilityScope>('paid_active');
  const [gstUqc, setGstUqc] = useState<GstUqcOption>('BOU-BOOKS');

  useEffect(() => {
    if (availableGstMonths.length > 0 && gstMonth === 'ALL') {
      setGstMonth(availableGstMonths[0]);
    }
  }, [availableGstMonths]); // eslint-disable-line react-hooks/exhaustive-deps

  const eligibleGstOrders = useMemo(
    () => filterGstEligibleOrders(orders, gstMonth, gstScope),
    [orders, gstMonth, gstScope]
  );

  const hsnData = useMemo(
    () => generateGstr1HsnCsv(eligibleGstOrders, gstUqc),
    [eligibleGstOrders, gstUqc]
  );

  const b2csData = useMemo(
    () => generateGstr1B2csCsv(eligibleGstOrders),
    [eligibleGstOrders]
  );

  const handleDownloadHsn = () => {
    if (eligibleGstOrders.length === 0) {
      onToast?.('No eligible orders for selected GST period');
      return;
    }
    const suffix = gstMonth === 'ALL' ? 'ALL' : gstMonth;
    triggerCsvDownload(hsnData.csv, `Blessing_GSTR1_HSN_4901_${suffix}.csv`);
    onToast?.('📥 GSTR-1 HSN Summary CSV downloaded');
  };

  const handleDownloadB2cs = () => {
    if (eligibleGstOrders.length === 0) {
      onToast?.('No eligible orders for selected GST period');
      return;
    }
    const suffix = gstMonth === 'ALL' ? 'ALL' : gstMonth;
    triggerCsvDownload(b2csData.csv, `Blessing_GSTR1_B2CS_${suffix}.csv`);
    onToast?.('📥 GSTR-1 B2CS State Summary CSV downloaded');
  };

  const handleDownloadDetailedGst = () => {
    if (eligibleGstOrders.length === 0) {
      onExportCsv();
      return;
    }
    const suffix = gstMonth === 'ALL' ? 'ALL' : gstMonth;
    const csv = generateDetailedGstLedgerCsv(eligibleGstOrders);
    triggerCsvDownload(csv, `Blessing_Detailed_GST_Ledger_${suffix}.csv`);
    onToast?.('📥 Detailed GST Audit Ledger CSV downloaded');
  };

  const summary = analytics?.summary || {
    totalOrders: 0,
    totalRevenue: 0,
    avgOrderValue: 0,
    paidOrders: 0,
    todayOrders: 0,
    todayRevenue: 0,
    monthOrders: 0,
    monthRevenue: 0,
    razorpayOrders: 0,
    razorpayRevenue: 0,
    whatsappOrders: 0,
    whatsappRevenue: 0,
    todayRazorpayOrders: 0,
    todayRazorpayRevenue: 0,
    todayWhatsAppOrders: 0,
    todayWhatsAppRevenue: 0,
    cancelledOrders: 0,
    cancelledRevenue: 0,
  };

  const daily = analytics?.daily || [];
  const topProducts = analytics?.topProducts || [];
  const paymentMethods = analytics?.paymentMethods || [];
  const orderStatuses = analytics?.orderStatuses || [];
  const monthlyTrend = analytics?.monthlyTrend || [];
  const hourly = analytics?.hourly || [];

  // Computed metrics
  const paidConversionRate = useMemo(() => {
    if (!summary.totalOrders) return 0;
    return Math.round((summary.paidOrders / summary.totalOrders) * 100);
  }, [summary]);

  const peakDay = useMemo(() => {
    if (!daily.length) return null;
    return daily.reduce((max, cur) => (cur.revenue > max.revenue ? cur : max), daily[0]);
  }, [daily]);

  const peakHour = useMemo(() => {
    if (!hourly.length) return null;
    return hourly.reduce((max, cur) => (cur.orders > max.orders ? cur : max), hourly[0]);
  }, [hourly]);

  const totalCatalogRevenue = useMemo(() => {
    return topProducts.reduce((acc, p) => acc + Number(p.totalRevenue || 0), 0) || summary.totalRevenue || 1;
  }, [topProducts, summary.totalRevenue]);

  return (
    <div className="space-y-6">
      {/* ─── Top Control & Export Bar ────────────────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
        <div>
          <h2 className="font-bold text-base text-slate-900 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-[#2874f0]" />
            Revenue Analytics & Sales Intelligence
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time bookstore sales velocity, student order habits, and GST tax ledger
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onRefresh}
            disabled={analyticsLoading}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${analyticsLoading ? 'animate-spin text-[#2874f0]' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadHsn}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            title="Download GSTR-1 Table 12 HSN Summary CSV (HSN 4901)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>HSN CSV</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadB2cs}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            title="Download GSTR-1 Table 7 B2CS State Summary CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span>B2CS CSV</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadDetailedGst}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            title="Download Detailed Order-by-Order Audit CSV"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Detailed Ledger</span>
          </button>

          {/* Time range quick filters */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            {[7, 14, 30, 90, 180].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onSetRange(d)}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                  analyticsRange === d
                    ? 'bg-[#2874f0] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ─── Executive KPI Cards ─────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Gross Revenue */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs hover:border-slate-300 transition-all">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium mb-2">
            <span className="uppercase tracking-wider font-bold text-[10px]">TOTAL REVENUE</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <p className="font-bold text-2xl text-slate-900 tracking-tight">
            {fmt(summary.totalRevenue)}
          </p>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
            <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-1.5 py-0.5 rounded">
              AOV: {fmt(summary.avgOrderValue)}
            </span>
            <span>avg per order</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] mt-2.5 pt-2 border-t border-slate-100">
            <span className="font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded" title="Online Razorpay gateway payments — matches Razorpay dashboard">
              🌐 Razorpay: {fmt(summary.razorpayRevenue || 0)}
            </span>
            {Boolean(summary.whatsappRevenue) && (
              <span className="font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded" title="Manual WhatsApp phone orders">
                💬 WhatsApp: {fmt(summary.whatsappRevenue || 0)}
              </span>
            )}
            {Boolean(summary.cancelledOrders) && (
              <span className="font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded" title="Cancelled orders subtracted from revenue">
                ✕ {summary.cancelledOrders} Cancelled (Minus)
              </span>
            )}
          </div>
        </div>

        {/* Total Orders & Conversion */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs hover:border-slate-300 transition-all">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium mb-2">
            <span className="uppercase tracking-wider font-bold text-[10px]">TOTAL ORDERS</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-[#2874f0] flex items-center justify-center">
              <ShoppingCart className="w-4 h-4" />
            </div>
          </div>
          <p className="font-bold text-2xl text-slate-900 tracking-tight">
            {summary.totalOrders}
          </p>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
            <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-1.5 py-0.5 rounded">
              {paidConversionRate}% Paid
            </span>
            <span>{summary.paidOrders} confirmed orders</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] mt-2.5 pt-2 border-t border-slate-100">
            <span className="font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
              🌐 {summary.razorpayOrders || 0} Online
            </span>
            {Boolean(summary.whatsappOrders) && (
              <span className="font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                💬 {summary.whatsappOrders || 0} WhatsApp
              </span>
            )}
          </div>
        </div>

        {/* Today's Sales Velocity */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs hover:border-slate-300 transition-all">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium mb-2">
            <span className="uppercase tracking-wider font-bold text-[10px]">TODAY&apos;S VELOCITY</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Zap className="w-4 h-4" />
            </div>
          </div>
          <p className="font-bold text-2xl text-amber-600 tracking-tight">
            {fmt(summary.todayRevenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            <strong className="text-slate-900 font-bold">{summary.todayOrders}</strong> paid order(s) placed today
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] mt-2.5 pt-2 border-t border-slate-100">
            <span className="font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
              🌐 {summary.todayRazorpayOrders || 0} Online ({fmt(summary.todayRazorpayRevenue || 0)})
            </span>
            {Boolean(summary.todayWhatsAppOrders) && (
              <span className="font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                💬 {summary.todayWhatsAppOrders || 0} WhatsApp ({fmt(summary.todayWhatsAppRevenue || 0)})
              </span>
            )}
          </div>
        </div>

        {/* Current Month */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs hover:border-slate-300 transition-all">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium mb-2">
            <span className="uppercase tracking-wider font-bold text-[10px]">MONTHLY RUN-RATE</span>
            <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
              <Calendar className="w-4 h-4" />
            </div>
          </div>
          <p className="font-bold text-2xl text-slate-900 tracking-tight">
            {fmt(summary.monthRevenue || summary.totalRevenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            <strong className="text-slate-900 font-bold">{summary.monthOrders || summary.totalOrders}</strong> orders this calendar month
          </p>
        </div>
      </div>

      {/* ─── Main Daily Sales Volume Chart ──────────────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm text-slate-900 uppercase tracking-wider">
              Daily Sales Volume ({analyticsRange} Days)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Hover over bars to inspect daily revenue and order volume
            </p>
          </div>

          <div className="flex items-center gap-3">
            {peakDay && peakDay.revenue > 0 && (
              <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-bold bg-amber-50 border border-amber-200 text-amber-800 px-2.5 py-1 rounded-lg">
                <span>Peak: {fmt(peakDay.revenue)}</span>
                <span className="text-amber-500">({formatDayLabel(peakDay.day, { day: 'numeric', month: 'short' })})</span>
              </span>
            )}

            {/* Mode switch: Revenue vs Orders */}
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setChartMode('revenue')}
                className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                  chartMode === 'revenue' ? 'bg-[#2874f0] text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                Revenue (₹)
              </button>
              <button
                type="button"
                onClick={() => setChartMode('orders')}
                className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                  chartMode === 'orders' ? 'bg-[#2874f0] text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                Orders Count
              </button>
            </div>
          </div>
        </div>

        {/* Hover inspector tooltip badge */}
        <div className="h-6 flex items-center">
          {hoveredPoint ? (
            <div className="text-xs font-bold text-slate-900 flex items-center gap-2 bg-blue-50 px-3 py-1 rounded-lg border border-blue-200">
              <Calendar className="w-3.5 h-3.5 text-blue-600" />
              <span>{formatDayLabel(hoveredPoint.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}:</span>
              <span className="text-[#2874f0]">{fmt(hoveredPoint.revenue)}</span>
              <span className="text-slate-500">({hoveredPoint.orders} orders)</span>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400 italic">Hover any date bar to view details</span>
          )}
        </div>

        {/* Interactive SVG Bar Chart */}
        <div className="w-full overflow-x-auto pb-2 custom-scrollbar">
          {daily.length === 0 ? (
            <div className="flex items-center justify-center h-44 text-xs text-slate-400 bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
              No sales recorded for this timeframe
            </div>
          ) : (
            (() => {
              const height = 180;
              const maxValue = Math.max(
                ...daily.map((d) => (chartMode === 'revenue' ? d.revenue : d.orders)),
                1
              );
              const barW = Math.max(8, Math.min(32, Math.floor(720 / daily.length) - 4));
              const gap = Math.max(4, Math.floor(720 / daily.length) - barW);
              const chartWidth = Math.max(daily.length * (barW + gap), 400);

              return (
                <svg width={chartWidth} height={height + 34} className="block select-none">
                  {/* Horizontal grid lines */}
                  {[0.25, 0.5, 0.75, 1].map((ratio) => (
                    <line
                      key={ratio}
                      x1={0}
                      y1={height - height * ratio}
                      x2={chartWidth}
                      y2={height - height * ratio}
                      stroke="#f1f5f9"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                    />
                  ))}

                  {/* Bars */}
                  {daily.map((d, i) => {
                    const value = chartMode === 'revenue' ? d.revenue : d.orders;
                    const barH = Math.max(4, Math.round((value / maxValue) * height));
                    const x = i * (barW + gap);
                    const y = height - barH;
                    const isToday = i === daily.length - 1;
                    const isPeak = d === peakDay;
                    const isHovered = hoveredPoint?.day === d.day;

                    let fillColor = '#93c5fd';
                    if (isToday) fillColor = '#2874f0';
                    if (isPeak && chartMode === 'revenue') fillColor = '#3b82f6';
                    if (isHovered) fillColor = '#1d4ed8';

                    return (
                      <g
                        key={d.day}
                        onMouseEnter={() => setHoveredPoint(d)}
                        onMouseLeave={() => setHoveredPoint(null)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={x}
                          y={y}
                          width={barW}
                          height={barH}
                          rx={4}
                          fill={fillColor}
                          className="transition-colors duration-150"
                        />
                        {/* Date label (spaced out) */}
                        {i % Math.max(1, Math.floor(daily.length / 8)) === 0 && (
                          <text
                            x={x + barW / 2}
                            y={height + 20}
                            textAnchor="middle"
                            fontSize={10}
                            fill="#64748b"
                            fontWeight="600"
                          >
                            {formatDayLabel(d.day, {
                              day: 'numeric',
                              month: 'short',
                            })}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              );
            })()
          )}
        </div>
      </div>

      {/* ─── Row 2: MoM Monthly Trend & Peak Hourly Heatmap ──────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Month-Over-Month Rolling Growth */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-xs text-slate-500 uppercase tracking-wider">
                6-Month Revenue Trajectory (MoM)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">Month-by-month sales progression</p>
            </div>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>

          {monthlyTrend.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-8">Historical trend data computing…</p>
          ) : (
            <div className="space-y-3.5">
              {monthlyTrend.map((m, idx) => {
                const maxMoM = Math.max(...monthlyTrend.map((t) => t.revenue), 1);
                const percent = Math.round((m.revenue / maxMoM) * 100);
                return (
                  <div key={idx} className="space-y-1.5">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-slate-900">{m.month}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-slate-500 font-medium">{m.orders} orders</span>
                        <strong className="text-slate-900 font-black">{fmt(m.revenue)}</strong>
                      </div>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-blue-500 to-[#2874f0] rounded-full transition-all duration-500"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Peak Order Hours Heatmap */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-xs text-slate-500 uppercase tracking-wider">
                Peak Shopping Hours (24H Heatmap)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {peakHour ? `Busiest rush: ${peakHour.hour}:00 (${peakHour.orders} orders)` : 'Student ordering traffic by time of day'}
              </p>
            </div>
            <Clock className="w-4 h-4 text-[#2874f0]" />
          </div>

          {hourly.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-8">Order timeline aggregating…</p>
          ) : (
            <div className="pt-2">
              <div className="grid grid-cols-12 gap-1.5 items-end h-28 border-b border-slate-200 pb-2">
                {Array.from({ length: 24 }).map((_, h) => {
                  const match = hourly.find((hp) => hp.hour === h);
                  const orders = match?.orders || 0;
                  const maxH = Math.max(...hourly.map((hp) => hp.orders), 1);
                  const barH = Math.max(6, Math.round((orders / maxH) * 88));
                  const isPeak = match === peakHour && orders > 0;

                  return (
                    <div key={h} className="flex flex-col items-center gap-1 group relative">
                      <div
                        className={`w-full rounded-t-sm transition-all duration-200 ${
                          isPeak
                            ? 'bg-amber-500'
                            : orders > 0
                            ? 'bg-blue-400 group-hover:bg-[#2874f0]'
                            : 'bg-slate-100'
                        }`}
                        style={{ height: `${barH}px` }}
                      />
                      {/* Tooltip */}
                      <span className="absolute -top-7 hidden group-hover:block bg-slate-900 text-white text-[9px] px-1.5 py-0.5 rounded shadow-sm z-10 whitespace-nowrap">
                        {h}:00 - {orders} orders
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] text-slate-400 font-bold pt-2">
                <span>12 AM</span>
                <span>6 AM</span>
                <span>12 PM</span>
                <span>6 PM</span>
                <span>11 PM</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ─── Row 3: Top Selling Books & Payment Methods ─────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Selling Products Leaderboard */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-xs text-slate-500 uppercase tracking-wider">
                Top Selling Guide Books
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">Ranked by unit volume and gross store revenue</p>
            </div>
            <Award className="w-4 h-4 text-amber-500" />
          </div>

          <div className="space-y-3">
            {topProducts.slice(0, 7).map((tp, idx) => {
              const revPercent = Math.round((Number(tp.totalRevenue) / totalCatalogRevenue) * 100);
              return (
                <div key={idx} className="pb-3 border-b border-slate-100 last:border-0 last:pb-0">
                  <div className="flex justify-between items-start text-xs gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                        idx === 0 ? 'bg-amber-100 text-amber-800' : idx === 1 ? 'bg-slate-200 text-slate-700' : 'bg-slate-100 text-slate-600'
                      }`}>
                        #{idx + 1}
                      </span>
                      <span className="font-bold text-slate-900 truncate" title={tp.title}>
                        {tp.title}
                      </span>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-black text-slate-900 block">{fmt(tp.totalRevenue)}</span>
                      <span className="text-[11px] text-slate-500">{tp.totalQty} sold ({tp.orderCount} orders)</span>
                    </div>
                  </div>
                  {/* Share indicator */}
                  <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                    <div
                      className="h-full bg-[#2874f0] rounded-full"
                      style={{ width: `${Math.max(revPercent, 3)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Payment Methods & Order Fulfillment */}
        <div className="space-y-6">
          {/* Payment Methods Breakdown */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-bold text-xs text-slate-500 uppercase tracking-wider">
                  Payment Channels & Gateway Split
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">UPI, Debit/Credit Card, NetBanking & COD</p>
              </div>
              <CreditCard className="w-4 h-4 text-[#2874f0]" />
            </div>

            <div className="space-y-3">
              {paymentMethods.map((pm, idx) => {
                const percent = summary.totalRevenue > 0 ? Math.round((pm.revenue / summary.totalRevenue) * 100) : 0;
                return (
                  <div key={idx} className="space-y-1">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-slate-900 capitalize">{pm.method}</span>
                      <span className="font-medium text-slate-500">
                        {pm.count} orders ({fmt(pm.revenue)})
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full"
                        style={{ width: `${Math.max(percent, 2)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Order Fulfillment Status */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-bold text-xs text-slate-500 uppercase tracking-wider">
                  Fulfillment Status Breakdown
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">Orders by delivery pipeline stage</p>
              </div>
              <Package className="w-4 h-4 text-amber-600" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              {orderStatuses.map((st, idx) => (
                <div key={idx} className="bg-slate-50 p-3 rounded-xl border border-slate-200/60">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block truncate">
                    {st.status}
                  </span>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-base font-black text-slate-900">{st.count}</span>
                    <span className="text-[11px] font-semibold text-slate-500">{fmt(st.revenue)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ─── GSTR-1 Return Filing & Portal CSV Export Center ─────────────────────── */}
      <div className="bg-gradient-to-br from-slate-900 to-[#001B3A] text-white rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 bg-emerald-500/20 text-emerald-400 px-3 py-1 rounded-full text-xs font-bold border border-emerald-500/30">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>GSTR-1 Portal Direct Upload Formats (HSN 4901 &bull; 0% Exempt)</span>
            </div>
            <h3 className="font-black text-xl text-white">GSTR-1 Monthly Return Filing &amp; CA Ledger</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Export ready-to-upload CSV files formatted strictly for the GST Portal / GST Offline Tool (Table 12 HSN Summary &amp; Table 7 B2CS State Summary), plus the full order-by-order audit ledger.
            </p>
          </div>

          {/* Filter Controls */}
          <div className="flex flex-wrap items-center gap-2.5 bg-white/5 p-3 rounded-2xl border border-white/10">
            <div className="flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Select GST Filing Month"
                value={gstMonth}
                onChange={(e) => setGstMonth(e.target.value)}
                className="bg-slate-800 text-white text-xs font-bold px-3 py-1.5 rounded-lg border border-white/15 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="ALL">All Months</option>
                {availableGstMonths.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(m)} ({m})
                  </option>
                ))}
              </select>
            </div>

            <select
              aria-label="Order Eligibility Scope"
              value={gstScope}
              onChange={(e) => setGstScope(e.target.value as GstEligibilityScope)}
              className="bg-slate-800 text-white text-xs font-bold px-3 py-1.5 rounded-lg border border-white/15 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
            >
              <option value="paid_active">Paid &amp; Confirmed Sales</option>
              <option value="delivered_only">Delivered Orders Only</option>
              <option value="all_active">All Active (Excl. Cancelled)</option>
            </select>

            <select
              aria-label="Select HSN UQC Code"
              value={gstUqc}
              onChange={(e) => setGstUqc(e.target.value as GstUqcOption)}
              className="bg-slate-800 text-white text-xs font-bold px-3 py-1.5 rounded-lg border border-white/15 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
            >
              <option value="BOU-BOOKS">UQC: BOU-BOOKS</option>
              <option value="NOS-NUMBERS">UQC: NOS-NUMBERS</option>
            </select>
          </div>
        </div>

        {/* Live Previews of the 2 Official GSTR-1 Sheets */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Format 1: HSN Table 12 Preview */}
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                    Format 1 &bull; Table 12
                  </span>
                  <h4 className="font-extrabold text-sm text-white">HSN-wise Summary of Outward Supplies</h4>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  {eligibleGstOrders.length} orders
                </span>
              </div>

              <div className="overflow-x-auto rounded-xl bg-slate-950/60 border border-white/10 p-3">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="text-slate-400 border-b border-white/10">
                      <th className="pb-1.5 pr-3 font-semibold">HSN</th>
                      <th className="pb-1.5 pr-3 font-semibold">Description</th>
                      <th className="pb-1.5 pr-3 font-semibold">UQC</th>
                      <th className="pb-1.5 pr-3 font-semibold text-right">Total Qty</th>
                      <th className="pb-1.5 pr-3 font-semibold text-right">Total Value</th>
                      <th className="pb-1.5 pr-3 font-semibold text-right">Taxable Value</th>
                      <th className="pb-1.5 font-semibold text-right">Rate / Taxes</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="text-white font-bold">
                      <td className="pt-2 pr-3 font-mono text-emerald-400">{hsnData.summary.hsn}</td>
                      <td className="pt-2 pr-3">{hsnData.summary.description}</td>
                      <td className="pt-2 pr-3 font-mono text-slate-300">{hsnData.summary.uqc}</td>
                      <td className="pt-2 pr-3 text-right">{hsnData.summary.totalQuantity}</td>
                      <td className="pt-2 pr-3 text-right text-emerald-300">{fmt(hsnData.summary.totalValue)}</td>
                      <td className="pt-2 pr-3 text-right text-emerald-300">{fmt(hsnData.summary.taxableValue)}</td>
                      <td className="pt-2 text-right font-mono text-slate-400">0% / ₹0</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadHsn}
              className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>DOWNLOAD HSN SUMMARY (.CSV)</span>
            </button>
          </div>

          {/* Format 2: B2CS Table 7 Preview */}
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                    Format 2 &bull; Table 7
                  </span>
                  <h4 className="font-extrabold text-sm text-white">B2C (Others) Summary by Place Of Supply</h4>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  {b2csData.rows.length} {b2csData.rows.length === 1 ? 'State' : 'States'}
                </span>
              </div>

              <div className="overflow-x-auto max-h-36 overflow-y-auto rounded-xl bg-slate-950/60 border border-white/10 p-3">
                {b2csData.rows.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-3">
                    No eligible orders for selected period &amp; filter.
                  </p>
                ) : (
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="text-slate-400 border-b border-white/10">
                        <th className="pb-1.5 pr-3 font-semibold">Type</th>
                        <th className="pb-1.5 pr-3 font-semibold">Place Of Supply</th>
                        <th className="pb-1.5 pr-3 font-semibold text-center">Rate</th>
                        <th className="pb-1.5 pr-3 font-semibold text-right">Orders</th>
                        <th className="pb-1.5 font-semibold text-right">Taxable Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {b2csData.rows.map((row) => (
                        <tr key={row.placeOfSupply} className="text-white font-bold">
                          <td className="py-1.5 pr-3 font-mono text-sky-400">{row.type}</td>
                          <td className="py-1.5 pr-3">{row.placeOfSupply}</td>
                          <td className="py-1.5 pr-3 text-center text-slate-400">{row.rate}</td>
                          <td className="py-1.5 pr-3 text-right text-slate-300">{row.orderCount}</td>
                          <td className="py-1.5 text-right text-sky-300">{fmt(row.taxableValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadB2cs}
              className="w-full py-3 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-xl font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>DOWNLOAD B2CS SUMMARY (.CSV)</span>
            </button>
          </div>
        </div>

        {/* Footer row for Detailed CA Audit Ledger */}
        <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            Need row-by-row invoice numbers, student details, and ST Courier AWB numbers for your Chartered Accountant?
          </p>
          <button
            type="button"
            onClick={handleDownloadDetailedGst}
            className="px-5 py-2.5 bg-white hover:bg-slate-100 text-slate-900 rounded-xl font-black text-xs flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer shrink-0"
          >
            <Download className="w-4 h-4 text-[#2874f0]" />
            <span>DOWNLOAD DETAILED ORDER LEDGER (.CSV)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
