'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

interface LedgerRow    { waiter_name: string; bottles: number; total_owed: number; }
interface CounterDay   { business_day: string; bottles: number; total: number; }
interface CounterDetail {
  business_day: string; tab_number: number | null;
  drink_name: string; qty: number; unit_price: number; line_total: number;
}

function fmt(n: number) { return '₦' + Number(n).toLocaleString('en-NG'); }
function fmtDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-NG', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

export default function BarPage() {
  const restaurant = useRestaurant();

  const [from,       setFrom]       = useState('');
  const [to,         setTo]         = useState('');
  const [venueToday, setVenueToday] = useState('');

  const [ledger,  setLedger]  = useState<LedgerRow[]>([]);
  const [counter, setCounter] = useState<CounterDay[]>([]);
  const [loading, setLoading] = useState(false);

  const [drillDay,        setDrillDay]        = useState<string | null>(null);
  const [drillLedger,     setDrillLedger]     = useState<LedgerRow[]>([]);
  const [drillCounterDet, setDrillCounterDet] = useState<CounterDetail[]>([]);
  const [drillLoading,    setDrillLoading]    = useState(false);

  useEffect(() => {
    if (!restaurant?.id) return;
    const supabase = createClient();
    supabase.rpc('business_day_window', { p_restaurant_id: restaurant.id }).then(({ data }) => {
      const win   = Array.isArray(data) ? data[0] : data;
      const tz    = restaurant.timezone ?? undefined;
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
      const dAgo6 = new Date(today + 'T12:00:00Z');
      dAgo6.setUTCDate(dAgo6.getUTCDate() - 6);
      setFrom(dAgo6.toISOString().slice(0, 10));
      setTo(today);
    });
  }, [restaurant?.id, restaurant?.timezone]);

  const load = useCallback(async (rid: string, f: string, t: string) => {
    setLoading(true);
    setDrillDay(null);
    const supabase = createClient();
    const [{ data: led }, { data: cnt }] = await Promise.all([
      supabase.rpc('venue_waiter_ledger_range',  { p_restaurant_id: rid, p_from: f, p_to: t }),
      supabase.rpc('venue_counter_sales_range',  { p_restaurant_id: rid, p_from: f, p_to: t }),
    ]);
    setLedger((led  ?? []) as LedgerRow[]);
    setCounter((cnt ?? []) as CounterDay[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (restaurant?.id && from && to) load(restaurant.id, from, to);
  }, [restaurant?.id, from, to, load]);

  async function openDrill(day: string) {
    if (!restaurant?.id) return;
    if (drillDay === day) { setDrillDay(null); return; }
    setDrillDay(day);
    setDrillLoading(true);
    const supabase = createClient();
    const [{ data: led }, { data: cnt }] = await Promise.all([
      supabase.rpc('venue_waiter_ledger',  { p_restaurant_id: restaurant.id, p_business_day: day }),
      supabase.rpc('counter_sales_detail', { p_restaurant_id: restaurant.id, p_business_day: day }),
    ]);
    setDrillLedger((led  ?? []) as LedgerRow[]);
    setDrillCounterDet((cnt ?? []) as CounterDetail[]);
    setDrillLoading(false);
  }

  const totalLedger  = ledger.reduce( (s, r) => s + Number(r.total_owed), 0);
  const totalCounter = counter.reduce((s, r) => s + Number(r.total),      0);

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto">
      <h1 className="text-foreground text-xl font-semibold mb-6">Bar</h1>

      {/* Date range */}
      <div className="flex flex-wrap items-center gap-3 mb-8">
        <div className="flex items-center gap-2">
          <label className="text-ad-muted text-sm">From</label>
          <input
            type="date" value={from} max={to}
            onChange={e => setFrom(e.target.value)}
            className="bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-ad-muted text-sm">To</label>
          <input
            type="date" value={to} min={from} max={venueToday || undefined}
            onChange={e => setTo(e.target.value)}
            className="bg-ad-surface border border-[var(--ad-border)] rounded-lg px-3 py-1.5 text-foreground text-sm outline-none focus:border-brand/50"
          />
        </div>
      </div>

      {loading ? (
        <p className="text-ad-muted text-sm">Loading…</p>
      ) : (
        <div className="flex flex-col gap-10">

          {/* ── Waiter collections ──────────────────────────────────────────── */}
          <section>
            <div className="flex items-baseline justify-between mb-3">
              <h2 className="text-foreground text-base font-semibold">Waiter collections</h2>
              {totalLedger > 0 && (
                <span className="text-ad-muted text-sm">{fmt(totalLedger)} total</span>
              )}
            </div>
            {ledger.length === 0 ? (
              <p className="text-ad-muted text-sm">No bar collections in this range.</p>
            ) : (
              <div className="rounded-xl border border-[var(--ad-border)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--ad-border)] bg-ad-surface">
                        <th className="text-left px-4 py-3 text-ad-muted font-medium">Waiter</th>
                        <th className="text-right px-4 py-3 text-ad-muted font-medium">Items</th>
                        <th className="text-right px-4 py-3 text-ad-muted font-medium">Owed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.map(r => (
                        <tr key={r.waiter_name} className="border-b border-[var(--ad-border)] last:border-0">
                          <td className="px-4 py-3 text-foreground">{r.waiter_name}</td>
                          <td className="px-4 py-3 text-right text-foreground">{r.bottles}</td>
                          <td className="px-4 py-3 text-right text-foreground font-medium">{fmt(r.total_owed)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-[var(--ad-border)] bg-ad-surface">
                        <td className="px-4 py-3 text-ad-muted text-xs font-medium">Total</td>
                        <td className="px-4 py-3 text-right text-ad-muted text-xs">
                          {ledger.reduce((s, r) => s + r.bottles, 0)}
                        </td>
                        <td className="px-4 py-3 text-right text-foreground font-semibold">{fmt(totalLedger)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* ── Counter sales ────────────────────────────────────────────────── */}
          <section>
            <div className="flex items-baseline justify-between mb-3">
              <h2 className="text-foreground text-base font-semibold">Counter sales</h2>
              {totalCounter > 0 && (
                <span className="text-ad-muted text-sm">{fmt(totalCounter)} total</span>
              )}
            </div>
            {counter.length === 0 ? (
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
                          <th className="text-right px-4 py-3 text-ad-muted font-medium">Total</th>
                          <th className="w-8 px-2" />
                        </tr>
                      </thead>
                      <tbody>
                        {counter.map(r => {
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
                                <tr key={r.business_day + '-det'} className="bg-ad-surface">
                                  <td colSpan={4} className="px-4 py-4">
                                    {drillLoading ? (
                                      <p className="text-ad-muted text-xs">Loading…</p>
                                    ) : (
                                      <div className="flex flex-col gap-4">
                                        {drillLedger.length > 0 && (
                                          <div>
                                            <p className="text-ad-muted text-xs font-medium mb-1">Waiter collections</p>
                                            <table className="w-full text-xs">
                                              <tbody>
                                                {drillLedger.map((w, i) => (
                                                  <tr key={i} className="border-b border-[var(--ad-border)] last:border-0">
                                                    <td className="py-1 text-foreground">{w.waiter_name}</td>
                                                    <td className="py-1 text-right text-ad-muted">{w.bottles} btl</td>
                                                    <td className="py-1 text-right text-foreground">{fmt(w.total_owed)}</td>
                                                  </tr>
                                                ))}
                                              </tbody>
                                            </table>
                                          </div>
                                        )}
                                        {drillCounterDet.length > 0 && (
                                          <div>
                                            <p className="text-ad-muted text-xs font-medium mb-1">Counter items</p>
                                            <table className="w-full text-xs">
                                              <tbody>
                                                {drillCounterDet.map((item, i) => (
                                                  <tr key={i} className="border-b border-[var(--ad-border)] last:border-0">
                                                    <td className="py-1 text-ad-muted">
                                                      {item.tab_number != null ? `Table ${item.tab_number}` : 'Quick order'}
                                                    </td>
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
                          <td className="px-4 py-3 text-right text-ad-muted text-xs">
                            {counter.reduce((s, r) => s + r.bottles, 0)}
                          </td>
                          <td className="px-4 py-3 text-right text-foreground font-semibold">{fmt(totalCounter)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
                <p className="text-ad-faint text-xs">Tap a day to see waiter collections and counter items.</p>
              </>
            )}
          </section>

        </div>
      )}
    </div>
  );
}
