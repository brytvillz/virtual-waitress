'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

interface CounterDayRow  { business_day: string; bottles: number; total: number; }
interface LedgerRow      { waiter_name: string; bottles: number; total_owed: number; }
interface CounterDetail  { business_day: string; tab_number: number | null; drink_name: string; qty: number; unit_price: number; line_total: number; }

function fmt(n: number) { return '₦' + Number(n).toLocaleString('en-NG'); }
function fmtDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
function isoToday() { return new Date().toLocaleDateString('sv-SE'); }
function isoDaysAgo(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.toLocaleDateString('sv-SE');
}

export default function BarHistoryPage() {
  const restaurant = useRestaurant();
  const [from, setFrom] = useState(() => isoDaysAgo(6));
  const [to,   setTo]   = useState(() => isoToday());

  const [counterRows,  setCounterRows]  = useState<CounterDayRow[]>([]);
  const [loading,      setLoading]      = useState(false);

  const [drillDay,         setDrillDay]         = useState<string | null>(null);
  const [drillLedger,      setDrillLedger]      = useState<LedgerRow[]>([]);
  const [drillCounterDet,  setDrillCounterDet]  = useState<CounterDetail[]>([]);
  const [drillLoading,     setDrillLoading]      = useState(false);

  const load = useCallback(async (rid: string, f: string, t: string) => {
    setLoading(true);
    setDrillDay(null);
    const supabase = createClient();
    const { data } = await supabase.rpc('venue_counter_sales_range', {
      p_restaurant_id: rid, p_from: f, p_to: t,
    });
    setCounterRows((data ?? []) as CounterDayRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (restaurant?.id) load(restaurant.id, from, to);
  }, [restaurant?.id, from, to, load]);

  async function openDrill(day: string) {
    if (!restaurant?.id) return;
    if (drillDay === day) { setDrillDay(null); return; }
    setDrillDay(day);
    setDrillLoading(true);
    const supabase = createClient();
    const [{ data: ledger }, { data: counterDet }] = await Promise.all([
      supabase.rpc('venue_waiter_ledger', { p_restaurant_id: restaurant.id, p_business_day: day }),
      supabase.rpc('counter_sales_detail', { p_restaurant_id: restaurant.id, p_business_day: day }),
    ]);
    setDrillLedger((ledger ?? []) as LedgerRow[]);
    setDrillCounterDet((counterDet ?? []) as CounterDetail[]);
    setDrillLoading(false);
  }

  const grandBottles = counterRows.reduce((s, r) => s + Number(r.bottles), 0);
  const grandTotal   = counterRows.reduce((s, r) => s + Number(r.total),   0);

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
      ) : counterRows.length === 0 ? (
        <p className="text-ad-muted text-sm">No counter sales in this range.</p>
      ) : (
        <>
          <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden mb-2">
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--ad-border)] bg-ad-surface">
                  <th className="text-left px-4 py-3 text-ad-muted font-medium">Date</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Items</th>
                  <th className="text-right px-4 py-3 text-ad-muted font-medium">Counter total</th>
                  <th className="w-8 px-2" />
                </tr>
              </thead>
              <tbody>
                {counterRows.map(r => {
                  const open = drillDay === r.business_day;
                  return (
                    <>
                      <tr
                        key={r.business_day}
                        className="border-b border-[var(--ad-border)] last:border-0 cursor-pointer hover:bg-[var(--ad-hover)] transition-colors"
                        onClick={() => openDrill(r.business_day)}
                      >
                        <td className="px-4 py-3 text-foreground">{fmtDate(r.business_day)}</td>
                        <td className="px-4 py-3 text-right text-foreground">{r.bottles}</td>
                        <td className="px-4 py-3 text-right text-foreground font-medium">{fmt(r.total)}</td>
                        <td className="px-2 py-3 text-right text-ad-muted text-xs">{open ? '▲' : '▼'}</td>
                      </tr>
                      {open && (
                        <tr key={r.business_day + '-detail'} className="bg-ad-surface">
                          <td colSpan={4} className="px-4 py-4">
                            {drillLoading ? (
                              <p className="text-ad-muted text-xs">Loading…</p>
                            ) : (
                              <div className="flex flex-col gap-4">
                                {/* Waiter collections this day */}
                                {drillLedger.length > 0 && (
                                  <div>
                                    <p className="text-ad-muted text-xs font-medium mb-1">Waiter collections</p>
                                    <table className="w-full text-xs">
                                      <tbody>
                                        {drillLedger.map((w, idx) => (
                                          <tr key={idx} className="border-b border-[var(--ad-border)] last:border-0">
                                            <td className="py-1 text-foreground">{w.waiter_name}</td>
                                            <td className="py-1 text-right text-ad-muted">{w.bottles} btl</td>
                                            <td className="py-1 text-right text-foreground">{fmt(w.total_owed)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                                {/* Counter items this day */}
                                {drillCounterDet.length > 0 && (
                                  <div>
                                    <p className="text-ad-muted text-xs font-medium mb-1">Counter items</p>
                                    <table className="w-full text-xs">
                                      <tbody>
                                        {drillCounterDet.map((item, idx) => (
                                          <tr key={idx} className="border-b border-[var(--ad-border)] last:border-0">
                                            <td className="py-1 text-ad-muted">{item.tab_number != null ? `Table ${item.tab_number}` : 'Quick order'}</td>
                                            <td className="py-1 text-foreground">{item.qty}× {item.drink_name}</td>
                                            <td className="py-1 text-right text-foreground">{fmt(item.line_total)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                                {drillLedger.length === 0 && drillCounterDet.length === 0 && (
                                  <p className="text-ad-muted text-xs">No data for this day.</p>
                                )}
                              </div>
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
          <p className="text-ad-faint text-xs">Tap a day to see waiter collections and counter items.</p>
        </>
      )}
    </div>
  );
}
