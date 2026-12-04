'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { orderLabel } from '@/lib/orderLabel';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';
import RevenueChart from '@/components/RevenueChart';
import OrdersChart from '@/components/OrdersChart';
import CopyButton from '@/components/CopyButton';
import GettingStarted from '@/components/GettingStarted';

type Range = 'today' | 'last7' | 'thismonth' | 'lastmonth';

type Order = {
  id: string;
  total: number;
  status: string;
  table_number: number | null;
  tab_id?: string | null;
  tab_number?: number | null;
  created_at: string;
  handled_by: string;
  is_paid: boolean;
  order_items: { item_name: string; quantity: number; price: number }[];
};
type Staff = { id: string; name: string; role: string };
type DailyData = { date: string; revenue: number; orders: number };
type VoidEntry = {
  id: string;
  item_name: string;
  quantity: number;
  price: number;
  void_reason: string | null;
  voided_while_served: boolean | null;
  voided_at: string | null;
  voided_by: string | null;
};

function fmt(n: number) {
  return '₦' + n.toLocaleString('en-NG', { minimumFractionDigits: 0 });
}
function startOf(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).toISOString();
}

// Derive today's business_day date string from the ends_at timestamptz.
// Subtracting 12 hours from ends_at gives a moment that falls on the
// correct local calendar date for all timezones where business_day_start
// is between 00:00 and 12:00 local time.
function todayBdFromWindow(endsAt: string): string {
  return new Date(new Date(endsAt).getTime() - 12 * 3600 * 1000)
    .toISOString()
    .split('T')[0];
}

function getRangeDates(range: Range, todayBd: string): { startDate: string; endDate: string } {
  const today = new Date(todayBd + 'T12:00:00Z');
  switch (range) {
    case 'today':
      return { startDate: todayBd, endDate: todayBd };
    case 'last7': {
      const start = new Date(today);
      start.setUTCDate(start.getUTCDate() - 6);
      return { startDate: start.toISOString().split('T')[0], endDate: todayBd };
    }
    case 'thismonth': {
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
      return { startDate: start.toISOString().split('T')[0], endDate: todayBd };
    }
    case 'lastmonth': {
      const y = today.getUTCFullYear();
      const m = today.getUTCMonth();
      return {
        startDate: new Date(Date.UTC(y, m - 1, 1)).toISOString().split('T')[0],
        endDate:   new Date(Date.UTC(y, m,     0)).toISOString().split('T')[0],
      };
    }
  }
}

// Generate every date string in [startDate, endDate] inclusive.
function buildDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cur = new Date(startDate + 'T12:00:00Z');
  const end = new Date(endDate   + 'T12:00:00Z');
  while (cur <= end) {
    dates.push(cur.toISOString().split('T')[0]);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

// Label for use in chart subtitles and section headings.
function rangeLabel(range: Range): string {
  if (range === 'today')     return 'today';
  if (range === 'last7')     return 'last 7 days';
  if (range === 'thismonth') return 'this month';
  return 'last month';
}

// XAxis tick formatter for each range.
// date arg is an ISO date string like '2026-11-30'.
function getTickFormatter(range: Range): (d: string) => string {
  if (range === 'today') return () => 'Today';
  if (range === 'last7') {
    return (d: string) =>
      new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short' });
  }
  // This month / Last month: show day-of-month number only.
  return (d: string) => String(new Date(d + 'T12:00:00Z').getUTCDate());
}

export default function AnalyticsPage() {
  const restaurant = useRestaurant();
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>('today');
  const rangeRef = useRef<Range>('today');
  useEffect(() => { rangeRef.current = range; }, [range]);

  // Range-scoped figures (follow the range selector).
  const [paidRevenue,    setPaidRevenue]    = useState(0);
  const [paidCount,      setPaidCount]      = useState(0);
  const [unpaidRevenue,  setUnpaidRevenue]  = useState(0);
  const [unpaidCount,    setUnpaidCount]    = useState(0);
  const [rangeOrderCount, setRangeOrderCount] = useState(0);

  // All-time figures (independent of range).
  const [totalOrders,  setTotalOrders]  = useState(0);
  const [totalRevenue, setTotalRevenue] = useState(0);

  const [chartData,    setChartData]    = useState<DailyData[]>([]);
  const [staff,        setStaff]        = useState<Staff[]>([]);
  const [waiterStats,  setWaiterStats]  = useState<
    Record<string, { orders: number; revenue: number; paidRevenue: number }>
  >({});
  const [counterStats, setCounterStats] = useState<{
    orders: number; revenue: number; paidRevenue: number;
  }>({ orders: 0, revenue: 0, paidRevenue: 0 });
  const [bestSellers,  setBestSellers]  = useState<{ name: string; qty: number; revenue: number }[]>([]);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [todaysVoids,  setTodaysVoids]  = useState<VoidEntry[]>([]);
  const [staffNameMap, setStaffNameMap] = useState<Record<string, string>>({});
  const [customerOrderingEnabled, setCustomerOrderingEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    if (!restaurant) return;
    const supabase = createClient();
    supabase
      .from('restaurants')
      .select('customer_ordering_enabled')
      .eq('id', restaurant.id)
      .single()
      .then(({ data }) => {
        setCustomerOrderingEnabled(
          (data as { customer_ordering_enabled?: boolean } | null)?.customer_ordering_enabled ?? true
        );
      });
  }, [restaurant?.id]);

  async function handleOrderingToggle(value: boolean) {
    if (!restaurant) return;
    setCustomerOrderingEnabled(value);
    const supabase = createClient();
    const { error } = await supabase
      .from('restaurants')
      .update({ customer_ordering_enabled: value })
      .eq('id', restaurant.id);
    if (error) setCustomerOrderingEnabled(!value);
  }

  // Reload data whenever restaurant or range changes.
  // On mount, loading = true so the spinner shows until first load.
  // On range change (after mount), we do not re-set loading, so old data
  // stays visible while new data fetches — no flash.
  useEffect(() => {
    if (!restaurant) return;
    load(restaurant.id, range);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurant?.id, range]);

  // Realtime subscription (re-subscribes only when restaurant changes).
  useEffect(() => {
    if (!restaurant) return;
    const supabase = createClient();
    const rid = restaurant.id;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    function onVisible() {
      if (document.visibilityState === 'visible') load(rid, rangeRef.current);
    }
    document.addEventListener('visibilitychange', onVisible);

    (async () => {
      const { data: { session: _sess } } = await supabase.auth.getSession();
      const _rt = (supabase as any).realtime;
      console.log('[Realtime/dashboard] pre-subscribe diag', {
        hasSession: !!_sess,
        accessTokenLen: _sess?.access_token?.length ?? 0,
        realtimeTokenLen: (_rt?.accessTokenValue?.length ?? 0),
        realtimeUrl: _rt?.endpointURL?.() ?? _rt?.realtimeUrl ?? 'unknown',
      });
      channel = supabase
        .channel(`dashboard-${rid}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders',
            filter: `restaurant_id=eq.${rid}` }, () => load(rid, rangeRef.current))
        .subscribe((status, err) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.error('[Realtime/dashboard] channel failed:', status, err);
          }
        });
    })();

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (channel) supabase.removeChannel(channel);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurant?.id]);

  async function load(restaurantId: string, activeRange: Range) {
    const supabase = createClient();

    // business_day_window gives us the timestamp bounds of today's business day.
    // We use it for two purposes:
    //   1. Derive today's business_day date string (for range calculations).
    //   2. Keep the today's-voids section scoped by voided_at timestamp.
    const { data: winRows } = await supabase.rpc('business_day_window', { p_restaurant_id: restaurantId });
    type WinRow = { starts_at: string; ends_at: string };
    const win = Array.isArray(winRows) && winRows[0] ? winRows[0] as WinRow : null;

    const todayBd = win?.ends_at
      ? todayBdFromWindow(win.ends_at)
      : new Date().toISOString().split('T')[0];

    // For today's voids, we still filter by voided_at timestamp (voided_at has
    // no business_day column, so we use the window timestamps directly).
    const winStart = win?.starts_at ?? startOf(new Date());
    const winEnd   = win?.ends_at   ?? startOf(new Date(Date.now() + 86400000));

    const { startDate, endDate } = getRangeDates(activeRange, todayBd);

    const [
      { data: rangeOrders },
      { data: allOrders, count: orderCount },
      { data: rangeItems },
      { data: recent },
      { data: staffList },
      { data: voidItems },
    ] = await Promise.all([
      // All orders in the selected range.  business_day is used for filtering
      // so the boundary respects the restaurant's timezone and business_day_start.
      supabase.from('orders')
        .select('id, total, handled_by, is_paid, status, source, business_day')
        .eq('restaurant_id', restaurantId)
        .eq('is_test', false)
        .gte('business_day', startDate)
        .lte('business_day', endDate),

      // All-time orders — excludes cancelled so the tile count is meaningful.
      // All-time revenue = paid + non-cancelled only (matches the original intent).
      supabase.from('orders')
        .select('total, is_paid, status', { count: 'exact' })
        .eq('restaurant_id', restaurantId)
        .eq('is_test', false)
        .neq('status', 'cancelled'),

      // Best sellers in range — excludes voided items, cancelled orders, and test orders.
      supabase.from('order_items')
        .select('item_name, quantity, price, item_status, orders!inner(restaurant_id, status, business_day, is_test)')
        .eq('orders.restaurant_id', restaurantId)
        .eq('orders.is_test', false)
        .neq('item_status', 'voided')
        .neq('orders.status', 'cancelled')
        .gte('orders.business_day', startDate)
        .lte('orders.business_day', endDate),

      // Recent orders — always the last 10 by time, not range-scoped.
      supabase.from('orders')
        .select('id, total, status, table_number, tab_id, tab_number, created_at, handled_by, is_paid, order_items(item_name, quantity, price)')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(10),

      supabase.from('staff')
        .select('id, name, role')
        .eq('restaurant_id', restaurantId)
        .order('name'),

      // Today's voids — scoped to the current business day by voided_at timestamp.
      // Not range-dependent: voids always show today's removals.
      supabase.from('order_items')
        .select('id, item_name, quantity, price, void_reason, voided_while_served, voided_at, voided_by, orders!inner(restaurant_id)')
        .eq('orders.restaurant_id', restaurantId)
        .eq('item_status', 'voided')
        .gte('voided_at', winStart)
        .lt('voided_at', winEnd)
        .order('voided_at', { ascending: false }),
    ]);

    // ── Range-scoped figures ───────────────────────────────────────────────────

    type RangeOrder = {
      id: string; total: number; handled_by: string;
      is_paid: boolean; status: string; source: string; business_day: string;
    };
    const active = (rangeOrders ?? [] as RangeOrder[]).filter(
      (o: RangeOrder) => o.status !== 'cancelled'
    );
    const paid   = active.filter(o => o.is_paid);
    const unpaid = active.filter(o => !o.is_paid);

    setPaidRevenue(paid.reduce((s, o) => s + (o.total || 0), 0));
    setPaidCount(paid.length);
    setUnpaidRevenue(unpaid.reduce((s, o) => s + (o.total || 0), 0));
    setUnpaidCount(unpaid.length);
    setRangeOrderCount(active.length);

    // Build chart data: one slot per date in range, bucket by business_day.
    const dateMap: Record<string, DailyData> = {};
    buildDateRange(startDate, endDate).forEach(d => {
      dateMap[d] = { date: d, revenue: 0, orders: 0 };
    });

    // Waiter / counter performance for the range.
    const ws: Record<string, { orders: number; revenue: number; paidRevenue: number }> = {};
    const cs = { orders: 0, revenue: 0, paidRevenue: 0 };

    (active as RangeOrder[]).forEach(o => {
      if (dateMap[o.business_day]) {
        dateMap[o.business_day].orders++;
        if (o.is_paid) dateMap[o.business_day].revenue += o.total || 0;
      }
      if (o.source === 'counter') {
        cs.orders++;
        cs.revenue += o.total || 0;
        if (o.is_paid) cs.paidRevenue += o.total || 0;
      } else if (o.handled_by) {
        if (!ws[o.handled_by]) ws[o.handled_by] = { orders: 0, revenue: 0, paidRevenue: 0 };
        ws[o.handled_by].orders++;
        ws[o.handled_by].revenue += o.total || 0;
        if (o.is_paid) ws[o.handled_by].paidRevenue += o.total || 0;
      }
    });

    setChartData(Object.values(dateMap));
    setWaiterStats(ws);
    setCounterStats(cs);

    // ── All-time figures ───────────────────────────────────────────────────────

    type AllRow = { total: number; is_paid: boolean; status: string };
    // orderCount already excludes cancelled (the query filters it out).
    setTotalOrders(orderCount ?? 0);
    // All-time revenue: paid, non-cancelled orders.
    const allRev = (allOrders ?? [] as AllRow[])
      .filter((o: AllRow) => o.is_paid)
      .reduce((s: number, o: AllRow) => s + (o.total || 0), 0);
    setTotalRevenue(allRev);

    // ── Best sellers ───────────────────────────────────────────────────────────

    const totals: Record<string, { qty: number; revenue: number }> = {};
    (rangeItems ?? []).forEach(
      (i: { item_name: string; quantity: number; price: number }) => {
        // Voided items and cancelled-order items already excluded by the query.
        if (!totals[i.item_name]) totals[i.item_name] = { qty: 0, revenue: 0 };
        totals[i.item_name].qty     += i.quantity;
        totals[i.item_name].revenue += i.quantity * i.price;
      }
    );
    setBestSellers(
      Object.entries(totals)
        .map(([name, v]) => ({ name, ...v }))
        .sort((a, b) => b.qty - a.qty)
        .slice(0, 5)
    );

    // ── Shared / static ───────────────────────────────────────────────────────

    setRecentOrders((recent ?? []) as Order[]);
    setStaff((staffList ?? []).filter((s: Staff) => s.role === 'waiter'));
    const nameMap: Record<string, string> = {};
    (staffList ?? []).forEach((s: Staff) => { nameMap[s.id] = s.name; });
    setStaffNameMap(nameMap);
    setTodaysVoids((voidItems ?? []) as VoidEntry[]);
    setLoading(false);
  }

  if (!restaurant) {
    return <div className="flex items-center justify-center h-96 text-[#6B6570] text-sm">No restaurant found.</div>;
  }

  const totalRevInRange  = paidRevenue + unpaidRevenue;
  const tickFmt          = getTickFormatter(range);

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-[#F0EDE8] text-2xl font-bold tracking-tight">{restaurant.name}</h1>
        <p className="text-[#6B6570] text-sm mt-1">
          {new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
      </div>

      {/* Your customer menu card */}
      {restaurant.slug && (() => {
        const menuUrl = `https://app.virtualwaitress.com/${restaurant.slug}/1`;
        return (
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5 mb-6">
            <h3 className="text-[#F0EDE8] text-sm font-semibold mb-1">Your customer menu</h3>
            <p className="text-[#6B6570] text-xs mb-4">Customers scan this to see what you sell.</p>
            <div className="flex items-center gap-3 flex-wrap mb-3">
              <a
                href={menuUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#9a9098] text-xs hover:text-[#F0EDE8] transition-colors flex-1 truncate min-w-0"
              >
                {menuUrl}
              </a>
              <CopyButton text={menuUrl} />
            </div>
            <Link href="/dashboard/qr" className="text-brand text-xs hover:underline transition-colors">
              Print QR codes
            </Link>
            {customerOrderingEnabled !== null && (
              <div className="mt-4 pt-4 border-t border-white/[0.06] flex items-start justify-between gap-4">
                <p className="text-[#6B6570] text-xs leading-relaxed">
                  Also let customers order from their phone without calling a waiter. Most bars leave this off.
                </p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={customerOrderingEnabled}
                  onClick={() => handleOrderingToggle(!customerOrderingEnabled)}
                  className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 ${
                    customerOrderingEnabled ? 'bg-brand' : 'bg-white/[0.12]'
                  }`}
                >
                  <span className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform absolute top-0.5 ${
                    customerOrderingEnabled ? 'translate-x-5' : 'translate-x-0.5'
                  }`} />
                </button>
              </div>
            )}
          </div>
        );
      })()}

      <GettingStarted restaurantId={restaurant.id} />

      {loading ? (
        <div className="flex items-center gap-2 text-[#6B6570] text-sm">
          <span className="w-4 h-4 border-2 border-[#6B6570] border-t-transparent rounded-full animate-spin" />
          Loading analytics…
        </div>
      ) : (
        <>
          {/* Range selector */}
          <div className="flex items-center justify-end mb-4">
            <div className="inline-flex items-center gap-0.5 bg-[#161616] border border-white/[0.06] rounded-xl p-1">
              {(['today', 'last7', 'thismonth', 'lastmonth'] as const).map(r => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    range === r
                      ? 'bg-brand/15 text-brand'
                      : 'text-[#6B6570] hover:text-[#9a9098]'
                  }`}
                >
                  {r === 'today' ? 'Today' :
                   r === 'last7' ? 'Last 7 days' :
                   r === 'thismonth' ? 'This month' : 'Last month'}
                </button>
              ))}
            </div>
          </div>

          {/* KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-6">
            {/* Taken in range — is_paid=true, status != cancelled, is_test=false */}
            <KpiCard
              label={range === 'today' ? 'Taken today' : 'Taken'}
              value={fmt(paidRevenue)}
              sub={`${paidCount} order${paidCount !== 1 ? 's' : ''}`}
              accent
            />
            {/* Owed in range — is_paid=false, status != cancelled, is_test=false */}
            <KpiCard
              label="Owed"
              value={fmt(unpaidRevenue)}
              sub={`${unpaidCount} order${unpaidCount !== 1 ? 's' : ''}`}
            />
            {/* Taken plus owed in range, with order count */}
            <KpiCard
              label={range === 'today' ? 'Taken plus owed today' : 'Taken plus owed'}
              value={fmt(totalRevInRange)}
              sub={`${rangeOrderCount} order${rangeOrderCount !== 1 ? 's' : ''}`}
            />
            {/* All-time orders — excludes cancelled; revenue = paid only */}
            <KpiCard
              label="All-time orders"
              value={totalOrders.toLocaleString()}
              sub={fmt(totalRevenue) + ' paid'}
            />
          </div>

          {/* Charts row */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 mb-4">

            {/* Revenue area chart */}
            <div className="lg:col-span-3 bg-[#161616] border border-white/[0.06] rounded-2xl p-5">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h2 className="text-[#F0EDE8] text-sm font-semibold">Revenue</h2>
                  <p className="text-[#4a4a4a] text-xs mt-0.5 capitalize">{rangeLabel(range)} · Naira · paid only</p>
                </div>
                <span className="text-[#F0EDE8] text-lg font-bold">{fmt(paidRevenue)}</span>
              </div>
              <RevenueChart data={chartData} tickFormatter={tickFmt} />
            </div>

            {/* Orders bar chart */}
            <div className="lg:col-span-2 bg-[#161616] border border-white/[0.06] rounded-2xl p-5">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h2 className="text-[#F0EDE8] text-sm font-semibold">Orders</h2>
                  <p className="text-[#4a4a4a] text-xs mt-0.5 capitalize">{rangeLabel(range)}</p>
                </div>
                <span className="text-[#F0EDE8] text-lg font-bold">{rangeOrderCount}</span>
              </div>
              <OrdersChart data={chartData} tickFormatter={tickFmt} />
            </div>
          </div>

          {/* Bottom row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">

            {/* Staff performance */}
            <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5">
              <h2 className="text-[#F0EDE8] text-sm font-semibold mb-4">
                Staff Performance{' '}
                <span className="text-[#4a4a4a] font-normal capitalize">({rangeLabel(range)} · value handled / paid)</span>
              </h2>
              {staff.length === 0 ? (
                <p className="text-[#4a4a4a] text-sm">No staff added yet.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {staff
                    .sort((a, b) => (waiterStats[b.id]?.revenue ?? 0) - (waiterStats[a.id]?.revenue ?? 0))
                    .map((w, idx) => {
                      const s = waiterStats[w.id] ?? { orders: 0, revenue: 0, paidRevenue: 0 };
                      const maxRev = Math.max(...staff.map(st => waiterStats[st.id]?.revenue ?? 0), 1);
                      const barPct = Math.round((s.revenue / maxRev) * 100);
                      return (
                        <Link key={w.id} href={`/dashboard/staff/${w.id}`} className="block group rounded-xl hover:bg-white/[0.03] transition-colors -mx-2 px-2 py-1.5">
                          <div className="flex items-center justify-between mb-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[#4a4a4a] text-xs w-3">{idx + 1}</span>
                              <div className="w-7 h-7 rounded-full bg-brand/15 flex items-center justify-center shrink-0">
                                <span className="text-brand text-xs font-bold">{w.name.charAt(0).toUpperCase()}</span>
                              </div>
                              <p className="text-[#F0EDE8] text-sm font-medium group-hover:underline">{w.name}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="text-right">
                                <p className="text-[#F0EDE8] text-sm font-semibold">{fmt(s.revenue)}</p>
                                <p className="text-[#6B6570] text-xs">
                                  {s.orders} order{s.orders !== 1 ? 's' : ''}{' '}·{' '}
                                  <span className="text-emerald-400/70">{fmt(s.paidRevenue)} paid</span>
                                </p>
                              </div>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-[#4a4a4a] group-hover:text-[#9a9098] transition-colors shrink-0">
                                <polyline points="9 18 15 12 9 6"/>
                              </svg>
                            </div>
                          </div>
                          <div className="ml-5 h-1 rounded-full bg-white/[0.05] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-brand/60 transition-all"
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        </Link>
                      );
                    })}
                  {counterStats.orders > 0 && (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[#4a4a4a] text-xs w-3"></span>
                          <div className="w-7 h-7 rounded-full bg-white/[0.04] flex items-center justify-center shrink-0">
                            <span className="text-[#6B6570] text-xs font-bold">C</span>
                          </div>
                          <p className="text-[#6B6570] text-sm font-medium">Counter entry</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[#F0EDE8] text-sm font-semibold">{fmt(counterStats.revenue)}</p>
                          <p className="text-[#6B6570] text-xs">
                            {counterStats.orders} order{counterStats.orders !== 1 ? 's' : ''}{' '}·{' '}
                            <span className="text-emerald-400/70">{fmt(counterStats.paidRevenue)} paid</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Best sellers */}
            <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5">
              <h2 className="text-[#F0EDE8] text-sm font-semibold mb-4">
                Best Sellers{' '}
                <span className="text-[#4a4a4a] font-normal capitalize">({rangeLabel(range)} · excl. voided &amp; cancelled)</span>
              </h2>
              {bestSellers.length === 0 ? (
                <p className="text-[#4a4a4a] text-sm">No orders yet.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {bestSellers.map((item, idx) => {
                    const maxQty = bestSellers[0].qty;
                    const barPct = Math.round((item.qty / maxQty) * 100);
                    return (
                      <div key={item.name}>
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-3">
                            <span className="text-[#4a4a4a] text-xs font-mono w-4 text-right">{idx + 1}</span>
                            <span className="text-[#F0EDE8] text-sm truncate max-w-[160px]">{item.name}</span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-[#6B6570] text-xs">{item.qty}×</span>
                            <span className="text-[#9a9098] text-sm font-medium">{fmt(item.revenue)}</span>
                          </div>
                        </div>
                        <div className="ml-7 h-1 rounded-full bg-white/[0.05] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-brand/40 transition-all"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Voids today — always scoped to current business day regardless of range */}
          {todaysVoids.length > 0 && (
            <div className="bg-[#161616] border border-red-500/10 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-[#F0EDE8] text-sm font-semibold">Items removed today</h2>
                <span className="text-[#6B6570] text-xs">
                  {todaysVoids.length} item{todaysVoids.length !== 1 ? 's' : ''} · {fmt(todaysVoids.reduce((s, v) => s + v.quantity * v.price, 0))} removed
                </span>
              </div>
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm min-w-[540px]">
                  <thead>
                    <tr className="text-[#4a4a4a] text-xs uppercase tracking-wider border-b border-white/[0.05]">
                      <th className="text-left pb-3 font-medium pl-1">Time</th>
                      <th className="text-left pb-3 font-medium">Item</th>
                      <th className="text-left pb-3 font-medium">By</th>
                      <th className="text-left pb-3 font-medium">Reason</th>
                      <th className="text-right pb-3 font-medium pr-1">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {todaysVoids.map(v => (
                      <tr key={v.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 pl-1 text-[#4a4a4a] text-xs tabular-nums">
                          {v.voided_at ? new Date(v.voided_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '—'}
                        </td>
                        <td className="py-3 text-[#F0EDE8]">
                          {v.quantity}× {v.item_name}
                          {v.voided_while_served && (
                            <span className="ml-2 text-[0.65rem] font-semibold uppercase tracking-wide text-red-400 bg-red-400/10 px-1.5 py-0.5 rounded">
                              after serving
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-[#6B6570] text-xs">
                          {v.voided_by ? (staffNameMap[v.voided_by] ?? 'Unknown') : '—'}
                        </td>
                        <td className="py-3 text-[#6B6570] text-xs max-w-[160px] truncate">
                          {v.void_reason || '—'}
                        </td>
                        <td className="py-3 pr-1 text-right text-[#9a9098] font-semibold tabular-nums">
                          {fmt(v.quantity * v.price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Recent orders */}
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5">
            <h2 className="text-[#F0EDE8] text-sm font-semibold mb-4">Recent Orders</h2>
            {recentOrders.length === 0 ? (
              <p className="text-[#4a4a4a] text-sm">No orders yet.</p>
            ) : (
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm min-w-[560px]">
                  <thead>
                    <tr className="text-[#4a4a4a] text-xs uppercase tracking-wider border-b border-white/[0.05]">
                      <th className="text-left pb-3 font-medium pl-1">Order</th>
                      <th className="text-left pb-3 font-medium">Items</th>
                      <th className="text-left pb-3 font-medium">Payment</th>
                      <th className="text-right pb-3 font-medium">Total</th>
                      <th className="text-right pb-3 font-medium pr-1">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {recentOrders.map(order => (
                      <tr key={order.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 text-[#F0EDE8] pl-1">{orderLabel(order)}</td>
                        <td className="py-3 text-[#6B6570] max-w-[200px] truncate">
                          {order.order_items?.map(i => `${i.item_name} ×${i.quantity}`).join(', ') || '—'}
                        </td>
                        <td className="py-3"><PaymentCell order={order} /></td>
                        <td className="py-3 text-right text-[#9a9098] font-semibold">{fmt(order.total)}</td>
                        <td className="py-3 text-right text-[#4a4a4a] text-xs pr-1">
                          {new Date(order.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value, sub, accent }: {
  label: string; value: string; sub: string; accent?: boolean;
}) {
  return (
    <div className={`bg-[#161616] border rounded-2xl p-4 md:p-5 relative overflow-hidden ${
      accent ? 'border-brand/20' : 'border-white/[0.06]'
    }`}>
      {accent && (
        <div className="absolute top-0 left-0 w-1 h-full bg-brand rounded-l-2xl" />
      )}
      <p className="text-[#6B6570] text-xs font-medium uppercase tracking-wider mb-2 pl-1">{label}</p>
      <p className="text-[#F0EDE8] text-xl md:text-2xl font-bold tracking-tight mb-1 pl-1">{value}</p>
      <div className="flex items-center gap-1.5 pl-1">
        <span className="text-[#4a4a4a] text-xs">{sub}</span>
      </div>
    </div>
  );
}

function PaymentCell({ order }: { order: Order }) {
  if (order.status === 'cancelled') {
    return <span className="text-[#4a4a4a] text-xs font-medium">—</span>;
  }
  if (order.is_paid) {
    return (
      <span className="inline-flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
        <span className="text-emerald-400 text-xs font-semibold">Paid</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
      <span className="text-amber-400 text-xs font-semibold">Unpaid</span>
    </span>
  );
}
