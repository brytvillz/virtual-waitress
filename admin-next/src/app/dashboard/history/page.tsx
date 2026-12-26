'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';
import { fmt, fmtDate, isoToday, isoDaysAgo } from './historyFmt';

interface PayRow    { payment_method: string; order_count: number; total: number; }
interface LedgerRow { waiter_name: string; bottles: number; total_owed: number; }
interface BarRow    { business_day: string; bottles: number; total: number; }
interface CancelRow {
  id: string;
  reason: string;
  decided_at: string | null;
  requested_by: string;
  decided_by: string | null;
  orders: { business_day: string; table_number: number | null };
}

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash', transfer: 'Transfer', pos: 'POS', unknown: 'Unknown',
};

export default function HistoryOverviewPage() {
  const restaurant = useRestaurant();
  const [from, setFrom] = useState(() => isoDaysAgo(6));
  const [to,   setTo]   = useState(() => isoToday());
  const [loading, setLoading] = useState(false);

  const [payRows,     setPayRows]     = useState<PayRow[]>([]);
  const [ledgerRows,  setLedgerRows]  = useState<LedgerRow[]>([]);
  const [barRows,     setBarRows]     = useState<BarRow[]>([]);
  const [cancels,     setCancels]     = useState<CancelRow[]>([]);
  const [staffMap,    setStaffMap]    = useState<Record<string, string>>({});

  const load = useCallback(async (rid: string, f: string, t: string) => {
    setLoading(true);
    const sb = createClient();

    const [payRes, ledgerRes, barRes, cancelRes] = await Promise.all([
      sb.rpc('venue_payment_history_range', { p_restaurant_id: rid, p_from: f, p_to: t }),
      sb.rpc('venue_waiter_ledger_range',   { p_restaurant_id: rid, p_from: f, p_to: t }),
      sb.rpc('venue_counter_sales_range',   { p_restaurant_id: rid, p_from: f, p_to: t }),
      sb.from('cancellation_requests')
        .select('id, reason, decided_at, requested_by, decided_by, orders!inner(business_day, table_number)')
        .eq('restaurant_id', rid)
        .eq('status', 'approved')
        .gte('orders.business_day', f)
        .lte('orders.business_day', t)
        .order('decided_at', { ascending: false }),
    ]);

    const cancelData = (cancelRes.data ?? []) as unknown as CancelRow[];

    // Resolve staff names for waiters (requested_by) and approvers (decided_by).
    // Both waiter and manager staff.id = auth.uid(). Owner has no staff row → "Owner".
    const uuids = [...new Set([
      ...cancelData.map(c => c.requested_by),
      ...cancelData.map(c => c.decided_by).filter((x): x is string => x !== null),
    ])];
    let newStaffMap: Record<string, string> = {};
    if (uuids.length > 0) {
      const { data: staffRows } = await sb.from('staff').select('id, name').in('id', uuids);
      for (const s of staffRows ?? []) newStaffMap[s.id] = s.name;
    }

    setPayRows((payRes.data ?? []) as PayRow[]);
    setLedgerRows((ledgerRes.data ?? []) as LedgerRow[]);
    setBarRows((barRes.data ?? []) as BarRow[]);
    setCancels(cancelData);
    setStaffMap(newStaffMap);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (restaurant?.id) load(restaurant.id, from, to);
  }, [restaurant?.id, from, to, load]);

  const totalRevenue = payRows.reduce((s, r) => s + Number(r.total), 0);
  const totalWaiter  = ledgerRows.reduce((s, r) => s + Number(r.total_owed), 0);
  const totalBar     = barRows.reduce((s, r) => s + Number(r.total), 0);
  const grandOrders  = payRows.reduce((s, r) => s + Number(r.order_count), 0);
  const totalBottles = barRows.reduce((s, r) => s + Number(r.bottles), 0);

  const subHref = (sub: string) => `/dashboard/history/${sub}?from=${from}&to=${to}`;

  const INPUT_CLS = 'bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50';
  const TILE_CLS  = 'rounded-xl border border-[var(--ad-border)] px-5 py-4 min-w-[160px] flex-1 hover:bg-[var(--ad-hover)] transition-colors';

  return (
    <div>
      {/* Date range */}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <label className="text-ad-muted text-sm">From</label>
        <input type="date" value={from} max={to}
          onChange={e => setFrom(e.target.value)} className={INPUT_CLS} />
        <label className="text-ad-muted text-sm">To</label>
        <input type="date" value={to} min={from} max={isoToday()}
          onChange={e => setTo(e.target.value)} className={INPUT_CLS} />
      </div>

      {loading ? (
        <p className="text-ad-muted text-sm">Loading…</p>
      ) : (
        <>
          {/* ── Summary tiles ───────────────────────────────────────────── */}
          <div className="flex flex-wrap gap-3 mb-8">
            <Link href={subHref('payments')} className={TILE_CLS}>
              <p className="text-ad-muted text-xs mb-1">Revenue collected</p>
              <p className="text-foreground text-xl font-semibold">{fmt(totalRevenue)}</p>
              <p className="text-ad-faint text-xs mt-0.5">{grandOrders} paid order{grandOrders !== 1 ? 's' : ''}</p>
            </Link>
            <Link href={subHref('waiters')} className={TILE_CLS}>
              <p className="text-ad-muted text-xs mb-1">Waiter take</p>
              <p className="text-foreground text-xl font-semibold">{fmt(totalWaiter)}</p>
              <p className="text-ad-faint text-xs mt-0.5">{ledgerRows.length} waiter{ledgerRows.length !== 1 ? 's' : ''}</p>
            </Link>
            <Link href={subHref('bar')} className={TILE_CLS}>
              <p className="text-ad-muted text-xs mb-1">Bar counter</p>
              <p className="text-foreground text-xl font-semibold">{fmt(totalBar)}</p>
              <p className="text-ad-faint text-xs mt-0.5">{totalBottles} item{totalBottles !== 1 ? 's' : ''}</p>
            </Link>
          </div>

          {/* ── Payment method split ────────────────────────────────────── */}
          {payRows.length > 0 && (
            <div className="mb-8">
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-foreground text-sm font-medium">Payment methods</h2>
                <Link href={subHref('payments')} className="text-ad-muted text-xs hover:text-ad-muted-hi">
                  Full breakdown →
                </Link>
              </div>
              <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody>
                      {payRows.map(r => {
                        const share = totalRevenue > 0
                          ? Math.round((Number(r.total) / totalRevenue) * 100) : 0;
                        return (
                          <tr key={r.payment_method} className="border-b border-[var(--ad-border)] last:border-0">
                            <td className="px-4 py-3 text-foreground">
                              {METHOD_LABEL[r.payment_method] ?? r.payment_method}
                            </td>
                            <td className="px-4 py-3 text-right text-ad-muted text-xs">
                              {r.order_count} orders
                            </td>
                            <td className="px-4 py-3 text-right text-foreground font-medium">
                              {fmt(r.total)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <div className="w-16 h-1.5 rounded-full bg-[var(--ad-border)] overflow-hidden">
                                  <div className="h-full rounded-full bg-brand" style={{ width: `${share}%` }} />
                                </div>
                                <span className="text-ad-muted text-xs w-8 text-right">{share}%</span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ── Cancellations ───────────────────────────────────────────── */}
          <div>
            <h2 className="text-foreground text-sm font-medium mb-3">
              Cancellations
              {cancels.length > 0 && (
                <span className="text-ad-muted font-normal ml-1">({cancels.length})</span>
              )}
            </h2>
            {cancels.length === 0 ? (
              <p className="text-ad-muted text-sm">No approved cancellations in this range.</p>
            ) : (
              <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--ad-border)] bg-ad-surface">
                        <th className="text-left px-4 py-3 text-ad-muted font-medium whitespace-nowrap">Date</th>
                        <th className="text-left px-4 py-3 text-ad-muted font-medium">Reason</th>
                        <th className="text-left px-4 py-3 text-ad-muted font-medium whitespace-nowrap">Requested by</th>
                        <th className="text-left px-4 py-3 text-ad-muted font-medium whitespace-nowrap">Approved by</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cancels.map(c => (
                        <tr key={c.id} className="border-b border-[var(--ad-border)] last:border-0">
                          <td className="px-4 py-3 text-ad-muted whitespace-nowrap">
                            {fmtDate(c.orders.business_day)}
                          </td>
                          <td className="px-4 py-3 text-foreground">{c.reason}</td>
                          <td className="px-4 py-3 text-ad-muted">
                            {staffMap[c.requested_by] ?? '—'}
                          </td>
                          <td className="px-4 py-3 text-ad-muted">
                            {c.decided_by ? (staffMap[c.decided_by] ?? 'Owner') : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
