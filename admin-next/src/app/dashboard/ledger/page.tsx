'use client';

import { useEffect, useState, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

interface CounterSales {
  bottles: number;
  total: number;
}

interface LedgerRow {
  collected_by_id: string;
  waiter_name: string;
  bottles: number;
  total_owed: number;
}

interface UnclassifiedRow {
  drink_name: string;
  bottles: number;
  missing_value: number;
}

interface DetailRow {
  tab_number: number | null;
  drink_name: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

function todayDate(): string {
  return new Date().toLocaleDateString('sv-SE');
}

function fmtNaira(n: number): string {
  return '₦' + Number(n).toLocaleString('en-NG');
}

export default function LedgerPage() {
  const restaurant = useRestaurant();

  const [day, setDay]                       = useState(todayDate);
  const [counterSales, setCounterSales]     = useState<CounterSales | null>(null);
  const [rows, setRows]                     = useState<LedgerRow[]>([]);
  const [unclassified, setUnclassified]     = useState<UnclassifiedRow[]>([]);
  const [loading, setLoading]               = useState(false);
  const [expandedId, setExpandedId]         = useState<string | null>(null);
  const [detail, setDetail]                 = useState<DetailRow[]>([]);
  const [detailLoading, setDetailLoading]   = useState(false);

  const load = useCallback(async (restaurantId: string, d: string) => {
    setLoading(true);
    setExpandedId(null);
    setDetail([]);
    setCounterSales(null);
    const supabase = createClient();
    const [{ data: ledger }, { data: unclass }, { data: counter }] = await Promise.all([
      supabase.rpc('venue_waiter_ledger', { p_restaurant_id: restaurantId, p_business_day: d }),
      supabase.rpc('venue_ledger_unclassified', { p_restaurant_id: restaurantId, p_business_day: d }),
      supabase.rpc('venue_counter_sales', { p_restaurant_id: restaurantId, p_business_day: d }),
    ]);
    setRows((ledger ?? []) as LedgerRow[]);
    setUnclassified((unclass ?? []) as UnclassifiedRow[]);
    const c = (counter as CounterSales[] | null)?.[0];
    setCounterSales(c ? { bottles: Number(c.bottles), total: Number(c.total) } : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!restaurant?.id) return;
    load(restaurant.id, day);
  }, [restaurant?.id, day, load]);

  async function loadDetail(collectedById: string) {
    if (!restaurant?.id) return;
    setDetailLoading(true);
    const supabase = createClient();
    const { data } = await supabase.rpc('waiter_collection_detail', {
      p_restaurant_id: restaurant.id,
      p_waiter_id: collectedById,
      p_business_day: day,
    });
    setDetail((data ?? []) as DetailRow[]);
    setDetailLoading(false);
  }

  const totalOwed = rows.reduce((s, r) => s + Number(r.total_owed), 0);
  const totalUnclassBottles = unclassified.reduce((s, r) => s + Number(r.bottles), 0);
  const hasAnything = (counterSales && (counterSales.bottles > 0 || counterSales.total > 0)) || rows.length > 0 || unclassified.length > 0;

  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: '32px 20px 64px' }}>

      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ color: '#F0EDE8', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 }}>
          Bar Ledger
        </h1>
        <p style={{ color: '#6B6570', fontSize: 14, marginTop: 6 }}>
          Counter sales and waiter collections by business day.
        </p>
      </div>

      {/* Date picker */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 28 }}>
        <label style={{ color: '#9a9098', fontSize: 14, fontWeight: 600 }}>Business day</label>
        <input
          type="date"
          max={todayDate()}
          value={day}
          onChange={e => { if (e.target.value) setDay(e.target.value); }}
          style={{
            background: '#1a1a1a',
            border: '1px solid #2a2a2a',
            borderRadius: 8,
            padding: '8px 12px',
            color: '#F0EDE8',
            fontSize: 14,
            outline: 'none',
            cursor: 'pointer',
          }}
        />
      </div>

      {loading ? (
        <div style={{ color: '#555', fontSize: 15, padding: '48px 0', textAlign: 'center' }}>Loading…</div>
      ) : !hasAnything ? (
        <div style={{
          background: '#111',
          border: '1px solid #1f1f1f',
          borderRadius: 14,
          padding: '48px 24px',
          textAlign: 'center',
          color: '#444',
          fontSize: 16,
          fontWeight: 600,
        }}>
          Nothing recorded for this day
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>

          {/* ── Section 1: Counter sales ─────────────────────────────── */}
          <div>
            <div style={{ color: '#6B6570', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' as const, marginBottom: 12 }}>
              Counter sales — bar&apos;s own
            </div>
            {counterSales && (counterSales.bottles > 0 || counterSales.total > 0) ? (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: '#111',
                border: '1px solid #1f1f1f',
                borderRadius: 12,
                padding: '20px 24px',
              }}>
                <div>
                  <div style={{ color: '#F0EDE8', fontSize: 18, fontWeight: 700 }}>Counter</div>
                  <div style={{ color: '#6B6570', fontSize: 14, marginTop: 4 }}>
                    {counterSales.bottles} bottle{counterSales.bottles !== 1 ? 's' : ''} sold over the counter
                  </div>
                </div>
                <div style={{ color: '#F0EDE8', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>
                  {fmtNaira(counterSales.total)}
                </div>
              </div>
            ) : (
              <p style={{ color: '#444', fontSize: 14 }}>No counter sales for this day</p>
            )}
          </div>

          {/* ── Section 2: Waiter collections ──────────────────────────── */}
          <div>
            <div style={{ color: '#6B6570', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' as const, marginBottom: 12 }}>
              Waiter collections — owed to the bar
            </div>

            {rows.length === 0 ? (
              <p style={{ color: '#444', fontSize: 14 }}>No collections recorded for this day</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {rows.map(row => {
                  const isExpanded = expandedId === row.collected_by_id;
                  return (
                    <div key={row.collected_by_id}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '16px 0',
                          borderBottom: '1px solid #1a1a1a',
                          cursor: 'pointer',
                          gap: 16,
                        }}
                        onClick={() => {
                          if (isExpanded) {
                            setExpandedId(null);
                          } else {
                            setExpandedId(row.collected_by_id);
                            loadDetail(row.collected_by_id);
                          }
                        }}
                      >
                        <div>
                          <div style={{ color: '#F0EDE8', fontSize: 17, fontWeight: 700 }}>{row.waiter_name}</div>
                          <div style={{ color: '#6B6570', fontSize: 13, marginTop: 2 }}>
                            {row.bottles} bottle{row.bottles !== 1 ? 's' : ''} · {isExpanded ? 'collapse' : 'click to expand'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 }}>
                          <div style={{ color: '#1FA463', fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>
                            {fmtNaira(Number(row.total_owed))}
                          </div>
                          <span style={{ color: '#444', fontSize: 12 }}>{isExpanded ? '▲' : '▼'}</span>
                        </div>
                      </div>

                      {isExpanded && (
                        <div style={{ background: '#0e0e0e', border: '1px solid #1a1a1a', borderRadius: 10, margin: '4px 0 8px', overflow: 'hidden' }}>
                          {detailLoading ? (
                            <div style={{ color: '#555', fontSize: 13, textAlign: 'center', padding: '20px 0' }}>Loading…</div>
                          ) : detail.length === 0 ? (
                            <div style={{ color: '#444', fontSize: 13, textAlign: 'center', padding: '20px 0' }}>No bar items found</div>
                          ) : (
                            <>
                              <div style={{
                                display: 'grid',
                                gridTemplateColumns: '56px 1fr 40px 100px 100px',
                                padding: '8px 16px',
                                borderBottom: '1px solid #1f1f1f',
                                gap: 8,
                              }}>
                                {(['Tab', 'Drink', 'Qty', 'Unit', 'Total'] as const).map(h => (
                                  <div key={h} style={{ color: '#444', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' as const, textAlign: (h === 'Unit' || h === 'Total') ? 'right' as const : 'left' as const }}>
                                    {h}
                                  </div>
                                ))}
                              </div>
                              {detail.map((d, i) => (
                                <div
                                  key={i}
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: '56px 1fr 40px 100px 100px',
                                    padding: '10px 16px',
                                    borderBottom: i < detail.length - 1 ? '1px solid #161616' : 'none',
                                    gap: 8,
                                    alignItems: 'center',
                                  }}
                                >
                                  <div style={{ color: '#6B6570', fontSize: 13, fontWeight: 700 }}>
                                    {d.tab_number != null ? `T${d.tab_number}` : '—'}
                                  </div>
                                  <div style={{ color: '#c4bec9', fontSize: 14, overflow: 'hidden', whiteSpace: 'nowrap' as const, textOverflow: 'ellipsis' }}>{d.drink_name}</div>
                                  <div style={{ color: '#F0EDE8', fontSize: 14, fontWeight: 700, textAlign: 'center' as const }}>{d.qty}</div>
                                  <div style={{ color: '#6B6570', fontSize: 13, textAlign: 'right' as const }}>{fmtNaira(d.unit_price)}</div>
                                  <div style={{ color: '#F0EDE8', fontSize: 14, fontWeight: 700, textAlign: 'right' as const }}>{fmtNaira(Number(d.line_total))}</div>
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Waiter section total */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '20px 0 8px',
                  borderTop: '2px solid #2a2a2a',
                  marginTop: 4,
                }}>
                  <span style={{ color: '#9a9098', fontSize: 15, fontWeight: 600 }}>Total owed to bar</span>
                  <span style={{ color: '#F0EDE8', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>
                    {fmtNaira(totalOwed)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Unclassified warning — separate from both totals */}
          {unclassified.length > 0 && (
            <div style={{
              background: 'rgba(245,158,11,0.06)',
              border: '1px solid rgba(245,158,11,0.18)',
              borderRadius: 12,
              padding: '14px 18px',
            }}>
              <div style={{ color: '#f59e0b', fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
                ⚠ {unclassified.length} item{unclassified.length !== 1 ? 's' : ''} not classified
                — {totalUnclassBottles} bottle{totalUnclassBottles !== 1 ? 's' : ''} missing from both totals above
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {unclassified.map((r, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, color: '#9a7a40' }}>
                    <span>{r.drink_name}</span>
                    <span>{r.bottles}×</span>
                  </div>
                ))}
              </div>
              <div style={{ color: '#6B5a2a', fontSize: 12, marginTop: 10 }}>
                Go to Menu → assign Bar or Kitchen to these items. They will appear in tomorrow&apos;s ledger.
              </div>
            </div>
          )}

        </div>
      )}
    </div>
  );
}
