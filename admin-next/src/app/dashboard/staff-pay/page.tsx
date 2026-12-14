'use client';

import { useState, useEffect, useCallback, Fragment } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

interface PerfRow {
  waiter_id:   string;
  waiter_name: string;
  order_count: number;
  item_count:  number;
  gross_total: number;
  paid_total:  number;
}
interface DayRow {
  business_day: string;
  order_count:  number;
  item_count:   number;
  gross_total:  number;
  paid_total:   number;
}

function fmt(n: number) { return '₦' + Number(n).toLocaleString('en-NG'); }
function fmtDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function downloadCsv(rows: PerfRow[], from: string, to: string) {
  const header = ['Waiter', 'Orders', 'Items', 'Sales (₦)', 'Paid (₦)', 'Unpaid (₦)'];
  const lines = rows.map(r => [
    r.waiter_name,
    r.order_count,
    r.item_count,
    Number(r.gross_total).toFixed(2),
    Number(r.paid_total).toFixed(2),
    (Number(r.gross_total) - Number(r.paid_total)).toFixed(2),
  ]);
  const csv = [header, ...lines].map(row => row.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `staff-pay_${from}_${to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function StaffPayPage() {
  const restaurant = useRestaurant();

  const [from, setFrom] = useState('');
  const [to,   setTo]   = useState('');
  const [venueToday, setVenueToday] = useState('');

  const [rows,    setRows]    = useState<PerfRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search,  setSearch]  = useState('');

  const [drillId,   setDrillId]   = useState<string | null>(null);
  const [drillRows, setDrillRows] = useState<DayRow[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);

  const load = useCallback(async (rid: string, f: string, t: string) => {
    setLoading(true);
    setDrillId(null);
    const sb = createClient();
    const { data } = await sb.rpc('venue_waiter_performance_range', {
      p_restaurant_id: rid, p_from: f, p_to: t,
    });
    setRows((data ?? []) as PerfRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!restaurant?.id) return;
    const supabase = createClient();
    supabase.rpc('business_day_window', { p_restaurant_id: restaurant.id }).then(({ data }) => {
      const win = Array.isArray(data) ? data[0] : data;
      const tz = restaurant.timezone ?? undefined;
      let today: string;
      if (win?.starts_at) {
        today = tz
          ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(win.starts_at))
          : win.starts_at.slice(0, 10);
      } else {
        today = tz
          ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())
          : new Date().toLocaleDateString('sv-SE');
      }
      setVenueToday(today);
      const d = new Date(today + 'T12:00:00Z');
      setFrom(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10));
      setTo(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).toISOString().slice(0, 10));
    });
  }, [restaurant?.id, restaurant?.timezone]);

  useEffect(() => {
    if (restaurant?.id && from && to) load(restaurant.id, from, to);
  }, [restaurant?.id, from, to, load]);

  async function openDrill(waiterId: string) {
    if (!restaurant?.id) return;
    if (drillId === waiterId) { setDrillId(null); return; }
    setDrillId(waiterId);
    setDrillLoading(true);
    const sb = createClient();
    const { data } = await sb.rpc('waiter_performance_per_day_range', {
      p_restaurant_id: restaurant.id,
      p_waiter_id:     waiterId,
      p_from:          from,
      p_to:            to,
    });
    setDrillRows((data ?? []) as DayRow[]);
    setDrillLoading(false);
  }

  const filteredRows = search.trim()
    ? rows.filter(r => r.waiter_name.toLowerCase().includes(search.toLowerCase()))
    : rows;

  const totalOrders = filteredRows.reduce((s, r) => s + Number(r.order_count), 0);
  const totalItems  = filteredRows.reduce((s, r) => s + Number(r.item_count),  0);
  const totalSales  = filteredRows.reduce((s, r) => s + Number(r.gross_total), 0);
  const totalPaid   = filteredRows.reduce((s, r) => s + Number(r.paid_total),  0);

  const venueDate        = venueToday ? new Date(venueToday + 'T12:00:00Z') : null;
  const vFirstLastMonth  = venueDate ? new Date(Date.UTC(venueDate.getUTCFullYear(), venueDate.getUTCMonth() - 1, 1)).toISOString().slice(0, 10) : '';
  const vLastLastMonth   = venueDate ? new Date(Date.UTC(venueDate.getUTCFullYear(), venueDate.getUTCMonth(), 0)).toISOString().slice(0, 10) : '';
  const vFirstThisMonth  = venueDate ? new Date(Date.UTC(venueDate.getUTCFullYear(), venueDate.getUTCMonth(), 1)).toISOString().slice(0, 10) : '';

  return (
    <div>
      {/* Date range controls — two rows so nothing overflows on mobile */}
      <div className="mb-4">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <button
            onClick={() => { setFrom(vFirstLastMonth); setTo(vLastLastMonth); }}
            className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
              from === vFirstLastMonth && to === vLastLastMonth
                ? 'bg-brand/15 border-brand/40 text-brand'
                : 'border-[var(--ad-border)] text-ad-muted hover:border-brand/30'
            }`}
          >
            Last month
          </button>
          <button
            onClick={() => { setFrom(vFirstThisMonth); setTo(venueToday); }}
            className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
              from === vFirstThisMonth && to === venueToday
                ? 'bg-brand/15 border-brand/40 text-brand'
                : 'border-[var(--ad-border)] text-ad-muted hover:border-brand/30'
            }`}
          >
            This month
          </button>
          {rows.length > 0 && (
            <button
              onClick={() => downloadCsv(rows, from, to)}
              className="ml-auto flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--ad-border)] text-ad-muted text-sm hover:border-brand/30 hover:text-foreground transition-colors"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              Export CSV
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label className="text-ad-muted text-sm">From</label>
            <input
              type="date"
              value={from}
              max={to}
              onChange={e => setFrom(e.target.value)}
              className="bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-ad-muted text-sm">To</label>
            <input
              type="date"
              value={to}
              min={from}
              max={venueToday || undefined}
              onChange={e => setTo(e.target.value)}
              className="bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50"
            />
          </div>
        </div>
      </div>

      {/* Summary stats */}
      {rows.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            { label: 'Orders',  value: totalOrders.toLocaleString('en-NG') },
            { label: 'Items',   value: totalItems.toLocaleString('en-NG') },
            { label: 'Sales',   value: fmt(totalSales) },
            { label: 'Paid',    value: fmt(totalPaid) },
          ].map(({ label, value }) => (
            <div key={label} className="rounded-xl border border-[var(--ad-border)] bg-[var(--ad-surface)] px-4 py-3">
              <div className="text-ad-muted text-xs mb-1">{label}</div>
              <div className="text-foreground font-semibold">{value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Search */}
      {rows.length > 0 && (
        <div className="mb-4">
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by waiter name…"
            className="w-full sm:w-72 bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-2 text-foreground text-sm placeholder:text-ad-faint outline-none focus:border-brand/50"
          />
        </div>
      )}

      {/* Main table */}
      {loading ? (
        <p className="text-ad-muted text-sm py-8 text-center">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-ad-muted text-sm py-8 text-center">No orders in this period</p>
      ) : filteredRows.length === 0 ? (
        <p className="text-ad-muted text-sm py-8 text-center">No waiters match "{search}"</p>
      ) : (
        <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--ad-border)] bg-[var(--ad-surface-2)]">
                  <th className="text-left text-ad-muted font-medium px-4 py-3">Waiter</th>
                  <th className="text-right text-ad-muted font-medium px-4 py-3">Orders</th>
                  <th className="text-right text-ad-muted font-medium px-4 py-3">Items</th>
                  <th className="text-right text-ad-muted font-medium px-4 py-3">Sales</th>
                  <th className="text-right text-ad-muted font-medium px-4 py-3">Paid</th>
                  <th className="text-right text-ad-muted font-medium px-4 py-3">Unpaid</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map(row => {
                  const unpaid  = Number(row.gross_total) - Number(row.paid_total);
                  const isOpen  = drillId === row.waiter_id;
                  return (
                    <Fragment key={row.waiter_id}>
                      <tr
                        onClick={() => openDrill(row.waiter_id)}
                        className="border-b border-[var(--ad-border)] last:border-0 hover:bg-[var(--ad-surface)] cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3 font-medium text-foreground">
                          <span className="flex items-center gap-2">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                              style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s', flexShrink: 0, opacity: 0.4 }}>
                              <polyline points="9 18 15 12 9 6"/>
                            </svg>
                            {row.waiter_name}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-foreground">{Number(row.order_count).toLocaleString('en-NG')}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-foreground">{Number(row.item_count).toLocaleString('en-NG')}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-foreground">{fmt(Number(row.gross_total))}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-foreground">{fmt(Number(row.paid_total))}</td>
                        <td className={`px-4 py-3 text-right tabular-nums ${unpaid > 0 ? 'text-ad-owed' : 'text-ad-muted'}`}>
                          {unpaid > 0 ? fmt(unpaid) : '—'}
                        </td>
                      </tr>

                      {/* Drill-down rows */}
                      {isOpen && (
                        <tr key={`${row.waiter_id}-drill`} className="border-b border-[var(--ad-border)] last:border-0">
                          <td colSpan={6} className="px-4 py-0">
                            {drillLoading ? (
                              <p className="text-ad-muted text-xs py-3">Loading…</p>
                            ) : drillRows.length === 0 ? (
                              <p className="text-ad-muted text-xs py-3">No nights found</p>
                            ) : (
                              <div className="overflow-x-auto -mx-4">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="bg-[var(--ad-surface-2)]">
                                      <th className="text-left text-ad-muted font-medium px-8 py-2">Night</th>
                                      <th className="text-right text-ad-muted font-medium px-4 py-2">Orders</th>
                                      <th className="text-right text-ad-muted font-medium px-4 py-2">Items</th>
                                      <th className="text-right text-ad-muted font-medium px-4 py-2">Sales</th>
                                      <th className="text-right text-ad-muted font-medium px-4 py-2">Paid</th>
                                      <th className="text-right text-ad-muted font-medium px-4 py-2">Unpaid</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {drillRows.map(d => {
                                      const du = Number(d.gross_total) - Number(d.paid_total);
                                      return (
                                        <tr key={d.business_day} className="border-t border-[var(--ad-border)]">
                                          <td className="px-8 py-2 text-ad-muted">{fmtDate(d.business_day)}</td>
                                          <td className="px-4 py-2 text-right tabular-nums text-foreground">{Number(d.order_count).toLocaleString()}</td>
                                          <td className="px-4 py-2 text-right tabular-nums text-foreground">{Number(d.item_count).toLocaleString()}</td>
                                          <td className="px-4 py-2 text-right tabular-nums text-foreground">{fmt(Number(d.gross_total))}</td>
                                          <td className="px-4 py-2 text-right tabular-nums text-foreground">{fmt(Number(d.paid_total))}</td>
                                          <td className={`px-4 py-2 text-right tabular-nums ${du > 0 ? 'text-ad-owed' : 'text-ad-muted'}`}>
                                            {du > 0 ? fmt(du) : '—'}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--ad-border)] bg-[var(--ad-surface-2)]">
                  <td className="px-4 py-3 text-ad-muted text-xs font-medium">Total</td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium text-foreground">{totalOrders.toLocaleString('en-NG')}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium text-foreground">{totalItems.toLocaleString('en-NG')}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium text-foreground">{fmt(totalSales)}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium text-foreground">{fmt(totalPaid)}</td>
                  <td className={`px-4 py-3 text-right tabular-nums font-medium ${totalSales - totalPaid > 0 ? 'text-ad-owed' : 'text-ad-muted'}`}>
                    {totalSales - totalPaid > 0 ? fmt(totalSales - totalPaid) : '—'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
