'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storageKey: 'vw_customer_auth' },
});

const DESIGNS = ['poolside-pop', 'vinyl-lounge', 'neon-marquee', 'after-hours-editorial', 'acid-brutalist'];
const THEME_LABEL: Record<string, string> = {
  'poolside-pop': 'Poolside Pop',
  'vinyl-lounge': 'Vinyl Lounge',
  'neon-marquee': 'Neon Marquee',
  'after-hours-editorial': 'After Hours Editorial',
  'acid-brutalist': 'Acid Brutalist',
};

interface MenuItem { id: string; name: string; price: number; description: string; available: boolean; image_url: string | null; }
interface MenuCategory { id: string; name: string; slug: string; image_url: string | null; sort_order: number; items: MenuItem[]; }
interface HeroSlide {
  id: string; image_url: string; caption: string | null; title: string | null;
  description: string | null; event_date: string | null; start_time: string | null;
  end_time: string | null; entry_info: string | null; show_until: string | null;
  is_published: boolean | null; sort_order: number;
}
interface Restaurant {
  id: string; slug: string; name: string; tagline: string | null; whatsapp: string | null;
  address: string | null; phone: string | null; menu_theme: string | null;
  customer_ordering_enabled: boolean | null; allow_call_waiter: boolean | null;
}
interface CartItem { qty: number; price: number; item_name: string; }

function fmt(n: number) { return '₦' + Number(n).toLocaleString('en-NG'); }
function fmtDate(d: string | null) {
  if (!d) return '';
  const dt = new Date(d + 'T12:00:00');
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
function windowLabel(s: HeroSlide) {
  const d = s.event_date ? fmtDate(s.event_date) : (s.show_until ? 'Until ' + fmtDate(s.show_until) : '');
  const time = [s.start_time, s.end_time].filter(Boolean).join(' – ');
  return [d, time].filter(Boolean).join(' · ') || 'Upcoming event';
}

export default function MenuApp({ slug, table }: { slug: string; table: string }) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [slides, setSlides] = useState<HeroSlide[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [flyerIdx, setFlyerIdx] = useState(0);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, CartItem>>({});
  const [placing, setPlacing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [callBusy, setCallBusy] = useState(false);
  const [toast, setToast] = useState('');

  useEffect(() => {
    (async () => {
      const { data: rest, error: rErr } = await db.from('restaurants')
        .select('id, slug, name, tagline, whatsapp, address, phone, menu_theme, customer_ordering_enabled, allow_call_waiter')
        .eq('slug', slug).single();
      if (rErr || !rest) { setError('We could not find this menu. Please scan the QR code again.'); setLoading(false); return; }
      const r = rest as Restaurant;
      setRestaurant(r);
      const [{ data: cats }, { data: items }, { data: sl }] = await Promise.all([
        db.from('menu_categories').select('*').eq('restaurant_id', r.id).order('sort_order'),
        db.from('menu_items').select('*').eq('restaurant_id', r.id).order('sort_order'),
        db.from('hero_slides').select('*').eq('restaurant_id', r.id).order('sort_order').order('created_at').limit(8),
      ]);
      const allItems = (items ?? []) as Record<string, unknown>[];
      const mapped: MenuCategory[] = ((cats ?? []) as Record<string, unknown>[]).map(c => ({
        id: c.id as string, name: c.name as string, slug: c.slug as string,
        image_url: (c.image_url as string) || null, sort_order: Number(c.sort_order ?? 0),
        items: allItems.filter(i => i.category_id === c.id).map(i => ({
          id: i.id as string, name: i.name as string, price: Number(i.price ?? 0),
          description: (i.description as string) || '', available: i.available !== false,
          image_url: (i.image_url as string) || null,
        })),
      })).filter(c => c.items.length > 0);
      setCategories(mapped);
      setActiveCat(null);
      setSlides(((sl ?? []) as HeroSlide[]).filter(s => s.is_published !== false));
      setLoading(false);
    })();
  }, [slug]);

  const theme = restaurant && DESIGNS.includes(restaurant.menu_theme || '') ? restaurant.menu_theme! : 'poolside-pop';
  const currentSlide = slides[flyerIdx % Math.max(slides.length, 1)] ?? null;
  const activeCategory = categories.find(c => c.id === activeCat) ?? null;
  const orderingEnabled = restaurant?.customer_ordering_enabled === true;
  const callEnabled = restaurant?.allow_call_waiter === true;
  const cartItems = Object.values(cart);
  const itemCount = cartItems.reduce((s, i) => s + i.qty, 0);
  const cartTotal = cartItems.reduce((s, i) => s + i.qty * i.price, 0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  }, []);

  function changeQty(item: MenuItem, delta: number) {
    setCart(prev => {
      const next = { ...prev };
      const cur = next[item.id] || { qty: 0, price: item.price, item_name: item.name };
      cur.qty += delta;
      if (cur.qty <= 0) delete next[item.id]; else next[item.id] = cur;
      return next;
    });
  }

  async function placeOrder() {
    if (!restaurant || !cartItems.length) return;
    setPlacing(true);
    const { error: err } = await db.rpc('customer_place_order', {
      p_client_order_id: crypto.randomUUID(),
      p_restaurant_id: restaurant.id,
      p_table_number: table ? Number(table) : null,
      p_items: Object.entries(cart).map(([id, i]) => ({ menu_item_id: id, quantity: i.qty })),
    });
    setPlacing(false);
    if (err) { showToast('Order did not go through. Please try again.'); return; }
    setCart({}); setConfirming(true);
  }

  async function callWaiter() {
    if (!restaurant) return;
    setCallBusy(true);
    const { error: err } = await db.from('waiter_calls').insert({
      restaurant_id: restaurant.id, table_number: Number(table), status: 'pending',
    });
    setCallBusy(false);
    showToast(err ? 'Could not call the waiter. Please try again.' : 'Waiter called. Someone is coming to your table.');
  }

  function itemRow(item: MenuItem, className = '') {
    return (
      <div key={item.id} className={`nm-item ${item.available === false ? 'is-soldout' : ''} ${className}`}>
        <span className="nm-item-name">{item.name}</span>
        <span className="nm-item-lead" />
        <span className="nm-item-price">{item.price > 0 ? fmt(item.price) : ''}</span>
        {item.available === false ? <span className="nm-soldout">Sold Out</span> : orderingEnabled && (
          <span className="nm-add-wrap">
            {cart[item.id]?.qty ? (
              <span className="nm-stepper">
                <button type="button" onClick={() => changeQty(item, -1)} aria-label="Remove one">−</button>
                <b>{cart[item.id].qty}</b>
                <button type="button" onClick={() => changeQty(item, 1)} aria-label="Add one">+</button>
              </span>
            ) : <button type="button" className="nm-add" onClick={() => changeQty(item, 1)} aria-label={`Add ${item.name}`}>+</button>}
          </span>
        )}
      </div>
    );
  }

  function CategoryTile({ cat }: { cat: MenuCategory }) {
    const active = activeCat === cat.id;
    return (
      <button
        type="button"
        className={`nm-cat ${active ? 'is-active' : ''}`}
        aria-selected={active}
        role="tab"
        onClick={() => setActiveCat(cat.id)}
      >
        <span className="nm-cat-art" style={{ background: `linear-gradient(140deg, hsl(${(cat.name.charCodeAt(0) * 37) % 360} 62% 48%), hsl(${(cat.name.charCodeAt(0) * 37 + 48) % 360} 48% 24%))` }}>
          {cat.image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cat.image_url} alt="" loading="lazy" onError={e => { e.currentTarget.style.display = 'none'; }} />
          )}
          <span className="nm-cat-initial">{cat.name.slice(0, 1)}</span>
        </span>
        <span className="nm-cat-name">{cat.name}</span>
      </button>
    );
  }

  if (loading) return <div className={`nm-root nm-${theme}`}><div className="nm-loading">Loading menu…</div></div>;
  if (error || !restaurant) return <div className={`nm-root nm-${theme}`}><div className="nm-loading">{error || 'Menu unavailable.'}</div></div>;

  const isSheet = theme === 'poolside-pop' || theme === 'vinyl-lounge';
  const isStage = theme === 'acid-brutalist';
  const isInline = theme === 'neon-marquee' || theme === 'after-hours-editorial';

  return (
    <div className={`nm-root nm-${theme}`}>
      <div className="nm-page">
        <header className="nm-head">
          <div className="nm-eyebrow"><span>{restaurant.name}</span><span>{THEME_LABEL[theme]}</span></div>
          <h1 className="nm-venue">{restaurant.name}</h1>
          {restaurant.tagline && <p className="nm-tagline">{restaurant.tagline}</p>}
          <p className="nm-meta">{[restaurant.address, restaurant.phone].filter(Boolean).join(' · ')}</p>
        </header>

        <main className="nm-main">
          <section className="nm-events" aria-labelledby="nm-events-title">
            <div className="nm-section-head">
              <span className="nm-kicker">Upcoming flyer</span>
              <h2 id="nm-events-title">What&apos;s on</h2>
            </div>
            {currentSlide ? (
              <>
                <div className="nm-flyer">
                  {/* Flyer image is shown whole. Nothing is overlaid on it. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={currentSlide.image_url} alt={currentSlide.title || 'Event flyer'} />
                </div>
                <div className="nm-event-info">
                  <p className="nm-when">{windowLabel(currentSlide)}</p>
                  <h3>{currentSlide.title || currentSlide.caption || 'Upcoming event'}</h3>
                  {currentSlide.description && <p className="nm-desc">{currentSlide.description}</p>}
                  {currentSlide.entry_info && <p className="nm-entry">{currentSlide.entry_info}</p>}
                </div>
                {slides.length > 1 && (
                  <div className="nm-pager">
                    <button type="button" onClick={() => setFlyerIdx(i => (i - 1 + slides.length) % slides.length)}>← Prev</button>
                    <span>{flyerIdx + 1} of {slides.length}</span>
                    <button type="button" onClick={() => setFlyerIdx(i => (i + 1) % slides.length)}>Next →</button>
                  </div>
                )}
                <button type="button" className="nm-btn" onClick={() => setEventsOpen(true)}>See all upcoming events</button>
              </>
            ) : (
              <div className="nm-event-info nm-no-events"><p className="nm-desc">No upcoming events right now.</p></div>
            )}
          </section>

          <section className="nm-cats-section" aria-labelledby="nm-menu-title">
            <div className="nm-section-head">
              <span className="nm-kicker">The menu</span>
              <h2 id="nm-menu-title">Pick a category</h2>
            </div>
            <div className="nm-cats" role="tablist" aria-label="Menu categories">
              {categories.map(c => <CategoryTile key={c.id} cat={c} />)}
            </div>
            {isInline && activeCategory && (
              <div className="nm-inline-panel" aria-live="polite">
                <div className="nm-panel-head"><h3>{activeCategory.name}</h3></div>
                {activeCategory.items.map(i => itemRow(i))}
              </div>
            )}
          </section>
        </main>

        {(orderingEnabled || callEnabled) && (
          <div className="nm-action-bar">
            {callEnabled && <button type="button" className="nm-call" onClick={callWaiter} disabled={callBusy}>{callBusy ? 'Calling…' : 'Call Waiter'}</button>}
            {orderingEnabled && (
              <button type="button" className="nm-order" onClick={placeOrder} disabled={placing || !itemCount}>
                {placing ? 'Placing order…' : itemCount ? `Place order · ${itemCount} · ${fmt(cartTotal)}` : 'Place order'}
              </button>
            )}
          </div>
        )}

        <footer className="nm-foot">
          {restaurant.whatsapp && <a href={`https://wa.me/${restaurant.whatsapp.replace(/[^0-9+]/g, '')}`} target="_blank" rel="noopener noreferrer">Any problem? Chat us on WhatsApp</a>}
          <a href="https://virtualwaitress.com?ref=powered" target="_blank" rel="noopener noreferrer">Powered by <strong>Virtual Waitress</strong></a>
        </footer>
      </div>

      {isSheet && activeCategory && (
        <>
          <div className="nm-backdrop is-open" onClick={() => setActiveCat(null)} />
          <aside className="nm-sheet is-open" role="dialog" aria-modal="true" aria-label={activeCategory.name}>
            <div className="nm-sheet-handle" />
            <div className="nm-sheet-head">
              <h3>{activeCategory.name}</h3>
              <button type="button" onClick={() => setActiveCat(null)} aria-label="Close category">×</button>
            </div>
            <div className="nm-sheet-items">{activeCategory.items.map(i => itemRow(i))}</div>
          </aside>
        </>
      )}

      {isStage && activeCategory && (
        <div className="nm-stage is-open" role="dialog" aria-modal="true" aria-label={activeCategory.name}>
          <div className="nm-stage-inner">
            <div className="nm-stage-head">
              <h3>{activeCategory.name}</h3>
              <button type="button" onClick={() => setActiveCat(null)} aria-label="Close category">×</button>
            </div>
            <div className="nm-stage-items">{activeCategory.items.map(i => itemRow(i))}</div>
          </div>
        </div>
      )}

      {eventsOpen && (
        <div className="nm-events-view is-open" role="dialog" aria-modal="true" aria-label="Upcoming events">
          <div className="nm-events-inner">
            <div className="nm-events-top">
              <h2>Upcoming events</h2>
              <button type="button" onClick={() => setEventsOpen(false)} aria-label="Close events">×</button>
            </div>
            {slides.map(s => (
              <article key={s.id} className="nm-event-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.image_url} alt={s.title || 'Event flyer'} />
                <div className="nm-event-info">
                  <p className="nm-when">{windowLabel(s)}</p>
                  <h3>{s.title || s.caption || 'Upcoming event'}</h3>
                  {s.description && <p className="nm-desc">{s.description}</p>}
                  {s.entry_info && <p className="nm-entry">{s.entry_info}</p>}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {confirming && (
        <div className="nm-confirm">
          <div className="nm-confirm-card">
            <h2>Order sent!</h2>
            <p>Your waiter has been notified.</p>
            <button type="button" onClick={() => setConfirming(false)}>Back to menu</button>
          </div>
        </div>
      )}
      {toast && <div className="nm-toast" role="status">{toast}</div>}
    </div>
  );
}
