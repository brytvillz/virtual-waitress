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

interface DetailRow {
  tab_number: number | null;
  drink_name: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

function fmtNaira(n: number): string {
  return '₦' + Number(n).toLocaleString('en-NG');
}

export default function LedgerPage() {
  const restaurant = useRestaurant();

  const [day,        setDay]        = useState<string>('');
  const [venueToday, setVenueToday] = useState<string>('');
  const [counterSales, setCounterSales]     = useState<CounterSales | null>(null);
  const [rows, setRows]                     = useState<LedgerRow[]>([]);
  const [loading, setLoading]               = useState(false);
  const [expandedId, setExpandedId]                   = useState<string | null>(null);
  const [detail, setDetail]                           = useState<DetailRow[]>([]);
  const [detailLoading, setDetailLoading]             = useState(false);
  const [counterExpanded, setCounterExpanded]         = useState(false);
  const [counterDetail, setCounterDetail]             = useState<DetailRow[]>([]);
  const [counterDetailLoading, setCounterDetailLoading] = useState(false);

  const load = useCallback(async (restaurantId: string, d: string) => {
    setLoading(true);
    setExpandedId(null);
    setDetail([]);
    setCounterExpanded(false);
    setCounterDetail([]);
    setCounterSales(null);
    const supabase = createClient();
    const [{ data: ledger }, { data: counter }] = await Promise.all([
      supabase.rpc('venue_waiter_ledger', { p_restaurant_id: restaurantId, p_business_day: d }),
      supabase.rpc('venue_counter_sales', { p_restaurant_id: restaurantId, p_business_day: d }),
    ]);
    setRows((ledger ?? []) as LedgerRow[]);
    const c = (counter as CounterSales[] | null)?.[0];
    setCounterSales(c ? { bottles: Number(c.bottles), total: Number(c.total) } : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!restaurant?.id) return;
    const supabase = createClient();
    supabase.rpc('business_day_window', { p_restaurant_id: restaurant.id }).then(({ data }) => {
      const win = Array.isArray(data) ? data[0] : data;
      const tz = restaurant.timezone ?? undefined;
      let d: string;
      if (win?.starts_at) {
        d = tz
          ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(win.starts_at))
          : win.starts_at.slice(0, 10);
      } else {
        d = tz
          ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())
          : new Date().toLocaleDateString('sv-SE');
      }
      setDay(d);
      setVenueToday(d);
    });
  }, [restaurant?.id, restaurant?.timezone]);

  useEffect(() => {
    if (!restaurant?.id || !day) return;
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

  async function loadCounterDetail() {
    if (!restaurant?.id) return;
    setCounterDetailLoading(true);
    const supabase = createClient();
    const { data } = await supabase.rpc('counter_sales_detail', {
      p_restaurant_id: restaurant.id,
      p_business_day: day,
    });
    setCounterDetail((data ?? []) as DetailRow[]);
    setCounterDetailLoading(false);
  }

  const totalOwed = rows.reduce((s, r) => s + Number(r.total_owed), 0);
  const hasAnything = (counterSales && (counterSales.bottles > 0 || counterSales.total > 0)) || rows.length > 0;

  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: '32px 20px 64px' }}>

      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ color: 'var(--foreground)', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 }}>
          Bar Ledger
        </h1>
        <p style={{ color: 'var(--ad-muted)', fontSize: 15, marginTop: 6 }}>
          Counter sales and waiter collections by business day.
        </p>
      </div>

      {/* Date picker */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 28 }}>
        <label style={{ color: 'var(--ad-faint)', fontSize: 15, fontWeight: 600 }}>Business day</label>
        <input
          type="date"
          max={venueToday || undefined}
          value={day}
          onChange={e => { if (e.target.value) setDay(e.target.value); }}
          style={{
            background: 'var(--ad-surface)',
            border: '1px solid var(--ad-border-hi)',
            borderRadius: 8,
            padding: '8px 12px',
            color: 'var(--foreground)',
            fontSize: 15,
            outline: 'none',
            cursor: 'pointer',
          }}
        />
      </div>

      {loading ? (
        <div style={{ color: 'var(--ad-muted)', fontSize: 15, padding: '48px 0', textAlign: 'center' }}>Loading…</div>
      ) : !hasAnything ? (
        <div style={{
          background: 'var(--ad-surface)',
          border: '1px solid var(--ad-border)',
          borderRadius: 14,
          padding: '48px 24px',
          textAlign: 'center',
          color: 'var(--ad-muted)',
          fontSize: 16,
          fontWeight: 600,
        }}>
          Nothing recorded for this day
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>

          {/* ── Section 1: Counter sales ─────────────────────────────── */}
          <div>
            <div style={{ color: 'var(--ad-muted)', fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
              Counter sales — bar&apos;s own
            </div>
            {counterSales && (counterSales.bottles > 0 || counterSales.total > 0) ? (
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: 'var(--ad-surface)',
                    border: '1px solid var(--ad-border)',
                    borderBottom: counterExpanded ? 'none' : '1px solid var(--ad-border)',
                    borderRadius: counterExpanded ? '12px 12px 0 0' : 12,
                    padding: '20px 24px',
                    cursor: 'pointer',
                  }}
                  onClick={() => {
                    if (counterExpanded) {
                      setCounterExpanded(false);
                    } else {
                      setCounterExpanded(true);
                      loadCounterDetail();
                    }
                  }}
                >
                  <div>
                    <div style={{ color: 'var(--foreground)', fontSize: 18, fontWeight: 700 }}>Counter</div>
                    <div style={{ color: 'var(--ad-muted)', fontSize: 15, marginTop: 4 }}>
                      {counterSales.bottles} item{counterSales.bottles !== 1 ? 's' : ''} sold over the counter · {counterExpanded ? 'collapse' : 'click to expand'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 }}>
                    <div style={{ color: 'var(--foreground)', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>
                      {fmtNaira(counterSales.total)}
                    </div>
                    <span style={{ color: 'var(--ad-faint)', fontSize: 14 }}>{counterExpanded ? '▲' : '▼'}</span>
                  </div>
                </div>
                {counterExpanded && (
                  <div style={{ background: 'var(--ad-surface-2)', border: '1px solid var(--ad-border)', borderTop: 'none', borderRadius: '0 0 12px 12px', overflow: 'hidden' }}>
                    {counterDetailLoading ? (
                      <div style={{ color: 'var(--ad-muted)', fontSize: 15, textAlign: 'center', padding: '20px 0' }}>Loading…</div>
                    ) : counterDetail.length === 0 ? (
                      <div style={{ color: 'var(--ad-muted)', fontSize: 15, textAlign: 'center', padding: '20px 0' }}>No items found</div>
                    ) : (
                      <>
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: '56px 1fr 40px 100px 100px',
                          padding: '8px 16px',
                          borderBottom: '1px solid var(--ad-border)',
                          gap: 8,
                        }}>
                          {(['Tab', 'Item', 'Qty', 'Unit', 'Total'] as const).map(h => (
                            <div key={h} style={{ color: 'var(--ad-faint)', fontSize: 14, fontWeight: 700, textAlign: (h === 'Unit' || h === 'Total') ? 'right' as const : 'left' as const }}>
                              {h}
                            </div>
                          ))}
                        </div>
                        {counterDetail.map((d, i) => (
                          <div
                            key={i}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '56px 1fr 40px 100px 100px',
                              padding: '10px 16px',
                              borderBottom: i < counterDetail.length - 1 ? '1px solid var(--ad-border)' : 'none',
                              gap: 8,
                              alignItems: 'center',
                            }}
                          >
                            <div style={{ color: 'var(--ad-muted)', fontSize: 14, fontWeight: 700 }}>
                              {d.tab_number != null ? `T${d.tab_number}` : 'Quick order'}
                            </div>
                            <div style={{ color: 'var(--ad-muted-hi)', fontSize: 15, overflow: 'hidden', whiteSpace: 'nowrap' as const, textOverflow: 'ellipsis' }}>{d.drink_name}</div>
                            <div style={{ color: 'var(--foreground)', fontSize: 15, fontWeight: 700, textAlign: 'center' as const }}>{d.qty}</div>
                            <div style={{ color: 'var(--ad-muted)', fontSize: 14, textAlign: 'right' as const }}>{fmtNaira(d.unit_price)}</div>
                            <div style={{ color: 'var(--foreground)', fontSize: 15, fontWeight: 700, textAlign: 'right' as const }}>{fmtNaira(Number(d.line_total))}</div>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p style={{ color: 'var(--ad-muted)', fontSize: 15 }}>No counter sales for this day</p>
            )}
          </div>

          {/* ── Section 2: Waiter collections ──────────────────────────── */}
          <div>
            <div style={{ color: 'var(--ad-muted)', fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
              Waiter collections — owed to the bar
            </div>

            {rows.length === 0 ? (
              <p style={{ color: 'var(--ad-muted)', fontSize: 15 }}>No collections recorded for this day</p>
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
                          borderBottom: '1px solid var(--ad-border)',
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
                          <div style={{ color: 'var(--foreground)', fontSize: 17, fontWeight: 700 }}>{row.waiter_name}</div>
                          <div style={{ color: 'var(--ad-muted)', fontSize: 15, marginTop: 2 }}>
                            {row.bottles} item{row.bottles !== 1 ? 's' : ''} · {isExpanded ? 'collapse' : 'click to expand'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 }}>
                          <div style={{ color: 'var(--ad-paid)', fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>
                            {fmtNaira(Number(row.total_owed))}
                          </div>
                          <span style={{ color: 'var(--ad-faint)', fontSize: 14 }}>{isExpanded ? '▲' : '▼'}</span>
                        </div>
                      </div>

                      {isExpanded && (
                        <div style={{ background: 'var(--ad-surface-2)', border: '1px solid var(--ad-border)', borderRadius: 10, margin: '4px 0 8px', overflow: 'hidden' }}>
                          {detailLoading ? (
                            <div style={{ color: 'var(--ad-muted)', fontSize: 15, textAlign: 'center', padding: '20px 0' }}>Loading…</div>
                          ) : detail.length === 0 ? (
                            <div style={{ color: 'var(--ad-muted)', fontSize: 15, textAlign: 'center', padding: '20px 0' }}>No bar items found</div>
                          ) : (
                            <>
                              <div style={{
                                display: 'grid',
                                gridTemplateColumns: '56px 1fr 40px 100px 100px',
                                padding: '8px 16px',
                                borderBottom: '1px solid var(--ad-border)',
                                gap: 8,
                              }}>
                                {(['Tab', 'Item', 'Qty', 'Unit', 'Total'] as const).map(h => (
                                  <div key={h} style={{ color: 'var(--ad-faint)', fontSize: 14, fontWeight: 700, textAlign: (h === 'Unit' || h === 'Total') ? 'right' as const : 'left' as const }}>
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
                                    borderBottom: i < detail.length - 1 ? '1px solid var(--ad-border)' : 'none',
                                    gap: 8,
                                    alignItems: 'center',
                                  }}
                                >
                                  <div style={{ color: 'var(--ad-muted)', fontSize: 14, fontWeight: 700 }}>
                                    {d.tab_number != null ? `T${d.tab_number}` : 'Quick order'}
                                  </div>
                                  <div style={{ color: 'var(--ad-muted-hi)', fontSize: 15, overflow: 'hidden', whiteSpace: 'nowrap' as const, textOverflow: 'ellipsis' }}>{d.drink_name}</div>
                                  <div style={{ color: 'var(--foreground)', fontSize: 15, fontWeight: 700, textAlign: 'center' as const }}>{d.qty}</div>
                                  <div style={{ color: 'var(--ad-muted)', fontSize: 14, textAlign: 'right' as const }}>{fmtNaira(d.unit_price)}</div>
                                  <div style={{ color: 'var(--foreground)', fontSize: 15, fontWeight: 700, textAlign: 'right' as const }}>{fmtNaira(Number(d.line_total))}</div>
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
                  borderTop: '2px solid var(--ad-border-hi)',
                  marginTop: 4,
                }}>
                  <span style={{ color: 'var(--ad-faint)', fontSize: 15, fontWeight: 600 }}>Total owed to bar</span>
                  <span style={{ color: 'var(--foreground)', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>
                    {fmtNaira(totalOwed)}
                  </span>
                </div>
              </div>
            )}
          </div>


        </div>
      )}
    </div>
  );
}
