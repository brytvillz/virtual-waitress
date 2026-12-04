'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';
import OrdersChart from '@/components/OrdersChart';
import { orderLabel } from '@/lib/orderLabel';

type Range = 'today' | 'last7' | 'thismonth' | 'lastmonth';

type StaffMember = {
  id: string;
  name: string;
  role: string;
  access_code: string | null;
  suspended_at: string | null;
  removed_at: string | null;
};

type WaiterOrder = {
  id: string;
  total: number;
  status: string;
  table_number: number | null;
  tab_id: string | null;
  tab_number: number | null;
  created_at: string;
  is_paid: boolean;
  is_test: boolean;
  business_day: string;
  order_items: { item_name: string; quantity: number; price: number }[];
};

type DailyData = { date: string; revenue: number; orders: number };

function fmt(n: number) {
  return '₦' + n.toLocaleString('en-NG', { minimumFractionDigits: 0 });
}

// Derive today's business_day date string from ends_at timestamptz.
// Subtracting 12 h from ends_at gives a moment that falls on the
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

function rangeLabel(range: Range): string {
  if (range === 'today')     return 'today';
  if (range === 'last7')     return 'last 7 days';
  if (range === 'thismonth') return 'this month';
  return 'last month';
}

function getTickFormatter(range: Range): (d: string) => string {
  if (range === 'today') return () => 'Today';
  if (range === 'last7') {
    return (d: string) =>
      new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short' });
  }
  return (d: string) => String(new Date(d + 'T12:00:00Z').getUTCDate());
}

export default function StaffDetailPage() {
  const params     = useParams();
  const staffId    = params.id as string;
  const restaurant = useRestaurant();

  const [loading, setLoading]   = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [range, setRange]       = useState<Range>('today');
  const rangeRef                = useRef<Range>('today');
  useEffect(() => { rangeRef.current = range; }, [range]);

  const [member, setMember]       = useState<StaffMember | null>(null);
  const [orders, setOrders]       = useState<WaiterOrder[]>([]);
  const [chartData, setChartData] = useState<DailyData[]>([]);

  // Six range-scoped figures
  const [ordersHandled,    setOrdersHandled]    = useState(0);
  const [valueHandled,     setValueHandled]     = useState(0);
  const [valueCollected,   setValueCollected]   = useState(0);
  const [valueUnpaid,      setValueUnpaid]      = useState(0);
  const [voidCount,        setVoidCount]        = useState(0);
  const [voidValue,        setVoidValue]        = useState(0);
  const [cancelCount,      setCancelCount]      = useState(0);

  // Initial load on mount (restaurant + range)
  useEffect(() => {
    if (!restaurant) return;
    load(restaurant.id, staffId, range);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurant?.id, staffId, range]);

  async function load(restaurantId: string, sid: string, activeRange: Range) {
    const supabase = createClient();

    // business_day_window to get today's business day date string
    const { data: winRows } = await supabase.rpc('business_day_window', { p_restaurant_id: restaurantId });
    type WinRow = { starts_at: string; ends_at: string };
    const win = Array.isArray(winRows) && winRows[0] ? winRows[0] as WinRow : null;
    const todayBd = win?.ends_at
      ? todayBdFromWindow(win.ends_at)
      : new Date().toISOString().split('T')[0];

    const { startDate, endDate } = getRangeDates(activeRange, todayBd);

    const [
      { data: memberData, error: memberErr },
      { data: rangeOrders },
      { data: voidedItems },
      { data: cancelRequests },
    ] = await Promise.all([
      // Staff member — scoped to this restaurant for security
      supabase
        .from('staff')
        .select('id, name, role, access_code, suspended_at, removed_at')
        .eq('id', sid)
        .eq('restaurant_id', restaurantId)
        .maybeSingle(),

      // Orders handled in range — excludes cancelled; test orders included for display
      // but excluded from figures via client-side filter.
      supabase
        .from('orders')
        .select('id, total, status, table_number, tab_id, tab_number, created_at, is_paid, is_test, business_day, order_items(item_name, quantity, price)')
        .eq('handled_by', sid)
        .eq('restaurant_id', restaurantId)
        .neq('status', 'cancelled')
        .gte('business_day', startDate)
        .lte('business_day', endDate)
        .order('created_at', { ascending: false }),

      // Items voided by this staff member on orders in range.
      // Filtered via orders.business_day — consistent with business_day approach.
      supabase
        .from('order_items')
        .select('quantity, price, item_name, orders!inner(business_day, restaurant_id)')
        .eq('voided_by', sid)
        .eq('item_status', 'voided')
        .eq('orders.restaurant_id', restaurantId)
        .gte('orders.business_day', startDate)
        .lte('orders.business_day', endDate),

      // Cancellation requests raised by this staff member on orders in range.
      supabase
        .from('cancellation_requests')
        .select('id, status, orders!inner(business_day, restaurant_id)')
        .eq('requested_by', sid)
        .eq('orders.restaurant_id', restaurantId)
        .gte('orders.business_day', startDate)
        .lte('orders.business_day', endDate),
    ]);

    if (memberErr || !memberData) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    setMember(memberData as StaffMember);

    // ── Six figures ────────────────────────────────────────────────────────────

    const activeOrders = (rangeOrders ?? []) as WaiterOrder[];
    // Exclude test orders from all figures; they remain visible in the order list.
    const realOrders = activeOrders.filter(o => !o.is_test);
    const paid   = realOrders.filter(o => o.is_paid);
    const unpaid = realOrders.filter(o => !o.is_paid);
    const total  = (arr: WaiterOrder[]) => arr.reduce((s, o) => s + (o.total || 0), 0);

    setOrdersHandled(realOrders.length);
    setValueHandled(total(realOrders));
    setValueCollected(total(paid));
    setValueUnpaid(total(unpaid));

    type VoidRow = { quantity: number; price: number };
    const voids = (voidedItems ?? []) as VoidRow[];
    setVoidCount(voids.reduce((s, v) => s + v.quantity, 0));
    setVoidValue(voids.reduce((s, v) => s + v.quantity * v.price, 0));

    setCancelCount((cancelRequests ?? []).length);

    // ── Chart ────────────────────────────────────────────────────────────────

    const dateMap: Record<string, DailyData> = {};
    buildDateRange(startDate, endDate).forEach(d => {
      dateMap[d] = { date: d, revenue: 0, orders: 0 };
    });
    activeOrders.forEach(o => {
      if (o.business_day && dateMap[o.business_day]) {
        dateMap[o.business_day].orders++;
        if (o.is_paid) dateMap[o.business_day].revenue += o.total || 0;
      }
    });
    setChartData(Object.values(dateMap));

    setOrders(activeOrders);
    setLoading(false);
  }

  if (!restaurant) return null;

  if (!loading && notFound) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <Link href="/dashboard/staff" className="inline-flex items-center gap-1.5 text-[#6B6570] text-sm hover:text-[#9a9098] transition-colors mb-6">
          <span>←</span> Back to Staff
        </Link>
        <p className="text-[#6B6570] text-sm">Staff member not found.</p>
      </div>
    );
  }

  const statusLabel = member?.removed_at
    ? 'Removed'
    : member?.suspended_at
    ? 'Suspended'
    : 'Active';

  const statusClass = member?.removed_at
    ? 'text-[#555] bg-white/[0.03] border-white/[0.05]'
    : member?.suspended_at
    ? 'text-[#ff6b6b] bg-[#ff6b6b]/10 border-[#ff6b6b]/20'
    : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';

  const tickFmt = getTickFormatter(range);

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto">

      {/* Back link */}
      <Link
        href="/dashboard/staff"
        className="inline-flex items-center gap-1.5 text-[#6B6570] text-sm hover:text-[#9a9098] transition-colors mb-6"
      >
        <span>←</span> Back to Staff
      </Link>

      {loading ? (
        <div className="flex items-center gap-2 text-[#6B6570] text-sm">
          <span className="w-4 h-4 border-2 border-[#6B6570] border-t-transparent rounded-full animate-spin" />
          Loading…
        </div>
      ) : (
        <>
          {/* Header — name, role, status, access code */}
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5 mb-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-3">
                <div className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${
                  member?.removed_at ? 'bg-white/[0.03]' :
                  member?.suspended_at ? 'bg-white/[0.04]' : 'bg-brand/15'
                }`}>
                  <span className={`text-lg font-bold ${
                    member?.removed_at ? 'text-[#444]' :
                    member?.suspended_at ? 'text-[#555]' : 'text-brand'
                  }`}>
                    {(member?.name || '?')[0].toUpperCase()}
                  </span>
                </div>
                <div>
                  <h1 className={`text-xl font-bold tracking-tight ${
                    member?.removed_at || member?.suspended_at ? 'text-[#555]' : 'text-[#F0EDE8]'
                  }`}>
                    {member?.name}
                  </h1>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full uppercase tracking-wider bg-white/[0.06] text-[#9a9098]">
                      {member?.role}
                    </span>
                    <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full border uppercase tracking-wider ${statusClass}`}>
                      {statusLabel}
                    </span>
                  </div>
                </div>
              </div>

              {/* Access code — only shown for active staff with a code */}
              {!member?.removed_at && !member?.suspended_at && member?.access_code && (
                <div className="text-right">
                  <p className="text-[#6B6570] text-[11px] uppercase tracking-wider mb-1">Access code</p>
                  <span className="bg-[#1f1f1f] border border-white/[0.08] text-[#F0EDE8] font-mono text-sm px-3 py-1.5 rounded-lg inline-block">
                    {member.access_code}
                  </span>
                </div>
              )}
            </div>
          </div>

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

          {/* Six figures */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-6">
            <StatCard label="Orders handled" value={ordersHandled.toLocaleString()} sub={rangeLabel(range)} />
            <StatCard label="Value handled"  value={fmt(valueHandled)}   sub="all non-cancelled" />
            <StatCard label="Value collected" value={fmt(valueCollected)} sub="paid orders only" accent />
            <StatCard label="Still unpaid"    value={fmt(valueUnpaid)}    sub="non-cancelled, not yet paid" />
            <StatCard
              label="Items voided"
              value={voidCount.toLocaleString()}
              sub={voidCount > 0 ? fmt(voidValue) + ' removed' : 'none'}
            />
            <StatCard
              label="Cancellations requested"
              value={cancelCount.toLocaleString()}
              sub={cancelCount > 0 ? `${cancelCount} request${cancelCount !== 1 ? 's' : ''}` : 'none'}
            />
          </div>

          {/* Orders per business day chart */}
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5 mb-4">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-[#F0EDE8] text-sm font-semibold">Orders</h2>
                <p className="text-[#4a4a4a] text-xs mt-0.5 capitalize">{rangeLabel(range)} · per business day</p>
              </div>
              <span className="text-[#F0EDE8] text-lg font-bold">{ordersHandled}</span>
            </div>
            <OrdersChart data={chartData} tickFormatter={tickFmt} />
          </div>

          {/* Orders list */}
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl p-5">
            <h2 className="text-[#F0EDE8] text-sm font-semibold mb-4 capitalize">
              Orders — {rangeLabel(range)}
            </h2>
            {orders.length === 0 ? (
              <p className="text-[#4a4a4a] text-sm">No orders in this period.</p>
            ) : (
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm min-w-[500px]">
                  <thead>
                    <tr className="text-[#4a4a4a] text-xs uppercase tracking-wider border-b border-white/[0.05]">
                      <th className="text-left pb-3 font-medium pl-1">Time</th>
                      <th className="text-left pb-3 font-medium">Table / Tab</th>
                      <th className="text-left pb-3 font-medium">Items</th>
                      <th className="text-right pb-3 font-medium">Total</th>
                      <th className="text-right pb-3 font-medium pr-1">Payment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {orders.map(order => (
                      <tr key={order.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 pl-1 text-[#4a4a4a] text-xs tabular-nums whitespace-nowrap">
                          {new Date(order.created_at).toLocaleTimeString('en-US', {
                            hour: '2-digit', minute: '2-digit',
                          })}
                          {range !== 'today' && (
                            <span className="block text-[11px] text-[#333]">
                              {new Date(order.created_at).toLocaleDateString('en-US', {
                                month: 'short', day: 'numeric',
                              })}
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-[#F0EDE8]">
                          <span>{orderLabel(order)}</span>
                          {order.is_test && (
                            <span className="ml-2 inline-block text-[10px] font-semibold uppercase tracking-wide text-[#6B6570] bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 rounded">
                              Test
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-[#6B6570] text-xs max-w-[180px] truncate">
                          {order.order_items?.map(i => `${i.item_name} ×${i.quantity}`).join(', ') || '—'}
                        </td>
                        <td className="py-3 text-right text-[#9a9098] font-semibold tabular-nums">
                          {fmt(order.total)}
                        </td>
                        <td className="py-3 pr-1 text-right">
                          <PaymentBadge isPaid={order.is_paid} />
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

function StatCard({ label, value, sub, accent }: {
  label: string; value: string; sub: string; accent?: boolean;
}) {
  return (
    <div className={`bg-[#161616] border rounded-2xl p-4 relative overflow-hidden ${
      accent ? 'border-brand/20' : 'border-white/[0.06]'
    }`}>
      {accent && (
        <div className="absolute top-0 left-0 w-1 h-full bg-brand rounded-l-2xl" />
      )}
      <p className="text-[#6B6570] text-xs font-medium uppercase tracking-wider mb-2 pl-1">{label}</p>
      <p className="text-[#F0EDE8] text-xl font-bold tracking-tight mb-1 pl-1">{value}</p>
      <p className="text-[#4a4a4a] text-xs pl-1">{sub}</p>
    </div>
  );
}

function PaymentBadge({ isPaid }: { isPaid: boolean }) {
  if (isPaid) {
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
