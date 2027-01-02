'use client';

import { Fragment, useState, useEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { createContext, useContext } from 'react';
import { setActiveRestaurant } from '@/app/dashboard/actions';
import { SHOW_HISTORY } from '@/lib/features';
import type { User } from '@supabase/supabase-js';

const IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000; // 8 hours

type Restaurant = {
  id: string; name: string; slug: string; plan: string;
  plan_status: string | null; plan_expires_at: string | null; trial_ends_at: string | null;
  timezone: string | null; alert_sound: boolean | null; business_day_start: string | null;
  plan_lapsed_mode: string | null;
} | null;

type HeroSlideMin = { show_until: string | null; is_published: boolean | null };

function businessDayDate(timezone: string, startHHMM: string | null): string {
  const now = new Date();
  const localDate = now.toLocaleDateString('en-CA', { timeZone: timezone });
  const localTime = now.toLocaleTimeString('en-US', {
    timeZone: timezone, hour12: false, hour: '2-digit', minute: '2-digit',
  });
  const [bH, bM] = (startHHMM ?? '06:00').split(':').map(Number);
  const timeParts = localTime.split(':');
  const curH = Number(timeParts[0]) % 24;
  const curM = Number(timeParts[1] ?? 0);
  if (curH < bH || (curH === bH && curM < bM)) {
    const [y, m, d] = localDate.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  }
  return localDate;
}

function slideIsLive(s: HeroSlideMin, timezone: string, startHHMM: string | null): boolean {
  if (s.is_published === false) return false;
  if (s.show_until === null) return true;
  return s.show_until >= businessDayDate(timezone, startHHMM);
}

function getTrialStatus(r: NonNullable<Restaurant>) {
  const now = new Date();
  const planExpiry = r.plan_expires_at ? new Date(r.plan_expires_at) : null;
  const isPro = r.plan === 'pro' && r.plan_status === 'active' && (!planExpiry || planExpiry > now);
  if (isPro) {
    if (planExpiry) {
      const daysLeft = Math.ceil((planExpiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft <= 7) return { type: 'pro-expiring' as const, daysLeft };
    }
    return { type: 'pro' as const, daysLeft: 0 };
  }

  // No trial end and no plan expiry: permanent free access — nothing to show.
  if (!r.trial_ends_at && !r.plan_expires_at) return { type: 'permanent' as const, daysLeft: 0 };

  // plan_expires_at set and lapsed, no trial: a paying venue whose plan ran out.
  // Shows nothing today (same as permanent) but kept as a distinct type so future
  // plan-gating code can tell a lapsed payer from a permanently free venue.
  if (!r.trial_ends_at && planExpiry && planExpiry <= now) {
    return { type: 'plan-expired' as const, daysLeft: 0 };
  }

  const trialEnd = r.trial_ends_at ? new Date(r.trial_ends_at) : null;
  if (trialEnd && trialEnd > now) {
    const daysLeft = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (daysLeft > 7) return { type: 'trial-early' as const, daysLeft };
    return { type: 'trial-warning' as const, daysLeft };
  }

  // 2-day grace period after trial ends before admin buttons are locked
  const graceEnd = trialEnd ? new Date(trialEnd.getTime() + 2 * 86_400_000) : null;
  if (!graceEnd || graceEnd > now) return { type: 'expired-grace' as const, daysLeft: 0 };
  return { type: 'locked' as const, daysLeft: 0 };
}

const RestaurantContext = createContext<Restaurant>(null);
export function useRestaurant() { return useContext(RestaurantContext); }

type CancelCountCtx = { count: number; decrement: () => void };
const CancelCountContext = createContext<CancelCountCtx>({ count: 0, decrement: () => {} });
export function useCancelCount() { return useContext(CancelCountContext); }

const OwnedRestaurantsContext = createContext<NonNullable<Restaurant>[]>([]);
export function useOwnedRestaurants() { return useContext(OwnedRestaurantsContext); }

type NavChild = { href: string; label: string };
type NavGroup = { key: string; label: string; icon: React.FC<{ active: boolean }>; children: NavChild[] };
type NavLeaf  = { key: string; label: string; icon: React.FC<{ active: boolean }>; href: string };
type NavEntry = NavLeaf | NavGroup;
function isGroup(e: NavEntry): e is NavGroup { return 'children' in e; }

const NAV_ITEMS: NavEntry[] = [
  { key: 'today',    label: 'Today',    icon: IconChart,    href: '/dashboard' },
  { key: 'orders',   label: 'Orders',   icon: IconOrders,   children: [
    { href: '/dashboard/orders',              label: 'Recent orders' },
    { href: '/dashboard/orders?view=paid',    label: 'Paid' },
    { href: '/dashboard/orders?view=unpaid',  label: 'Unpaid' },
  ]},
  { key: 'menu',     label: 'Menu',     icon: IconMenu,     href: '/dashboard/menu' },
  { key: 'staff',    label: 'Staff',    icon: IconStaff,    children: [
    { href: '/dashboard/staff',      label: 'Add staff' },
    { href: '/dashboard/staff-pay',  label: 'Staff pay' },
  ]},
  { key: 'bar',      label: 'Bar',      icon: IconBar,      href: '/dashboard/bar' },
  { key: 'money',    label: 'Money',    icon: IconMoney,    children: [
    { href: '/dashboard/history/payments', label: 'Payments' },
  ]},
  ...(SHOW_HISTORY ? [{
    key: 'history', label: 'History', icon: IconHistory,
    children: [
      { href: '/dashboard/history',           label: 'Overview' },
      { href: '/dashboard/history/waiters',   label: 'Waiters' },
      { href: '/dashboard/history/bar',       label: 'Bar' },
      { href: '/dashboard/history/payments',  label: 'Payments' },
    ],
  } as NavEntry] : []),
  { key: 'settings', label: 'Settings', icon: IconSettings, href: '/dashboard/settings' },
];

function getActiveGroup(pathname: string): string | null {
  for (const item of NAV_ITEMS) {
    if (!isGroup(item)) continue;
    const paths = item.children.map(c => c.href.split('?')[0]);
    if (paths.some(p => pathname === p || pathname.startsWith(p + '/'))) return item.key;
  }
  return null;
}

export default function DashboardShell({
  user,
  restaurant,
  isOwner,
  ownedRestaurants,
  children,
}: {
  user: User;
  restaurant: Restaurant;
  isOwner: boolean;
  ownedRestaurants: NonNullable<Restaurant>[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(() => getActiveGroup(pathname));
  const [emailBannerDismissed, setEmailBannerDismissed] = useState(false);
  const [resendSent, setResendSent] = useState(false);
  const [heroSlides, setHeroSlides] = useState<HeroSlideMin[]>([]);
  const [flyersBannerDismissed, setFlyersBannerDismissed] = useState(false);
  const [planLapsedBannerDismissed, setPlanLapsedBannerDismissed] = useState(false);
  const [pendingCancelCount, setPendingCancelCount] = useState(0);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emailUnconfirmed = !user.email_confirmed_at;
  const trialStatus = restaurant ? getTrialStatus(restaurant) : null;

  useEffect(() => {
    const active = getActiveGroup(pathname);
    if (active) setOpenGroup(active);
  }, [pathname]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('vw_theme_pref') as 'dark' | 'light' | null;
      if (saved === 'light' || saved === 'dark') {
        setTheme(saved);
        document.documentElement.setAttribute('data-theme', saved);
      }
    } catch { /* storage unavailable */ }
  }, []);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('vw_theme_pref', next); } catch { /* storage unavailable */ }
  }

  async function resendConfirmation() {
    const supabase = createClient();
    await supabase.auth.resend({ type: 'signup', email: user.email! });
    setResendSent(true);
  }

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  useEffect(() => {
    function resetTimer() {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(signOut, IDLE_TIMEOUT_MS);
    }
    const events = ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'];
    events.forEach(e => window.addEventListener(e, resetTimer, { passive: true }));
    resetTimer();
    return () => {
      events.forEach(e => window.removeEventListener(e, resetTimer));
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!restaurant) return;
    const supabase = createClient();
    const rid = restaurant.id;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function loadCount() {
      const { count } = await supabase
        .from('cancellation_requests')
        .select('*', { count: 'exact', head: true })
        .eq('restaurant_id', rid)
        .eq('status', 'pending');
      setPendingCancelCount(count ?? 0);
    }

    (async () => {
      const { data: { session: _sess } } = await supabase.auth.getSession();
      const _rt = (supabase as any).realtime;
      console.log('[Realtime/shell] pre-subscribe diag', {
        hasSession: !!_sess,
        accessTokenLen: _sess?.access_token?.length ?? 0,
        realtimeTokenLen: (_rt?.accessTokenValue?.length ?? 0),
        realtimeUrl: _rt?.endpointURL?.() ?? _rt?.realtimeUrl ?? 'unknown',
      });
      await loadCount();
      channel = supabase
        .channel(`cancel-count-${rid}`)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'cancellation_requests',
          filter: `restaurant_id=eq.${rid}`,
        }, loadCount)
        .subscribe((status, err) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.error('[Realtime/shell] channel failed:', status, err);
          }
        });
    })();

    return () => { if (channel) supabase.removeChannel(channel); };
  }, [restaurant]);

  useEffect(() => {
    if (!restaurant) return;
    const supabase = createClient();
    supabase
      .from('hero_slides')
      .select('show_until, is_published')
      .eq('restaurant_id', restaurant.id)
      .then(({ data }) => setHeroSlides((data ?? []) as HeroSlideMin[]));
  }, [restaurant]);

  const sidebar = (
    <aside className={`
      fixed inset-y-0 left-0 z-40 w-64 flex flex-col bg-ad-surface border-r border-[var(--ad-border)]
      transition-transform duration-200 ease-in-out
      md:relative md:w-56 md:translate-x-0 md:z-auto md:shrink-0
      ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}
    `}>
      {/* Venue name + close */}
      <div className="flex items-center justify-between px-5 py-5 border-b border-[var(--ad-border)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="min-w-0 flex-1">
            {isOwner && restaurant ? (
              <LocationSwitcher
                restaurant={restaurant}
                ownedRestaurants={ownedRestaurants}
                onClose={() => setMobileOpen(false)}
              />
            ) : (
              <p className="text-foreground text-base font-semibold truncate leading-tight">
                {restaurant?.name ?? 'Virtual Waitress'}
              </p>
            )}
            {trialStatus && trialStatus.type !== 'permanent' && trialStatus.type !== 'plan-expired' && (
              <p className="text-ad-faint text-[12px] font-medium capitalize">
                {trialStatus.type === 'pro'
                  ? 'Pro plan'
                  : trialStatus.type === 'pro-expiring'
                  ? `Pro — ${trialStatus.daysLeft}d left`
                  : (trialStatus.type === 'trial-early' || trialStatus.type === 'trial-warning')
                  ? `Trial — ${trialStatus.daysLeft}d left`
                  : 'Trial ended'}
              </p>
            )}
          </div>
        </div>
        {/* Close button — mobile only */}
        <button
          onClick={() => setMobileOpen(false)}
          className="md:hidden text-ad-muted hover:text-foreground transition-colors h-11 w-11 flex items-center justify-center -mr-2 shrink-0"
          aria-label="Close menu"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 flex flex-col gap-0.5 overflow-y-auto">
        {NAV_ITEMS.map(item => {
          if (!isGroup(item)) {
            const active = item.href === '/dashboard'
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <Link
                key={item.key}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[15px] font-medium transition-colors ${
                  active ? 'bg-brand/15 text-foreground' : 'text-ad-muted hover:text-ad-muted-hi hover:bg-[var(--ad-hover)]'
                }`}
              >
                <item.icon active={active} />
                {item.label}
              </Link>
            );
          }

          const isOpen   = openGroup === item.key;
          const isActive = getActiveGroup(pathname) === item.key;
          const showBadge = item.key === 'orders' && pendingCancelCount > 0;

          return (
            <div key={item.key}>
              <button
                onClick={() => setOpenGroup(g => g === item.key ? null : item.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[15px] font-medium transition-colors ${
                  isActive ? 'text-foreground hover:bg-[var(--ad-hover)]' : 'text-ad-muted hover:text-ad-muted-hi hover:bg-[var(--ad-hover)]'
                }`}
              >
                <item.icon active={isActive} />
                <span className="flex-1 text-left">{item.label}</span>
                {showBadge && (
                  <span className="min-w-[18px] h-[18px] rounded-full bg-orange-500 text-white text-[10px] font-bold flex items-center justify-center px-1 leading-none">
                    {pendingCancelCount}
                  </span>
                )}
                <svg
                  width="14" height="14" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                  className={`shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                >
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>

              {isOpen && (
                <div className="ml-9 mt-0.5 mb-0.5 flex flex-col gap-0.5">
                  {item.children.map(child => {
                    const childBase = child.href.split('?')[0];
                    const childQuery = child.href.includes('?') ? child.href.split('?')[1] : '';
                    const curQuery = searchParams.toString();
                    const childActive = pathname === childBase && (
                      childQuery === ''
                        ? curQuery === '' || curQuery === 'view=orders'
                        : curQuery === childQuery || curQuery.startsWith(childQuery + '&')
                    );
                    return (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={() => setMobileOpen(false)}
                        className={`px-3 py-2 rounded-xl text-[14px] font-medium transition-colors ${
                          childActive
                            ? 'bg-brand/15 text-foreground'
                            : 'text-ad-muted hover:text-ad-muted-hi hover:bg-[var(--ad-hover)]'
                        }`}
                      >
                        {child.label}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Add location — owners only */}
      {isOwner && (
        <SidebarAddLocation onClose={() => setMobileOpen(false)} />
      )}

      {/* User + sign out */}
      <div className="px-3 pb-4 pt-2 border-t border-[var(--ad-border)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-white.svg" alt="Virtual Waitress" className="h-4 w-auto mb-3 px-3" />
        <div className="px-3 py-2 mb-1">
          <p className="text-ad-muted text-xs truncate">{user.email}</p>
        </div>
        <button
          onClick={toggleTheme}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[15px] font-medium text-ad-muted hover:text-ad-muted-hi hover:bg-[var(--ad-hover)] transition-colors mb-0.5"
        >
          <span className="text-base">{theme === 'dark' ? '☀︎' : '☽'}</span>
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </button>
        <button
          onClick={signOut}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[15px] font-medium text-ad-muted hover:text-ad-urgent hover:bg-[var(--ad-hover)] transition-colors"
        >
          <IconSignOut />
          Sign out
        </button>
      </div>
    </aside>
  );

  return (
    <CancelCountContext.Provider value={{ count: pendingCancelCount, decrement: () => setPendingCancelCount(c => Math.max(0, c - 1)) }}>
    <OwnedRestaurantsContext.Provider value={ownedRestaurants}>
    <RestaurantContext.Provider value={restaurant}>
      <div className="flex min-h-screen bg-background">

        {/* Mobile backdrop */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/60 md:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}

        {sidebar}

        {/* Right side */}
        <div className="flex-1 min-w-0 flex flex-col">

          {/* Mobile top bar */}
          <header className="md:hidden flex items-center justify-between px-4 py-3 bg-ad-surface border-b border-[var(--ad-border)] sticky top-0 z-20">
            <div className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo-white.svg" alt="Virtual Waitress" className="h-5 w-auto shrink-0" />
              <span className="text-foreground text-sm font-semibold truncate max-w-[140px]">
                {restaurant?.name}
              </span>
            </div>
            <button
              onClick={() => setMobileOpen(true)}
              className="text-ad-muted hover:text-foreground transition-colors h-11 w-11 flex items-center justify-center -mr-2"
              aria-label="Open menu"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="3" y1="6" x2="21" y2="6"/>
                <line x1="3" y1="12" x2="21" y2="12"/>
                <line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
          </header>

          {/* Email confirmation banner */}
          {emailUnconfirmed && !emailBannerDismissed && (
            <div className="flex items-center gap-3 px-4 py-3 bg-amber-500/10 border-b border-amber-500/20 text-amber-400 text-xs flex-wrap">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              <span className="flex-1">Please confirm your email address — check your inbox for a verification link.</span>
              {resendSent ? (
                <span className="text-emerald-400 font-medium shrink-0">Sent!</span>
              ) : (
                <button onClick={resendConfirmation} className="underline hover:no-underline shrink-0 font-medium">
                  Resend email
                </button>
              )}
              <button onClick={() => setEmailBannerDismissed(true)} aria-label="Dismiss" className="text-amber-400/60 hover:text-amber-400 transition-colors shrink-0">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
          )}

          {/* Flyers dark banner — shown when venue has flyers but none are live */}
          {(() => {
            if (!restaurant || heroSlides.length === 0 || flyersBannerDismissed) return null;
            const tz = restaurant.timezone || 'Africa/Lagos';
            const anyLive = heroSlides.some(s => slideIsLive(s, tz, restaurant.business_day_start));
            if (anyLive) return null;
            return (
              <div className="flex items-center gap-3 px-4 py-3 bg-amber-500/10 border-b border-amber-500/20 text-amber-400 text-xs flex-wrap">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
                <span className="flex-1">Customers are not currently seeing your events section — all flyers have expired. <Link href="/dashboard/menu?tab=flyers" className="underline hover:no-underline font-medium">Update a flyer date</Link> to bring it back.</span>
                <button onClick={() => setFlyersBannerDismissed(true)} aria-label="Dismiss" className="text-amber-400/60 hover:text-amber-400 transition-colors shrink-0">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>
            );
          })()}

          {/* Plan-lapsed banner — informational only, no enforcement in React */}
          {(() => {
            if (!restaurant || planLapsedBannerDismissed) return null;
            const expiry = restaurant.plan_expires_at ? new Date(restaurant.plan_expires_at) : null;
            // Mirror plan_is_lapsed(): plan_expires_at IS NOT NULL AND plan_expires_at <= now().
            // NEVER check plan_status — it is 'active' on every row in production.
            if (!expiry || expiry > new Date()) return null;
            const mode = restaurant.plan_lapsed_mode ?? 'history_window';
            const modeText =
              mode === 'read_only'
                ? 'New orders are blocked.'
                : mode === 'nag_only'
                ? 'Full access continues for now.'
                : 'History is restricted to the last 7 days.';
            return (
              <div className="flex items-center gap-3 px-4 py-3 bg-red-500/10 border-b border-red-500/20 text-red-400 text-xs flex-wrap">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
                <span className="flex-1">Your venue&apos;s Pro subscription has lapsed. {modeText} Contact support to update your subscription.</span>
                <button onClick={() => setPlanLapsedBannerDismissed(true)} aria-label="Dismiss" className="text-red-400/60 hover:text-red-400 transition-colors shrink-0">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>
            );
          })()}

          {/* Page content — keyed on restaurant id so a venue switch
              unmounts and remounts the page, resetting all local state. */}
          <main className="flex-1 overflow-auto">
            <Fragment key={restaurant?.id ?? ''}>
              {children}
            </Fragment>
          </main>
        </div>
      </div>
    </RestaurantContext.Provider>
    </OwnedRestaurantsContext.Provider>
    </CancelCountContext.Provider>
  );
}

/* ── Sidebar add-location control ──────────────────────────────────────────── */
function SidebarAddLocation({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [addName, setAddName] = useState('');
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState('');

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const name = addName.trim();
    if (!name) return;
    setAddLoading(true);
    setAddError('');
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setAddError('Session expired — refresh and try again.'); setAddLoading(false); return; }
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/add-location`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ restaurant_name: name }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) {
        setAddError(result.error ?? 'Failed to create location.');
        return;
      }
      await setActiveRestaurant(result.restaurant.id);
      setAdding(false);
      setAddName('');
      onClose();
      router.refresh();
    } catch {
      setAddError('Network error — try again.');
    } finally {
      setAddLoading(false);
    }
  }

  return (
    <div className="px-3 pb-3 border-b border-[var(--ad-border)]">
      {adding ? (
        <form onSubmit={handleAdd} className="flex flex-col gap-2 py-2">
          <input
            autoFocus
            type="text"
            value={addName}
            onChange={e => setAddName(e.target.value)}
            placeholder="Location name"
            maxLength={80}
            className="bg-ad-surface border border-[var(--ad-border-hi)] rounded-lg px-3 py-2 text-foreground text-sm placeholder-ad-faint outline-none focus:border-brand/50 w-full"
          />
          {addError && <p className="text-ad-urgent text-xs leading-snug">{addError}</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={addLoading || !addName.trim()}
              className="flex-1 bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-sm font-semibold py-2 rounded-lg transition-colors min-h-11"
            >
              {addLoading ? 'Creating…' : 'Create'}
            </button>
            <button
              type="button"
              onClick={() => { setAdding(false); setAddName(''); setAddError(''); }}
              className="px-4 text-ad-muted hover:text-ad-muted-hi text-sm transition-colors min-h-11"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          onClick={() => setAdding(true)}
          className="w-full flex items-center gap-2.5 px-3 rounded-xl text-base font-semibold text-foreground hover:text-white hover:bg-[var(--ad-hover)] transition-colors min-h-[60px]"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="shrink-0">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Add location
        </button>
      )}
    </div>
  );
}

/* ── Location switcher ─────────────────────────────────────────────────────── */
function LocationSwitcher({
  restaurant,
  ownedRestaurants,
  onClose,
}: {
  restaurant: NonNullable<Restaurant>;
  ownedRestaurants: NonNullable<Restaurant>[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addName, setAddName] = useState('');
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setAdding(false);
        setAddName('');
        setAddError('');
      }
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  async function switchTo(id: string) {
    if (id === restaurant.id) { setOpen(false); return; }
    await setActiveRestaurant(id);
    setOpen(false);
    onClose();
    router.refresh();
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const name = addName.trim();
    if (!name) return;
    setAddLoading(true);
    setAddError('');
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setAddError('Session expired — refresh and try again.'); setAddLoading(false); return; }
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/add-location`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ restaurant_name: name }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) {
        setAddError(result.error ?? 'Failed to create location.');
        return;
      }
      await setActiveRestaurant(result.restaurant.id);
      setOpen(false);
      setAdding(false);
      setAddName('');
      onClose();
      router.refresh();
    } catch {
      setAddError('Network error — try again.');
    } finally {
      setAddLoading(false);
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        onClick={() => { setOpen(o => !o); if (open) { setAdding(false); setAddError(''); } }}
        className="flex items-center gap-1 w-full text-left min-h-14"
      >
        <span className="text-foreground text-base font-semibold truncate leading-tight flex-1 min-w-0">
          {restaurant.name}
        </span>
        <svg
          width="11" height="11" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
          className={`text-ad-muted shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div className="absolute top-[calc(100%+6px)] left-0 w-52 bg-ad-surface-2 border border-[var(--ad-border-hi)] rounded-xl shadow-2xl z-50 overflow-hidden py-1">
          {ownedRestaurants.map(r => (
            <button
              key={r.id}
              onClick={() => switchTo(r.id)}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--ad-hover)] transition-colors"
            >
              <span className={`flex-1 text-sm truncate ${r.id === restaurant.id ? 'text-foreground font-medium' : 'text-ad-muted'}`}>
                {r.name}
              </span>
              {r.id === restaurant.id && (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--ad-paid)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}

          <div className="border-t border-[var(--ad-border)] my-1" />

          {adding ? (
            <form onSubmit={handleAdd} className="p-3 flex flex-col gap-2">
              <input
                autoFocus
                type="text"
                value={addName}
                onChange={e => setAddName(e.target.value)}
                placeholder="Location name"
                maxLength={80}
                className="bg-ad-surface border border-[var(--ad-border-hi)] rounded-lg px-3 py-2 text-foreground text-sm placeholder-ad-faint outline-none focus:border-brand/50 w-full"
              />
              {addError && (
                <p className="text-ad-urgent text-xs leading-snug">{addError}</p>
              )}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={addLoading || !addName.trim()}
                  className="flex-1 bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-xs font-semibold py-2 rounded-lg transition-colors"
                >
                  {addLoading ? 'Creating…' : 'Create'}
                </button>
                <button
                  type="button"
                  onClick={() => { setAdding(false); setAddName(''); setAddError(''); }}
                  className="px-3 text-ad-muted hover:text-ad-muted-hi text-xs transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <button
              onClick={() => setAdding(true)}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--ad-hover)] transition-colors"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="shrink-0 text-ad-muted">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span className="text-ad-muted text-sm">Add location</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Icons ─────────────────────────────────────────────────────────────────── */
function IconChart({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/>
      <line x1="6" y1="20" x2="6" y2="14"/><line x1="2" y1="20" x2="22" y2="20"/>
    </svg>
  );
}
function IconOrders({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>
      <rect x="9" y="3" width="6" height="4" rx="1"/>
      <path d="M9 12h6M9 16h4"/>
    </svg>
  );
}
function IconMenu({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 2h18"/><path d="M3 12h18"/><path d="M3 22h18"/>
    </svg>
  );
}
function IconTable({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/>
      <line x1="9" y1="9" x2="9" y2="21"/>
    </svg>
  );
}
function IconStaff({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  );
}
function IconPay({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="5" width="20" height="14" rx="2"/>
      <line x1="2" y1="10" x2="22" y2="10"/>
    </svg>
  );
}
function IconQr({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
      <rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="3" height="3"/>
    </svg>
  );
}
function IconBar({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 2h14l-5 9H10L5 2z"/>
      <line x1="12" y1="11" x2="12" y2="22"/>
      <line x1="8" y1="22" x2="16" y2="22"/>
    </svg>
  );
}
function IconMoney({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="2" x2="12" y2="22"/>
      <path d="M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
    </svg>
  );
}
function IconHistory({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/>
      <polyline points="12 6 12 12 16 14"/>
    </svg>
  );
}
function IconLedger({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/>
    </svg>
  );
}
function IconSettings({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={active ? 'var(--ad-accent)' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3"/>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
    </svg>
  );
}
function IconSignOut() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
      <polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
    </svg>
  );
}
