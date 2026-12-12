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
import {
  type Range,
  todayBdFromWindow, todayFromTimezone,
  getRangeDates, buildDateRange,
  rangeLabel, rangeButtonLabel, rangeDateDisplay,
  getTickFormatter,
} from '@/lib/rangeUtils';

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


export default function AnalyticsPage() {
  const restaurant = useRestaurant();
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>('today');
  const rangeRef = useRef<Range>('today');
  useEffect(() => { rangeRef.current = range; }, [range]);
  useEffect(() => {
    activeRangeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [range]);
  const [todayBd, setTodayBd]     = useState<string>('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const activeRangeRef = useRef<HTMLButtonElement>(null);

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

    const tz = restaurant?.timezone;
    const resolvedTodayBd = win?.ends_at
      ? todayBdFromWindow(win.ends_at)
      : tz ? todayFromTimezone(tz) : null;

    if (!resolvedTodayBd) {
      setRangeError('Cannot work out today\'s business day. Go to Settings and set your venue timezone.');
      setLoading(false);
      return;
    }
    setRangeError(null);
    setTodayBd(resolvedTodayBd);
    const todayBd = resolvedTodayBd;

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
    return <div className="flex items-center justify-center h-96 text-ad-muted text-sm">No restaurant found.</div>;
  }

  const totalRevInRange  = paidRevenue + unpaidRevenue;
  const tickFmt          = getTickFormatter(range);

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">{restaurant.name}</h1>
        <p className="text-ad-muted text-sm mt-1">
          {new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
      </div>

      {/* Your customer menu card */}
      {restaurant.slug && (() => {
        const menuUrl = `https://app.virtualwaitress.com/${restaurant.slug}/1`;
        return (
          <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5 mb-6">
            <h3 className="text-foreground text-sm font-semibold mb-1">Your customer menu</h3>
            <p className="text-ad-muted text-xs mb-4">Customers scan this to see what you sell.</p>
            <div className="flex items-center gap-3 flex-wrap mb-3">
              <a
                href={menuUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-ad-muted text-xs hover:text-foreground transition-colors flex-1 truncate min-w-0"
              >
                {menuUrl}
              </a>
              <CopyButton text={menuUrl} />
            </div>
            <Link href="/dashboard/qr" className="text-brand text-xs hover:underline transition-colors">
              Print QR codes
            </Link>
            {customerOrderingEnabled !== null && (
              <button
                type="button"
                role="switch"
                aria-checked={customerOrderingEnabled}
                onClick={() => handleOrderingToggle(!customerOrderingEnabled)}
                className="mt-4 pt-4 border-t border-[var(--ad-border)] w-full flex items-start justify-between gap-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/50 rounded-xl"
              >
                <p className="text-ad-muted text-xs leading-relaxed">
                  Also let customers order from their phone without calling a waiter. Most bars leave this off.
                </p>
                <span className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${
                  customerOrderingEnabled ? 'bg-brand' : 'bg-white/[0.12]'
                }`}>
                  <span className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform absolute top-0.5 ${
                    customerOrderingEnabled ? 'translate-x-5' : 'translate-x-0.5'
                  }`} />
                </span>
              </button>
            )}
          </div>
        );
      })()}

      <GettingStarted restaurantId={restaurant.id} />

      {loading ? (
        <div className="flex items-center gap-2 text-ad-muted text-sm">
          <span className="w-4 h-4 border-2 border-[#877F8D] border-t-transparent rounded-full animate-spin" />
          Loading analytics…
        </div>
      ) : (
        <>
          {/* Range selector */}
          <div className="flex flex-col items-end gap-1 mb-4">
            <div className="range-scroller w-full flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth lg:w-auto lg:overflow-hidden lg:inline-flex lg:gap-0.5 lg:bg-ad-surface lg:border lg:border-[var(--ad-border)] lg:rounded-xl lg:p-1">
              {(['today', 'last7', 'last30', 'thismonth', 'lastmonth'] as const).map(r => (
                <button
                  key={r}
                  ref={range === r ? activeRangeRef : null}
                  onClick={() => setRange(r)}
                  className={`shrink-0 snap-start whitespace-nowrap rounded-xl font-medium transition-colors min-h-[44px] px-4 text-[15px] lg:min-h-0 lg:rounded-lg lg:px-3 lg:py-1.5 lg:text-xs ${
                    range === r
                      ? 'bg-brand/15 text-brand'
                      : 'text-ad-muted hover:text-ad-muted'
                  }`}
                >
                  {todayBd ? rangeButtonLabel(r, todayBd) : (
                    r === 'today' ? 'Today' : r === 'last7' ? 'Last 7 days' :
                    r === 'last30' ? 'Last 30 days' : r === 'thismonth' ? 'This month' : 'Last month'
                  )}
                </button>
              ))}
            </div>
            {todayBd && (() => {
              const { startDate, endDate } = getRangeDates(range, todayBd);
              return (
                <span className="text-ad-muted text-xs">{rangeDateDisplay(startDate, endDate)}</span>
              );
            })()}
            {rangeError && <span className="text-red-500 text-xs">{rangeError}</span>}
          </div>

          {/* KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-6">
            {/* Taken in range — is_paid=true, status != cancelled, is_test=false */}
            <KpiCard
              label={range === 'today' ? 'Money received today' : 'Money received'}
              value={fmt(paidRevenue)}
              sub={`${paidCount} order${paidCount !== 1 ? 's' : ''}`}
              accent
            />
            {/* Owed in range — is_paid=false, status != cancelled, is_test=false */}
            <KpiCard
              label="Money owed"
              value={fmt(unpaidRevenue)}
              sub={`${unpaidCount} order${unpaidCount !== 1 ? 's' : ''}`}
            />
            {/* Taken plus owed in range, with order count */}
            <KpiCard
              label={range === 'today' ? 'Total sales today' : 'Total sales'}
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
            <div className="lg:col-span-3 bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h2 className="text-foreground text-sm font-semibold">Revenue</h2>
                  <p className="text-ad-faint text-xs mt-0.5 capitalize">{rangeLabel(range, todayBd)} · Naira · paid only</p>
                </div>
                <span className="text-foreground text-lg font-bold">{fmt(paidRevenue)}</span>
              </div>
              <RevenueChart data={chartData} tickFormatter={tickFmt} />
            </div>

            {/* Orders bar chart */}
            <div className="lg:col-span-2 bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h2 className="text-foreground text-sm font-semibold">Orders</h2>
                  <p className="text-ad-faint text-xs mt-0.5 capitalize">{rangeLabel(range, todayBd)}</p>
                </div>
                <span className="text-foreground text-lg font-bold">{rangeOrderCount}</span>
              </div>
              <OrdersChart data={chartData} tickFormatter={tickFmt} />
            </div>
          </div>

          {/* Bottom row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">

            {/* Staff performance */}
            <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5">
              <h2 className="text-foreground text-sm font-semibold mb-4">
                Staff Performance{' '}
                <span className="text-ad-faint font-normal capitalize">({rangeLabel(range, todayBd)} · value handled / paid)</span>
              </h2>
              {staff.length === 0 ? (
                <p className="text-ad-faint text-sm">No staff added yet.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {staff
                    .sort((a, b) => (waiterStats[b.id]?.revenue ?? 0) - (waiterStats[a.id]?.revenue ?? 0))
                    .map((w, idx) => {
                      const s = waiterStats[w.id] ?? { orders: 0, revenue: 0, paidRevenue: 0 };
                      const maxRev = Math.max(...staff.map(st => waiterStats[st.id]?.revenue ?? 0), 1);
                      const barPct = Math.round((s.revenue / maxRev) * 100);
                      return (
                        <Link key={w.id} href={`/dashboard/staff/${w.id}`} className="block group rounded-xl hover:bg-[var(--ad-hover)] transition-colors -mx-2 px-2 py-1.5">
                          <div className="flex items-center justify-between mb-1">
                            <div className="flex items-center gap-2">
                              <span className="text-ad-faint text-xs w-3">{idx + 1}</span>
                              <div className="w-7 h-7 rounded-full bg-brand/15 flex items-center justify-center shrink-0">
                                <span className="text-brand text-xs font-bold">{w.name.charAt(0).toUpperCase()}</span>
                              </div>
                              <p className="text-foreground text-sm font-medium group-hover:underline">{w.name}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="text-right">
                                <p className="text-foreground text-sm font-semibold">{fmt(s.revenue)}</p>
                                <p className="text-ad-muted text-xs">
                                  {s.orders} order{s.orders !== 1 ? 's' : ''}{' '}·{' '}
                                  <span className="text-emerald-400/70">{fmt(s.paidRevenue)} paid</span>
                                </p>
                              </div>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-ad-faint group-hover:text-ad-muted transition-colors shrink-0">
                                <polyline points="9 18 15 12 9 6"/>
                              </svg>
                            </div>
                          </div>
                          <div className="ml-5 h-1 rounded-full bg-[var(--ad-hover)] overflow-hidden">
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
                          <span className="text-ad-faint text-xs w-3"></span>
                          <div className="w-7 h-7 rounded-full bg-white/[0.04] flex items-center justify-center shrink-0">
                            <span className="text-ad-muted text-xs font-bold">C</span>
                          </div>
                          <p className="text-ad-muted text-sm font-medium">Counter entry</p>
                        </div>
                        <div className="text-right">
                          <p className="text-foreground text-sm font-semibold">{fmt(counterStats.revenue)}</p>
                          <p className="text-ad-muted text-xs">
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
            <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5">
              <h2 className="text-foreground text-sm font-semibold mb-4">
                Best Sellers{' '}
                <span className="text-ad-faint font-normal capitalize">({rangeLabel(range, todayBd)} · excl. voided &amp; cancelled)</span>
              </h2>
              {bestSellers.length === 0 ? (
                <p className="text-ad-faint text-sm">No orders yet.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {bestSellers.map((item, idx) => {
                    const maxQty = bestSellers[0].qty;
                    const barPct = Math.round((item.qty / maxQty) * 100);
                    return (
                      <div key={item.name}>
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-3">
                            <span className="text-ad-faint text-xs font-mono w-4 text-right">{idx + 1}</span>
                            <span className="text-foreground text-sm truncate max-w-[160px]">{item.name}</span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-ad-muted text-xs">{item.qty}×</span>
                            <span className="text-ad-muted text-sm font-medium">{fmt(item.revenue)}</span>
                          </div>
                        </div>
                        <div className="ml-7 h-1 rounded-full bg-[var(--ad-hover)] overflow-hidden">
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
            <div className="bg-ad-surface border border-red-500/10 rounded-2xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-foreground text-sm font-semibold">Items removed today</h2>
                <span className="text-ad-muted text-xs">
                  {todaysVoids.length} item{todaysVoids.length !== 1 ? 's' : ''} · {fmt(todaysVoids.reduce((s, v) => s + v.quantity * v.price, 0))} removed
                </span>
              </div>
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm min-w-[540px]">
                  <thead>
                    <tr className="text-ad-faint text-xs uppercase tracking-wider border-b border-[var(--ad-border)]">
                      <th className="text-left pb-3 font-medium pl-1">Time</th>
                      <th className="text-left pb-3 font-medium">Item</th>
                      <th className="text-left pb-3 font-medium">By</th>
                      <th className="text-left pb-3 font-medium">Reason</th>
                      <th className="text-right pb-3 font-medium pr-1">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {todaysVoids.map(v => (
                      <tr key={v.id} className="hover:bg-[var(--ad-hover)] transition-colors">
                        <td className="py-3 pl-1 text-ad-faint text-xs tabular-nums">
                          {v.voided_at ? new Date(v.voided_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '—'}
                        </td>
                        <td className="py-3 text-foreground">
                          {v.quantity}× {v.item_name}
                          {v.voided_while_served && (
                            <span className="ml-2 text-[0.65rem] font-semibold uppercase tracking-wide text-red-400 bg-red-400/10 px-1.5 py-0.5 rounded">
                              after serving
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-ad-muted text-xs">
                          {v.voided_by ? (staffNameMap[v.voided_by] ?? 'Unknown') : '—'}
                        </td>
                        <td className="py-3 text-ad-muted text-xs max-w-[160px] truncate">
                          {v.void_reason || '—'}
                        </td>
                        <td className="py-3 pr-1 text-right text-ad-muted font-semibold tabular-nums">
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
          <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5">
            <h2 className="text-foreground text-sm font-semibold mb-4">Recent Orders</h2>
            {recentOrders.length === 0 ? (
              <p className="text-ad-faint text-sm">No orders yet.</p>
            ) : (
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm min-w-[560px]">
                  <thead>
                    <tr className="text-ad-faint text-xs uppercase tracking-wider border-b border-[var(--ad-border)]">
                      <th className="text-left pb-3 font-medium pl-1">Order</th>
                      <th className="text-left pb-3 font-medium">Items</th>
                      <th className="text-left pb-3 font-medium">Payment</th>
                      <th className="text-right pb-3 font-medium">Total</th>
                      <th className="text-right pb-3 font-medium pr-1">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {recentOrders.map(order => (
                      <tr key={order.id} className="hover:bg-[var(--ad-hover)] transition-colors">
                        <td className="py-3 text-foreground pl-1">{orderLabel(order)}</td>
                        <td className="py-3 text-ad-muted max-w-[200px] truncate">
                          {order.order_items?.map(i => `${i.item_name} ×${i.quantity}`).join(', ') || '—'}
                        </td>
                        <td className="py-3"><PaymentCell order={order} /></td>
                        <td className="py-3 text-right text-ad-muted font-semibold">{fmt(order.total)}</td>
                        <td className="py-3 text-right text-ad-faint text-xs pr-1">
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
    <div className={`bg-ad-surface border rounded-2xl p-4 md:p-5 relative overflow-hidden ${
      accent ? 'border-brand/20' : 'border-[var(--ad-border)]'
    }`}>
      {accent && (
        <div className="absolute top-0 left-0 w-1 h-full bg-brand rounded-l-2xl" />
      )}
      <p className="text-ad-muted text-xs font-medium uppercase tracking-wider mb-2 pl-1">{label}</p>
      <p className="text-foreground text-xl md:text-2xl font-bold tracking-tight mb-1 pl-1">{value}</p>
      <div className="flex items-center gap-1.5 pl-1">
        <span className="text-ad-faint text-xs">{sub}</span>
      </div>
    </div>
  );
}

function PaymentCell({ order }: { order: Order }) {
  if (order.status === 'cancelled') {
    return <span className="text-ad-faint text-xs font-medium">—</span>;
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
