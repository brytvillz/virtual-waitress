'use client';

import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';

// ── Constants ──────────────────────────────────────────────────────────────────

const SUPABASE_URL      = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

// Set to true to restore the Sign In link in the customer menu header.
const SHOW_HEADER_SIGNIN = false;

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storageKey: 'vw_customer_auth' },
});

const THEME_ADA: Record<string, string> = {
  'nightlife-dark':   '/images/ada.webp',
  'cafe-light':       '/images/chisom.webp',
  'street-energy':    '/images/emeka.webp',
  'heritage-gold':    '/images/mamachef.webp',
  'pure-luxury':      '/images/cheftunde.webp',
  'tropical-bright':  '/images/ada.webp',
  'custom':           '/images/ada.webp',
};

// Themes where the restaurant's own accent_color should override the CSS variable.
// 'nightlife-dark' is now the default slate/cyan palette — CSS defines the accent.
const ACCENT_OVERRIDE_THEMES = new Set(['custom']);

// ── Types ──────────────────────────────────────────────────────────────────────

interface MenuItem {
  id: string; name: string; price: number; description: string;
  ada: string; available: boolean; image_url: string | null;
}
interface MenuCategory { id: string; name: string; emoji: string; image_url: string | null; items: MenuItem[] }
interface RestaurantData {
  name: string; tagline: string; whatsapp: string; accentColor: string;
  address?: string; phone?: string;
  menu_theme: string;
  customer_ordering_enabled: boolean;
  allow_call_waiter: boolean;
}
interface AdaData {
  name: string; emoji: string; welcome: string; idle: string;
  categoryMessages: Record<string, string>;
}
interface MenuData { restaurant: RestaurantData; ada: AdaData; categories: MenuCategory[] }
interface OrderItem { qty: number; price: number; item_name: string }
type OrderState = Record<string, OrderItem>;  // keyed by menu_item_id (uuid)
interface StoredOrder { id: string; table: string; placedAt: number }
interface HeroSlide { id: string; image_url: string; caption: string | null }

// ── Helpers ────────────────────────────────────────────────────────────────────

function fmt(amount: number) { return '₦' + Number(amount).toLocaleString('en-NG'); }

function orderStatus(s: string) {
  if (s === 'preparing') return { label: 'Preparing', icon: '👨‍🍳', cls: 'status-preparing' };
  if (s === 'served')    return { label: 'Served',    icon: '✅',  cls: 'status-served' };
  if (s === 'cancelled') return { label: 'CANCELLED', icon: '✖',  cls: 'status-cancelled' };
  return { label: 'Pending', icon: '⏳', cls: 'status-pending' };
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function MenuApp({ slug, table }: { slug: string; table: string }) {
  // ── Data ─────────────────────────────────────────────────────────────────────
  const [menuData, setMenuData]           = useState<MenuData | null>(null);
  const [restaurantId, setRestaurantId]   = useState<string | null>(null);
  const [dataError, setDataError]         = useState<string | null>(null);

  // ── Character ─────────────────────────────────────────────────────────────────
  const [charImg, setCharImg]             = useState('/images/ada.webp');

  // ── Ada ───────────────────────────────────────────────────────────────────────
  const [adaVisible, setAdaVisible]       = useState(false);
  const [adaBubbleVisible, setAdaBubbleVisible] = useState(false);
  const [adaSpeaking, setAdaSpeaking]     = useState(false);
  const [adaMessage, setAdaMessage]       = useState('');
  const adaTimerRef                       = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimerRef                      = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Order ─────────────────────────────────────────────────────────────────────
  const [orderState, setOrderState]       = useState<OrderState>({});
  const [orderConfirm, setOrderConfirm]   = useState<{ table: string; itemCount: number; total: number } | null>(null);
  const [orderConfirmVisible, setOrderConfirmVisible] = useState(false);
  const [callWaiterDisabled, setCallWaiterDisabled]   = useState(false);
  const [placeOrderDisabled, setPlaceOrderDisabled]   = useState(false);


  // ── Hero compact state ───────────────────────────────────────────────────────
  const [heroSmall, setHeroSmall]         = useState(false);
  const heroSmallRef                      = useRef(false);
  const lastScrollYRef                    = useRef(0);
  const scrollDirRef                      = useRef(0);
  const scrollRunStartRef                 = useRef(0);
  const heroLockUntilRef                  = useRef(0);
  const heroPendingTimerRef               = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heroRef                           = useRef<HTMLDivElement | null>(null);

  // ── Category rail (nightlife-dark) ───────────────────────────────────────────
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [railLoop, setRailLoop]           = useState(false);
  const driftingRef                       = useRef(true);
  const railRef                           = useRef<HTMLDivElement | null>(null);

  // ── Accordion category (other themes) ───────────────────────────────────────
  const [openCatId, setOpenCatId]         = useState<string | null>(null);
  const catRefs                           = useRef<Record<string, HTMLDivElement | null>>({});
  const menuDataRef                       = useRef<MenuData | null>(null);

  // ── Hero slider ───────────────────────────────────────────────────────────────
  const [slides, setSlides]               = useState<HeroSlide[]>([]);
  const [slideIdx, setSlideIdx]           = useState(0);
  const slideTimerRef                     = useRef<ReturnType<typeof setInterval> | null>(null);
  const slidesLenRef                      = useRef(0);
  const touchStartXRef                    = useRef<number | null>(null);


  // Derived values
  const useNewHero = !menuData || !menuData.restaurant.menu_theme || menuData.restaurant.menu_theme === 'nightlife-dark';
  const orderItems = Object.values(orderState);
  const itemCount  = orderItems.reduce((s, i) => s + i.qty, 0);
  const orderTotal = orderItems.reduce((s, i) => s + i.qty * i.price, 0);
  const cacheKey   = `vw_menu_cache_v2_${slug}`;

  // ── Ada control ───────────────────────────────────────────────────────────────

  const adaSpeak = useCallback((message: string, duration = 5000) => {
    if (adaTimerRef.current) clearTimeout(adaTimerRef.current);
    setAdaMessage(message);
    setAdaVisible(true);
    setAdaBubbleVisible(true);
    setAdaSpeaking(true);
    adaTimerRef.current = setTimeout(() => {
      setAdaBubbleVisible(false);
      setAdaSpeaking(false);
      setAdaVisible(false);
    }, duration);
  }, []);

  const adaHide = useCallback(() => {
    if (adaTimerRef.current) clearTimeout(adaTimerRef.current);
    setAdaBubbleVisible(false);
    setAdaSpeaking(false);
    setAdaVisible(false);
  }, []);

  const resetIdleTimer = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    const idle = menuDataRef.current?.ada?.idle;
    if (idle) {
      idleTimerRef.current = setTimeout(() => adaSpeak(idle, 6000), 30000);
    }
  }, [adaSpeak]);

  // ── Accordion toggle (other themes) ─────────────────────────────────────────

  const toggleCat = useCallback((id: string) => {
    setOpenCatId(prev => {
      if (prev === id) return null;
      requestAnimationFrame(() => {
        const el = catRefs.current[id];
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return id;
    });
  }, []);

  // ── Category tile select (nightlife-dark) ────────────────────────────────────

  const updateHeroSmall = useCallback((small: boolean) => {
    if (heroPendingTimerRef.current) {
      clearTimeout(heroPendingTimerRef.current);
      heroPendingTimerRef.current = null;
    }
    heroSmallRef.current = small;
    heroLockUntilRef.current = performance.now() + 500;
    setHeroSmall(small);
  }, []);

  const pauseDrift = useCallback(() => {
    driftingRef.current = false;
  }, []);

  const resumeDrift = useCallback(() => {
    driftingRef.current = true;
  }, []);

  const selectCat = useCallback((catId: string, el: HTMLButtonElement) => {
    setSelectedCatId(catId);
    updateHeroSmall(true);
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    const catMsg = menuDataRef.current?.ada?.categoryMessages?.[catId];
    if (catMsg) { adaSpeak(catMsg, 5000); resetIdleTimer(); }
  }, [adaSpeak, resetIdleTimer, updateHeroSmall]);

  // ── Load menu data ─────────────────────────────────────────────────────────────

  const loadMenuData = useCallback(async (rid: string): Promise<MenuData> => {
    const [{ data: restaurant, error: rErr }, { data: categories, error: cErr }, { data: items, error: iErr }] =
      await Promise.all([
        db.from('restaurants').select('id, slug, name, tagline, whatsapp, address, phone, accent_color, menu_theme, customer_ordering_enabled, allow_call_waiter, ada_name, ada_emoji, ada_welcome, ada_idle, timezone').eq('id', rid).single(),
        db.from('menu_categories').select('*').eq('restaurant_id', rid).order('sort_order'),
        db.from('menu_items').select('*').eq('restaurant_id', rid).order('sort_order'),
      ]);
    if (rErr) throw rErr;
    if (cErr) throw cErr;
    if (iErr) throw iErr;

    const catMsgs: Record<string, string> = {
      all: "Here's everything we serve — tap any dish to learn more, or hit + to order.",
    };
    categories!.forEach((c: Record<string, unknown>) => { catMsgs[c.slug as string] = c.ada_message as string; });

    const data: MenuData = {
      restaurant: {
        name:            restaurant!.name as string,
        tagline:         restaurant!.tagline as string,
        whatsapp:        restaurant!.whatsapp as string,
        accentColor:     restaurant!.accent_color as string,
        address:         (restaurant!.address as string) || undefined,
        phone:           (restaurant!.phone as string)   || undefined,
        menu_theme:      (restaurant!.menu_theme as string)      || 'nightlife-dark',
        customer_ordering_enabled: (restaurant!.customer_ordering_enabled as boolean) ?? true,
        allow_call_waiter:         (restaurant!.allow_call_waiter as boolean)         ?? false,
      },
      ada: {
        name:    restaurant!.ada_name as string,
        emoji:   restaurant!.ada_emoji as string,
        welcome: restaurant!.ada_welcome as string,
        idle:    restaurant!.ada_idle as string,
        categoryMessages: catMsgs,
      },
      categories: (categories!).map((c: Record<string, unknown>) => ({
        id:        c.slug as string,
        name:      c.name as string,
        emoji:     c.emoji as string,
        image_url: (c.image_url as string) || null,
        items: (items!).filter((i: Record<string, unknown>) => i.category_id === c.id).map((i: Record<string, unknown>) => ({
          id:          i.id as string,
          name:        i.name as string,
          price:       i.price as number,
          description: i.description as string,
          ada:         i.ada_message as string,
          available:   i.available as boolean,
          image_url:   (i.image_url as string) || null,
        })),
      })),
    };

    try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch (_) { /* quota */ }
    return data;
  }, [db, cacheKey]);

  // ── Boot ───────────────────────────────────────────────────────────────────────

  function applyTheme(r: RestaurantData) {
    const theme = r.menu_theme || 'nightlife-dark';
    document.documentElement.setAttribute('data-theme', theme);
    if (ACCENT_OVERRIDE_THEMES.has(theme)) {
      document.documentElement.style.setProperty('--accent', r.accentColor || '#4fc3e8');
    } else {
      document.documentElement.style.removeProperty('--accent');
    }
    setCharImg(THEME_ADA[theme] || '/images/ada.webp');
  }

  useEffect(() => {
    (async () => {
      const { data: restaurantRow, error: slugError } = await db
        .from('restaurants').select('id').eq('slug', slug).single();

      if (slugError || !restaurantRow) {
        setDataError('We could not find this menu. Please scan the QR code again.');
        return;
      }

      const rid = restaurantRow.id as string;
      setRestaurantId(rid);

      // Hero slides — fetched fresh on every load, never cached.
      // Liveness (show_until vs. business day) is enforced by the anon RLS policy.
      // If this fails or returns nothing, the header stays as today.
      ;(async () => {
        try {
          const { data } = await db.from('hero_slides')
            .select('id, image_url, caption')
            .eq('restaurant_id', rid)
            .order('sort_order')
            .order('created_at')
            .limit(8);
          if (data && data.length > 0) setSlides(data as HeroSlide[]);
        } catch { /* header stays as today */ }
      })();

      let cachedRaw: string | null = null;
      try { cachedRaw = localStorage.getItem(cacheKey); } catch (_) { /* ignore */ }
      const cached = cachedRaw ? JSON.parse(cachedRaw) as MenuData : null;

      if (cached) {
        menuDataRef.current = cached;
        setMenuData(cached);
        applyTheme(cached.restaurant);

        // Background refresh
        loadMenuData(rid).then(fresh => {
          if (JSON.stringify(fresh) !== JSON.stringify(cached)) {
            menuDataRef.current = fresh;
            setMenuData(fresh);
            applyTheme(fresh.restaurant);
          }
        }).catch(() => {});
      } else {
        try {
          const data = await loadMenuData(rid);
          menuDataRef.current = data;
          setMenuData(data);
          applyTheme(data.restaurant);
        } catch {
          setDataError('Unable to load menu — please reload the page.');
        }
      }

      // Ada welcome message after menu is ready
      const adaName = menuDataRef.current?.ada?.name || 'Ada';
      const welcome = menuDataRef.current?.ada?.welcome || 'Browse our menu and tap + to order.';
      setTimeout(() => {
        adaSpeak(`Hi! I'm ${adaName}. ${welcome}`, 7000);
        resetIdleTimer();
      }, 800);
    })();

    return () => {
      if (adaTimerRef.current) clearTimeout(adaTimerRef.current);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Scroll: hides Ada, collapses going down, expands on any upward scroll ───

  useEffect(() => {
    const handler = () => {
      adaHide();
      const y = window.scrollY;
      const last = lastScrollYRef.current;
      const delta = y - last;
      lastScrollYRef.current = y;
      if (Math.abs(delta) < 0.5) return;
      const dir = delta > 0 ? 1 : -1;
      if (dir !== scrollDirRef.current) {
        scrollDirRef.current = dir;
        scrollRunStartRef.current = last;
        if (heroPendingTimerRef.current) {
          clearTimeout(heroPendingTimerRef.current);
          heroPendingTimerRef.current = null;
        }
      }
      const moved = y - scrollRunStartRef.current;
      const target = dir < 0
        ? (moved <= -24 ? false : null)
        : (moved >= 24 && y > 40 ? true : null);
      if (target === null || heroSmallRef.current === target) return;
      const wait = heroLockUntilRef.current - performance.now();
      if (wait <= 0) {
        updateHeroSmall(target);
        scrollRunStartRef.current = y;
      } else if (!heroPendingTimerRef.current) {
        heroPendingTimerRef.current = setTimeout(() => {
          heroPendingTimerRef.current = null;
          if (heroSmallRef.current !== target) updateHeroSmall(target);
        }, wait);
      }
    };
    window.addEventListener('scroll', handler, { passive: true });
    return () => {
      window.removeEventListener('scroll', handler);
      if (heroPendingTimerRef.current) {
        clearTimeout(heroPendingTimerRef.current);
        heroPendingTimerRef.current = null;
      }
    };
  }, [adaHide, updateHeroSmall]);

  // ── Publish the hero's current height so the category rail sits below it ────

  useLayoutEffect(() => {
    if (!useNewHero) return;
    const hero = heroRef.current;
    if (!hero) return;
    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty('--menu-hero-height', `${hero.getBoundingClientRect().height}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(hero);
    window.addEventListener('resize', publish);
    let rafId = 0;
    const stopAt = performance.now() + 650;
    const tick = () => {
      publish();
      if (performance.now() < stopAt) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty('--menu-hero-height');
    };
  }, [useNewHero, heroSmall]);

  // ── Hero auto-advance ─────────────────────────────────────────────────────────

  slidesLenRef.current = slides.length;

  useEffect(() => {
    if (slides.length <= 1) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (slideTimerRef.current) clearInterval(slideTimerRef.current);
    slideTimerRef.current = setInterval(() => {
      setSlideIdx(prev => (prev + 1) % slidesLenRef.current);
    }, 5000);
    return () => {
      if (slideTimerRef.current) { clearInterval(slideTimerRef.current); slideTimerRef.current = null; }
    };
  }, [slides.length]);

  function handleHeroTouchStart(e: React.TouchEvent) {
    if (slideTimerRef.current) { clearInterval(slideTimerRef.current); slideTimerRef.current = null; }
    touchStartXRef.current = e.touches[0].clientX;
  }

  function handleHeroTouchEnd(e: React.TouchEvent) {
    if (touchStartXRef.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(dx) < 40) return;
    if (dx < 0) setSlideIdx(prev => (prev + 1) % slidesLenRef.current);
    else        setSlideIdx(prev => (prev - 1 + slidesLenRef.current) % slidesLenRef.current);
  }

  // ── Category rail drift (nightlife-dark) ─────────────────────────────────────

  useEffect(() => {
    if (!useNewHero || !menuData) { setRailLoop(false); return; }
    if (railLoop) return;
    const rail = railRef.current;
    if (!rail) return;
    const check = () => {
      if (rail.scrollWidth > rail.clientWidth + 1) setRailLoop(true);
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [menuData, useNewHero, railLoop]);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let last = 0;
    let rafId = 0;
    let stride = 0;
    let lastBtnCount = -1;
    function tick(t: number) {
      if (driftingRef.current) {
        const rail = railRef.current;
        if (rail && rail.dataset.loop === 'true') {
          const buttons = rail.querySelectorAll<HTMLElement>('.cat-tile-btn');
          if (buttons.length !== lastBtnCount) {
            lastBtnCount = buttons.length;
            const perSet = buttons.length / 3;
            stride = perSet >= 1
              ? buttons[perSet].offsetLeft - buttons[0].offsetLeft
              : 0;
          }
          if (last && stride > 0) {
            rail.scrollLeft += (t - last) * 0.035;
            if (rail.scrollLeft >= stride) rail.scrollLeft %= stride;
          }
        }
      }
      last = t;
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  useEffect(() => {
    const release = () => { driftingRef.current = true; };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('touchend', release);
    window.addEventListener('touchcancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('touchend', release);
      window.removeEventListener('touchcancel', release);
    };
  }, []);

  // ── Qty change ─────────────────────────────────────────────────────────────────

  const changeQty = useCallback((id: string, item_name: string, price: number, delta: number) => {
    setOrderState(prev => {
      const current = prev[id] || { qty: 0, price, item_name };
      const next    = Math.max(0, current.qty + delta);
      const updated = { ...prev };
      if (next === 0) delete updated[id];
      else updated[id] = { qty: next, price, item_name };
      return updated;
    });
  }, []);

  // ── Call waiter ────────────────────────────────────────────────────────────────

  const handleCallWaiter = useCallback(async () => {
    setCallWaiterDisabled(true);
    const { error } = await db.from('waiter_calls').insert({
      restaurant_id: restaurantId,
      table_number:  Number(table),
      status:        'pending',
    });
    setCallWaiterDisabled(false);
    if (error) {
      adaSpeak("Hmm, that didn't go through — please try again 🙏", 5500);
    } else {
      adaSpeak(table ? `I've called your waiter! 😊 Someone will be at Table ${table} shortly.` : `I've called your waiter! 😊 Someone will be with you shortly.`, 6000);
    }
    resetIdleTimer();
  }, [db, restaurantId, table, adaSpeak, resetIdleTimer]);

  // ── Place order ────────────────────────────────────────────────────────────────

  const handlePlaceOrder = useCallback(async () => {
    const items = Object.entries(orderState);
    if (!items.length) {
      adaSpeak("Your order is empty! Tap Add next to a dish to add it first 😊", 5000);
      resetIdleTimer();
      return;
    }
    const total         = items.reduce((s, [, i]) => s + i.qty * i.price, 0);
    const clientOrderId = crypto.randomUUID();
    setPlaceOrderDisabled(true);

    const { data: dbOrderId, error } = await db.rpc('customer_place_order', {
      p_client_order_id: clientOrderId,
      p_restaurant_id:   restaurantId,
      p_table_number:    table ? Number(table) : null,
      p_items:           items.map(([id, i]) => ({ menu_item_id: id, quantity: i.qty })),
    });

    setPlaceOrderDisabled(false);

    if (error || !dbOrderId) {
      adaSpeak("Hmm, that didn't go through — please try again 🙏", 5500);
      resetIdleTimer();
      return;
    }

    // Persist the database-generated order id so "My orders" survives a page refresh.
    // Key is per-restaurant so a device visiting multiple restaurants keeps
    // separate histories. Each entry stores the table for display; entries
    // older than 24 hours are pruned on the next read.
    if (restaurantId) {
      try {
        const lsKey = `vw_orders_${restaurantId}`;
        const raw = localStorage.getItem(lsKey);
        const entries: StoredOrder[] = raw ? JSON.parse(raw) : [];
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const fresh = entries.filter(e => e.placedAt > cutoff);
        fresh.push({ id: dbOrderId as string, table, placedAt: Date.now() });
        localStorage.setItem(lsKey, JSON.stringify(fresh));
      } catch (_) { /* storage unavailable or quota full */ }
    }

    const count = items.reduce((s, [, i]) => s + i.qty, 0);
    setOrderConfirm({ table, itemCount: count, total });
    setOrderConfirmVisible(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setOrderConfirmVisible(true));
    });
    adaSpeak(`Your order has been sent. Sit tight!`, 6000);
    resetIdleTimer();
    setOrderState({});

    setTimeout(() => {
      setOrderConfirmVisible(false);
      setTimeout(() => setOrderConfirm(null), 400);
    }, 4000);
  }, [orderState, db, restaurantId, table, adaSpeak, resetIdleTimer]);

  // ── Demo auto-navigation (activated via ?demo=1) ──────────────────────────────

  const searchParams = useSearchParams();
  const isDemo = searchParams.get('demo') === '1';

  useEffect(() => {
    if (!isDemo || !menuData) return;

    const categories = menuData.categories.filter(c => c.items.some(i => i.available !== false));
    if (categories.length === 0) return;

    // Ghost cursor element
    const cursor = document.createElement('div');
    cursor.style.cssText = [
      'position:fixed', 'width:22px', 'height:22px', 'border-radius:50%',
      'background:rgba(74,124,30,0.55)', 'border:2px solid rgba(74,124,30,0.9)',
      'pointer-events:none', 'z-index:99999',
      'transform:translate(-50%,-50%)',
      'transition:left 0.55s cubic-bezier(0.4,0,0.2,1),top 0.55s cubic-bezier(0.4,0,0.2,1),opacity 0.3s,transform 0.15s',
      'opacity:0', 'left:50%', 'top:50%',
    ].join(';');
    document.body.appendChild(cursor);

    const timers: ReturnType<typeof setTimeout>[] = [];
    let alive = true;

    function at(el: Element | null) {
      if (!el) return;
      const r = el.getBoundingClientRect();
      cursor.style.opacity = '1';
      cursor.style.left = (r.left + r.width / 2) + 'px';
      cursor.style.top  = (r.top  + r.height / 2) + 'px';
    }

    function tap(el: Element | null, cb?: () => void) {
      if (!el) { cb?.(); return; }
      at(el);
      timers.push(setTimeout(() => {
        cursor.style.transform = 'translate(-50%,-50%) scale(0.68)';
        timers.push(setTimeout(() => {
          cursor.style.transform = 'translate(-50%,-50%) scale(1)';
          (el as HTMLElement).click();
          cb?.();
        }, 180));
      }, 600));
    }

    function step(ms: number, fn: () => void) {
      const t = setTimeout(fn, ms);
      timers.push(t);
    }

    function run() {
      if (!alive) return;

      const cat1 = categories[0];
      const cat2 = categories[1] ?? categories[0];

      const tileBtn  = (id: string) => document.getElementById('cat-tile-' + id) as Element | null;
      const sheetAdd  = () => document.querySelector('#rail-sheet-rows .add-btn') as Element | null;
      const sheetPlus = () => document.querySelector('#rail-sheet-rows .stepper-btn.stepper-plus') as Element | null;
      const waiter    = () => document.querySelector('.call-waiter-btn') as Element | null;

      // Select first category tile
      step(0,     () => at(tileBtn(cat1.id)));
      step(600,   () => tap(tileBtn(cat1.id)));
      // Add first item
      step(2000,  () => at(sheetAdd()));
      step(2700,  () => tap(sheetAdd()));
      // Add one more
      step(4000,  () => tap(sheetPlus()));
      // Select second category tile
      step(5500,  () => at(tileBtn(cat2.id)));
      step(6300,  () => tap(tileBtn(cat2.id)));
      // Add first item in second category
      step(7800,  () => at(sheetAdd()));
      step(8500,  () => tap(sheetAdd()));
      // Move to call waiter — visual only, no DB write
      step(10000, () => at(waiter()));
      step(10700, () => {
        const btn = waiter();
        if (btn) at(btn);
        cursor.style.transform = 'translate(-50%,-50%) scale(0.68)';
        timers.push(setTimeout(() => {
          cursor.style.transform = 'translate(-50%,-50%) scale(1)';
          adaSpeak(table ? `I've called your waiter! 😊 Someone will be at Table ${table} shortly.` : `I've called your waiter! 😊 Someone will be with you shortly.`, 4500);
        }, 220));
      });
      // Hide cursor, reset, loop
      step(15000, () => {
        cursor.style.opacity = '0';
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setOrderState({});
        setSelectedCatId(null);
        updateHeroSmall(false);
      });
      step(16500, () => { if (alive) run(); });
    }

    timers.push(setTimeout(run, 1200));

    return () => {
      alive = false;
      timers.forEach(clearTimeout);
      if (cursor.parentNode) cursor.parentNode.removeChild(cursor);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuData, isDemo]);

  // ── My orders ──────────────────────────────────────────────────────────────────

  // ── Rendering helpers ──────────────────────────────────────────────────────────

  const restaurant      = menuData?.restaurant;
  const orderingEnabled = restaurant?.customer_ordering_enabled ?? true;

  function AddControl({ item }: { item: MenuItem }) {
    if (item.available === false) return <span className="item-sold-out-tag">Sold Out</span>;
    if (!orderingEnabled) return null;
    const qty = (orderState[item.id] || {}).qty || 0;
    if (qty === 0) {
      return (
        <button
          className="add-btn"
          aria-label={`Add ${item.name}`}
          onClick={e => { e.stopPropagation(); changeQty(item.id, item.name, item.price, 1); }}
        >
          Add
        </button>
      );
    }
    return (
      <div className="item-stepper">
        <button
          className="stepper-btn stepper-minus"
          aria-label="Remove one"
          onClick={e => { e.stopPropagation(); changeQty(item.id, item.name, item.price, -1); }}
        >−</button>
        <span className="stepper-count">{qty}</span>
        <button
          className="stepper-btn stepper-plus"
          aria-label="Add one more"
          onClick={e => { e.stopPropagation(); changeQty(item.id, item.name, item.price, 1); }}
        >+</button>
      </div>
    );
  }

  function ItemRow({ item }: { item: MenuItem }) {
    return (
      <div
        className={`item-row${item.available === false ? ' item-sold-out' : ''}`}
        onClick={() => { if (item.ada) { adaSpeak(item.ada, 5500); resetIdleTimer(); } }}
      >
        {item.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="item-thumb" src={item.image_url} alt={item.name} loading="lazy" />
        )}
        <div className="item-info">
          <p className="item-name">{item.name}</p>
          {item.description && <p className="item-desc">{item.description}</p>}
          {item.price > 0 && <p className="item-price">{fmt(item.price)}</p>}
        </div>
        <div className="item-controls">
          <AddControl item={item} />
        </div>
      </div>
    );
  }

  function CategoryList({ categories }: { categories: MenuCategory[] }) {
    if (!categories.length) return <div className="mag-empty">Menu coming soon — check back shortly.</div>;
    return (
      <div className="cat-list">
        {categories.filter(c => c.items.length).map(cat => {
          const isOpen = openCatId === cat.id;
          return (
            <div
              key={cat.id}
              id={`cat-${cat.id}`}
              className={`cat-card${isOpen ? ' open' : ''}`}
              ref={el => { catRefs.current[cat.id] = el; }}
            >
              <div className="cat-card-header" onClick={() => toggleCat(cat.id)}>
                <div className="cat-card-img-wrap">
                  {cat.image_url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img className="cat-card-img" src={cat.image_url} alt={cat.name} loading="lazy" />
                    : <div className="cat-card-emoji-bg">{cat.emoji || '🍽️'}</div>
                  }
                </div>
                <div className="cat-card-row">
                  <div>
                    <p className="cat-card-name">{cat.name}</p>
                    <p className="cat-card-count">{cat.items.filter(i => i.available !== false).length} items</p>
                  </div>
                  <span className="cat-card-chevron">▾</span>
                </div>
              </div>
              {isOpen && (
                <div className="cat-items">
                  {cat.items.map(item => <ItemRow key={item.name} item={item} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // ── Category rail component (nightlife-dark) ──────────────────────────────────

  const CAT_FALLBACK_GRADIENTS = [
    'linear-gradient(150deg, #d99b2a, #8a5a11 60%, #3b2606)',
    'linear-gradient(150deg, #4aa6d8, #1d6190 60%, #082a40)',
    'linear-gradient(150deg, #d4762f, #8a4213 60%, #3a1a06)',
    'linear-gradient(150deg, #9c3b23, #5d1f12 60%, #2a0d07)',
    'linear-gradient(150deg, #3fd1a0, #167f73 60%, #07332f)',
    'linear-gradient(150deg, #9aa3a8, #5c666c 60%, #232a2e)',
  ];

  function catColorIdx(id: string): number {
    let h = 5381;
    for (let i = 0; i < id.length; i++) h = ((h << 5) + h) ^ id.charCodeAt(i);
    return Math.abs(h) % CAT_FALLBACK_GRADIENTS.length;
  }

  function CatRail({ categories }: { categories: MenuCategory[] }) {
    const visibleCats = categories.filter(c => c.items.length);
    if (!visibleCats.length) return <div className="mag-empty">Menu coming soon — check back shortly.</div>;
    const selectedCat = visibleCats.find(c => c.id === selectedCatId) ?? null;
    const selectedFallback = selectedCat ? CAT_FALLBACK_GRADIENTS[catColorIdx(selectedCat.id)] : '';
    const copies = railLoop ? 3 : 1;

    return (
      <>
        <nav className="cat-rail-wrap" aria-label="Menu categories">
          <div
            className="cat-rail"
            ref={railRef}
            role="tablist"
            data-loop={railLoop ? 'true' : 'false'}
            onPointerDown={pauseDrift}
            onTouchStart={pauseDrift}
            onPointerUp={resumeDrift}
            onTouchEnd={resumeDrift}
            onPointerCancel={resumeDrift}
            onTouchCancel={resumeDrift}
          >
            {Array.from({ length: copies }).flatMap((_, copy) =>
              visibleCats.map((cat) => {
                const fallback = CAT_FALLBACK_GRADIENTS[catColorIdx(cat.id)];
                const isSelected = cat.id === selectedCatId;
                const isClone = copy > 0;
                return (
                  <button
                    key={`${cat.id}-${copy}`}
                    id={isClone ? undefined : `cat-tile-${cat.id}`}
                    className="cat-tile-btn"
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={cat.name}
                    aria-hidden={isClone ? true : undefined}
                    tabIndex={isClone ? -1 : undefined}
                    onClick={e => selectCat(cat.id, e.currentTarget)}
                  >
                    <span
                      className="cat-tile"
                      style={cat.image_url ? undefined : { background: fallback }}
                    >
                      {cat.image_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={cat.image_url} alt="" loading="lazy" />
                      )}
                    </span>
                    <span className="cat-tile-label">{cat.name}</span>
                  </button>
                );
              })
            )}
          </div>
        </nav>

        {selectedCat && (
          <>
            <div
              className="cat-banner"
              style={selectedCat.image_url
                ? { backgroundImage: `url(${selectedCat.image_url})` }
                : { background: selectedFallback }
              }
            >
              <div className="cat-banner-veil" />
              <h2 className="cat-banner-name">{selectedCat.name}</h2>
            </div>

            <div className="rail-sheet" id="rail-sheet-rows">
              {selectedCat.items.map(item => (
                <div
                  key={item.name}
                  className={`rail-item-row${item.available === false ? ' item-sold-out' : ''}`}
                >
                  <span className="rail-item-name">{item.name}</span>
                  <span className="rail-item-lead" aria-hidden="true" />
                  {item.price > 0 && (
                    <span className="rail-item-price">
                      <i>₦</i>{Number(item.price).toLocaleString('en-NG')}
                    </span>
                  )}
                  <div className="item-controls">
                    <AddControl item={item} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </>
    );
  }

  // ── JSX ────────────────────────────────────────────────────────────────────────

  return (
    <>
      {/* ── Main App ──────────────────────────────────────────────────── */}
      <div id="app" className="visible">

        {/* Error state */}
        {dataError && (
          <div className="mag-empty" style={{ paddingTop: '40vh', fontSize: '1rem', color: 'rgba(255,255,255,0.5)' }}>
            {dataError}
          </div>
        )}

        {/* ── Header ────────────────────────────────────────────────────── */}
        {useNewHero ? (
          /* Nightlife-dark: expanding hero that collapses to 88px band on scroll */
          <div
            ref={heroRef}
            className={`menu-hero${heroSmall ? ' menu-hero-small' : ''}`}
            onTouchStart={slides.length > 1 ? handleHeroTouchStart : undefined}
            onTouchEnd={slides.length > 1 ? handleHeroTouchEnd : undefined}
          >
            <div className="menu-hero-bg" />
            {slides.map((slide, i) => (
              <div
                key={slide.id}
                className={`menu-hero-slide${i === slideIdx ? ' menu-hero-slide-active' : ''}`}
                style={{ backgroundImage: `url(${slide.image_url})` }}
              />
            ))}
            {table && orderingEnabled && (
              <span className="menu-hero-table-pill">Table {table}</span>
            )}
            <div className="menu-hero-scrim">
              {table && <span className="menu-hero-stamp">Table {table}</span>}
              <h1 className="menu-hero-vname">{restaurant?.name ?? ''}</h1>
              {(restaurant?.address || restaurant?.phone) && (
                <p className="menu-hero-meta">
                  {[restaurant!.address, restaurant!.phone].filter(Boolean).join(' · ')}
                </p>
              )}
              {slides[slideIdx]?.caption && (
                <p className="menu-hero-caption">{slides[slideIdx].caption}</p>
              )}
              {slides.length > 1 && (
                <div className="menu-hero-dots">
                  {slides.map((_, i) => (
                    <span key={i} className={`menu-hero-dot${i === slideIdx ? ' menu-hero-dot-active' : ''}`} />
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : restaurant && slides.length > 0 ? (
          /* Other themes: existing photo hero */
          <div
            className="hero-slider"
            onTouchStart={handleHeroTouchStart}
            onTouchEnd={handleHeroTouchEnd}
          >
            {slides.map((slide, i) => (
              <div
                key={slide.id}
                className={`hero-slide${i === slideIdx ? ' hero-slide-active' : ''}`}
                style={{ backgroundImage: `url(${slide.image_url})` }}
              />
            ))}
            {table && orderingEnabled && (
              <span className="hero-table-pill">Table {table}</span>
            )}
            <div className="hero-scrim">
              <span className="hero-venue-name">{restaurant.name}</span>
              {(restaurant.address || restaurant.phone) && (
                <p className="hero-venue-sub">
                  {[restaurant.address, restaurant.phone].filter(Boolean).join(' · ')}
                </p>
              )}
              {slides[slideIdx]?.caption && (
                <p className="hero-caption">{slides[slideIdx].caption}</p>
              )}
              {slides.length > 1 && (
                <div className="hero-dots">
                  {slides.map((_, i) => (
                    <span key={i} className={`hero-dot${i === slideIdx ? ' hero-dot-active' : ''}`} />
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Other themes, no slides: plain header */
          <header className="mag-header">
            <div className="mag-header-left">
              <div className="mag-header-venue">
                <span className="mag-header-name">{restaurant?.name ?? '—'}</span>
                {restaurant?.tagline && <p className="restaurant-tagline">{restaurant.tagline}</p>}
                {(restaurant?.address || restaurant?.phone) && (
                  <p className="restaurant-info">
                    {[restaurant.address, restaurant.phone].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              {table && restaurant && orderingEnabled && <span className="mag-header-table">Table {table}</span>}
            </div>
            <div className="mag-header-right">
              {SHOW_HEADER_SIGNIN && <a href="https://dashboard.virtualwaitress.com" className="mag-header-signin">Sign In</a>}
            </div>
          </header>
        )}

        {/* ── Menu content ──────────────────────────────────────────── */}
        <main id="magContent" className="mag-content">
          {!menuData && !dataError ? (
            <div className="menu-content">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton-item" style={{ marginBottom: 10 }} />
              ))}
            </div>
          ) : menuData ? (
            useNewHero
              ? CatRail({ categories: menuData.categories })
              : <CategoryList categories={menuData.categories} />
          ) : null}
        </main>

        {/* ── Ada character ─────────────────────────────────────────── */}
        <div className={`ada-container${adaVisible ? ' visible' : ''}${itemCount > 0 ? ' lifted' : ''}`}>
          <div
            className={`speech-bubble${adaBubbleVisible ? ' visible' : ''}`}
            role="status"
            aria-live="polite"
          >
            <p>{adaMessage}</p>
          </div>
          <button
            className={`ada-character${adaSpeaking ? ' speaking' : ''}`}
            aria-label="Chat with your virtual waitress"
            onClick={() => {
              adaSpeak(menuDataRef.current?.ada?.welcome || 'Welcome!', 5500);
              resetIdleTimer();
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={charImg} alt="Virtual waitress" className="ada-img" />
          </button>
        </div>

        {/* ── Order summary bar ─────────────────────────────────────── */}
        <div className={`order-summary-bar${(itemCount > 0 && orderingEnabled) ? ' visible' : ''}`}>
          <span id="orderItemCount">{itemCount === 1 ? '1 item' : `${itemCount} items`}</span>
          {orderTotal > 0 && <span id="orderTotal">{fmt(orderTotal)}</span>}
        </div>

        {/* ── Action bar ────────────────────────────────────────────── */}
        {restaurant && <div className="action-bar">
          {menuData?.restaurant.allow_call_waiter && (
            <button
              className="call-waiter-btn"
              onClick={handleCallWaiter}
              disabled={callWaiterDisabled}
            >
              <span className="btn-icon">📲</span>
              <span>Call Waiter</span>
            </button>
          )}
          {orderingEnabled ? (
            <button
              className="place-order-btn"
              onClick={handlePlaceOrder}
              disabled={placeOrderDisabled}
            >
              <span className="place-order-badge">{itemCount}</span>
              <span className="place-order-main">🛒 Place Order</span>
              <span className="place-order-sub">and get served</span>
            </button>
          ) : (
            <span className="browse-only-notice">To order, please call your waiter.</span>
          )}
        </div>}

        {/* ── WhatsApp contact ────────────────────────────────────────── */}
        {restaurant?.whatsapp && (
          <div className="vw-whatsapp-contact">
            <a
              href={`https://wa.me/${restaurant.whatsapp.replace(/[^0-9+]/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="vw-whatsapp-link"
            >
              Any problem? Chat us on WhatsApp
            </a>
          </div>
        )}

        {/* ── Powered by badge ────────────────────────────────────────── */}
        <div className="vw-powered-badge">
          <a
            href="https://virtualwaitress.com?ref=powered"
            target="_blank"
            rel="noopener"
            className="vw-powered-link"
          >
            Powered by <strong>Virtual Waitress</strong>
          </a>
        </div>
      </div>

      {/* ── Order confirmation overlay ─────────────────────────────────── */}
      {orderConfirm && (
        <div className={`oc-overlay${orderConfirmVisible ? ' oc-visible' : ''}`}>
          <div className="oc-card">
            <div className="oc-check">✓</div>
            <h2 className="oc-title">Order Confirmed!</h2>
            <p className="oc-meta">
              Table {orderConfirm.table} · {orderConfirm.itemCount} item{orderConfirm.itemCount !== 1 ? 's' : ''}{orderConfirm.total > 0 ? ` · ${fmt(orderConfirm.total)}` : ''}
            </p>
            <p className="oc-sub">Your waiter has been notified.<br />Sit back and enjoy!</p>
            <button
              className="oc-btn"
              onClick={() => {
                setOrderConfirmVisible(false);
                setTimeout(() => setOrderConfirm(null), 400);
              }}
            >
              Back to Menu
            </button>
            <div className="oc-progress">
              <div className="oc-progress-bar" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
