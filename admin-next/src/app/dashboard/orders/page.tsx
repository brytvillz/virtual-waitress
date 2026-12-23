'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant, useCancelCount } from '@/components/DashboardShell';
import { orderLabel } from '@/lib/orderLabel';
import { SHOW_TABLES } from '@/lib/features';
import { venueTimeAgo, fmtVenueTime } from '@/lib/venueTime';

type OrderItem = { item_name: string; quantity: number; price: number };

type Order = {
  id: string;
  status: 'pending' | 'preparing' | 'served' | 'cancelled';
  source: string;
  total: number;
  table_number: number | null;
  tab_id?: string | null;
  tab_number?: number | null;
  created_at: string;
  handled_by: string | null;
  ordered_by: string | null;
  // Payment columns added in migration 021
  is_paid: boolean;
  paid_at: string | null;
  paid_by: string | null;
  payment_method: 'cash' | 'transfer' | 'pos' | null;
  // Test-order flag (migration 050)
  is_test: boolean;
  test_marked_by: string | null;
  order_items: OrderItem[];
};

type Staff = { id: string; name: string };

type CancellationRequest = {
  id: string;
  order_id: string;
  restaurant_id: string;
  reason: string;
  status: 'pending' | 'approved' | 'declined';
  requested_by: string | null;
  created_at: string;
};

type ResolvedMsg = { id: string; type: 'approved' | 'declined'; location: string };

type TabOrderItem = { quantity: number; item_name: string; price: number };
type TabOrder     = { id: string; total: number; status: string; created_at: string; order_items: TabOrderItem[] };
type TabRow       = { id: string; tab_number: number; note: string | null; opened_at: string; opened_by: string; orders: TabOrder[] };

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash',
  transfer: 'Transfer',
  pos: 'POS',
};

const STATUS_META: Record<string, { label: string; dot: string; card: string }> = {
  pending:   { label: 'Pending',   dot: 'bg-amber-400 animate-pulse', card: 'border-amber-500/20 bg-amber-500/[0.04]' },
  preparing: { label: 'Preparing', dot: 'bg-blue-400',                card: 'border-blue-500/20 bg-blue-500/[0.04]'  },
  served:    { label: 'Served',    dot: 'bg-ad-paid',             card: 'border-ad-paid/20'                   },
  cancelled: { label: 'Cancelled', dot: 'bg-ad-urgent',              card: 'border-ad-urgent/10'                     },
};

// Set to true to re-enable the Mark served button on order cards.
const SHOW_MARK_SERVED = false;

const NEXT_STATUS: Partial<Record<string, string>> = SHOW_MARK_SERVED ? {
  pending:   'served',
  preparing: 'served',
} : {};

const NEXT_LABEL: Partial<Record<string, string>> = SHOW_MARK_SERVED ? {
  pending:   'Mark served',
  preparing: 'Mark served',
} : {};

const CANCEL_REASONS = [
  'Customer changed their mind',
  'Wrong order taken',
  'Item unavailable / out of stock',
  'Other',
];

function fmt(n: number) {
  return '₦' + n.toLocaleString('en-NG');
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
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

// Two-tone notification at 660 + 880 Hz, sine wave, gain 0.2, 0.3 s each.
// The dashboard is a laptop someone is already watching — audible is enough.
// Sine wave, not square, so it doesn't startle. Gain 0.2 matches a typical
// notification sound. Two descending tones give a soft "ding-dong" feel.
function playBeep(alertSoundEnabled: boolean, onBlocked: () => void) {
  if (!alertSoundEnabled) return;
  const ctx = getAudioCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') { onBlocked(); return; }
  try {
    [880, 660].forEach((freq, i) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.2;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.2, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch (e) { console.warn('[audio] playBeep failed', e); }
}

const ORDER_SELECT = 'id, status, source, total, table_number, tab_id, tab_number, created_at, handled_by, ordered_by, is_paid, paid_at, paid_by, payment_method, is_test, test_marked_by, order_items(item_name, quantity, price)';

export default function OrdersPage() {
  const restaurant = useRestaurant();
  const router = useRouter();
  const [orders, setOrders]                   = useState<Order[]>([]);
  const [staff, setStaff]                     = useState<Staff[]>([]);
  const [loading, setLoading]                 = useState(true);
  const [updating, setUpdating]               = useState<string | null>(null);
  const [canManagePayments, setCanManage]     = useState(false);
  const [payingOrderId, setPayingOrderId]     = useState<string | null>(null);
  const [payingError, setPayingError]         = useState<string | null>(null);
  const [confirmUnpaidId, setConfirmUnpaidId] = useState<string | null>(null);
  const [markUnpaidError, setMarkUnpaidError] = useState<string | null>(null);
  const [tick, setTick]                       = useState(0);

  // Tabs state
  const [openTabs, setOpenTabs]               = useState<TabRow[]>([]);
  const _searchParams = useSearchParams();
  const _rawView = _searchParams.get('view') ?? '';
  const viewMode: 'orders' | 'tabs' | 'paid' | 'unpaid' =
    (_rawView === 'tabs' || _rawView === 'paid' || _rawView === 'unpaid') ? _rawView : 'orders';

  function setView(mode: 'orders' | 'tabs') {
    router.replace(`/dashboard/orders?view=${mode}`, { scroll: false });
  }
  const [viewTabId, setViewTabId]             = useState<string | null>(null);
  const [settleTabId, setSettleTabId]         = useState<string | null>(null);
  const [settleError, setSettleError]         = useState<string | null>(null);
  const [settleSubmitting, setSettleSubmitting] = useState(false);
  const [voidTabId, setVoidTabId]             = useState<string | null>(null);
  const [voidReason, setVoidReason]           = useState('');
  const [voidSubmitting, setVoidSubmitting]   = useState(false);
  const [voidError, setVoidError]             = useState<string | null>(null);

  // Cancellation request state
  const [cancelReqs, setCancelReqs]           = useState<CancellationRequest[]>([]);
  const [approvedCancelReasons, setApprovedCancelReasons] = useState<Record<string, string>>({});
  const [decidingId, setDecidingId]           = useState<string | null>(null);
  const [decisionError, setDecisionError]     = useState<Record<string, string>>({});
  const [resolvedMsgs, setResolvedMsgs]       = useState<ResolvedMsg[]>([]);
  const { decrement: decrementCancelCount }   = useCancelCount();
  // paid-before-cancel: map order_id → { method, reason } (from order_history)
  const [paidBeforeCancel, setPaidBeforeCancel] = useState<Record<string, { method: string; reason: string }>>({});

  // Test-order marking state
  const [markingTestId, setMarkingTestId]       = useState<string | null>(null);

  // Cancel-order state (manager/owner direct cancel on a card)
  const [cancelingOrderId, setCancelingOrderId] = useState<string | null>(null);
  const [cancelStep, setCancelStep]           = useState<'pick' | 'other'>('pick');
  const [cancelOther, setCancelOther]         = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelRpcError, setCancelRpcError]   = useState<string | null>(null);
  // Captured when a dialog opens; checked before executing to guard against
  // a venue switch that happened while the dialog was open.
  const [dialogVenueId, setDialogVenueId]     = useState<string | null>(null);

  const [completedOpen, setCompletedOpen] = useState(true);
  const [cancelledOpen, setCancelledOpen] = useState(true);
  const [audioBlocked, setAudioBlocked]   = useState(false);

  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  // Resume the shared AudioContext on the first user gesture so alerts
  // can play without an explicit "tap to enable" step.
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

  const load = useCallback(async (restaurantId: string) => {
    const supabase = createClient();

    // Fetch server-authoritative business day window first.
    const { data: winRows } = await supabase.rpc('business_day_window', { p_restaurant_id: restaurantId });
    type WinRow = { starts_at: string; ends_at: string };
    const win = Array.isArray(winRows) && winRows[0] ? winRows[0] as WinRow : null;
    const winStart = win?.starts_at ?? startOfToday();
    const winEnd   = win?.ends_at   ?? new Date(Date.now() + 86400000).toISOString();

    const [
      { data: orderData },
      { data: staffData },
      { data: cancelData },
      { data: tabData },
      { data: { user } },
    ] = await Promise.all([
      supabase
        .from('orders')
        .select(ORDER_SELECT)
        .eq('restaurant_id', restaurantId)
        .gte('created_at', winStart)
        .lt('created_at', winEnd)
        .order('created_at', { ascending: false }),
      supabase
        .from('staff')
        .select('id, name')
        .eq('restaurant_id', restaurantId),
      supabase
        .from('cancellation_requests')
        .select('id, order_id, restaurant_id, reason, status, requested_by, created_at')
        .eq('restaurant_id', restaurantId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true }),
      supabase
        .from('tabs')
        .select('id, tab_number, note, opened_at, opened_by, orders(id, total, status, created_at, order_items(quantity, item_name, price))')
        .eq('restaurant_id', restaurantId)
        .eq('status', 'open')
        .order('opened_at', { ascending: true }),
      supabase.auth.getUser(),
    ]);

    setOrders((orderData ?? []) as Order[]);
    setStaff((staffData ?? []) as Staff[]);
    setCancelReqs((cancelData ?? []) as CancellationRequest[]);
    setOpenTabs((tabData ?? []) as unknown as TabRow[]);

    const { data: approvedReqs } = await supabase
      .from('cancellation_requests')
      .select('order_id, reason')
      .eq('restaurant_id', restaurantId)
      .eq('status', 'approved');
    const reasonsMap: Record<string, string> = {};
    for (const r of approvedReqs ?? []) {
      if (r.order_id && r.reason) reasonsMap[r.order_id] = r.reason;
    }
    setApprovedCancelReasons(reasonsMap);

    // Query order_history to find orders that were paid before being cancelled,
    // and the reason the cancellation was approved.
    const cancelledIds = (orderData ?? [])
      .filter((o: { status: string }) => o.status === 'cancelled')
      .map((o: { id: string }) => o.id);
    if (cancelledIds.length > 0) {
      const { data: histRows } = await supabase
        .from('order_history')
        .select('order_id, change_type, field, old_value, new_value')
        .eq('restaurant_id', restaurantId)
        .in('order_id', cancelledIds)
        .in('change_type', ['payment', 'cancellation']);
      const wasPayedSet = new Set<string>();
      const methodMap: Record<string, string> = {};
      const cancelReasonMap: Record<string, string> = {};
      for (const row of histRows ?? []) {
        if (row.change_type === 'payment') {
          if (row.field === 'is_paid' && row.old_value === 'true') wasPayedSet.add(row.order_id);
          if (row.field === 'payment_method' && row.old_value) methodMap[row.order_id] = row.old_value;
        }
        if (row.change_type === 'cancellation' && row.field === 'reason' && row.new_value) {
          cancelReasonMap[row.order_id] = row.new_value;
        }
      }
      const paidMap: Record<string, { method: string; reason: string }> = {};
      for (const id of wasPayedSet) {
        paidMap[id] = { method: methodMap[id] ?? '', reason: cancelReasonMap[id] ?? '' };
      }
      setPaidBeforeCancel(paidMap);
    } else {
      setPaidBeforeCancel({});
    }

    if (user) {
      const { data: ownerRow } = await supabase
        .from('restaurants')
        .select('id')
        .eq('id', restaurantId)
        .eq('owner_id', user.id)
        .maybeSingle();

      if (ownerRow) {
        setCanManage(true);
      } else {
        const { data: staffRow } = await supabase
          .from('staff')
          .select('role')
          .eq('id', user.id)
          .eq('restaurant_id', restaurantId)
          .maybeSingle();
        setCanManage(staffRow?.role === 'manager');
      }
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    if (!restaurant) return;
    const rid = restaurant.id;
    load(rid);
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;

    function onVisible() {
      if (document.visibilityState === 'visible') load(rid);
    }
    document.addEventListener('visibilitychange', onVisible);

    (async () => {
      const { data: { session: _sess } } = await supabase.auth.getSession();
      const _rt = (supabase as any).realtime;
      console.log('[Realtime/orders] pre-subscribe diag', {
        hasSession: !!_sess,
        accessTokenLen: _sess?.access_token?.length ?? 0,
        realtimeTokenLen: (_rt?.accessTokenValue?.length ?? 0),
        realtimeUrl: _rt?.endpointURL?.() ?? _rt?.realtimeUrl ?? 'unknown',
      });
      channel = supabase
        .channel(`orders-cancel-${rid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${rid}` },
          (payload) => {
            if (payload.eventType === 'INSERT') {
              supabase
                .from('orders')
                .select(ORDER_SELECT)
                .eq('id', (payload.new as { id: string }).id)
                .single()
                .then(({ data }) => {
                  if (data) setOrders(prev => [data as Order, ...prev]);
                });
            } else if (payload.eventType === 'UPDATE') {
              setOrders(prev =>
                prev.map(o => o.id === (payload.new as Order).id ? { ...o, ...(payload.new as Order) } : o)
              );
            } else if (payload.eventType === 'DELETE') {
              setOrders(prev => prev.filter(o => o.id !== (payload.old as { id: string }).id));
            }
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'cancellation_requests', filter: `restaurant_id=eq.${rid}` },
          (payload) => {
            const r = payload.new as CancellationRequest;
            if (r.status === 'pending') {
              playBeep(restaurant?.alert_sound !== false, () => setAudioBlocked(true));
              setCancelReqs(prev => [...prev, r]);
            }
          }
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'cancellation_requests', filter: `restaurant_id=eq.${rid}` },
          (payload) => {
            const r = payload.new as CancellationRequest;
            setCancelReqs(prev =>
              r.status === 'pending'
                ? prev.map(x => x.id === r.id ? r : x)
                : prev.filter(x => x.id !== r.id)
            );
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'tabs', filter: `restaurant_id=eq.${rid}` },
          () => load(rid)
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'tabs', filter: `restaurant_id=eq.${rid}` },
          () => load(rid)
        )
        .subscribe((status, err) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.error('[Realtime] channel failed:', status, err);
          }
        });
    })();

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (channel) supabase.removeChannel(channel);
    };
  }, [restaurant, load]);

  async function advanceStatus(order: Order) {
    const next = NEXT_STATUS[order.status];
    if (!next || updating) return;
    setUpdating(order.id);
    const supabase = createClient();
    const { error } = await supabase.from('orders').update({ status: next }).eq('id', order.id);
    if (!error) {
      setOrders(prev =>
        prev.map(o => o.id === order.id ? { ...o, status: next as Order['status'] } : o)
      );
    }
    setUpdating(null);
  }

  async function recordPayment(orderId: string, method: string) {
    if (restaurant?.id !== dialogVenueId) {
      setPayingError('You have switched venue. This action was cancelled.');
      setPayingOrderId(null);
      return;
    }
    setPayingError(null);
    const supabase = createClient();
    const { error } = await supabase
      .from('orders')
      .update({ payment_method: method, is_paid: true })
      .eq('id', orderId);
    if (error) {
      setPayingError(error.message);
      return;
    }
    setPayingOrderId(null);
    setOrders(prev =>
      prev.map(o => o.id === orderId
        ? { ...o, payment_method: method as Order['payment_method'], is_paid: true }
        : o
      )
    );
  }

  async function markUnpaid(orderId: string) {
    if (restaurant?.id !== dialogVenueId) {
      setMarkUnpaidError('You have switched venue. This action was cancelled.');
      setConfirmUnpaidId(null);
      return;
    }
    setMarkUnpaidError(null);
    const supabase = createClient();
    const { error } = await supabase
      .from('orders')
      .update({ is_paid: false })
      .eq('id', orderId);
    if (error) {
      setMarkUnpaidError(error.message);
      return;
    }
    setConfirmUnpaidId(null);
    setOrders(prev =>
      prev.map(o => o.id === orderId
        ? { ...o, is_paid: false, paid_at: null, paid_by: null, payment_method: null }
        : o
      )
    );
  }

  async function approveRequest(req: CancellationRequest) {
    setDecidingId(req.id);
    setDecisionError(prev => ({ ...prev, [req.id]: '' }));
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('approve_cancellation_request', { p_request_id: req.id });
    setDecidingId(null);
    if (error) {
      setDecisionError(prev => ({ ...prev, [req.id]: error.message }));
      return;
    }
    const found = orders.find(o => o.id === req.order_id);
    const loc   = found ? orderLabel(found) : '—';
    setCancelReqs(prev => prev.filter(r => r.id !== req.id));
    setResolvedMsgs(prev => [...prev, { id: req.id, type: 'approved', location: loc }]);
    setTimeout(() => setResolvedMsgs(prev => prev.filter(m => m.id !== req.id)), 3000);
    decrementCancelCount();
  }

  async function declineRequest(req: CancellationRequest) {
    setDecidingId(req.id);
    setDecisionError(prev => ({ ...prev, [req.id]: '' }));
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('decline_cancellation_request', { p_request_id: req.id });
    setDecidingId(null);
    if (error) {
      setDecisionError(prev => ({ ...prev, [req.id]: error.message }));
      return;
    }
    const found = orders.find(o => o.id === req.order_id);
    const loc   = found ? orderLabel(found) : '—';
    setCancelReqs(prev => prev.filter(r => r.id !== req.id));
    setResolvedMsgs(prev => [...prev, { id: req.id, type: 'declined', location: loc }]);
    setTimeout(() => setResolvedMsgs(prev => prev.filter(m => m.id !== req.id)), 3000);
    decrementCancelCount();
  }

  async function cancelOrder(orderId: string, reason: string) {
    if (restaurant?.id !== dialogVenueId) {
      setCancelRpcError('You have switched venue. This action was cancelled.');
      setCancelingOrderId(null);
      return;
    }
    setCancelSubmitting(true);
    setCancelRpcError(null);
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('cancel_order', { p_order_id: orderId, p_reason: reason });
    setCancelSubmitting(false);
    if (error) {
      setCancelRpcError(error.message);
      return;
    }
    setCancelingOrderId(null);
    setCancelStep('pick');
    setCancelOther('');
  }

  async function callSetOrderTest(orderId: string, isTest: boolean) {
    setMarkingTestId(orderId);
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('set_order_test', { p_order_id: orderId, p_is_test: isTest });
    setMarkingTestId(null);
    if (!error) {
      setOrders(prev =>
        prev.map(o => o.id === orderId
          ? { ...o, is_test: isTest, test_marked_by: isTest ? (o.test_marked_by ?? null) : null }
          : o
        )
      );
    }
  }

  async function settleTab(tabId: string, method: string) {
    if (restaurant?.id !== dialogVenueId) {
      setSettleError('You have switched venue. This action was cancelled.');
      setSettleTabId(null);
      return;
    }
    setSettleSubmitting(true);
    setSettleError(null);
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('settle_tab', { p_tab_id: tabId, p_payment_method: method });
    setSettleSubmitting(false);
    if (error) {
      if (error.message?.includes('pending cancellation')) {
        setSettleError('One or more orders on this tab have a pending cancellation. Resolve those requests first.');
      } else {
        setSettleError(error.message);
      }
      return;
    }
    setSettleTabId(null);
    setViewTabId(null);
    if (restaurant) load(restaurant.id);
  }

  async function voidTab(tabId: string, reason: string) {
    if (restaurant?.id !== dialogVenueId) {
      setVoidError('You have switched venue. This action was cancelled.');
      setVoidTabId(null);
      return;
    }
    setVoidSubmitting(true);
    setVoidError(null);
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('void_tab', { p_tab_id: tabId, p_reason: reason });
    setVoidSubmitting(false);
    if (error) { setVoidError(error.message); return; }
    setVoidTabId(null);
    setVoidReason('');
    setViewTabId(null);
    if (restaurant) load(restaurant.id);
  }

  function openCancelOrder(orderId: string) {
    setCancelingOrderId(orderId);
    setCancelStep('pick');
    setCancelOther('');
    setCancelRpcError(null);
    setDialogVenueId(restaurant?.id ?? null);
    // Close payment UI if open
    if (payingOrderId === orderId) setPayingOrderId(null);
  }

  function closeCancelOrder() {
    setCancelingOrderId(null);
    setCancelStep('pick');
    setCancelOther('');
    setCancelRpcError(null);
  }

  if (!restaurant) return null;

  const staffMap = Object.fromEntries(staff.map(s => [s.id, s.name]));
  const orderMap = Object.fromEntries(orders.map(o => [o.id, o]));

  const active    = orders.filter(o => o.status === 'pending' || o.status === 'preparing');
  const completed = orders.filter(o => o.status === 'served');
  const cancelled = orders.filter(o => o.status === 'cancelled');
  const paid      = completed.filter(o => o.is_paid);
  const unpaid    = completed.filter(o => !o.is_paid);

  const sharedCardProps = (order: Order) => ({
    order,
    staffMap,
    tick,
    canManagePayments,
    isPayingThis:        payingOrderId === order.id,
    payingError:         payingOrderId === order.id ? payingError : null,
    isConfirmingUnpaid:  confirmUnpaidId === order.id,
    markUnpaidError:     confirmUnpaidId === order.id ? markUnpaidError : null,
    isCancelingThis:     cancelingOrderId === order.id,
    cancelStep,
    cancelOther,
    cancelSubmitting,
    cancelRpcError:      cancelingOrderId === order.id ? cancelRpcError : null,
    onStartPayment:      () => { setPayingOrderId(order.id); setPayingError(null); setDialogVenueId(restaurant?.id ?? null); },
    onCancelPayment:     () => { setPayingOrderId(null); setPayingError(null); },
    onRecordPayment:     (method: string) => recordPayment(order.id, method),
    onStartMarkUnpaid:   () => { setConfirmUnpaidId(order.id); setMarkUnpaidError(null); setDialogVenueId(restaurant?.id ?? null); },
    onCancelMarkUnpaid:  () => { setConfirmUnpaidId(null); setMarkUnpaidError(null); },
    onConfirmMarkUnpaid: () => markUnpaid(order.id),
    onStartCancel:       () => openCancelOrder(order.id),
    onCloseCancel:       closeCancelOrder,
    onCancelReasonPick:  (r: string) => {
      if (r === '__other__') { setCancelStep('other'); return; }
      cancelOrder(order.id, r);
    },
    onCancelOtherChange: setCancelOther,
    onCancelOtherSubmit: () => cancelOrder(order.id, cancelOther.trim()),
    onCancelBackStep:    () => { setCancelStep('pick'); setCancelRpcError(null); },
    onSetTest:           (isTest: boolean) => callSetOrderTest(order.id, isTest),
    markingTestThis:     markingTestId === order.id,
    tz:                  restaurant?.timezone,
  });

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto">

      {/* Sound-blocked banner — appears if the browser suspended the AudioContext
          before a user gesture. Tapping anywhere on the page resumes it, but this
          gives a visible affordance if that hasn't happened yet. */}
      {audioBlocked && (
        <button
          className="w-full mb-4 flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-sm font-medium hover:bg-amber-500/20 transition-colors"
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

      {/* Header + view mode toggle */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-foreground text-2xl font-bold tracking-tight">
            {viewMode === 'orders' ? 'Live Orders' : 'Open Tabs'}
          </h1>
          <p className="text-ad-muted text-sm mt-1">
            {viewMode === 'orders'
              ? (active.length > 0
                  ? `${active.length} active order${active.length !== 1 ? 's' : ''} right now`
                  : 'No active orders right now')
              : (openTabs.length > 0
                  ? `${openTabs.length} open tab${openTabs.length !== 1 ? 's' : ''}`
                  : 'No open tabs')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-xl overflow-hidden border border-[var(--ad-border-hi)]">
            <button
              onClick={() => setView('orders')}
              className={`px-4 py-2 text-xs font-semibold transition-colors ${viewMode === 'orders' ? 'bg-brand text-white' : 'bg-transparent text-ad-muted hover:text-ad-muted'}`}
            >
              Orders
            </button>
            <button
              onClick={() => setView('tabs')}
              className={`px-4 py-2 text-xs font-semibold transition-colors flex items-center gap-1.5 ${viewMode === 'tabs' ? 'bg-brand text-white' : 'bg-transparent text-ad-muted hover:text-ad-muted'}`}
            >
              Tabs
              {openTabs.length > 0 && (
                <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold ${viewMode === 'tabs' ? 'bg-white/25 text-white' : 'bg-brand text-white'}`}>
                  {openTabs.length}
                </span>
              )}
            </button>
          </div>
          {viewMode === 'orders' && active.length > 0 && (
            <div className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              <span className="text-amber-400 text-xs font-semibold">{active.length} active</span>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-ad-muted text-sm">
          <span className="w-4 h-4 border-2 border-ad-muted border-t-transparent rounded-full animate-spin" />
          Loading orders…
        </div>
      ) : (
        <>
          {/* ── Open Tabs view ───────────────────────────────────────────── */}
          {viewMode === 'tabs' && (
            <div>
              {openTabs.length === 0 ? (
                <p className="text-ad-faint text-sm text-center py-8">No open tabs.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {openTabs.map(tab => {
                    const total  = (tab.orders || []).filter(o => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0); // is_test-ok: tab display only, not a revenue figure
                    const rounds = (tab.orders || []).filter(o => o.status !== 'cancelled').length; // is_test-ok
                    const mins   = Math.floor((Date.now() - new Date(tab.opened_at).getTime()) / 60000);
                    const elapsed = mins < 60 ? `${mins}m` : `${Math.floor(mins/60)}h ${mins%60}m`;
                    const opener  = staffMap[tab.opened_by] ?? 'Unknown';
                    const isViewing = viewTabId === tab.id;
                    const isSettling = settleTabId === tab.id;
                    const isVoiding  = voidTabId   === tab.id;

                    return (
                      <div key={tab.id} className="rounded-2xl border border-[var(--ad-border-hi)] bg-ad-surface-2 overflow-hidden">
                        {/* Tab header row */}
                        <div
                          className="flex items-center justify-between px-5 py-4 cursor-pointer hover:bg-[var(--ad-hover)] transition-colors"
                          onClick={() => setViewTabId(isViewing ? null : tab.id)}
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-foreground font-semibold">Tab {tab.tab_number}</span>
                            {tab.note && (
                              <span className="text-ad-muted text-xs truncate max-w-[180px]">· {tab.note}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-4 shrink-0">
                            <span className="text-ad-muted text-xs">{elapsed} · {opener}</span>
                            <span className="text-ad-muted text-xs">{rounds} round{rounds !== 1 ? 's' : ''}</span>
                            <span className="text-foreground font-semibold text-sm">{fmt(total)}</span>
                            <svg
                              width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ad-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                              style={{ transform: isViewing ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}
                            >
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </div>
                        </div>

                        {/* Expanded detail */}
                        {isViewing && (
                          <div className="border-t border-[var(--ad-border)] px-5 pb-5 pt-4">
                            {/* Rounds */}
                            {(tab.orders || []).length === 0 ? (
                              <p className="text-ad-faint text-xs mb-4">No rounds yet</p>
                            ) : (
                              <div className="flex flex-col gap-2 mb-4">
                                {(tab.orders || []).map((order, idx) => (
                                  <div key={order.id} className={`rounded-xl border border-[var(--ad-border)] bg-white/[0.02] px-4 py-3 ${order.status === 'cancelled' ? 'opacity-50' : ''}`}>
                                    <div className="flex items-center justify-between mb-2">
                                      <span className="text-ad-muted text-xs font-semibold">Round {idx + 1}</span>
                                      <span className="text-ad-muted text-xs">
                                        {fmtVenueTime(order.created_at, restaurant?.timezone)}
                                        {order.status === 'cancelled' ? ' · cancelled' : ''}
                                      </span>
                                    </div>
                                    <div className="flex flex-col gap-1">
                                      {(order.order_items || []).map((item, i) => (
                                        <div key={i} className="flex justify-between">
                                          <span className="text-foreground text-sm">{item.quantity}× {item.item_name}</span>
                                          <span className="text-ad-muted text-xs">{fmt(item.quantity * item.price)}</span>
                                        </div>
                                      ))}
                                    </div>
                                    {order.status !== 'cancelled' && (
                                      <div className="text-right text-sm font-semibold text-foreground mt-2">{fmt(order.total)}</div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Running total */}
                            <div className="flex items-center justify-between py-2 border-t border-[var(--ad-border)] mb-4">
                              <span className="text-ad-muted text-sm">Running total</span>
                              <span className="text-foreground font-bold">{fmt(total)}</span>
                            </div>

                            {/* Actions */}
                            {!isSettling && !isVoiding && (
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  onClick={() => { setSettleTabId(tab.id); setSettleError(null); setDialogVenueId(restaurant?.id ?? null); }}
                                  className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-ad-paid/15 hover:bg-ad-paid/25 text-ad-paid border border-ad-paid/25 transition-colors"
                                >
                                  Mark tab paid
                                </button>
                                {canManagePayments && (
                                  <button
                                    onClick={() => { setVoidTabId(tab.id); setVoidReason(''); setVoidError(null); setDialogVenueId(restaurant?.id ?? null); }}
                                    className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-ad-urgent/10 hover:bg-ad-urgent/20 text-ad-urgent border border-ad-urgent/20 transition-colors"
                                  >
                                    Cancel whole tab
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Settle flow */}
                            {isSettling && (
                              <div>
                                <p className="text-ad-muted text-xs mb-2 font-medium">How did they pay?</p>
                                {settleError && <p className="text-ad-urgent text-xs mb-2">{settleError}</p>}
                                <div className="grid grid-cols-3 gap-2 mb-2">
                                  {(['cash', 'transfer', 'pos'] as const).map(m => (
                                    <button
                                      key={m}
                                      disabled={settleSubmitting}
                                      onClick={() => settleTab(tab.id, m)}
                                      className="py-3 rounded-xl border border-[var(--ad-border-hi)] bg-white/[0.04] hover:bg-ad-paid/20 hover:border-ad-paid/40 text-foreground text-sm font-semibold transition-colors disabled:opacity-50"
                                    >
                                      {settleSubmitting ? '…' : PAYMENT_LABELS[m]}
                                    </button>
                                  ))}
                                </div>
                                <button
                                  onClick={() => { setSettleTabId(null); setSettleError(null); }}
                                  className="text-xs text-ad-faint hover:text-ad-muted transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}

                            {/* Void flow — manager/owner only */}
                            {isVoiding && canManagePayments && (
                              <div>
                                <p className="text-ad-muted text-xs mb-2 font-medium">Reason for voiding this tab:</p>
                                <textarea
                                  rows={2}
                                  className="w-full bg-white/[0.04] border border-[var(--ad-border-hi)] rounded-xl px-3 py-2.5 text-sm text-foreground placeholder:text-ad-faint outline-none focus:border-ad-urgent/40 resize-none mb-2"
                                  placeholder="e.g. Walk-out, system error, duplicate"
                                  value={voidReason}
                                  onChange={e => setVoidReason(e.target.value)}
                                  autoFocus
                                />
                                {voidError && <p className="text-ad-urgent text-xs mb-2">{voidError}</p>}
                                <div className="flex items-center gap-2">
                                  <button
                                    disabled={voidSubmitting || !voidReason.trim()}
                                    onClick={() => voidTab(tab.id, voidReason.trim())}
                                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-ad-urgent/15 hover:bg-ad-urgent/25 text-ad-urgent border border-ad-urgent/25 transition-colors disabled:opacity-50"
                                  >
                                    {voidSubmitting ? 'Voiding…' : 'Void tab'}
                                  </button>
                                  <button
                                    onClick={() => { setVoidTabId(null); setVoidError(null); }}
                                    className="text-xs text-ad-faint hover:text-ad-muted transition-colors px-2"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── Paid filter view ──────────────────────────────────────────── */}
          {viewMode === 'paid' && (
            <div className="mt-2">
              {paid.length === 0 ? (
                <p className="text-ad-faint text-sm text-center py-8">No paid orders today.</p>
              ) : (
                <>
                  <h2 className="text-ad-muted text-xs font-semibold mb-3">Paid today ({paid.length})</h2>
                  <div className="flex flex-col gap-2">
                    {paid.map(order => <OrderCard key={order.id} {...sharedCardProps(order)} compact />)}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── Unpaid filter view ────────────────────────────────────────── */}
          {viewMode === 'unpaid' && (
            <div className="mt-2">
              {unpaid.length === 0 ? (
                <p className="text-ad-faint text-sm text-center py-8">No unpaid orders today.</p>
              ) : (
                <>
                  <h2 className="text-ad-muted text-xs font-semibold mb-3">Unpaid today ({unpaid.length})</h2>
                  <div className="flex flex-col gap-2">
                    {unpaid.map(order => <OrderCard key={order.id} {...sharedCardProps(order)} compact />)}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Hide orders section when in tabs or filter mode */}
          {viewMode === 'orders' && (<>

          {/* ── Pending Cancellation Requests ──────────────────────────────── */}
          {(cancelReqs.length > 0 || resolvedMsgs.length > 0) && (
            <div className="mb-6 rounded-2xl border border-orange-500/30 bg-orange-500/[0.04] overflow-hidden">
              {cancelReqs.length > 0 && (
                <div className="flex items-center gap-3 px-5 py-3 border-b border-orange-500/20">
                  <span className="w-2 h-2 rounded-full bg-orange-400 animate-pulse shrink-0" />
                  <span className="text-orange-400 text-sm font-semibold">
                    {cancelReqs.length} cancellation {cancelReqs.length === 1 ? 'request' : 'requests'} waiting
                  </span>
                </div>
              )}
              {resolvedMsgs.map(msg => (
                <div key={msg.id} className="flex items-center gap-3 px-5 py-3 border-b border-[var(--ad-border)] last:border-b-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${msg.type === 'approved' ? 'bg-ad-urgent' : 'bg-ad-faint'}`} />
                  <span className="text-ad-muted text-sm font-medium">
                    {msg.type === 'approved'
                      ? `Order cancelled — ${msg.location}`
                      : `Request declined — ${msg.location}`}
                  </span>
                </div>
              ))}
              {cancelReqs.length > 0 && (
                <div className="flex flex-col divide-y divide-white/[0.04]">
                  {cancelReqs.map(req => (
                    <CancellationRequestCard
                      key={req.id}
                      req={req}
                      order={orderMap[req.order_id]}
                      staffMap={staffMap}
                      isDeciding={decidingId === req.id}
                      error={decisionError[req.id] || null}
                      onApprove={() => approveRequest(req)}
                      onDecline={() => declineRequest(req)}
                      tz={restaurant?.timezone}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Active Orders ─────────────────────────────────────────────── */}
          {active.length === 0 ? (
            <div className="bg-ad-surface-2 border border-[var(--ad-border)] rounded-2xl p-10 text-center mb-6">
              <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-ad-surface-2 flex items-center justify-center">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--ad-faint)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>
                  <rect x="9" y="3" width="6" height="4" rx="1"/>
                  <path d="M9 12h6M9 16h4"/>
                </svg>
              </div>
              <p className="text-foreground text-sm font-medium mb-1">All clear</p>
              <p className="text-ad-faint text-xs">New orders will appear here instantly when customers place them.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3 mb-8">
              {active.map(order => (
                <OrderCard
                  key={order.id}
                  {...sharedCardProps(order)}
                  onAdvance={() => advanceStatus(order)}
                  advancing={updating === order.id}
                />
              ))}
            </div>
          )}

          {/* ── Completed Today ───────────────────────────────────────────── */}
          {completed.length > 0 && (
            <div className="mt-2">
              <button
                className="flex items-center gap-2 w-full text-left mb-3 group"
                onClick={() => setCompletedOpen(o => !o)}
              >
                <h2 className="text-ad-muted text-xs font-semibold group-hover:text-ad-muted transition-colors">
                  Completed today ({completed.length})
                </h2>
                <span className="text-ad-faint text-[10px] group-hover:text-ad-muted transition-colors">{completedOpen ? '▲' : '▼'}</span>
              </button>
              {completedOpen && (
                <div className="flex flex-col gap-2">
                  {completed.map(order => (
                    <OrderCard
                      key={order.id}
                      {...sharedCardProps(order)}
                      compact
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Cancelled Today ───────────────────────────────────────────── */}
          {cancelled.length > 0 && (
            <div className="mt-5">
              <button
                className="flex items-center gap-2 w-full text-left mb-3 group"
                onClick={() => setCancelledOpen(o => !o)}
              >
                <h2 className="text-ad-muted text-xs font-semibold group-hover:text-ad-muted transition-colors">
                  Cancelled today ({cancelled.length})
                </h2>
                <span className="text-ad-faint text-[10px] group-hover:text-ad-muted transition-colors">{cancelledOpen ? '▲' : '▼'}</span>
              </button>
              {cancelledOpen && (
                <div className="flex flex-col gap-2">
                  {cancelled.map(order => (
                    <OrderCard
                      key={order.id}
                      {...sharedCardProps(order)}
                      compact
                      cancelReason={approvedCancelReasons[order.id]}
                      paidBeforeCancel={paidBeforeCancel[order.id]}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {orders.length === 0 && (
            <p className="text-ad-faint text-sm text-center py-8">No orders yet. When your waiter sends one from his phone, it appears here straight away.</p>
          )}
          </>)}
        </>
      )}
    </div>
  );
}

// ── Cancellation request card ────────────────────────────────────────────────

function CancellationRequestCard({
  req,
  order,
  staffMap,
  isDeciding,
  error,
  onApprove,
  onDecline,
  tz,
}: {
  req: CancellationRequest;
  order: Order | undefined;
  staffMap: Record<string, string>;
  isDeciding: boolean;
  error: string | null;
  onApprove: () => void;
  onDecline: () => void;
  tz?: string | null;
}) {
  const waiterName = req.requested_by ? (staffMap[req.requested_by] ?? 'Unknown') : '—';
  const totalStr   = order ? fmt(order.total) : '';
  const itemsStr   = order
    ? (order.order_items ?? []).map(i => `${i.item_name} ×${i.quantity}`).join(', ')
    : '';

  return (
    <div className="px-5 py-4">
      <div className="flex items-start justify-between gap-4 mb-2">
        <div>
          <p className="text-foreground text-sm font-semibold">
            {order ? orderLabel(order) : '—'} — cancellation requested
          </p>
          <p className="text-ad-muted text-xs mt-0.5">{venueTimeAgo(req.created_at, tz)} · by {waiterName}</p>
        </div>
        {totalStr && (
          <span className="text-ad-muted text-sm font-semibold shrink-0">{totalStr}</span>
        )}
      </div>
      {itemsStr && (
        <p className="text-ad-muted text-xs mb-2 truncate">{itemsStr}</p>
      )}
      <div className="flex items-center gap-2 rounded-lg bg-orange-500/[0.06] border border-orange-500/15 px-3 py-2 mb-3">
        <span className="text-orange-400 text-xs font-semibold shrink-0">Reason:</span>
        <span className="text-ad-muted-hi text-xs">{req.reason}</span>
      </div>
      {error && <p className="text-ad-urgent text-xs mb-2">{error}</p>}
      <div className="flex items-center gap-2">
        <button
          onClick={onApprove}
          disabled={isDeciding}
          className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-ad-urgent/15 hover:bg-ad-urgent/25 text-ad-urgent border border-ad-urgent/25 hover:border-ad-urgent/40 transition-colors disabled:opacity-50"
        >
          {isDeciding ? 'Processing…' : 'Approve cancellation'}
        </button>
        <button
          onClick={onDecline}
          disabled={isDeciding}
          className="px-4 py-2.5 rounded-xl text-sm font-medium border border-[var(--ad-border-hi)] text-ad-muted hover:text-ad-muted-hi hover:border-white/20 transition-colors disabled:opacity-50"
        >
          Decline
        </button>
      </div>
    </div>
  );
}

// ── Payment badge ────────────────────────────────────────────────────────────

function PaymentBadge({ order, staffMap, tz }: { order: Order; staffMap: Record<string, string>; tz?: string | null }) {
  if (order.status === 'cancelled') return null;

  if (order.is_paid) {
    const payerName  = order.paid_by ? (staffMap[order.paid_by] ?? 'Owner') : '—';
    const methodStr  = order.payment_method ? PAYMENT_LABELS[order.payment_method] : '';
    const timeStr    = order.paid_at ? fmtVenueTime(order.paid_at, tz) : '';
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="w-1.5 h-1.5 rounded-full bg-ad-paid shrink-0" />
        <span className="text-ad-paid text-xs font-semibold">
          PAID{methodStr ? ` · ${methodStr}` : ''}{timeStr ? ` · ${timeStr}` : ''} · by {payerName}
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
      <span className="text-amber-400 text-xs font-semibold">UNPAID</span>
    </div>
  );
}

// ── Order card ───────────────────────────────────────────────────────────────

type CardProps = {
  order: Order;
  staffMap: Record<string, string>;
  tz?: string | null;
  onAdvance?: () => void;
  advancing?: boolean;
  tick?: number;
  compact?: boolean;
  cancelReason?: string;
  paidBeforeCancel?: { method: string; reason: string };
  canManagePayments: boolean;
  isPayingThis: boolean;
  payingError: string | null;
  isConfirmingUnpaid: boolean;
  markUnpaidError: string | null;
  isCancelingThis: boolean;
  cancelStep: 'pick' | 'other';
  cancelOther: string;
  cancelSubmitting: boolean;
  cancelRpcError: string | null;
  onStartPayment: () => void;
  onCancelPayment: () => void;
  onRecordPayment: (method: string) => void;
  onStartMarkUnpaid: () => void;
  onCancelMarkUnpaid: () => void;
  onConfirmMarkUnpaid: () => void;
  onStartCancel: () => void;
  onCloseCancel: () => void;
  onCancelReasonPick: (r: string) => void;
  onCancelOtherChange: (v: string) => void;
  onCancelOtherSubmit: () => void;
  onCancelBackStep: () => void;
  onSetTest: (isTest: boolean) => void;
  markingTestThis: boolean;
};

function OrderCard({
  order,
  staffMap,
  onAdvance,
  advancing,
  tick: _tick,
  compact,
  cancelReason,
  paidBeforeCancel,
  canManagePayments,
  isPayingThis,
  payingError,
  isConfirmingUnpaid,
  markUnpaidError,
  isCancelingThis,
  cancelStep,
  cancelOther,
  cancelSubmitting,
  cancelRpcError,
  onStartPayment,
  onCancelPayment,
  onRecordPayment,
  onStartMarkUnpaid,
  onCancelMarkUnpaid,
  onConfirmMarkUnpaid,
  onStartCancel,
  onCloseCancel,
  onCancelReasonPick,
  onCancelOtherChange,
  onCancelOtherSubmit,
  onCancelBackStep,
  onSetTest,
  markingTestThis,
  tz,
}: CardProps) {
  const meta       = STATUS_META[order.status] ?? STATUS_META.pending;
  const next       = NEXT_STATUS[order.status];
  const waiter     = order.source === 'counter'
    ? 'Counter'
    : order.source === 'customer'
    ? 'Customer'
    : (() => { const id = order.ordered_by ?? order.handled_by; return id ? (staffMap[id] ?? 'Waiter') : '—'; })();
  const isCancelled = order.status === 'cancelled';
  const isActive   = order.status === 'pending' || order.status === 'preparing';

  const paymentRow = !isCancelled && (
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <PaymentBadge order={order} staffMap={staffMap} tz={tz} />
      <div className="flex items-center gap-2 shrink-0">
        {!order.is_paid && !isPayingThis && (
          <button
            onClick={onStartPayment}
            className="text-sm font-semibold bg-ad-paid/15 hover:bg-ad-paid/30 text-ad-paid border border-ad-paid/25 hover:border-ad-paid/50 px-4 py-2.5 rounded-xl transition-colors"
          >
            Mark paid
          </button>
        )}
        {order.is_paid && canManagePayments && !isConfirmingUnpaid && (
          <button
            onClick={onStartMarkUnpaid}
            className="text-xs text-ad-muted hover:text-ad-urgent border border-white/[0.14] hover:border-ad-urgent/40 px-3 py-2 rounded-lg transition-colors"
          >
            Mark unpaid
          </button>
        )}
        {order.is_paid && canManagePayments && isConfirmingUnpaid && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-ad-muted text-xs">Reverse payment?</span>
            <button
              onClick={onConfirmMarkUnpaid}
              className="text-xs font-semibold text-ad-urgent hover:bg-ad-urgent/10 px-3 py-1.5 rounded-lg border border-ad-urgent/30 transition-colors"
            >
              Yes, mark unpaid
            </button>
            <button
              onClick={onCancelMarkUnpaid}
              className="text-xs text-ad-muted hover:text-ad-muted px-2 py-1.5 rounded-lg transition-colors"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );

  // ── Compact card (served / cancelled) ──────────────────────────────────────
  if (compact) {
    return (
      <div className={`rounded-xl border ${meta.card} bg-transparent overflow-hidden`}>
        <div className="flex items-center gap-4 px-4 py-3">
          <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dot}`} />
          <span className="text-ad-muted text-sm font-medium w-16 shrink-0 flex items-center gap-1.5">
            {orderLabel(order)}
            {order.is_test && (
              <span className="inline-block text-[12px] font-semibold text-ad-muted bg-white/[0.06] border border-[var(--ad-border-hi)] px-1.5 py-0.5 rounded">
                Test
              </span>
            )}
          </span>
          <span className="text-ad-muted text-xs flex-1 truncate">
            {order.order_items?.map(i => `${i.item_name} ×${i.quantity}`).join(', ') || '—'}
          </span>
          <span className="text-ad-muted text-xs shrink-0">{venueTimeAgo(order.created_at, tz)} · {waiter}</span>
          <span className="text-ad-muted text-sm font-semibold shrink-0">{fmt(order.total)}</span>
        </div>
        {isCancelled && (cancelReason || paidBeforeCancel) && (
          <div className="px-4 pb-2.5 border-t border-[var(--ad-border)] pt-2 space-y-1">
            {cancelReason && (
              <p className="text-ad-muted text-xs">Reason: {cancelReason}</p>
            )}
            {paidBeforeCancel && (
              <p className="text-ad-paid text-xs">
                Collected before cancellation · {PAYMENT_LABELS[paidBeforeCancel.method] ?? paidBeforeCancel.method} · {fmt(order.total)}{paidBeforeCancel.reason ? ` · ${paidBeforeCancel.reason}` : ''}
              </p>
            )}
          </div>
        )}
        {!isCancelled && (
          <div className="px-4 pb-3 border-t border-[var(--ad-border)] pt-2.5 space-y-2">
            {paymentRow}
            {isPayingThis && (
              <PaymentMethodPicker
                onSelect={onRecordPayment}
                onCancel={onCancelPayment}
                error={payingError}
              />
            )}
            {markUnpaidError && (
              <p className="text-ad-urgent text-xs">{markUnpaidError}</p>
            )}
            {canManagePayments && (
              <div className="flex justify-end">
                <button
                  disabled={markingTestThis}
                  onClick={() => onSetTest(!order.is_test)}
                  className="text-xs text-ad-muted hover:text-ad-muted transition-colors disabled:opacity-50"
                >
                  {markingTestThis ? '…' : order.is_test ? 'Unmark test' : 'Mark as test'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ── Full card (active: pending / preparing) ───────────────────────────────
  return (
    <div className={`rounded-2xl border p-5 ${meta.card}`}>
      {/* Top row */}
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3">
          {(order.tab_id || order.table_number != null || SHOW_TABLES) && (
            <div className="w-10 h-10 rounded-xl bg-white/[0.06] flex items-center justify-center shrink-0">
              <span className="text-foreground text-sm font-bold">{order.tab_number ?? order.table_number ?? '—'}</span>
            </div>
          )}
          <div>
            <p className="text-foreground text-sm font-semibold flex items-center gap-2">
              {orderLabel(order)}
              {order.is_test && (
                <span className="inline-block text-[12px] font-semibold text-ad-muted bg-white/[0.06] border border-[var(--ad-border-hi)] px-1.5 py-0.5 rounded">
                  Test
                </span>
              )}
            </p>
            <p className="text-ad-muted text-xs mt-0.5">{venueTimeAgo(order.created_at, tz)} · {waiter}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
          <span className="text-xs font-medium text-ad-muted">{meta.label}</span>
        </div>
      </div>

      {/* Items */}
      <div className="flex flex-col gap-1.5 mb-4">
        {(order.order_items ?? []).map((item, i) => (
          <div key={i} className="flex items-center justify-between">
            <span className="text-foreground text-sm">
              <span className="text-ad-muted font-mono mr-2">{item.quantity}×</span>
              {item.item_name}
            </span>
            <span className="text-ad-muted text-xs">{fmt(item.quantity * item.price)}</span>
          </div>
        ))}
      </div>

      {/* Footer: total + status advance */}
      <div className="flex items-center justify-between pt-3 border-t border-[var(--ad-border)]">
        <span className="text-foreground font-semibold text-sm">{fmt(order.total)}</span>
        {next && onAdvance && (
          <button
            onClick={onAdvance}
            disabled={!!advancing}
            className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors"
          >
            {advancing ? 'Updating…' : NEXT_LABEL[order.status]}
          </button>
        )}
      </div>

      {/* Payment section */}
      {!isCancelled && (
        <div className="mt-3 pt-3 border-t border-[var(--ad-border)] space-y-3">
          {paymentRow}
          {isPayingThis && (
            <PaymentMethodPicker
              onSelect={onRecordPayment}
              onCancel={onCancelPayment}
              error={payingError}
            />
          )}
          {markUnpaidError && (
            <p className="text-ad-urgent text-xs">{markUnpaidError}</p>
          )}
        </div>
      )}

      {/* Mark as test — manager/owner only */}
      {canManagePayments && !isCancelled && (
        <div className="mt-2 flex justify-end">
          <button
            disabled={markingTestThis}
            onClick={() => onSetTest(!order.is_test)}
            className="text-xs text-ad-muted hover:text-ad-muted transition-colors disabled:opacity-50"
          >
            {markingTestThis ? '…' : order.is_test ? 'Unmark test' : 'Mark as test'}
          </button>
        </div>
      )}

      {/* Cancel order section — manager/owner only, active orders only */}
      {canManagePayments && isActive && (
        <div className="mt-3 pt-3 border-t border-[var(--ad-border)]">
          {isCancelingThis ? (
            <CancelOrderPicker
              step={cancelStep}
              otherText={cancelOther}
              submitting={cancelSubmitting}
              error={cancelRpcError}
              onPickReason={onCancelReasonPick}
              onOtherChange={onCancelOtherChange}
              onSubmitOther={onCancelOtherSubmit}
              onBack={onCancelBackStep}
              onClose={onCloseCancel}
            />
          ) : (
            <button
              onClick={onStartCancel}
              className="text-xs text-ad-faint hover:text-ad-urgent transition-colors"
            >
              Cancel order
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── Cancel order picker (manager/owner direct cancel) ───────────────────────

function CancelOrderPicker({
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
  onPickReason: (r: string) => void;
  onOtherChange: (v: string) => void;
  onSubmitOther: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  return (
    <div>
      <p className="text-ad-muted text-xs mb-2 font-medium">
        {step === 'pick' ? 'Reason for cancellation:' : 'Describe the reason:'}
      </p>
      {step === 'pick' ? (
        <div className="flex flex-col gap-1.5">
          {CANCEL_REASONS.map(r => (
            <button
              key={r}
              disabled={submitting}
              onClick={() => onPickReason(r === 'Other' ? '__other__' : r)}
              className="text-left text-sm text-ad-muted-hi hover:text-foreground bg-[var(--ad-hover)] hover:bg-ad-urgent/[0.08] border border-[var(--ad-border)] hover:border-ad-urgent/20 rounded-xl px-4 py-3 transition-colors disabled:opacity-50"
            >
              {r}
            </button>
          ))}
          {error && <p className="text-ad-urgent text-xs mt-1">{error}</p>}
          <button
            onClick={onClose}
            className="text-xs text-ad-faint hover:text-ad-muted mt-1 transition-colors"
          >
            Never mind
          </button>
        </div>
      ) : (
        <div>
          <textarea
            rows={2}
            className="w-full bg-white/[0.04] border border-[var(--ad-border-hi)] rounded-xl px-3 py-2.5 text-sm text-foreground placeholder:text-ad-faint outline-none focus:border-ad-urgent/40 resize-none mb-2"
            placeholder="e.g. Customer left before order was ready"
            value={otherText}
            onChange={e => onOtherChange(e.target.value)}
            autoFocus
          />
          {error && <p className="text-ad-urgent text-xs mb-2">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              disabled={submitting || !otherText.trim()}
              onClick={onSubmitOther}
              className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-ad-urgent/15 hover:bg-ad-urgent/25 text-ad-urgent border border-ad-urgent/25 transition-colors disabled:opacity-50"
            >
              {submitting ? 'Cancelling…' : 'Cancel order'}
            </button>
            <button
              onClick={onBack}
              className="text-xs text-ad-faint hover:text-ad-muted transition-colors px-2"
            >
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Payment method picker ────────────────────────────────────────────────────

function PaymentMethodPicker({
  onSelect,
  onCancel,
  error,
}: {
  onSelect: (method: string) => void;
  onCancel: () => void;
  error: string | null;
}) {
  const [saving, setSaving] = useState(false);

  async function pick(method: string) {
    setSaving(true);
    await onSelect(method);
    setSaving(false);
  }

  return (
    <div>
      <p className="text-ad-muted text-xs mb-2 font-medium">How did they pay?</p>
      <div className="grid grid-cols-3 gap-2">
        {(['cash', 'transfer', 'pos'] as const).map(m => (
          <button
            key={m}
            disabled={saving}
            onClick={() => pick(m)}
            className="py-3 rounded-xl border border-[var(--ad-border-hi)] bg-white/[0.04] hover:bg-ad-paid/20 hover:border-ad-paid/40 text-foreground text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {PAYMENT_LABELS[m]}
          </button>
        ))}
      </div>
      {error && <p className="text-ad-urgent text-xs mt-2">{error}</p>}
      <button
        onClick={onCancel}
        className="mt-2 text-xs text-ad-faint hover:text-ad-muted transition-colors"
      >
        Cancel
      </button>
    </div>
  );
}
