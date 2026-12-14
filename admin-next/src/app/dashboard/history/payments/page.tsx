'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

interface PayRow { payment_method: string; order_count: number; total: number; }

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash', transfer: 'Transfer', pos: 'POS', unknown: 'Unknown',
};

function fmt(n: number) { return '₦' + Number(n).toLocaleString('en-NG'); }
function isoToday() { return new Date().toLocaleDateString('sv-SE'); }
function isoDaysAgo(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.toLocaleDateString('sv-SE');
}

export default function PaymentsHistoryPage() {
  const restaurant = useRestaurant();
  const [from, setFrom] = useState(() => isoDaysAgo(6));
  const [to,   setTo]   = useState(() => isoToday());
  const [rows,    setRows]    = useState<PayRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (rid: string, f: string, t: string) => {
    setLoading(true);
    const supabase = createClient();
    const { data } = await supabase.rpc('venue_payment_history_range', {
      p_restaurant_id: rid, p_from: f, p_to: t,
    });
    setRows((data ?? []) as PayRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (restaurant?.id) load(restaurant.id, from, to);
  }, [restaurant?.id, from, to, load]);

  const grandTotal  = rows.reduce((s, r) => s + Number(r.total), 0);
  const grandOrders = rows.reduce((s, r) => s + Number(r.order_count), 0);

  return (
    <div>
      {/* Date range */}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <label className="text-ad-muted text-sm">From</label>
        <input
          type="date"
          value={from}
          max={to}
          onChange={e => setFrom(e.target.value)}
          className="bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50"
        />
        <label className="text-ad-muted text-sm">To</label>
        <input
          type="date"
          value={to}
          min={from}
          max={isoToday()}
          onChange={e => setTo(e.target.value)}
          className="bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50"
        />
      </div>

      {loading ? (
        <p className="text-ad-muted text-sm">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-ad-muted text-sm">No paid orders in this range.</p>
      ) : (
        <>
          {/* Summary cards */}
          <div className="flex flex-wrap gap-3 mb-6">
            <div className="rounded-xl border border-[var(--ad-border)] px-5 py-4 min-w-[140px]">
              <p className="text-ad-muted text-xs mb-1">Total collected</p>
              <p className="text-foreground text-xl font-semibold">{fmt(grandTotal)}</p>
              <p className="text-ad-faint text-xs mt-0.5">{grandOrders} order{grandOrders !== 1 ? 's' : ''}</p>
            </div>
          </div>

          {/* Breakdown table */}
          <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--ad-border)] bg-ad-surface">
                  <th className="text-left px-4 py-3 text-ad-muted font-medium">Method</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Orders</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Total</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Of total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const share = grandTotal > 0 ? Math.round((Number(r.total) / grandTotal) * 100) : 0;
                  return (
                    <tr key={r.payment_method} className="border-b border-[var(--ad-border)] last:border-0">
                      <td className="px-4 py-3 text-foreground">
                        {METHOD_LABEL[r.payment_method] ?? r.payment_method}
                      </td>
                      <td className="px-4 py-3 text-right text-ad-muted">{r.order_count}</td>
                      <td className="px-4 py-3 text-right text-foreground font-medium">{fmt(r.total)}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16 h-1.5 rounded-full bg-[var(--ad-border)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-brand"
                              style={{ width: `${share}%` }}
                            />
                          </div>
                          <span className="text-ad-muted text-xs w-8 text-right">{share}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--ad-border)] bg-ad-surface">
                  <td className="px-4 py-3 text-ad-muted text-xs font-medium">Total</td>
                  <td className="px-4 py-3 text-right text-ad-muted text-xs">{grandOrders}</td>
                  <td className="px-4 py-3 text-right text-foreground font-semibold">{fmt(grandTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
