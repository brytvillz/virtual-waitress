'use client';

import { createClient } from '@supabase/supabase-js';
import { useState, useEffect, useRef } from 'react';
import { orderLabel } from '../lib/orderLabel';

const SUPABASE_URL     = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const VAPID_PUBLIC_KEY  = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!;

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storageKey: 'vw_waiter_auth' },
});

// ── Types ──────────────────────────────────────────────────────────────────────
interface OrderItem  { quantity: number; item_name: string; price: number; }
interface Order {
  id: string;
  table_number: number | null;
  tab_id?: string | null;
  tab_number?: number | null;
  status: string;
  total: number;
  created_at: string;
  handled_by?: string | null;
  is_paid: boolean;
  paid_at: string | null;
  paid_by: string | null;
  payment_method: 'cash' | 'transfer' | 'pos' | null;
  order_items: OrderItem[];
}
interface Call   { id: string; table_number: number | null; created_at: string; }
interface MenuItem {
  id: string;
  name: string;
  price: number;
  station: string | null;
  available: boolean;
  category_id: string | null;
  menu_categories?: { id: string; name: string; emoji: string; sort_order?: number } | null;
}
interface MenuCategory { id: string; name: string; emoji: string; sort_order?: number; }
interface CartEntry { qty: number; price: number; item_name: string; menu_item_id: string; }
interface Toast { id: string; type: 'call' | 'order'; label: string; body: string; }
interface CancellationRequest {
  id: string;
  order_id: string;
  status: 'pending' | 'approved' | 'declined';
  reason: string;
}
interface TabOrderItem {
  id: string;
  quantity: number;
  item_name: string;
  price: number;
  item_status: string;
  void_reason: string | null;
  voided_while_served: boolean | null;
}
interface TabOrder {
  id: string;
  total: number;
  status: string;
  created_at: string;
  handled_by: string | null;
  is_paid: boolean;
  order_items: TabOrderItem[];
}
interface TabRow {
  id: string;
  tab_number: number;
  note: string | null;
  opened_at: string;
  opened_by: string;
  orders: TabOrder[];
}

// ── Utilities ──────────────────────────────────────────────────────────────────
const PAYMENT_LABELS: Record<string, string> = { cash: 'Cash', transfer: 'Transfer', pos: 'POS' };

const CANCEL_REASONS = [
  'Customer changed their mind',
  'Wrong order taken',
  'Item finished',
  'Other',
];

function fmt(n: number) { return '₦' + n.toLocaleString(); }

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
}

function elapsedStr(iso: string, now: number) {
  const secs = Math.floor((now - new Date(iso).getTime()) / 1000);
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = String(secs % 60).padStart(2, '0');
  return `${m}m ${s}s`;
}

function elapsedMins(iso: string, now: number): string {
  const mins = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function urgency(iso: string, now: number): 'normal' | 'warning' | 'urgent' {
  const mins = (now - new Date(iso).getTime()) / 60000;
  if (mins > 10) return 'urgent';
  if (mins > 5)  return 'warning';
  return 'normal';
}

function progressPct(iso: string, now: number, maxMin = 15) {
  return Math.min(((now - new Date(iso).getTime()) / 60000 / maxMin) * 100, 100);
}

function fallbackTodayDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Shared AudioContext (one per tab, never closed) ───────────────────────────
let sharedAudioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new ((window as any).AudioContext || (window as any).webkitAudioContext)();
    }
    return sharedAudioCtx;
  } catch (e) { console.warn('[audio] context init failed', e); return null; }
}

function playBeep(alertSoundEnabled: boolean, onBlocked: () => void) {
  if (!alertSoundEnabled) return;
  const ctx = getAudioCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') { onBlocked(); return; }
  try {
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch (e) { console.warn('[audio] playBeep failed', e); }
}

function urlBase64ToUint8Array(b64: string) {
  const padding = '='.repeat((4 - (b64.length % 4)) % 4);
  const base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function tabRunningTotal(tab: TabRow): number {
  return (tab.orders || []).filter(o => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0);
}

function tabRoundCount(tab: TabRow): number {
  return (tab.orders || []).filter(o => o.status !== 'cancelled').length;
}

const ACCESS_REMOVED = 'Your access has been removed. Speak to your manager.';

// Strip function-name prefix from RPC error messages; replace network errors with plain language.
function sanitiseOrderError(msg: string): string {
  if (!msg || msg.includes('supabase.co') || msg.startsWith('TypeError') || msg.startsWith('FetchError')) {
    return "No connection. Tap 'Yes, send' to try again.";
  }
  const stripped = msg.replace(/^waiter_place_order:\s*/i, '');
  if (stripped.includes('caller has no restaurant')) return ACCESS_REMOVED;
  return stripped;
}

function sanitiseSettleError(msg: string): string {
  if (!msg || msg.includes('supabase.co') || msg.startsWith('TypeError') || msg.startsWith('FetchError')) {
    return "No connection. Tap to try again.";
  }
  if (msg.includes('caller has no restaurant')) return ACCESS_REMOVED;
  if (msg.includes('pending cancellation')) {
    return 'One or more orders on this tab have a pending cancellation. A manager must decide those first before the tab can be paid.';
  }
  if (msg.includes('may settle it')) {
    return 'Only the waiter who opened this tab, or a manager, can close it.';
  }
  return msg;
}

function sanitiseOpenTabError(msg: string): string {
  if (!msg || msg.includes('supabase.co') || msg.startsWith('TypeError') || msg.startsWith('FetchError')) {
    return "No connection. Tap 'Open tab' to try again.";
  }
  if (msg.includes('caller has no restaurant')) return ACCESS_REMOVED;
  return msg;
}

// ── Icons ──────────────────────────────────────────────────────────────────────
function IcoRefresh() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 4 23 10 17 10"/>
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
    </svg>
  );
}
function IcoAdmin() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
      <rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
    </svg>
  );
}
function IcoSignOut() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
      <polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>
    </svg>
  );
}

// ── Payment badge ──────────────────────────────────────────────────────────────
function PaymentBadge({ order }: { order: Order }) {
  if (order.status === 'cancelled') return null;
  if (order.is_paid) {
    const method = order.payment_method ? PAYMENT_LABELS[order.payment_method] : '';
    const time   = order.paid_at ? fmtTime(order.paid_at) : '';
    return (
      <div className="w-pay-badge">
        <span className="w-pay-dot paid" />
        <span className="w-pay-text paid">
          PAID{method ? ` · ${method}` : ''}{time ? ` · ${time}` : ''}
        </span>
      </div>
    );
  }
  return (
    <div className="w-pay-badge">
      <span className="w-pay-dot unpaid" />
      <span className="w-pay-text unpaid">UNPAID</span>
    </div>
  );
}

// ── Payment method picker ──────────────────────────────────────────────────────
function PaymentPicker({
  onSelect,
  onCancel,
  error,
}: {
  onSelect: (method: string) => void;
  onCancel: () => void;
  error?: string;
}) {
  return (
    <div className="w-pay-picker">
      <p className="w-pay-picker-prompt">How did they pay?</p>
      <div className="w-pay-pick-row">
        {(['cash', 'transfer', 'pos'] as const).map(m => (
          <button key={m} className="w-pay-pick-btn" onClick={() => onSelect(m)}>
            {PAYMENT_LABELS[m]}
          </button>
        ))}
      </div>
      {error && <p className="w-pay-error">{error}</p>}
      <button className="w-pay-cancel" onClick={onCancel}>Cancel</button>
    </div>
  );
}

// ── Cancellation reason picker ─────────────────────────────────────────────────
function CancelPicker({
  step,
  otherText,
  submitting,
  error,
  onPickReason,
  onOtherChange,
  onSubmitOther,
  onBack,
  onClose,
}: {
  step: 'pick' | 'other';
  otherText: string;
  submitting: boolean;
  error: string | null;
  onPickReason: (reason: string) => void;
  onOtherChange: (v: string) => void;
  onSubmitOther: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  return (
    <div className="w-cancel-picker">
      {step === 'pick' ? (
        <>
          <p className="w-cancel-picker-prompt">Why cancel?</p>
          {CANCEL_REASONS.map(r => (
            <button
              key={r}
              className="w-cancel-reason-btn"
              onClick={() => r === 'Other' ? onPickReason('__other__') : onPickReason(r)}
              disabled={submitting}
            >
              {r}
            </button>
          ))}
          {error && <p className="w-pay-error" style={{ marginTop: 6 }}>{error}</p>}
          <button className="w-cancel-back-btn" onClick={onClose}>Cancel</button>
        </>
      ) : (
        <>
          <p className="w-cancel-picker-prompt">Describe the reason</p>
          <textarea
            className="w-cancel-other-input"
            rows={3}
            placeholder="e.g. Customer asked us to remove it"
            value={otherText}
            onChange={e => onOtherChange(e.target.value)}
            autoFocus
          />
          {error && <p className="w-pay-error" style={{ marginTop: 4 }}>{error}</p>}
          <button
            className="w-cancel-submit-btn"
            onClick={onSubmitOther}
            disabled={submitting || !otherText.trim()}
          >
            {submitting ? 'Sending…' : 'Send request'}
          </button>
          <button className="w-cancel-back-btn" onClick={onBack}>← Back</button>
        </>
      )}
    </div>
  );
}

// ── Hourly bar chart (pure SVG) ────────────────────────────────────────────────
function HourlyChart({ orders }: { orders: Order[] }) {
  const buckets = Array.from({ length: 24 }, (_, h) => ({ h, count: 0 }));
  orders.forEach(o => { buckets[new Date(o.created_at).getHours()].count++; });

  const active = buckets.filter(b => b.count > 0);
  if (active.length === 0) return null;

  const minH = Math.max(active[0].h - 1, 0);
  const maxH = Math.min(active[active.length - 1].h + 1, 23);
  const visible = buckets.slice(minH, maxH + 1);
  const peak = Math.max(...visible.map(b => b.count), 1);

  return (
    <div className="w-chart-wrap">
      <div className="w-chart-head">
        <span className="w-chart-title">Orders by hour</span>
        <span className="w-chart-sub">Today · {orders.length} total</span>
      </div>
      <div className="w-bar-chart">
        {visible.map(({ h, count }) => {
          const pct = (count / peak) * 100;
          const isPeak = count === peak && count > 0;
          return (
            <div key={h} className="w-bar-col">
              <div
                className={`w-bar-fill${isPeak ? ' peak' : ''}`}
                style={{ height: `${Math.max(pct, 2)}%` }}
                title={`${count} orders`}
              />
              <span className="w-bar-label">{h}h</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────
// Set to true to restore the live orders/calls feed in the Menu tab.
const SHOW_LIVE_FEED = true;
// Set to true to re-enable the Tabs nav section and + New tab choice.
const SHOW_TABS = false;

export default function WaiterApp({ slug }: { slug: string | null }) {
  const [isLoggedIn,   setIsLoggedIn]   = useState(false);
  const [loginCode,    setLoginCode]    = useState('');
  const [loginError,   setLoginError]   = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const [staffName,       setStaffName]       = useState('');
  const [restaurantName,  setRestaurantName]  = useState('');
  const [suspendedOut,    setSuspendedOut]    = useState(false);
  const [isManager,  setIsManager]  = useState(false);
  const [myTables,   setMyTables]   = useState<Set<number>>(new Set());
  const [orders,     setOrders]     = useState<Order[]>([]);
  const [calls,      setCalls]      = useState<Call[]>([]);
  const [menuItems,  setMenuItems]  = useState<MenuItem[]>([]);
  const [shiftHistory, setShiftHistory] = useState<Order[]>([]);
  const [settledOrders, setSettledOrders] = useState<Order[]>([]);
  const [activeTab,  setActiveTab]  = useState<'order' | 'bar' | 'unpaid' | 'tabs' | 'shift'>('order');
  const [servedOrders, setServedOrders] = useState<Order[]>([]);
  const [barOwed, setBarOwed] = useState<{ bottles: number; total_owed: number } | null>(null);
  const [barOwedLoading, setBarOwedLoading] = useState(false);
  const [barRangeFrom, setBarRangeFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 6); return d.toLocaleDateString('sv-SE'); });
  const [barRangeTo,   setBarRangeTo]   = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [barRangeRows, setBarRangeRows] = useState<{ business_day: string; bottles: number; total_owed: number }[]>([]);
  const [barRangeLoading, setBarRangeLoading] = useState(false);
  const [toasts,     setToasts]     = useState<Toast[]>([]);
  const [tick,       setTick]       = useState(0);
  const [allowCallWaiter, setAllowCallWaiter] = useState(false);
  const activeNavRef = useRef<HTMLButtonElement>(null);
  const [pushStatus, setPushStatus] = useState<'granted' | 'denied' | 'default' | 'unsupported'>('default');
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);

  // Payment state
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null);
  const [payErrors, setPayErrors] = useState<Record<string, string>>({});

  // New order overlay state
  const [menuCategories,     setMenuCategories]     = useState<MenuCategory[]>([]);
  const [newOrderOpen,       setNewOrderOpen]       = useState(false);
  const [newOrderClientId,   setNewOrderClientId]   = useState('');
  const [newOrderTabId,      setNewOrderTabId]      = useState<string | null>(null);
  const [newOrderCart,       setNewOrderCart]       = useState<Record<string, CartEntry>>({});
  const [newOrderSearch,     setNewOrderSearch]     = useState('');
  const [newOrderActiveCat,  setNewOrderActiveCat]  = useState('');
  const [newOrderConfirmOpen, setNewOrderConfirmOpen] = useState(false);
  const [newOrderSubmitting, setNewOrderSubmitting] = useState(false);
  const [newOrderError,      setNewOrderError]      = useState<string | null>(null);
  const [newOrderSuccess,    setNewOrderSuccess]    = useState<{ label: string; total: number } | null>(null);

  // Destination picker state
  const [destPickerOpen, setDestPickerOpen] = useState(false);

  // New tab note sheet state
  const [newTabOpen,       setNewTabOpen]       = useState(false);
  const [newTabNote,       setNewTabNote]       = useState('');
  const [newTabClientId,   setNewTabClientId]   = useState('');
  const [newTabSubmitting, setNewTabSubmitting] = useState(false);
  const [newTabError,      setNewTabError]      = useState<string | null>(null);

  // Tabs feature state
  const [openTabs,     setOpenTabs]     = useState<TabRow[]>([]);
  const [staffMap,     setStaffMap]     = useState<Record<string, string>>({});
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  // Tab detail view state
  const [viewTabId,        setViewTabId]        = useState<string | null>(null);
  const [settleStep,       setSettleStep]       = useState<'pick' | null>(null);
  const [settleSubmitting, setSettleSubmitting] = useState(false);
  const [settleError,      setSettleError]      = useState<string | null>(null);

  // Void item state
  const [voidingItemId,   setVoidingItemId]   = useState<string | null>(null);
  const [voidReason,      setVoidReason]      = useState('');
  const [voidSubmitting,  setVoidSubmitting]  = useState(false);
  const [voidError,       setVoidError]       = useState<string | null>(null);

  // Cancellation request state (keyed by order_id — latest request per order)
  const [cancelReqs, setCancelReqs] = useState<Record<string, CancellationRequest>>({});
  const [requestingFor, setRequestingFor] = useState<string | null>(null);
  const [cancelStep, setCancelStep] = useState<'pick' | 'other'>('pick');
  const [cancelOther, setCancelOther] = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [windowError, setWindowError] = useState(false);

  const ridRef     = useRef<string | null>(null);
  const othersRef  = useRef<Set<number>>(new Set());
  const rtRef      = useRef<ReturnType<typeof db.channel> | null>(null);
  const restaurantTimezoneRef = useRef<string>('Africa/Lagos');
  const alertSoundEnabledRef  = useRef(true);
  type DayWindow = { starts_at: string; ends_at: string; assigned_date: string };
  const windowRef  = useRef<DayWindow | null>(null);
  const [dayWindow, setDayWindow] = useState<DayWindow | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);

  type ThemePref = 'system' | 'light' | 'dark';
  const [themePref, setThemePref] = useState<ThemePref>('system');

  const acknowledgedRef = useRef<Set<string>>(new Set());

  // 1-second tick for live timers
  useEffect(() => {
    const iv = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(iv);
  }, []);

  // Resume the shared AudioContext on the first user gesture.
  useEffect(() => {
    function resume() {
      const ctx = getAudioCtx();
      if (ctx?.state === 'suspended') {
        ctx.resume().then(() => setAudioBlocked(false)).catch(() => {});
      } else {
        setAudioBlocked(false);
      }
    }
    window.addEventListener('pointerdown', resume, { once: true });
    window.addEventListener('keydown',     resume, { once: true });
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown',     resume);
    };
  }, []);

  // Load acknowledged order IDs from localStorage before first fetchOrders runs
  useEffect(() => {
    try {
      const raw = localStorage.getItem('vw_ack_orders');
      if (raw) (JSON.parse(raw) as string[]).forEach(id => acknowledgedRef.current.add(id));
    } catch {}
  }, []);

  // Read theme preference from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('vw_theme_pref') as ThemePref | null;
      if (stored === 'light' || stored === 'dark') setThemePref(stored);
    } catch {}
  }, []);

  function applyThemePref(pref: ThemePref) {
    setThemePref(pref);
    try {
      const isDark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      if (pref === 'system') localStorage.removeItem('vw_theme_pref');
      else localStorage.setItem('vw_theme_pref', pref);
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
      const metaEl = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (metaEl) metaEl.content = isDark ? '#0f0f0f' : '#F4F3F0';
    } catch {}
  }

  // Close tab detail when the tab is settled/closed via realtime
  useEffect(() => {
    if (viewTabId && !openTabs.find(t => t.id === viewTabId)) {
      setViewTabId(null);
      setSettleStep(null);
      setSettleError(null);
    }
  }, [openTabs, viewTabId]);

  // ── Toast helper ────────────────────────────────────────────────────────────
  function addToast(t: Omit<Toast, 'id'>) {
    const id = Math.random().toString(36).slice(2);
    setToasts(prev => [...prev, { ...t, id }]);
    setTimeout(() => setToasts(prev => prev.filter(x => x.id !== id)), 4500);
  }

  // ── Data fetchers ────────────────────────────────────────────────────────────
  async function loadAssignments(rid: string) {
    const { data: { user } } = await db.auth.getUser();
    if (!user) return;

    // Fetch server-authoritative business day window.
    const { data: winRows } = await db.rpc('business_day_window', { p_restaurant_id: rid });
    const rawWin = Array.isArray(winRows) && winRows[0] ? winRows[0] as { starts_at: string; ends_at: string } : null;
    let assigned_date: string;
    if (rawWin) {
      const tz = restaurantTimezoneRef.current;
      assigned_date = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(rawWin.starts_at));
      const newWin: DayWindow = { starts_at: rawWin.starts_at, ends_at: rawWin.ends_at, assigned_date };
      windowRef.current = newWin;
      setDayWindow(newWin);
      setWindowError(false);
    } else {
      // RPC failed — do not fall back to the browser date; a silent wrong date
      // corrupts every query. Surface the error and wait for a retry.
      setWindowError(true);
      return;
    }

    const { data } = await db
      .from('shift_assignments')
      .select('waiter_id, tables(table_number)')
      .eq('restaurant_id', rid)
      .eq('assigned_date', assigned_date);
    const my = new Set<number>(), others = new Set<number>();
    (data || []).forEach((a: any) => {
      const num = a.tables?.table_number;
      if (num == null) return;
      (a.waiter_id === user.id ? my : others).add(num);
    });
    setMyTables(my);
    othersRef.current = others;
  }

  async function fetchOrders(rid: string) {
    // windowRef must be set before this runs; if the RPC failed, windowError
    // is showing and the waiter cannot act until they retry.
    if (!windowRef.current) return;
    let q = db.from('orders')
      .select('id, table_number, tab_id, tab_number, status, total, created_at, handled_by, is_paid, paid_at, paid_by, payment_method, order_items(*)')
      .eq('restaurant_id', rid).in('status', ['pending', 'preparing', 'ready'])
      .neq('source', 'counter')
      .eq('business_day', windowRef.current.assigned_date)
      .order('created_at', { ascending: false });
    if (othersRef.current.size > 0)
      q = q.or(`table_number.is.null,table_number.not.in.(${[...othersRef.current].join(',')})`);
    const { data } = await q;

    // Always check suspension, not only when the queue is empty.
    // A suspended waiter's own row is readable regardless of suspended_at,
    // so this is the only reliable mid-session detection.
    const { data: { user } } = await db.auth.getUser();
    if (user) {
      const { data: me } = await db.from('staff').select('suspended_at').eq('id', user.id).maybeSingle();
      if (me?.suspended_at) {
        setSuspendedOut(true);
        await db.auth.signOut();
        if (rtRef.current) { db.removeChannel(rtRef.current); rtRef.current = null; }
        ridRef.current = null;
        setIsLoggedIn(false);
        return;
      }
    }

    setOrders(data || []);
    const newReady = (data || []).filter((o: any) =>
      o.status === 'ready' && !acknowledgedRef.current.has(o.id)
    );
    if (newReady.length > 0) {
      playBeep(alertSoundEnabledRef.current, () => setAudioBlocked(true));
      newReady.forEach((o: any) => acknowledgedRef.current.add(o.id));
    }
  }

  async function fetchCalls(rid: string) {
    let q = db.from('waiter_calls').select('*')
      .eq('restaurant_id', rid).eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (othersRef.current.size > 0)
      q = q.or(`table_number.is.null,table_number.not.in.(${[...othersRef.current].join(',')})`);
    const { data } = await q;
    setCalls(data || []);
  }

  async function fetchMenuItems(rid: string) {
    const { data } = await db.from('menu_items')
      .select('id, name, price, station, available, category_id, menu_categories(id, name, emoji, sort_order)')
      .eq('restaurant_id', rid).order('name');
    const items = (data || []) as unknown as MenuItem[];
    setMenuItems(items);

    const seen = new Set<string>();
    const cats: MenuCategory[] = [];
    items.forEach(item => {
      const cat = item.menu_categories as MenuCategory | null;
      if (cat && !seen.has(cat.id)) {
        seen.add(cat.id);
        cats.push(cat);
      }
    });
    cats.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    setMenuCategories(cats);
  }

  async function fetchShiftHistory(rid: string) {
    const { data: { user } } = await db.auth.getUser();
    if (!user) return;
    const ago = new Date(); ago.setDate(ago.getDate() - 7);
    const cols = 'id, table_number, tab_id, tab_number, status, total, created_at, handled_by, is_paid, paid_at, paid_by, payment_method, order_items(*)';
    const [{ data: handled }, { data: settled }] = await Promise.all([
      db.from('orders').select(cols).eq('restaurant_id', rid).eq('handled_by', user.id)
        .gte('created_at', ago.toISOString()).order('created_at', { ascending: false }),
      db.from('orders').select(cols).eq('restaurant_id', rid).eq('paid_by', user.id)
        .gte('created_at', ago.toISOString()).order('created_at', { ascending: false }),
    ]);
    setShiftHistory(handled || []);
    setSettledOrders(settled || []);
  }

  async function fetchCancelReqs(rid: string) {
    const { data } = await db.from('cancellation_requests')
      .select('id, order_id, status, reason')
      .eq('restaurant_id', rid)
      .in('status', ['pending', 'declined'])
      .order('created_at', { ascending: false });
    const map: Record<string, CancellationRequest> = {};
    (data || []).forEach((r: any) => {
      if (!map[r.order_id]) map[r.order_id] = r as CancellationRequest;
    });
    setCancelReqs(map);
  }

  async function fetchTabs(rid: string) {
    const { data } = await db.from('tabs')
      .select('id, tab_number, note, opened_at, opened_by, orders(id, total, status, created_at, handled_by, is_paid, order_items(id, quantity, item_name, price, item_status, void_reason, voided_while_served))')
      .eq('restaurant_id', rid)
      .eq('status', 'open')
      .order('opened_at', { ascending: true });
    setOpenTabs((data || []) as unknown as TabRow[]);
  }

  async function fetchStaffMap(rid: string) {
    const { data } = await db.from('staff').select('id, name').eq('restaurant_id', rid);
    const map: Record<string, string> = {};
    (data || []).forEach((s: any) => { if (s.id && s.name) map[s.id] = s.name; });
    setStaffMap(map);
  }

  async function fetchServed(rid: string) {
    let q = db.from('orders')
      .select('id, table_number, tab_id, tab_number, status, total, created_at, handled_by, is_paid, paid_at, paid_by, payment_method, order_items(*)')
      .eq('restaurant_id', rid)
      .eq('status', 'served')
      .neq('source', 'counter')
      .order('is_paid', { ascending: true })
      .order('created_at', { ascending: false });
    if (othersRef.current.size > 0)
      q = q.or(`table_number.is.null,table_number.not.in.(${[...othersRef.current].join(',')})`);
    if (windowRef.current)
      q = q.gte('created_at', windowRef.current.starts_at).lt('created_at', windowRef.current.ends_at);
    const { data } = await q;
    setServedOrders(data || []);
  }

  async function fetchBarOwed(rid: string) {
    if (!windowRef.current) return;
    setBarOwedLoading(true);
    try {
      const { data } = await db.rpc('my_bar_owed', {
        p_restaurant_id: rid,
        p_business_day: windowRef.current.assigned_date,
      });
      setBarOwed(Array.isArray(data) && data[0] ? data[0] : { bottles: 0, total_owed: 0 });
    } catch { /* ignore */ }
    finally { setBarOwedLoading(false); }
  }

  async function fetchBarOwedRange(rid: string, from: string, to: string) {
    setBarRangeLoading(true);
    try {
      const { data } = await db.rpc('my_bar_owed_range', {
        p_restaurant_id: rid,
        p_from: from,
        p_to:   to,
      });
      setBarRangeRows(Array.isArray(data) ? data : []);
    } catch { /* ignore */ }
    finally { setBarRangeLoading(false); }
  }

  async function loadProfile(rid: string) {
    const { data: { user } } = await db.auth.getUser();
    if (!user) return;
    setCurrentUserId(user.id);
    const [pr, rr] = await Promise.all([
      db.from('staff').select('name').eq('id', user.id).single(),
      db.from('staff').select('role').eq('id', user.id).single(),
    ]);
    if (pr.data?.name)       setStaffName(pr.data.name);
    if (rr.data?.role === 'manager') setIsManager(true);
  }

  function startRealtime(rid: string) {
    if (rtRef.current) return;
    rtRef.current = db.channel('waiter-' + rid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders',
          filter: `restaurant_id=eq.${rid}` }, (payload) => {
        playBeep(alertSoundEnabledRef.current, () => setAudioBlocked(true));
        addToast({ type: 'order', label: 'New order', body: orderLabel(payload.new as any) });
        fetchOrders(rid);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders',
          filter: `restaurant_id=eq.${rid}` }, (payload) => {
        if (
          (payload.new as any).status === 'ready' &&
          (payload.old as any)?.status !== 'ready'
        ) {
          playBeep(alertSoundEnabledRef.current, () => setAudioBlocked(true));
        }
        if (
          (payload.new as any).status === 'served' &&
          (payload.old as any)?.status !== 'served'
        ) {
          fetchServed(rid);
        }
        fetchOrders(rid);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'waiter_calls',
          filter: `restaurant_id=eq.${rid}` }, (payload) => {
        playBeep(alertSoundEnabledRef.current, () => setAudioBlocked(true));
        addToast({ type: 'call', label: 'Waiter called', body: orderLabel({ table_number: (payload.new as any).table_number }) });
        fetchCalls(rid);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'waiter_calls',
          filter: `restaurant_id=eq.${rid}` }, () => fetchCalls(rid))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'cancellation_requests',
          filter: `restaurant_id=eq.${rid}` }, (payload) => {
        const r = payload.new as CancellationRequest;
        setCancelReqs(prev => ({ ...prev, [r.order_id]: r }));
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'cancellation_requests',
          filter: `restaurant_id=eq.${rid}` }, (payload) => {
        const r = payload.new as CancellationRequest;
        setCancelReqs(prev => ({ ...prev, [r.order_id]: r }));
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tabs',
          filter: `restaurant_id=eq.${rid}` }, () => fetchTabs(rid))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tabs',
          filter: `restaurant_id=eq.${rid}` }, () => fetchTabs(rid))
      .subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.error('[Realtime] channel failed:', status, err);
        }
      });
  }

  async function initPushSubscription() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushStatus('unsupported');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const perm = await Notification.requestPermission();
      setPushStatus(perm as 'granted' | 'denied' | 'default');
      if (perm !== 'granted') return;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
      const j = sub.toJSON();
      const rid = ridRef.current;
      if (!rid || !j.keys) return;
      await db.from('push_subscriptions').upsert({
        restaurant_id: rid, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
      }, { onConflict: 'endpoint' });
    } catch { /* push unavailable */ }
  }

  async function startDashboard(rid: string) {
    ridRef.current = rid;
    // Seed timezone before loadAssignments derives assigned_date from the window.
    const { data: tzData } = await db.from('restaurants').select('timezone, name, allow_call_waiter, alert_sound').eq('id', rid).single();
    if (tzData?.timezone) restaurantTimezoneRef.current = tzData.timezone;
    if (tzData?.name) setRestaurantName(tzData.name);
    if (tzData?.allow_call_waiter != null) setAllowCallWaiter(tzData.allow_call_waiter);
    alertSoundEnabledRef.current = tzData?.alert_sound !== false;
    await loadAssignments(rid);
    await Promise.all([
      loadProfile(rid),
      fetchOrders(rid),
      fetchCalls(rid),
      fetchMenuItems(rid),
      fetchCancelReqs(rid),
      fetchTabs(rid),
      fetchStaffMap(rid),
      fetchServed(rid),
    ]);
    startRealtime(rid);
    initPushSubscription();
  }

  // ── Auth init ────────────────────────────────────────────────────────────────
  useEffect(() => {
    async function init() {
      const { data: { session } } = await db.auth.getSession();
      if (session) {
        const { data: row } = await db.from('staff').select('restaurant_id, suspended_at').eq('id', session.user.id).single();
        if (row?.suspended_at) {
          setSuspendedOut(true);
          await db.auth.signOut();
          return;
        }
        if (row?.restaurant_id) { await startDashboard(row.restaurant_id); setIsLoggedIn(true); }
      }
    }
    init();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 30-second polling
  useEffect(() => {
    if (!isLoggedIn) return;
    const iv = setInterval(async () => {
      const rid = ridRef.current; if (!rid) return;
      await loadAssignments(rid);
      fetchOrders(rid); fetchCalls(rid); fetchCancelReqs(rid); fetchTabs(rid); fetchServed(rid);
    }, 30000);
    return () => clearInterval(iv);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn]);

  // Refetch window and day-scoped data when the tab regains visibility.
  // A waiter's phone stays open overnight; at business_day_start the window
  // rolls over and the old assignments/dates become stale.
  useEffect(() => {
    if (!isLoggedIn) return;
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      const rid = ridRef.current; if (!rid) return;
      loadAssignments(rid);
      fetchOrders(rid); fetchCalls(rid); fetchCancelReqs(rid); fetchTabs(rid); fetchServed(rid);
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn]);

  // Realtime cleanup
  useEffect(() => () => {
    if (rtRef.current) { db.removeChannel(rtRef.current); rtRef.current = null; }
  }, []);

  // Keep --w-chrome-top in sync with actual rendered chrome heights so
  // .w-col-head sticky offset is always correct.
  // Mobile: topbar + seg-wrap (which is itself sticky at top: 56px).
  // Desktop: topbar only (strip and tabs are not sticky and scroll away).
  useEffect(() => {
    function measureChrome() {
      const topbar = document.querySelector<HTMLElement>('.w-topbar');
      const seg    = document.querySelector<HTMLElement>('.w-live-seg');
      const wrap   = document.querySelector<HTMLElement>('.w-live-seg-wrap');
      const topbarH = topbar?.offsetHeight ?? 0;
      const isMobile = !!seg && getComputedStyle(seg).display !== 'none';
      const h = isMobile && wrap ? topbarH + wrap.offsetHeight : topbarH;
      document.documentElement.style.setProperty('--w-chrome-top', `${h}px`);
    }
    measureChrome();
    window.addEventListener('resize', measureChrome);
    return () => window.removeEventListener('resize', measureChrome);
  }, [isLoggedIn]);

  // ── Actions ──────────────────────────────────────────────────────────────────
  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(''); setSuspendedOut(false); setLoginLoading(true);
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/waiter-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SUPABASE_ANON_KEY}` },
        body: JSON.stringify({ access_code: loginCode.toUpperCase(), slug }),
      });
      const result = await res.json();
      if (!res.ok || result.error) { setLoginError('Invalid code — check with your manager.'); return; }
      const { error: se } = await db.auth.verifyOtp({ token_hash: result.hashed_token, type: 'magiclink' });
      if (se) { setLoginError('Login failed — please try again.'); return; }
      await startDashboard(result.staff.restaurant_id);
      setIsLoggedIn(true);
    } catch { setLoginError('Connection error — please try again.'); }
    finally { setLoginLoading(false); }
  }

  async function handleLogout() {
    await db.auth.signOut();
    if (rtRef.current) { db.removeChannel(rtRef.current); rtRef.current = null; }
    ridRef.current = null; othersRef.current = new Set();
    setIsLoggedIn(false); setStaffName(''); setIsManager(false);
    setOrders([]); setCalls([]); setMenuItems([]); setMenuCategories([]); setShiftHistory([]); setSettledOrders([]); setMyTables(new Set());
    setServedOrders([]); setBarOwed(null);
    setPayingOrderId(null); setPayErrors({});
    setCancelReqs({}); setRequestingFor(null); setCancelStep('pick'); setCancelOther(''); setCancelErr(null);
    // New order state
    setNewOrderOpen(false); setNewOrderClientId(''); setNewOrderTabId(null); setNewOrderCart({});
    setNewOrderSearch(''); setNewOrderActiveCat(''); setNewOrderConfirmOpen(false);
    setNewOrderSubmitting(false); setNewOrderError(null); setNewOrderSuccess(null);
    // Destination picker + new tab state
    setDestPickerOpen(false); setNewTabOpen(false); setNewTabNote(''); setNewTabClientId('');
    setNewTabSubmitting(false); setNewTabError(null);
    // Tabs state
    setOpenTabs([]); setStaffMap({}); setCurrentUserId(null);
    setViewTabId(null); setSettleStep(null); setSettleSubmitting(false); setSettleError(null);
    setVoidingItemId(null); setVoidReason(''); setVoidSubmitting(false); setVoidError(null);
  }

  // ── New order / destination picker ───────────────────────────────────────────

  function openNewOrder() {
    setDestPickerOpen(true);
  }

  function proceedToMenu(tabId: string | null) {
    setDestPickerOpen(false);
    setNewTabOpen(false);
    setNewTabNote('');
    setNewTabError(null);
    setNewOrderTabId(tabId);
    setNewOrderClientId(crypto.randomUUID());
    setNewOrderCart({});
    setNewOrderSearch('');
    setNewOrderActiveCat(menuCategories[0]?.id ?? '');
    setNewOrderError(null);
    setNewOrderConfirmOpen(false);
    setNewOrderOpen(true);
  }

  function closeNewOrder() {
    setNewOrderOpen(false);
    setNewOrderConfirmOpen(false);
    setNewOrderError(null);
    setNewOrderTabId(null);
    setNewOrderSuccess(null);
  }

  function openNewTabSheet() {
    setNewTabClientId(crypto.randomUUID());
    setNewTabNote('');
    setNewTabError(null);
    setNewTabOpen(true);
  }

  async function handleOpenTab() {
    const rid = ridRef.current; if (!rid) return;
    setNewTabSubmitting(true);
    setNewTabError(null);
    try {
      const { data, error } = await db.rpc('open_tab', {
        p_restaurant_id: rid,
        p_note: newTabNote.trim() || null,
        p_client_tab_id: newTabClientId,
      });
      if (error) { setNewTabError(sanitiseOpenTabError(error.message)); return; }
      const tabId = Array.isArray(data) ? data[0] : (data as string);
      proceedToMenu(tabId);
    } catch {
      setNewTabError("No connection. Tap 'Open tab' to try again.");
    } finally {
      setNewTabSubmitting(false);
    }
  }

  function setCartQty(itemId: string, item: MenuItem, qty: number) {
    if (qty <= 0) {
      setNewOrderCart(prev => { const next = { ...prev }; delete next[itemId]; return next; });
    } else {
      setNewOrderCart(prev => ({
        ...prev,
        [itemId]: { qty, price: item.price, item_name: item.name, menu_item_id: item.id },
      }));
    }
  }

  async function handleSendOrder() {
    const sentTotal = cartTotal;
    const sentLabel = newOrderDestLabel;
    setNewOrderSubmitting(true);
    setNewOrderError(null);
    try {
      const items = Object.values(newOrderCart).map(c => ({
        menu_item_id: c.menu_item_id,
        item_name:    c.item_name,
        quantity:     c.qty,
      }));
      const { error } = await db.rpc('waiter_place_order', {
        p_client_order_id: newOrderClientId,
        p_table_number:    null,
        p_items:           items,
        p_tab_id:          newOrderTabId,
      });
      if (error) { setNewOrderError(sanitiseOrderError(error.message)); return; }
      setNewOrderSuccess({ label: sentLabel, total: sentTotal });
      const rid = ridRef.current;
      if (rid) { fetchOrders(rid); fetchTabs(rid); }
    } catch {
      setNewOrderError("No connection. Tap 'Yes, send' to try again.");
    } finally {
      setNewOrderSubmitting(false);
    }
  }

  // ── Tab detail ────────────────────────────────────────────────────────────────

  function openTabDetail(tabId: string) {
    setViewTabId(tabId);
    setSettleStep(null);
    setSettleError(null);
  }

  function closeTabDetail() {
    setViewTabId(null);
    setSettleStep(null);
    setSettleError(null);
  }

  function startSettle() {
    setSettleStep('pick');
    setSettleError(null);
  }

  async function handleSettle(method: string) {
    if (!viewTabId) return;
    setSettleSubmitting(true);
    setSettleError(null);
    try {
      const { error } = await db.rpc('settle_tab', {
        p_tab_id:         viewTabId,
        p_payment_method: method,
      });
      if (error) { setSettleError(sanitiseSettleError(error.message)); return; }
      const tab = openTabs.find(t => t.id === viewTabId);
      const tabLabel = tab ? `Tab ${tab.tab_number}` : 'Tab';
      closeTabDetail();
      const rid = ridRef.current;
      if (rid) fetchTabs(rid);
      addToast({ type: 'order', label: 'Tab paid', body: `${tabLabel} paid · ${PAYMENT_LABELS[method]}` });
    } catch {
      setSettleError("No connection. Tap to try again.");
    } finally {
      setSettleSubmitting(false);
    }
  }

  function handleAddRound(tabId: string) {
    closeTabDetail();
    proceedToMenu(tabId);
  }

  async function handleVoidItem(itemId: string) {
    if (voidReason.trim().length < 3) {
      setVoidError('Please give a reason (at least 3 characters).');
      return;
    }
    setVoidSubmitting(true);
    setVoidError(null);
    try {
      const { error } = await db.rpc('void_order_item', {
        p_order_item_id: itemId,
        p_reason:        voidReason.trim(),
      });
      if (error) {
        const voidMsg = error.message.replace(/^void_order_item: /, '');
        setVoidError(voidMsg.includes('caller has no restaurant') ? ACCESS_REMOVED : voidMsg);
        return;
      }
      setVoidingItemId(null);
      setVoidReason('');
      const rid = ridRef.current;
      if (rid) fetchTabs(rid);
    } catch {
      setVoidError('No connection. Try again.');
    } finally {
      setVoidSubmitting(false);
    }
  }

  // ── Other actions ─────────────────────────────────────────────────────────────

  async function updateOrderStatus(orderId: string, status: string) {
    const payload: Record<string, unknown> = { status };
    if (status === 'preparing') {
      const { data: { user } } = await db.auth.getUser();
      if (user) payload.handled_by = user.id;
    }
    await db.from('orders').update(payload).eq('id', orderId);
    const rid = ridRef.current; if (rid) {
      fetchOrders(rid);
      if (status === 'served') fetchServed(rid);
    }
  }

  async function recordPayment(orderId: string, method: string) {
    setPayErrors(prev => ({ ...prev, [orderId]: '' }));
    const { error } = await db.from('orders')
      .update({ payment_method: method, is_paid: true })
      .eq('id', orderId);
    if (error) {
      setPayErrors(prev => ({ ...prev, [orderId]: error.message }));
      return;
    }
    setPayingOrderId(null);
    const patch = (o: Order): Order =>
      o.id === orderId ? { ...o, is_paid: true, payment_method: method as Order['payment_method'] } : o;
    setOrders(prev => prev.map(patch));
    setShiftHistory(prev => prev.map(patch));
    setServedOrders(prev => prev.map(patch));
  }

  async function submitCancelReq(orderId: string, reason: string) {
    setCancelSubmitting(true);
    setCancelErr(null);
    const { error } = await db.from('cancellation_requests').insert({
      restaurant_id: ridRef.current!,
      order_id: orderId,
      reason,
    });
    setCancelSubmitting(false);
    if (error) {
      const msg = error.message.includes('unique') || error.message.includes('duplicate')
        ? 'A cancellation request is already pending for this order.'
        : error.message;
      setCancelErr(msg);
      return;
    }
    setRequestingFor(null);
    setCancelStep('pick');
    setCancelOther('');
    setCancelReqs(prev => ({
      ...prev,
      [orderId]: { id: 'local-' + orderId, order_id: orderId, status: 'pending', reason },
    }));
  }

  function openCancelPicker(orderId: string) {
    setRequestingFor(orderId);
    setCancelStep('pick');
    setCancelOther('');
    setCancelErr(null);
    if (payingOrderId === orderId) setPayingOrderId(null);
  }

  function closeCancelPicker() {
    setRequestingFor(null);
    setCancelStep('pick');
    setCancelOther('');
    setCancelErr(null);
  }

  function handlePickReason(orderId: string, reason: string) {
    if (reason === '__other__') { setCancelStep('other'); return; }
    submitCancelReq(orderId, reason);
  }

  function dismissDeclined(orderId: string) {
    setCancelReqs(prev => { const next = { ...prev }; delete next[orderId]; return next; });
  }

  async function acknowledgeCall(callId: string) {
    await db.from('waiter_calls').update({ status: 'acknowledged' }).eq('id', callId);
    const rid = ridRef.current; if (rid) fetchCalls(rid);
  }

  async function handleTabChange(tab: 'order' | 'bar' | 'unpaid' | 'tabs' | 'shift') {
    setActiveTab(tab);
    const rid = ridRef.current; if (!rid) return;
    if (tab === 'shift')  { fetchShiftHistory(rid); fetchBarOwed(rid); fetchBarOwedRange(rid, barRangeFrom, barRangeTo); }
    if (tab === 'order')  fetchTabs(rid);
    if (tab === 'tabs')   fetchTabs(rid);
    if (tab === 'unpaid') fetchServed(rid);
  }

  useEffect(() => {
    activeNavRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [activeTab]);

  async function handleRefresh() {
    const rid = ridRef.current; if (!rid) return;
    await loadAssignments(rid);
    fetchOrders(rid); fetchCalls(rid); fetchMenuItems(rid); fetchCancelReqs(rid); fetchTabs(rid); fetchServed(rid);
  }

  // ── Derived ──────────────────────────────────────────────────────────────────
  const now = Date.now() + tick * 0;
  const _ = tick; void _;

  // New order overlay derived values
  const cartItems = Object.entries(newOrderCart).map(([id, c]) => ({ ...c, id }));
  const cartCount = cartItems.reduce((s, c) => s + c.qty, 0);
  const cartTotal = cartItems.reduce((s, c) => s + c.qty * c.price, 0);
  const overlayItems = menuItems.filter(item => {
    if (!item.available) return false;
    if (newOrderSearch) return item.name.toLowerCase().includes(newOrderSearch.toLowerCase());
    return !newOrderActiveCat || item.category_id === newOrderActiveCat;
  });

  const tableBadge = myTables.size > 0
    ? `Tables ${[...myTables].sort((a, b) => a - b).join(', ')}`
    : 'No tables assigned';

  // Use the server-authoritative business day window for "today" filtering.
  // Falls back to device clock locale date if the window hasn't loaded yet.
  const winStart = dayWindow?.starts_at;
  const winEnd   = dayWindow?.ends_at;
  const inWindow = winStart && winEnd
    ? (iso: string) => iso >= winStart && iso < winEnd
    : (iso: string) => new Date(iso).toLocaleDateString('en-NG') === new Date().toLocaleDateString('en-NG');
  // Orders I handled today (created by me)
  const todayOrders = shiftHistory.filter(o => inWindow(o.created_at));
  const todayActiveOrders = todayOrders.filter(o => o.status !== 'cancelled');
  const todayHandledValue = todayActiveOrders.reduce((s, o) => s + o.total, 0);
  // Orders I settled today (paid_by = me)
  const todaySettledOrders = settledOrders.filter(o => o.paid_at && inWindow(o.paid_at) && o.status !== 'cancelled');
  const todayRevenue = todaySettledOrders.reduce((s, o) => s + o.total, 0);
  // Still unpaid: orders I handled that no one has settled yet
  const todayUnpaidOrders = todayActiveOrders.filter(o => !o.is_paid);
  const todayUnpaidRevenue = todayUnpaidOrders.reduce((s, o) => s + o.total, 0);

  // MY SHIFT history list shows paid orders only — unpaid ones are on SERVED tab
  const groupedHistory = shiftHistory.filter(o => o.is_paid).reduce<Record<string, Order[]>>((acc, order) => {
    const key = new Date(order.created_at).toLocaleDateString('en-NG', {
      weekday: 'long', year: 'numeric', month: 'short', day: 'numeric',
    });
    (acc[key] = acc[key] || []).push(order);
    return acc;
  }, {});

  // Tabs view derived
  const myOpenTabs    = openTabs.filter(t => t.opened_by === currentUserId);
  const otherOpenTabs = openTabs.filter(t => t.opened_by !== currentUserId);
  const sortedTabs    = [...myOpenTabs, ...otherOpenTabs];
  const viewTab       = viewTabId ? openTabs.find(t => t.id === viewTabId) ?? null : null;

  // Confirm sheet destination label
  const newOrderDestLabel = newOrderTabId
    ? (() => { const t = openTabs.find(x => x.id === newOrderTabId); return t ? `Tab ${t.tab_number}` : 'Tab'; })()
    : 'Quick order';

  // ── Login screen ──────────────────────────────────────────────────────────────
  if (!isLoggedIn) {
    return (
      <div className="waiter-root w-login-wrap">
        <form className="w-login-card" onSubmit={handleLogin}>
          <div className="w-login-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-white.svg" alt="Virtual Waitress" className="w-login-logo-img" />
            <div className="w-login-sub">Staff Portal</div>
          </div>
          <h1 className="w-login-title">Sign in</h1>
          {suspendedOut ? (
            <p className="w-login-desc" style={{ color: 'var(--w-urgent)' }}>
              Your access has been removed. Speak to your manager.
            </p>
          ) : (
            <p className="w-login-desc">Enter your access code to view your live dashboard.</p>
          )}
          <div className="w-field">
            <label htmlFor="wCode">Access Code</label>
            <input
              id="wCode"
              type="text"
              placeholder="WTR-XXXX"
              value={loginCode}
              onChange={e => setLoginCode(e.target.value.toUpperCase())}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
            />
          </div>
          <p className="w-login-error">{loginError}</p>
          <button type="submit" className="w-btn-primary" disabled={loginLoading}>
            {loginLoading ? 'Signing in…' : 'Sign In'}
          </button>
        </form>
      </div>
    );
  }

  // ── Dashboard ─────────────────────────────────────────────────────────────────
  const nowMs = Date.now();

  return (
    <div className="waiter-root w-shell">

      {/* Toasts */}
      <div className="w-toasts">
        {toasts.map(t => (
          <div key={t.id} className={`w-toast ${t.type}`}>
            <div className="w-toast-label">{t.label}</div>
            {t.body}
          </div>
        ))}
      </div>

      {/* Sound-blocked banner */}
      {audioBlocked && (
        <button
          className="w-audio-blocked-btn"
          style={{ display: 'block', width: '100%', padding: '10px 16px', background: 'rgba(234,179,8,0.12)', border: '1px solid rgba(234,179,8,0.35)', borderRadius: 8, color: '#fbbf24', fontSize: 14, fontWeight: 600, textAlign: 'center', cursor: 'pointer', marginBottom: 8 }}
          onClick={() => {
            const ctx = getAudioCtx();
            if (ctx?.state === 'suspended') {
              ctx.resume().then(() => setAudioBlocked(false)).catch(() => {});
            } else {
              setAudioBlocked(false);
            }
          }}
        >
          Sound is off — tap here to enable alerts
        </button>
      )}

      {/* Business-day window error — blocks the UI; waiter must retry */}
      {windowError && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'var(--w-bg)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 15, color: 'var(--w-text)', marginBottom: 20, lineHeight: 1.6, maxWidth: 320 }}>
            Could not load tonight&rsquo;s shift. Check your connection and try again.
          </div>
          <button
            className="w-btn-primary"
            style={{ minWidth: 120 }}
            onClick={async () => {
              const rid = ridRef.current;
              if (!rid) return;
              await loadAssignments(rid);
              if (windowRef.current) {
                fetchOrders(rid);
                fetchServed(rid);
              }
            }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Push notification warning */}
      {(pushStatus === 'denied' || pushStatus === 'unsupported') && !pushBannerDismissed && (
        <div className="w-push-warn">
          <div className="w-push-warn-body">
            <span className="w-push-warn-icon">🔕</span>
            <div>
              <strong>Notifications are off.</strong>
              {pushStatus === 'denied' ? (
                <span> You may miss order alerts. To fix: open your browser settings, find this site, and set Notifications to Allow.</span>
              ) : (
                <span> Your browser does not support push notifications. Audio alerts will still play for new orders.</span>
              )}
            </div>
          </div>
          <button className="w-push-warn-close" onClick={() => setPushBannerDismissed(true)} aria-label="Dismiss">&#x2715;</button>
        </div>
      )}

      {/* ── Destination picker overlay ── */}
      {destPickerOpen && !newTabOpen && (
        <div className="w-dest-overlay" onClick={() => setDestPickerOpen(false)}>
          <div className="w-dest-sheet" onClick={e => e.stopPropagation()}>
            <p className="w-dest-title">Where does this order go?</p>

            <button className="w-dest-option w-dest-quick" onClick={() => proceedToMenu(null)}>
              <span className="w-dest-option-label">Quick order</span>
              <span className="w-dest-option-sub">No tab — pay per round</span>
            </button>

            <button className="w-dest-option w-dest-newtab" onClick={openNewTabSheet} disabled={!SHOW_TABS}>
              <span className="w-dest-option-label">+ New tab</span>
              <span className="w-dest-option-sub">
                {SHOW_TABS ? 'Open a tab for this group' : 'Available soon'}
              </span>
            </button>


            <button className="w-dest-cancel" onClick={() => setDestPickerOpen(false)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ── New tab note sheet ── */}
      {newTabOpen && (
        <div className="w-dest-overlay">
          <div className="w-new-tab-sheet" onClick={e => e.stopPropagation()}>
            <p className="w-dest-title">New tab</p>
            <label className="w-new-tab-label">Note for this tab</label>
            <textarea
              className="w-new-tab-note"
              rows={3}
              placeholder="e.g. Corner booth, green shirt, birthday group"
              value={newTabNote}
              onChange={e => setNewTabNote(e.target.value)}
              autoFocus
              maxLength={200}
            />
            {newTabError && <p className="w-no-confirm-err">{newTabError}</p>}
            <div className="w-new-tab-actions">
              <button
                className="w-action-btn primary"
                onClick={handleOpenTab}
                disabled={newTabSubmitting}
              >
                {newTabSubmitting ? 'Opening…' : 'Open tab'}
              </button>
              <button
                className="w-action-btn secondary"
                onClick={() => { setNewTabOpen(false); setNewTabError(null); }}
                disabled={newTabSubmitting}
              >
                ← Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── New order overlay ── */}
      {newOrderOpen && (
        <div className="w-no-overlay">
          <div className="w-no-header">
            <button className="w-no-close" onClick={closeNewOrder} aria-label="Close">✕</button>
            <span className="w-no-title">
              New order
              {newOrderTabId && (
                <span className="w-no-title-dest"> · {newOrderDestLabel}</span>
              )}
            </span>
            <span />
          </div>

          <div className="w-no-search-wrap">
            <input
              className="w-no-search"
              type="search"
              placeholder="Search menu…"
              value={newOrderSearch}
              onChange={e => setNewOrderSearch(e.target.value)}
              autoFocus
            />
          </div>

          {!newOrderSearch && menuCategories.length > 0 && (
            <div className="w-no-cats">
              {menuCategories.map(cat => (
                <button
                  key={cat.id}
                  className={`w-no-cat-btn${newOrderActiveCat === cat.id ? ' active' : ''}`}
                  onClick={() => setNewOrderActiveCat(cat.id)}
                >
                  {cat.emoji ? `${cat.emoji} ${cat.name}` : cat.name}
                </button>
              ))}
            </div>
          )}

          <div className="w-no-items">
            {overlayItems.length === 0 ? (
              <p className="w-empty">
                {newOrderSearch ? `No items matching "${newOrderSearch}"` : 'No available items'}
              </p>
            ) : overlayItems.map(item => {
              const entry = newOrderCart[item.id];
              const qty   = entry?.qty ?? 0;
              return (
                <div key={item.id} className={`w-no-item${qty > 0 ? ' selected' : ''}`}>
                  <div className="w-no-item-info">
                    <span className="w-no-item-name">{item.name}</span>
                    <span className="w-no-item-price">{fmt(item.price)}</span>
                  </div>
                  <div className="w-no-item-qty">
                    {qty > 0 ? (
                      <>
                        <button
                          className="w-no-qty-btn minus"
                          onClick={() => setCartQty(item.id, item, qty - 1)}
                          aria-label="Remove one"
                        >−</button>
                        <span className="w-no-qty-val">{qty}</span>
                        <button
                          className="w-no-qty-btn plus"
                          onClick={() => setCartQty(item.id, item, Math.min(qty + 1, 99))}
                          aria-label="Add one"
                        >+</button>
                      </>
                    ) : (
                      <button
                        className="w-no-qty-btn add"
                        onClick={() => setCartQty(item.id, item, 1)}
                        aria-label="Add to order"
                      >+</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {cartCount > 0 && (
            <div className="w-no-bar">
              <div className="w-no-bar-info">
                <span className="w-no-bar-count">{cartCount} item{cartCount !== 1 ? 's' : ''}</span>
                <span className="w-no-bar-total">{fmt(cartTotal)}</span>
              </div>
              <button className="w-no-send-btn" onClick={() => setNewOrderConfirmOpen(true)}>
                Send order
              </button>
            </div>
          )}

          {newOrderSuccess && (
            <div className="w-no-confirm-overlay">
              <div className="w-no-confirm-card">
                <p className="w-no-confirm-title" style={{ color: 'var(--w-green)' }}>Order sent</p>
                <p className="w-no-confirm-dest">{newOrderSuccess.label}</p>
                <div className="w-no-confirm-total">{fmt(newOrderSuccess.total)}</div>
                <div className="w-no-confirm-actions">
                  <button className="w-action-btn primary" onClick={closeNewOrder}>
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}

          {newOrderConfirmOpen && !newOrderSuccess && (
            <div className="w-no-confirm-overlay">
              <div className="w-no-confirm-card">
                <p className="w-no-confirm-title">Confirm order</p>
                <p className="w-no-confirm-dest">{newOrderDestLabel}</p>
                <div className="w-no-confirm-items">
                  {cartItems.map(c => (
                    <div key={c.id} className="w-no-confirm-row">
                      <span>{c.qty}× {c.item_name}</span>
                      <span>{fmt(c.qty * c.price)}</span>
                    </div>
                  ))}
                </div>
                <div className="w-no-confirm-total">{fmt(cartTotal)}</div>
                {newOrderError && <p className="w-no-confirm-err">{newOrderError}</p>}
                <div className="w-no-confirm-actions">
                  <button
                    className="w-action-btn primary"
                    onClick={handleSendOrder}
                    disabled={newOrderSubmitting}
                  >
                    {newOrderSubmitting ? 'Sending…' : 'Yes, send'}
                  </button>
                  <button
                    className="w-action-btn secondary"
                    onClick={() => { setNewOrderConfirmOpen(false); setNewOrderError(null); }}
                    disabled={newOrderSubmitting}
                  >
                    Edit
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Tab detail overlay ── */}
      {viewTab && (
        <div className="w-no-overlay">
          <div className="w-no-header">
            <button className="w-no-close" onClick={closeTabDetail} aria-label="Close">✕</button>
            <span className="w-no-title">Tab {viewTab.tab_number}</span>
            <span />
          </div>

          <div className="w-detail-body">
            {viewTab.note && (
              <div className="w-detail-note">{viewTab.note}</div>
            )}
            {viewTab.opened_by !== currentUserId && (
              <div className="w-detail-owner">
                Opened by {staffMap[viewTab.opened_by] ?? 'Unknown waiter'}
              </div>
            )}

            <div className="w-detail-rounds">
              {(viewTab.orders || []).length === 0 ? (
                <p className="w-empty">No rounds yet</p>
              ) : (viewTab.orders || []).map((order, idx) => (
                <div key={order.id} className={`w-round-card${order.status === 'cancelled' ? ' cancelled' : ''}`}>
                  <div className="w-round-header">
                    <span className="w-round-label">Round {idx + 1}</span>
                    <span className="w-round-time">{fmtTime(order.created_at)}</span>
                    {order.handled_by && order.handled_by !== viewTab.opened_by && (
                      <span className="w-round-by">{staffMap[order.handled_by] ?? 'Unknown'}</span>
                    )}
                    {order.status === 'cancelled' && <span className="w-round-cancelled">cancelled</span>}
                  </div>
                  <div className="w-round-items">
                    {(order.order_items || []).map((item) => {
                      const isVoided   = item.item_status === 'voided';
                      const isVoiding  = voidingItemId === item.id;
                      const canVoidThis = !order.is_paid
                        && order.status !== 'cancelled'
                        && !isVoided
                        && (
                          order.handled_by === currentUserId
                          || viewTab.opened_by === currentUserId
                          || isManager
                        );
                      return (
                        <div key={item.id} className={`w-item-row${isVoided ? ' voided' : ''}`}>
                          {isVoiding ? (
                            <div className="w-void-confirm">
                              <p className="w-void-warning">
                                This cannot be undone. To correct a mistake, add a new round.
                              </p>
                              <p className="w-void-item-label">
                                {item.quantity}× {item.item_name} · {fmt(item.quantity * item.price)}
                              </p>
                              <textarea
                                className="w-void-reason-input"
                                placeholder="Reason (required, min 3 chars)"
                                value={voidReason}
                                onChange={e => { setVoidReason(e.target.value); setVoidError(null); }}
                                rows={2}
                              />
                              {voidError && <p className="w-void-err">{voidError}</p>}
                              <div className="w-void-actions">
                                <button
                                  className="w-void-cancel-btn"
                                  onClick={() => { setVoidingItemId(null); setVoidReason(''); setVoidError(null); }}
                                  disabled={voidSubmitting}
                                >
                                  Cancel
                                </button>
                                <button
                                  className="w-void-submit-btn"
                                  onClick={() => handleVoidItem(item.id)}
                                  disabled={voidSubmitting || voidReason.trim().length < 3}
                                >
                                  {voidSubmitting ? '…' : 'Void this item'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <span className={isVoided ? 'w-item-name-voided' : ''}>
                                {item.quantity}× {item.item_name}
                              </span>
                              {isVoided ? (
                                <span className="w-item-void-meta">
                                  <span className={`w-void-badge${item.voided_while_served ? ' after-served' : ''}`}>
                                    {item.voided_while_served ? 'removed after serving' : 'removed'}
                                  </span>
                                  {item.void_reason && (
                                    <span className="w-void-reason-text">{item.void_reason}</span>
                                  )}
                                </span>
                              ) : (
                                <>
                                  <span>{fmt(item.quantity * item.price)}</span>
                                  {canVoidThis && (
                                    <button
                                      className="w-void-btn"
                                      onClick={() => {
                                        setVoidingItemId(item.id);
                                        setVoidReason('');
                                        setVoidError(null);
                                      }}
                                    >
                                      Remove item
                                    </button>
                                  )}
                                </>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {order.status !== 'cancelled' && (
                    <div className="w-round-total">{fmt(order.total)}</div>
                  )}
                </div>
              ))}
            </div>

            <div className="w-detail-total-row">
              <span className="w-detail-total-label">Running total</span>
              <span className="w-detail-total-val">{fmt(tabRunningTotal(viewTab))}</span>
            </div>
          </div>

          <div className="w-detail-footer">
            {settleStep === null ? (() => {
              const canSettle = viewTab.opened_by === currentUserId || isManager;
              const openerName = staffMap[viewTab.opened_by] ?? 'Unknown waiter';
              return (
                <div className="w-detail-actions">
                  <button
                    className="w-action-btn secondary"
                    onClick={() => handleAddRound(viewTab.id)}
                  >
                    Add round
                  </button>
                  {canSettle ? (
                    <button className="w-action-btn primary" onClick={startSettle}>
                      Mark tab paid
                    </button>
                  ) : (
                    <div className="w-settle-readonly">
                      <span className="w-settle-readonly-hint">Only {openerName} or a manager can close this tab</span>
                    </div>
                  )}
                </div>
              );
            })() : (
              <div className="w-settle-section">
                {settleError ? (
                  <>
                    <p className="w-settle-err">{settleError}</p>
                    <button
                      className="w-settle-cancel"
                      onClick={() => { setSettleStep(null); setSettleError(null); }}
                    >
                      Back
                    </button>
                  </>
                ) : (
                  <>
                    <p className="w-settle-prompt">How did they pay?</p>
                    <div className="w-settle-btns">
                      {(['cash', 'transfer', 'pos'] as const).map(m => (
                        <button
                          key={m}
                          className="w-pay-pick-btn"
                          onClick={() => handleSettle(m)}
                          disabled={settleSubmitting}
                        >
                          {settleSubmitting ? '…' : PAYMENT_LABELS[m]}
                        </button>
                      ))}
                    </div>
                    <button
                      className="w-settle-cancel"
                      onClick={() => { setSettleStep(null); setSettleError(null); }}
                      disabled={settleSubmitting}
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="w-topbar">
        <div className="w-topbar-left">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-white.svg" alt="Virtual Waitress" className="w-topbar-logo" />
          <span className="w-topbar-name">{staffName || 'Staff Dashboard'}</span>
          {restaurantName && <span className="w-topbar-venue">{restaurantName}</span>}
          {myTables.size > 0 && <span className="w-topbar-table">{tableBadge}</span>}
        </div>
        <div className="w-topbar-right">
          <button className="w-icon-btn" onClick={handleRefresh} title="Refresh">
            <IcoRefresh />
          </button>
          {isManager && (
            <a className="w-icon-btn" href="https://dashboard.virtualwaitress.com" title="Admin dashboard">
              <IcoAdmin />
            </a>
          )}
          <button className="w-icon-btn danger" onClick={handleLogout} title="Sign out">
            <IcoSignOut />
          </button>
        </div>
      </header>

      {/* New order strip */}
      <div className="w-new-order-strip">
        <button className="w-new-order-btn" onClick={openNewOrder}>
          + New order
        </button>
      </div>

      {/* Nav — single scrollable row */}
      <nav className="w-tabs">
        <button
          ref={activeTab === 'order' ? activeNavRef : null}
          className={`w-tab${activeTab === 'order' ? ' active' : ''}`}
          onClick={() => handleTabChange('order')}
        >
          Order
        </button>
        <button
          ref={activeTab === 'bar' ? activeNavRef : null}
          className={`w-tab${activeTab === 'bar' ? ' active' : ''}`}
          onClick={() => handleTabChange('bar')}
        >
          Bar
          {orders.filter(o => o.status === 'ready').length > 0 && (
            <span className="w-tab-badge">{orders.filter(o => o.status === 'ready').length}</span>
          )}
        </button>
        <button
          ref={activeTab === 'unpaid' ? activeNavRef : null}
          className={`w-tab${activeTab === 'unpaid' ? ' active' : ''}`}
          onClick={() => handleTabChange('unpaid')}
        >
          Served
          {servedOrders.filter(o => !o.is_paid).length > 0 && (
            <span className="w-tab-badge">{servedOrders.filter(o => !o.is_paid).length}</span>
          )}
        </button>
        {SHOW_TABS && (
          <button
            ref={activeTab === 'tabs' ? activeNavRef : null}
            className={`w-tab${activeTab === 'tabs' ? ' active' : ''}`}
            onClick={() => handleTabChange('tabs')}
          >
            Tabs
            {openTabs.length > 0 && (
              <span className="w-tab-badge">{openTabs.length}</span>
            )}
          </button>
        )}
        <button
          ref={activeTab === 'shift' ? activeNavRef : null}
          className={`w-tab${activeTab === 'shift' ? ' active' : ''}`}
          onClick={() => handleTabChange('shift')}
        >
          Shift
        </button>
      </nav>

      {/* ── Calls bands (waiter calls, persistent across all tabs) ── */}
      {allowCallWaiter && calls.length > 0 && (
        <div className="w-ready-bands">
          {calls.map(call => (
            <div key={call.id} className="w-ready-band" style={{ background: 'var(--w-urgent)', opacity: 0.92 }}>
              <div className="w-ready-band-content">
                <span className="w-ready-band-id">{orderLabel({ table_number: call.table_number })}</span>
                <span className="w-ready-band-label">is calling for a waiter</span>
              </div>
              <button className="w-ready-band-ack" onClick={() => acknowledgeCall(call.id)} aria-label="Acknowledge call">
                ✓
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ── ORDER tab — all live orders (pending, preparing, ready), newest first ── */}
      {activeTab === 'order' && SHOW_LIVE_FEED && (() => {
        return (
          <div className="w-col w-col-orders">
            {orders.length === 0 ? (
              <p className="w-empty" style={{ textAlign: 'center', paddingTop: 48 }}>
                Nothing live · tap + New order to start one
              </p>
            ) : (
              <div className="w-col-body">
                {orders.map(order => {
                  const isReady = order.status === 'ready';
                  const u = isReady ? 'ready' : urgency(order.created_at, nowMs);
                  return (
                    <div key={order.id} className={`w-card ${u}`}>
                      {isReady ? (
                        <div style={{ marginBottom: 10 }}>
                          <div style={{ fontSize: '0.62rem', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase' as const, color: 'var(--w-green)', marginBottom: 5 }}>
                            Ready from the bar
                          </div>
                          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--w-text)', lineHeight: 1.1 }}>
                            {order.tab_number ? `Tab ${order.tab_number}` : orderLabel(order)}
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="w-card-row" style={{ marginBottom: 6 }}>
                            <span className="w-card-table">
                              {order.tab_number ? `Tab ${order.tab_number}` : orderLabel(order)}
                            </span>
                            <span className={`w-badge ${order.status}`}>
                              <span className="w-badge-dot" />
                              {order.status === 'preparing' ? 'Preparing' : 'Sent to bar'}
                            </span>
                          </div>
                          <div className="w-progress">
                            <div className={`w-progress-fill ${u}`} style={{ width: `${progressPct(order.created_at, nowMs)}%` }} />
                          </div>
                        </>
                      )}
                      <div className="w-items">
                        {(order.order_items || []).map((item, idx) => (
                          <div key={idx} className="w-item-row">
                            <span>{item.quantity}× {item.item_name}</span>
                            <span>{fmt(item.quantity * item.price)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="w-item-total">
                        {fmt(order.total)}
                        <span style={{ marginLeft: 8, fontSize: '0.72rem', fontWeight: 400, color: 'var(--w-faint)', fontVariantNumeric: 'tabular-nums' }}>
                          {elapsedStr(order.created_at, nowMs)}
                        </span>
                      </div>
                      {isReady && (
                        <div className="w-actions">
                          <button
                            className="w-action-btn primary"
                            onClick={() => updateOrderStatus(order.id, 'served')}
                          >
                            Mark served
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* ── BAR tab — only what the bar has marked ready ── */}
      {activeTab === 'bar' && SHOW_LIVE_FEED && (() => {
        // BAR shows only orders with status = 'ready'. The same orders also appear
        // in ORDER under all live orders — intentional: two lists answering two questions.
        const readyOrders = orders.filter(o => o.status === 'ready');

        function renderBarCard(order: Order) {
          const isReady   = order.status === 'ready';
          const u         = isReady ? 'ready' : urgency(order.created_at, nowMs);
          const cancelReq = cancelReqs[order.id];
          const isRequestingThis = requestingFor === order.id;
          const hasPending  = cancelReq?.status === 'pending';
          const hasDeclined = cancelReq?.status === 'declined';
          return (
            <div key={order.id} className={`w-card ${u}`}>
              {isReady ? (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: '0.62rem', fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase' as const, color: 'var(--w-green)', marginBottom: 5 }}>
                    Ready from the bar
                  </div>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--w-text)', lineHeight: 1.1 }}>
                    {order.tab_number ? `Tab ${order.tab_number}` : orderLabel(order)}
                  </div>
                </div>
              ) : (
                <>
                  <div className="w-card-row" style={{ marginBottom: 6 }}>
                    <span className="w-card-table">{orderLabel(order)}</span>
                    <span className={`w-badge ${order.status}`}>
                      <span className="w-badge-dot" />
                      {order.status === 'preparing' ? 'Preparing' : 'Pending from the bar'}
                    </span>
                  </div>
                  <div className="w-progress">
                    <div
                      className={`w-progress-fill ${u}`}
                      style={{ width: `${progressPct(order.created_at, nowMs)}%` }}
                    />
                  </div>
                </>
              )}
              <div className="w-items">
                {(order.order_items || []).map((item, idx) => (
                  <div key={idx} className="w-item-row">
                    <span>{item.quantity}× {item.item_name}</span>
                    <span>{fmt(item.quantity * item.price)}</span>
                  </div>
                ))}
              </div>
              <div className="w-item-total">
                {fmt(order.total)}
                <span style={{ marginLeft: 8, fontSize: '0.72rem', fontWeight: 400, color: 'var(--w-faint)', fontVariantNumeric: 'tabular-nums' }}>
                  {elapsedStr(order.created_at, nowMs)}
                </span>
              </div>
              {isReady && (
                <div className="w-actions">
                  <button
                    className="w-action-btn primary"
                    onClick={() => updateOrderStatus(order.id, 'served')}
                  >
                    Mark served
                  </button>
                </div>
              )}
              <div className="w-cancel-section">
                {hasPending ? (
                  <div>
                    <div className="w-cancel-status">
                      <span className="w-cancel-status-dot" style={{ background: 'var(--w-amber)' }} />
                      <span className="w-cancel-status-text" style={{ color: 'var(--w-amber)' }}>
                        Cancellation requested — waiting for manager
                      </span>
                    </div>
                    {cancelReq?.reason && (
                      <p style={{ fontSize: '0.7rem', color: 'var(--w-faint)', marginTop: 3, paddingLeft: 12 }}>
                        {cancelReq.reason}
                      </p>
                    )}
                  </div>
                ) : hasDeclined && !isRequestingThis ? (
                  <div className="w-cancel-status">
                    <span className="w-cancel-status-dot" style={{ background: 'var(--w-urgent)' }} />
                    <span className="w-cancel-status-text" style={{ color: 'var(--w-urgent)' }}>
                      Cancellation declined
                    </span>
                    <button className="w-cancel-ok-btn" onClick={() => dismissDeclined(order.id)}>
                      OK
                    </button>
                  </div>
                ) : isRequestingThis ? (
                  <CancelPicker
                    step={cancelStep}
                    otherText={cancelOther}
                    submitting={cancelSubmitting}
                    error={cancelErr}
                    onPickReason={r => handlePickReason(order.id, r)}
                    onOtherChange={setCancelOther}
                    onSubmitOther={() => submitCancelReq(order.id, cancelOther.trim())}
                    onBack={() => { setCancelStep('pick'); setCancelErr(null); }}
                    onClose={closeCancelPicker}
                  />
                ) : !hasPending ? (
                  <button
                    className="w-cancel-req-btn"
                    onClick={() => openCancelPicker(order.id)}
                  >
                    Ask manager to cancel
                  </button>
                ) : null}
              </div>
            </div>
          );
        }

        return (
          <div className="w-col w-col-orders">
            {readyOrders.length === 0 ? (
              <p className="w-empty" style={{ textAlign: 'center', paddingTop: 48 }}>Nothing ready at the bar</p>
            ) : (
              <>
                <div className="w-col-head">
                  <span className="w-col-title">Ready</span>
                  <span className="w-col-count has-items">{readyOrders.length}</span>
                </div>
                <div className="w-col-body">
                  {readyOrders.map(renderBarCard)}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* ── SERVED tab ── */}
      {activeTab === 'unpaid' && (() => {
        const unpaid = servedOrders.filter(o => !o.is_paid);
        const paid   = servedOrders.filter(o =>  o.is_paid);
        return (
          <div className="w-col w-col-orders">
            {servedOrders.length === 0 ? (
              <p className="w-empty" style={{ textAlign: 'center', paddingTop: 48 }}>Nothing served yet tonight</p>
            ) : (
              <>
                {/* Unpaid first */}
                {unpaid.length > 0 && (
                  <>
                    <div className="w-col-head">
                      <span className="w-col-title">Unpaid</span>
                      <span className="w-col-count has-items">{unpaid.length}</span>
                    </div>
                    <div className="w-col-body">
                      {unpaid.map(order => {
                        const isPicking = payingOrderId === order.id;
                        return (
                          <div key={order.id} className="w-card urgent">
                            <div className="w-card-row" style={{ marginBottom: 6 }}>
                              <span className="w-card-table">
                                {order.tab_number ? `Tab ${order.tab_number}` : orderLabel(order)}
                              </span>
                              <span className="w-history-time">{fmtTime(order.created_at)}</span>
                            </div>
                            <div className="w-items">
                              {(order.order_items || []).map((item, idx) => (
                                <div key={idx} className="w-item-row">
                                  <span>{item.quantity}× {item.item_name}</span>
                                  <span>{fmt(item.quantity * item.price)}</span>
                                </div>
                              ))}
                            </div>
                            <div className="w-item-total">{fmt(order.total)}</div>
                            {payErrors[order.id] && (
                              <p className="w-pay-error">{payErrors[order.id]}</p>
                            )}
                            {isPicking ? (
                              <PaymentPicker
                                onSelect={m => recordPayment(order.id, m)}
                                onCancel={() => setPayingOrderId(null)}
                                error={payErrors[order.id]}
                              />
                            ) : (
                              <div className="w-actions">
                                <button
                                  className="w-action-btn pay"
                                  onClick={() => setPayingOrderId(order.id)}
                                >
                                  Mark paid
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* Paid below */}
                {paid.length > 0 && (
                  <>
                    <div className="w-col-head" style={{ marginTop: unpaid.length > 0 ? 16 : 0 }}>
                      <span className="w-col-title">Paid</span>
                      <span className="w-col-count">{paid.length}</span>
                    </div>
                    <div className="w-col-body">
                      {paid.map(order => (
                        <div key={order.id} className="w-card normal" style={{ opacity: 0.7 }}>
                          <div className="w-card-row" style={{ marginBottom: 6 }}>
                            <span className="w-card-table">
                              {order.tab_number ? `Tab ${order.tab_number}` : orderLabel(order)}
                            </span>
                            <span className="w-history-time">{fmtTime(order.created_at)}</span>
                          </div>
                          <div className="w-items">
                            {(order.order_items || []).map((item, idx) => (
                              <div key={idx} className="w-item-row">
                                <span>{item.quantity}× {item.item_name}</span>
                                <span>{fmt(item.quantity * item.price)}</span>
                              </div>
                            ))}
                          </div>
                          <div className="w-item-total" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>{fmt(order.total)}</span>
                            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--w-green)', textTransform: 'uppercase' as const, letterSpacing: '0.06em' }}>
                              {order.payment_method ?? 'Paid'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        );
      })()}

      {/* ── Shift view ── */}
      {/* ── TABS tab — open tabs list (hidden when SHOW_TABS=false) ── */}
      {SHOW_TABS && activeTab === 'tabs' && (
        <div className="w-tabs-list">
          {sortedTabs.length === 0 ? (
            <p className="w-empty" style={{ padding: '32px 16px' }}>No open tabs right now.</p>
          ) : sortedTabs.map(tab => {
            const total  = tabRunningTotal(tab);
            const rounds = tabRoundCount(tab);
            const isOwn  = tab.opened_by === currentUserId;
            return (
              <button
                key={tab.id}
                className={`w-tab-card${isOwn ? ' mine' : ''}`}
                onClick={() => proceedToMenu(tab.id)}
              >
                <div className="w-tab-card-top">
                  <span className="w-tab-num">Tab {tab.tab_number}</span>
                </div>
                {tab.note && <p className="w-tab-note-text">{tab.note}</p>}
                {!isOwn && staffMap[tab.opened_by] && (
                  <p className="w-tab-owner-label">{staffMap[tab.opened_by]}'s tab</p>
                )}
                <div className="w-tab-meta">
                  <span>{rounds} round{rounds !== 1 ? 's' : ''}</span>
                  <span className="w-tab-meta-total">{fmt(total)}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {activeTab === 'shift' && (
        <div className="w-shift">

          <section className="w-appearance">
            <span className="w-appearance-label">Appearance</span>
            <div className="w-appearance-seg">
              {(['system', 'light', 'dark'] as ThemePref[]).map(opt => (
                <button
                  key={opt}
                  className={`w-appearance-btn${themePref === opt ? ' active' : ''}`}
                  onClick={() => applyThemePref(opt)}
                >
                  {opt.charAt(0).toUpperCase() + opt.slice(1)}
                </button>
              ))}
            </div>
          </section>

          <div className="w-shift-stats">
            <div className="w-stat-chip">
              <div className="w-stat-label">Orders I took</div>
              <div className="w-stat-value">{todayActiveOrders.length}</div>
              <div className="w-stat-sub">{fmt(todayHandledValue)} value</div>
            </div>
            <div className="w-stat-chip">
              <div className="w-stat-label">Money I collected</div>
              <div className="w-stat-value accent">{fmt(todayRevenue)}</div>
              {todaySettledOrders.length > 0 && (
                <div className="w-stat-sub">{todaySettledOrders.length} order{todaySettledOrders.length !== 1 ? 's' : ''}</div>
              )}
            </div>
            <div className="w-stat-chip">
              <div className="w-stat-label">Not yet paid</div>
              <div className="w-stat-value">
                {fmt(todayUnpaidRevenue)}
              </div>
              {todayUnpaidOrders.length > 0 && (
                <div className="w-stat-sub">{todayUnpaidOrders.length} order{todayUnpaidOrders.length !== 1 ? 's' : ''}</div>
              )}
            </div>
          </div>

          <div className="w-stat-chip" style={{ marginTop: 8 }}>
            <div className="w-stat-label">Bar balance tonight</div>
            {barOwedLoading ? (
              <div className="w-stat-value" style={{ fontSize: '0.9rem', color: 'var(--w-muted)' }}>Loading…</div>
            ) : (
              <>
                <div className="w-stat-value">{barOwed ? fmt(Number(barOwed.total_owed)) : '₦0'}</div>
                {barOwed && Number(barOwed.bottles) > 0 && (
                  <div className="w-stat-sub">{barOwed.bottles} item{barOwed.bottles !== 1 ? 's' : ''} from bar</div>
                )}
              </>
            )}
          </div>

          {/* Bar balance — date range */}
          <div style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--w-muted)', fontWeight: 500 }}>Bar balance</span>
              <input
                type="date"
                value={barRangeFrom}
                max={barRangeTo}
                onChange={e => {
                  setBarRangeFrom(e.target.value);
                  const rid = ridRef.current; if (rid) fetchBarOwedRange(rid, e.target.value, barRangeTo);
                }}
                style={{ background: 'var(--w-surface)', border: '1px solid var(--w-border)', borderRadius: 8, padding: '4px 8px', color: 'var(--w-fg)', fontSize: '0.75rem', outline: 'none' }}
              />
              <span style={{ fontSize: '0.75rem', color: 'var(--w-muted)' }}>–</span>
              <input
                type="date"
                value={barRangeTo}
                min={barRangeFrom}
                max={new Date().toLocaleDateString('sv-SE')}
                onChange={e => {
                  setBarRangeTo(e.target.value);
                  const rid = ridRef.current; if (rid) fetchBarOwedRange(rid, barRangeFrom, e.target.value);
                }}
                style={{ background: 'var(--w-surface)', border: '1px solid var(--w-border)', borderRadius: 8, padding: '4px 8px', color: 'var(--w-fg)', fontSize: '0.75rem', outline: 'none' }}
              />
            </div>
            {barRangeLoading ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--w-muted)', margin: 0 }}>Loading…</p>
            ) : barRangeRows.length === 0 ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--w-muted)', margin: 0 }}>No bar collections in this period</p>
            ) : (
              <>
                {/* Summary total */}
                <div className="w-stat-chip" style={{ marginBottom: 8 }}>
                  <div className="w-stat-label">Total owed</div>
                  <div className="w-stat-value">{fmt(barRangeRows.reduce((s, r) => s + Number(r.total_owed), 0))}</div>
                  <div className="w-stat-sub">{barRangeRows.reduce((s, r) => s + Number(r.bottles), 0)} item{barRangeRows.reduce((s, r) => s + Number(r.bottles), 0) !== 1 ? 's' : ''}</div>
                </div>
                {/* Per-day rows */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {barRangeRows.map(r => (
                    <div key={r.business_day} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--w-border)' }}>
                      <span style={{ fontSize: '0.8rem', color: 'var(--w-muted)' }}>
                        {new Date(r.business_day + 'T00:00:00').toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short' })}
                      </span>
                      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                        <span style={{ fontSize: '0.75rem', color: 'var(--w-muted)' }}>{r.bottles} item{Number(r.bottles) !== 1 ? 's' : ''}</span>
                        <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--w-fg)' }}>{fmt(Number(r.total_owed))}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {todayOrders.length > 0 && <HourlyChart orders={todayOrders} />}

          {Object.keys(groupedHistory).length === 0 ? (
            <p className="w-empty" style={{ textAlign: 'left', paddingTop: 0 }}>No paid orders in the last 7 days</p>
          ) : Object.entries(groupedHistory).map(([date, dayOrders]) => {
            const dayTotal = dayOrders.reduce((s, o) => s + o.total, 0);
            return (
              <div key={date} className="w-day-group">
                <div className="w-day-header">
                  <span className="w-day-date">{date}</span>
                  <span className="w-day-summary">
                    {dayOrders.length} order{dayOrders.length !== 1 ? 's' : ''} · {fmt(dayTotal)}
                  </span>
                </div>
                <div className="w-history-list">
                  {dayOrders.map(order => {
                    const items = (order.order_items || []).map(i => `${i.quantity}× ${i.item_name}`).join(', ');
                    const time  = new Date(order.created_at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
                    const isPicking = payingOrderId === order.id;
                    return (
                      <div key={order.id} className="w-history-card">
                        <div className="w-history-row">
                          <span className="w-history-table">{orderLabel(order)}</span>
                          <span className="w-history-time">{time}</span>
                        </div>
                        <div className="w-history-items">{items || '—'}</div>
                        <div className="w-history-total">{fmt(order.total)}</div>

                        <PaymentBadge order={order} />

                        {isPicking ? (
                          <PaymentPicker
                            onSelect={m => recordPayment(order.id, m)}
                            onCancel={() => setPayingOrderId(null)}
                            error={payErrors[order.id]}
                          />
                        ) : (
                          <>
                            {payErrors[order.id] && (
                              <p className="w-pay-error">{payErrors[order.id]}</p>
                            )}
                            {!order.is_paid && order.status !== 'cancelled' && (
                              <div className="w-actions" style={{ marginTop: 10 }}>
                                <button
                                  className="w-action-btn pay"
                                  onClick={() => setPayingOrderId(order.id)}
                                >
                                  Mark paid
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
