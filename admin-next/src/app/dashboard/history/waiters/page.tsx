'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

interface LedgerRow  { waiter_name: string; bottles: number; total_owed: number; }
interface DetailRow  { business_day: string; tab_number: number | null; drink_name: string; qty: number; unit_price: number; line_total: number; }

function fmt(n: number) { return '₦' + Number(n).toLocaleString('en-NG'); }
function fmtDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
function isoToday() { return new Date().toLocaleDateString('sv-SE'); }
function isoDaysAgo(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.toLocaleDateString('sv-SE');
}

export default function WaitersHistoryPage() {
  const restaurant = useRestaurant();
  const [from, setFrom] = useState(() => isoDaysAgo(6));
  const [to,   setTo]   = useState(() => isoToday());

  const [rows,        setRows]        = useState<LedgerRow[]>([]);
  const [loading,     setLoading]     = useState(false);

  const [drillName,   setDrillName]   = useState<string | null>(null);
  const [drillRows,   setDrillRows]   = useState<DetailRow[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);

  const load = useCallback(async (rid: string, f: string, t: string) => {
    setLoading(true);
    setDrillName(null);
    setDrillRows([]);
    const supabase = createClient();
    const { data } = await supabase.rpc('venue_waiter_ledger_range', {
      p_restaurant_id: rid, p_from: f, p_to: t,
    });
    setRows((data ?? []) as LedgerRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (restaurant?.id) load(restaurant.id, from, to);
  }, [restaurant?.id, from, to, load]);

  async function openDrill(waiterName: string) {
    if (!restaurant?.id) return;
    if (drillName === waiterName) { setDrillName(null); return; }
    setDrillName(waiterName);
    setDrillLoading(true);
    // We need the waiter's staff ID to call waiter_collection_detail_range.
    // venue_waiter_ledger_range returns name but not id — resolve via staff table.
    const supabase = createClient();
    const { data: staffRows } = await supabase
      .from('staff')
      .select('id')
      .eq('restaurant_id', restaurant.id)
      .eq('name', waiterName)
      .limit(1);
    const waiterId = staffRows?.[0]?.id;
    if (!waiterId) { setDrillRows([]); setDrillLoading(false); return; }
    const { data } = await supabase.rpc('waiter_collection_detail_range', {
      p_restaurant_id: restaurant.id,
      p_waiter_id: waiterId,
      p_from: from,
      p_to: to,
    });
    setDrillRows((data ?? []) as DetailRow[]);
    setDrillLoading(false);
  }

  // Group detail rows by business_day
  const drillByDay = drillRows.reduce<Record<string, DetailRow[]>>((acc, r) => {
    (acc[r.business_day] = acc[r.business_day] || []).push(r);
    return acc;
  }, {});

  const grandTotal = rows.reduce((s, r) => s + Number(r.total_owed), 0);
  const grandBottles = rows.reduce((s, r) => s + Number(r.bottles), 0);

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
        <p className="text-ad-muted text-sm">No bar collections in this range.</p>
      ) : (
        <>
          {/* Summary table */}
          <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden mb-2">
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--ad-border)] bg-ad-surface">
                  <th className="text-left px-4 py-3 text-ad-muted font-medium">Waiter</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Items</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Owed</th>
                  <th className="w-8 px-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const open = drillName === r.waiter_name;
                  return (
                    <>
                      <tr
                        key={r.waiter_name}
                        className="border-b border-[var(--ad-border)] last:border-0 cursor-pointer hover:bg-[var(--ad-hover)] transition-colors"
                        onClick={() => openDrill(r.waiter_name)}
                      >
                        <td className="px-4 py-3 text-foreground">{r.waiter_name}</td>
                        <td className="px-4 py-3 text-right text-foreground">{r.bottles}</td>
                        <td className="px-4 py-3 text-right text-foreground font-medium">{fmt(r.total_owed)}</td>
                        <td className="px-2 py-3 text-right text-ad-muted text-xs">{open ? '▲' : '▼'}</td>
                      </tr>
                      {open && (
                        <tr key={r.waiter_name + '-detail'} className="bg-ad-surface">
                          <td colSpan={4} className="px-4 py-3">
                            {drillLoading ? (
                              <p className="text-ad-muted text-xs">Loading…</p>
                            ) : drillRows.length === 0 ? (
                              <p className="text-ad-muted text-xs">No detail rows.</p>
                            ) : (
                              Object.entries(drillByDay).map(([day, items]) => {
                                const dayTotal = items.reduce((s, i) => s + Number(i.line_total), 0);
                                return (
                                  <div key={day} className="mb-3 last:mb-0">
                                    <div className="flex justify-between items-baseline mb-1">
                                      <span className="text-ad-muted-hi text-xs font-medium">{fmtDate(day)}</span>
                                      <span className="text-ad-muted text-xs">{fmt(dayTotal)}</span>
                                    </div>
                                    <table className="w-full text-xs">
                                      <tbody>
                                        {items.map((item, idx) => (
                                          <tr key={idx} className="border-b border-[var(--ad-border)] last:border-0">
                                            <td className="py-1 text-ad-muted">{item.tab_number != null ? `Table ${item.tab_number}` : 'Quick order'}</td>
                                            <td className="py-1 text-foreground">{item.qty}× {item.drink_name}</td>
                                            <td className="py-1 text-right text-foreground">{fmt(item.line_total)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                );
                              })
                            )}
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--ad-border)] bg-ad-surface">
                  <td className="px-4 py-3 text-ad-muted text-xs font-medium">Total</td>
                  <td className="px-4 py-3 text-right text-ad-muted text-xs">{grandBottles}</td>
                  <td className="px-4 py-3 text-right text-foreground font-semibold">{fmt(grandTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          <p className="text-ad-faint text-xs">Tap a row to see the per-day breakdown.</p>
        </>
      )}
    </div>
  );
}
