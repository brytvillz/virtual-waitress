'use client';

import { createClient } from '@supabase/supabase-js';
import { useState, useEffect, useRef, useCallback } from 'react';

const SUPABASE_URL      = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storageKey: 'vw_bar_auth' },
});

// ── Types ──────────────────────────────────────────────────────────────────────
interface BarItem {
  id: string;
  order_id: string;
  item_name: string;
  quantity: number;
  item_status: string;
  station: string | null;
}

interface BarOrder {
  id: string;
  table_number: number | null;
  source: string;
  status: string;
  created_at: string;
  ordered_by: string | null;
  handled_by?: string | null;
  items: BarItem[];
}

interface ReadyOrder {
  id: string;
  table_number: number | null;
  source: string;
  created_at: string;
  handled_by: string | null;
  ordered_by: string | null;
  items: BarItem[];
}

interface MenuItem {
  id: string;
  name: string;
  price: number;
  station: string | null;
  available: boolean | null;
  category_id: string | null;
}

interface MenuCategory {
  id: string;
  name: string;
  emoji: string | null;
}

interface WaiterStub {
  id: string;
  name: string;
}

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
  ord_id: string;
  collected_at: string | null;
  tab_number: number | null;
  drink_name: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

// ── Audio ─────────────────────────────────────────────────────────────────────
let sharedAudioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      const W = window as typeof window & { webkitAudioContext?: typeof AudioContext };
      sharedAudioCtx = new (window.AudioContext ?? W.webkitAudioContext!)();
    }
    return sharedAudioCtx;
  } catch (e) { console.warn('[audio] context init failed', e); return null; }
}

// Three ascending pulses at 880→1047→1319 Hz, square wave, gain 0.35.
// Square wave is rich in odd harmonics and cuts through the low-frequency mix of
// a noisy bar. Gain 0.35 (not 0.5) — a square wave carries far more perceptual
// energy than a sine at the same amplitude, so 0.35 is loud without buzzing.
// 0.84 s total is long enough to be heard across a room.
function playChime(alertSoundEnabled: boolean) {
  if (!alertSoundEnabled) return;
  const ctx = getAudioCtx();
  if (!ctx || ctx.state === 'suspended') return;
  try {
    [880, 1047, 1319].forEach((freq, i) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.28;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.35, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.start(t);
      osc.stop(t + 0.22);
    });
  } catch (e) { console.warn('[audio] playChime failed', e); }
}

// ── Utils ─────────────────────────────────────────────────────────────────────
function elapsed(iso: string, now: number): string {
  const secs = Math.floor((now - new Date(iso).getTime()) / 1000);
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function orderPersonLabel(
  order: { source: string; ordered_by: string | null; handled_by?: string | null },
  names: Record<string, string>
): string {
  if (order.source === 'counter') return 'Counter';
  if (order.source === 'customer') return 'Customer';
  const id = order.ordered_by ?? order.handled_by ?? null;
  return id ? (names[id] ?? 'Waiter') : 'Waiter';
}

function urgency(iso: string, now: number): 'normal' | 'warn' | 'urgent' {
  const m = (now - new Date(iso).getTime()) / 60000;
  if (m > 8) return 'urgent';
  if (m > 4) return 'warn';
  return 'normal';
}

function todayDate(): string {
  return new Date().toLocaleDateString('sv-SE');
}

function fmtNaira(n: number): string {
  return '₦' + n.toLocaleString('en-NG');
}

function collectErrorMsg(msg: string): string {
  if (msg.includes('already_collected')) return 'Could not record collection: Already recorded — this order was collected earlier.';
  if (msg.includes('order_not_ready'))   return 'Could not record collection: Not ready yet — mark the order ready first.';
  if (msg.includes('no_waiter_identified')) return 'Could not record collection: Pick a waiter — no waiter is on this order.';
  if (msg.includes('order_not_found'))   return 'Could not record collection: Order not found.';
  if (msg.includes('wrong_venue'))       return 'Could not record collection: Wrong venue for this device.';
  return 'Could not record collection: ' + msg;
}

// ── Styles ───────────────────────────────────────────────────────────────────
const S = {
  page:           { background: 'var(--w-bg)', minHeight: '100dvh', display: 'flex', flexDirection: 'column' as const, fontFamily: 'var(--w-font)' },
  connBanner:     { background: 'var(--w-urgent)', padding: '10px 16px', textAlign: 'center' as const, fontSize: 15, fontWeight: 700, color: '#fff', letterSpacing: '0.04em', flexShrink: 0 },
  header:         { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--w-border)', background: 'var(--w-bar)', flexShrink: 0 },
  headerLeft:     { display: 'flex', alignItems: 'center', gap: 10 },
  connDot:        { width: 10, height: 10, borderRadius: '50%', flexShrink: 0 },
  headerLabel:    { color: 'var(--w-muted)', fontSize: 13, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase' as const },
  headerRight:    { display: 'flex', alignItems: 'center', gap: 8 },
  audioBtn:       { padding: '6px 14px', background: 'var(--w-surface-2)', border: '1px solid var(--w-border-hi)', borderRadius: 8, color: 'var(--w-muted)', fontSize: 12, cursor: 'pointer' },
  counterBtn:     { padding: '6px 14px', background: 'var(--w-surface-2)', border: '1px solid var(--w-accent)', borderRadius: 8, color: 'var(--w-accent)', fontSize: 12, fontWeight: 600, cursor: 'pointer', touchAction: 'manipulation' as const },
  ledgerBtn:      { padding: '6px 14px', background: 'var(--w-surface-2)', border: '1px solid var(--w-bar-accent-border)', borderRadius: 8, color: 'var(--w-bar-accent)', fontSize: 12, fontWeight: 600, cursor: 'pointer', touchAction: 'manipulation' as const },
  themeBtn:       { padding: '6px 10px', background: 'var(--w-surface-2)', border: '1px solid var(--w-border-hi)', borderRadius: 8, color: 'var(--w-muted)', fontSize: 14, cursor: 'pointer', lineHeight: 1 },
  board:          { flex: 1, overflowY: 'auto' as const, padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16, alignContent: 'start' },
  empty:          { gridColumn: '1 / -1', textAlign: 'center' as const, color: 'var(--w-faint)', fontSize: 20, fontWeight: 600, padding: '80px 0' },
  card:           { background: 'var(--w-surface)', border: '1px solid var(--w-border)', borderRadius: 16, padding: '20px 20px 16px', display: 'flex', flexDirection: 'column' as const, gap: 14 },
  cardTop:        { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' },
  tableLabel:     { fontSize: 32, fontWeight: 800, lineHeight: 1, color: 'var(--w-text)', letterSpacing: '-0.02em' },
  sourceLabel:    { fontSize: 12, color: 'var(--w-muted)', marginTop: 4, fontWeight: 500 },
  timeLabel:      { fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums' },
  divider:        { borderColor: 'var(--w-border)', borderStyle: 'solid', borderTopWidth: 1 },
  itemRow:        { display: 'flex', alignItems: 'baseline', gap: 8, color: 'var(--w-fg)', fontSize: 16, lineHeight: 1.4 },
  qty:            { color: 'var(--w-text)', fontWeight: 700, minWidth: 24, fontSize: 18 },
  readyBtn:       { width: '100%', padding: '16px 0', borderRadius: 12, border: 'none', fontSize: 18, fontWeight: 800, letterSpacing: '0.04em', cursor: 'pointer', transition: 'opacity 0.1s' },
  collectBtn:     { width: '100%', padding: '14px 0', borderRadius: 12, border: 'none', fontSize: 16, fontWeight: 800, letterSpacing: '0.03em', cursor: 'pointer', background: 'var(--w-bar-accent)', color: 'var(--w-on-bar-accent)', touchAction: 'manipulation' as const },
  // section header
  sectionHd:      { gridColumn: '1 / -1' as const, color: 'var(--w-muted)', fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' as const, padding: '4px 0 2px' },
  // pairing
  pairPage:       { background: 'var(--w-bg)', minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--w-font)', padding: 24 },
  pairBox:        { width: '100%', maxWidth: 360, display: 'flex', flexDirection: 'column' as const, gap: 24 },
  pairTitle:      { color: 'var(--w-text)', fontSize: 24, fontWeight: 800, textAlign: 'center' as const, letterSpacing: '-0.01em', margin: 0 },
  pairSub:        { color: 'var(--w-muted)', fontSize: 14, textAlign: 'center' as const, marginTop: 8 },
  pairInput:      { background: 'var(--w-surface-2)', border: '1px solid var(--w-border-hi)', borderRadius: 12, padding: '18px 20px', color: 'var(--w-text)', fontSize: 28, fontWeight: 700, textAlign: 'center' as const, letterSpacing: '0.2em', outline: 'none', width: '100%', boxSizing: 'border-box' as const, textTransform: 'uppercase' as const },
  pairBtn:        { width: '100%', padding: '16px 0', background: 'var(--w-accent)', border: 'none', borderRadius: 12, color: 'var(--w-on-green)', fontSize: 16, fontWeight: 700, cursor: 'pointer', boxSizing: 'border-box' as const },
  pairErr:        { background: 'var(--w-urgent-bg)', border: '1px solid var(--w-urgent-border)', borderRadius: 10, padding: '12px 16px', color: 'var(--w-urgent)', fontSize: 14, textAlign: 'center' as const },
  // counter entry panel
  counterOverlay:     { position: 'fixed' as const, inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 100, display: 'flex', flexDirection: 'column' as const, justifyContent: 'flex-end' },
  counterPanel:       { background: 'var(--w-surface)', borderRadius: '20px 20px 0 0', maxHeight: '85dvh', display: 'flex', flexDirection: 'column' as const, overflow: 'hidden' },
  counterHeader:      { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px 12px', borderBottom: '1px solid var(--w-border)', flexShrink: 0 },
  counterScrollArea:  { flex: 1, overflowY: 'auto' as const, padding: '0 16px' },
  counterCatHd:       { color: 'var(--w-muted)', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' as const, padding: '14px 0 6px' },
  counterItemRow:     { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--w-border)' },
  counterItemName:    { color: 'var(--w-text)', fontSize: 15, fontWeight: 500 },
  counterItemPrice:   { color: 'var(--w-muted)', fontSize: 13, marginTop: 2 },
  counterQtyRow:      { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 },
  counterQtyBtn:      { width: 44, height: 44, borderRadius: 12, border: 'none', fontSize: 22, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'manipulation' as const },
  counterQtyNum:      { color: 'var(--w-text)', fontSize: 17, fontWeight: 700, minWidth: 22, textAlign: 'center' as const },
  counterFooter:      { padding: '16px 20px 20px', borderTop: '1px solid var(--w-border)', flexShrink: 0, display: 'flex', flexDirection: 'column' as const, gap: 10 },
  counterTableInput:  { background: 'var(--w-surface-2)', border: '1px solid var(--w-border-hi)', borderRadius: 10, padding: '12px 16px', color: 'var(--w-text)', fontSize: 16, outline: 'none', width: '100%', boxSizing: 'border-box' as const },
  counterSaveBtn:     { width: '100%', padding: '16px 0', background: 'var(--w-accent)', border: 'none', borderRadius: 12, color: 'var(--w-on-green)', fontSize: 16, fontWeight: 700, cursor: 'pointer', touchAction: 'manipulation' as const },
  counterCancelBtn:   { width: '100%', padding: '12px 0', background: 'transparent', border: '1px solid var(--w-border-hi)', borderRadius: 12, color: 'var(--w-muted)', fontSize: 15, cursor: 'pointer' },
  // undo strip
  undoStrip:          { position: 'fixed' as const, bottom: 0, left: 0, right: 0, background: 'var(--w-surface-2)', borderTop: '1px solid var(--w-border)', padding: '14px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', zIndex: 90 },
  undoText:           { color: 'var(--w-text)', fontSize: 15, fontWeight: 600 },
  undoCountdown:      { color: 'var(--w-muted)', fontSize: 13, fontVariantNumeric: 'tabular-nums' as const },
  undoBtn:            { padding: '8px 18px', background: 'transparent', border: '1px solid var(--w-accent)', borderRadius: 8, color: 'var(--w-accent)', fontSize: 14, fontWeight: 700, cursor: 'pointer', touchAction: 'manipulation' as const },
  // recently ready — always visible, amber to flag what's sitting on the counter
  recentHd:           { gridColumn: '1 / -1' as const, padding: '10px 16px 8px', background: 'var(--w-amber-dim)', borderRadius: '10px 10px 0 0', border: '1px solid rgba(245,158,11,0.18)', borderBottom: 'none' },
  recentHdLabel:      { color: 'var(--w-amber)', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' as const },
  recentList:         { gridColumn: '1 / -1' as const, display: 'flex', flexDirection: 'column' as const, gap: 2, marginBottom: 12 },
  recentItem:         { background: 'var(--w-surface)', border: '1px solid rgba(245,158,11,0.12)', borderTop: 'none', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12 },
  recentItemLabel:    { color: 'var(--w-amber)', fontSize: 15, fontWeight: 700, minWidth: 80 },
  recentItemItems:    { color: 'var(--w-muted)', fontSize: 14, flex: 1, overflow: 'hidden', whiteSpace: 'nowrap' as const, textOverflow: 'ellipsis' },
  recentItemTime:     { color: 'var(--w-faint)', fontSize: 13, fontVariantNumeric: 'tabular-nums' as const, flexShrink: 0 },
  // waiter picker
  pickerOverlay:      { position: 'fixed' as const, inset: 0, background: 'rgba(0,0,0,0.80)', zIndex: 200, display: 'flex', flexDirection: 'column' as const, alignItems: 'center', justifyContent: 'center', padding: 24 },
  pickerBox:          { background: 'var(--w-surface)', border: '1px solid var(--w-border)', borderRadius: 20, width: '100%', maxWidth: 380, maxHeight: '70dvh', display: 'flex', flexDirection: 'column' as const, overflow: 'hidden' },
  pickerTitle:        { color: 'var(--w-text)', fontSize: 18, fontWeight: 700, padding: '20px 20px 12px', borderBottom: '1px solid var(--w-border)' },
  pickerSub:          { color: 'var(--w-muted)', fontSize: 13, fontWeight: 400 },
  pickerList:         { flex: 1, overflowY: 'auto' as const },
  pickerRow:          { display: 'flex', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--w-border)', cursor: 'pointer', fontSize: 20, fontWeight: 700, color: 'var(--w-text)', touchAction: 'manipulation' as const },
  pickerCancel:       { padding: '16px 20px', textAlign: 'center' as const, color: 'var(--w-muted)', fontSize: 15, cursor: 'pointer', borderTop: '1px solid var(--w-border)' },
  pickerErr:          { color: 'var(--w-urgent)', fontSize: 13, padding: '10px 20px', background: 'var(--w-urgent-bg)' },
  // ledger overlay
  ledgerOverlay:      { position: 'fixed' as const, inset: 0, background: 'var(--w-bg)', zIndex: 300, display: 'flex', flexDirection: 'column' as const, fontFamily: 'var(--w-font)' },
  ledgerHeader:       { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 20px 16px', borderBottom: '1px solid var(--w-border)', flexShrink: 0 },
  ledgerTitle:        { color: 'var(--w-text)', fontSize: 22, fontWeight: 800, letterSpacing: '-0.01em' },
  ledgerClose:        { padding: '8px 18px', background: 'var(--w-surface-2)', border: '1px solid var(--w-border-hi)', borderRadius: 10, color: 'var(--w-muted)', fontSize: 14, cursor: 'pointer' },
  ledgerScroll:       { flex: 1, overflowY: 'auto' as const, padding: '0 20px 32px' },
  ledgerDateRow:      { display: 'flex', alignItems: 'center', gap: 12, padding: '16px 0 20px' },
  ledgerDateLabel:    { color: 'var(--w-muted)', fontSize: 14, fontWeight: 600 },
  ledgerDateInput:    { background: 'var(--w-surface-2)', border: '1px solid var(--w-border-hi)', borderRadius: 8, padding: '8px 12px', color: 'var(--w-text)', fontSize: 15, outline: 'none' },
  ledgerRow:          { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 0', borderBottom: '1px solid var(--w-border)', cursor: 'pointer', gap: 12 },
  ledgerRowName:      { color: 'var(--w-text)', fontSize: 20, fontWeight: 800 },
  ledgerRowMeta:      { color: 'var(--w-muted)', fontSize: 14, marginTop: 3 },
  ledgerRowAmount:    { color: 'var(--w-accent)', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const, flexShrink: 0 },
  ledgerDetailBlock:  { background: 'var(--w-bar)', borderRadius: 12, margin: '0 0 12px', overflow: 'hidden' },
  ledgerDetailRow:    { display: 'flex', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--w-border)', gap: 12 },
  ledgerDetailTab:    { color: 'var(--w-muted)', fontSize: 13, fontWeight: 700, minWidth: 60 },
  ledgerDetailName:   { color: 'var(--w-fg)', fontSize: 15, flex: 1 },
  ledgerDetailQty:    { color: 'var(--w-text)', fontSize: 15, fontWeight: 700, minWidth: 28, textAlign: 'center' as const },
  ledgerDetailPrice:  { color: 'var(--w-muted)', fontSize: 13, minWidth: 80, textAlign: 'right' as const },
  ledgerDetailTotal:  { color: 'var(--w-text)', fontSize: 15, fontWeight: 700, minWidth: 90, textAlign: 'right' as const },
  ledgerEmpty:        { color: 'var(--w-faint)', fontSize: 18, fontWeight: 600, textAlign: 'center' as const, padding: '60px 0' },
  ledgerTotal:        { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 0 8px', borderTop: '1px solid var(--w-border-hi)', marginTop: 8 },
  ledgerTotalLabel:   { color: 'var(--w-muted)', fontSize: 15, fontWeight: 600 },
  ledgerTotalAmount:  { color: 'var(--w-text)', fontSize: 24, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const },
  // top controls strip
  controlsStrip:      { display: 'flex', gap: 10, padding: '12px 16px', background: 'var(--w-bar)', borderBottom: '1px solid var(--w-border)', flexShrink: 0 },
  controlBtn:         { flex: 1, background: 'var(--w-surface)', border: '1px solid var(--w-border-hi)', borderRadius: 14, padding: '12px 16px', cursor: 'pointer', touchAction: 'manipulation' as const, WebkitTapHighlightColor: 'transparent', textAlign: 'left' as const },
  controlLabel:       { fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' as const, color: 'var(--w-muted)', marginBottom: 3 },
  controlAmount:      { fontSize: 20, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const, color: 'var(--w-text)', lineHeight: 1.1 },
  controlMeta:        { fontSize: 11, color: 'var(--w-faint)', marginTop: 2 },
};

// ── Component ─────────────────────────────────────────────────────────────────
export default function BarApp() {
  const [phase, setPhase]               = useState<'checking' | 'pair' | 'live'>('checking');
  const [revokedOut, setRevokedOut]     = useState(false);
  const [pairCode, setPairCode]         = useState('');
  const [pairError, setPairError]       = useState('');
  const [pairLoading, setPairLoading]   = useState(false);
  const [connected, setConnected]       = useState(false);
  const [orders, setOrders]             = useState<BarOrder[]>([]);
  const [readyOrders, setReadyOrders]   = useState<ReadyOrder[]>([]);
  const [now, setNow]                   = useState(Date.now());
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [pendingChime, setPendingChime] = useState(false);
  const [readying, setReadying]         = useState<Record<string, boolean>>({});
  const [collecting, setCollecting]     = useState<Record<string, boolean>>({});
  const [collectError, setCollectError] = useState<Record<string, string>>({});
  // waiter picker
  const [collectPickTarget, setCollectPickTarget] = useState<string | null>(null);
  const [waiters, setWaiters]           = useState<WaiterStub[]>([]);
  const [waitersLoading, setWaitersLoading] = useState(false);
  // counter entry
  const [deviceId, setDeviceId]         = useState<string | null>(null);
  const [restaurantId, setRestaurantId] = useState<string | null>(null);
  const [restaurantName, setRestaurantName] = useState('');
  const [deviceName,     setDeviceName]     = useState('');
  const [stationType,    setStationType]    = useState('');
  const [menuItems, setMenuItems]       = useState<MenuItem[]>([]);
  const [menuCats, setMenuCats]         = useState<MenuCategory[]>([]);
  const [counterOpen, setCounterOpen]   = useState(false);
  const [cart, setCart]                 = useState<Record<string, { qty: number; price: number; name: string }>>({});
  const [counterTable, setCounterTable] = useState('');
  const [counterSaving, setCounterSaving] = useState(false);
  const [counterError, setCounterError] = useState<string | null>(null);
  const [undoEntry, setUndoEntry]       = useState<{ id: string; label: string; items: BarItem[]; deadline: number } | null>(null);
  const [undoError, setUndoError]       = useState<string | null>(null);
  const [recentReady, setRecentReady]   = useState<{ id: string; label: string; items: BarItem[]; readiedAt: number }[]>([]);
  const [readyError, setReadyError] = useState<Record<string, string>>({});
  // ledger
  const [ledgerOpen, setLedgerOpen]         = useState(false);
  const [ledgerDay, setLedgerDay]           = useState(todayDate);
  const [counterSales, setCounterSales]     = useState<CounterSales | null>(null);
  const [ledgerRows, setLedgerRows]         = useState<LedgerRow[]>([]);
  const [ledgerLoading, setLedgerLoading]   = useState(false);
  const [expandedWaiter, setExpandedWaiter] = useState<string | null>(null);
  const [expandedDetail, setExpandedDetail] = useState<DetailRow[]>([]);
  const [expandedLoading, setExpandedLoading] = useState(false);
  const [counterExpanded, setCounterExpanded]           = useState(false);
  const [counterDetail, setCounterDetail]               = useState<DetailRow[]>([]);
  const [counterDetailLoading, setCounterDetailLoading] = useState(false);
  const [staffNames, setStaffNames]                     = useState<Record<string, string>>({});

  const rtRef              = useRef<ReturnType<typeof db.channel> | null>(null);
  const prevCountRef       = useRef(0);
  const audioUnlockedRef   = useRef(false);
  const alertSoundEnabledRef = useRef(true);
  const cleanupRef       = useRef<(() => void) | null>(null);
  const counterSavingRef = useRef(false);
  const undoTimerRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bizDayRef        = useRef<string>('');
  const restaurantIdRef  = useRef<string>('');
  const tzRef            = useRef<string>('');

  // Clock tick for elapsed times
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);

  // Check existing session on mount
  useEffect(() => {
    (async () => {
      const { data: { session } } = await db.auth.getSession();
      if (!session) { setPhase('pair'); return; }
      const { data: device } = await db
        .from('devices')
        .select('id, name, restaurant_id, revoked_at, station_type, restaurants(name, timezone, alert_sound)')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();
      if (!device || device.revoked_at) {
        await db.auth.signOut();
        setPhase('pair');
        return;
      }
      setDeviceId(device.id);
      setRestaurantId(device.restaurant_id);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r0 = device.restaurants as any;
      setRestaurantName(r0?.name ?? '');
      setDeviceName(device.name ?? '');
      setStationType(device.station_type ?? '');
      restaurantIdRef.current = device.restaurant_id;
      tzRef.current = r0?.timezone ?? '';
      alertSoundEnabledRef.current = r0?.alert_sound !== false;
      await loadBusinessDay(device.restaurant_id);
      setPhase('live');
    })();
  }, []);

  // Start realtime + polling when phase becomes 'live'
  useEffect(() => {
    if (phase !== 'live') return;
    const cleanup = startLive();
    cleanupRef.current = cleanup;
    return cleanup;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Load staff names for card labels
  useEffect(() => {
    if (phase !== 'live' || !restaurantId) return;
    (async () => {
      const { data } = await db.from('staff_public').select('id, name');
      const map: Record<string, string> = {};
      for (const s of data ?? []) map[s.id] = s.name;
      setStaffNames(map);
    })();
  }, [phase, restaurantId]);

  // Theme detection
  useEffect(() => {
    try {
      const saved = localStorage.getItem('vw_theme_pref');
      if (saved) document.documentElement.setAttribute('data-theme', saved);
    } catch { /* storage unavailable */ }
  }, []);

  const loadOrders = useCallback(async () => {
    const [{ data: rawOrders }, { data: rawItems }] = await Promise.all([
      db.from('orders')
        .select('id, table_number, source, status, created_at, ordered_by, handled_by')
        .eq('status', 'pending')
        .eq('business_day', bizDayRef.current)
        .order('created_at', { ascending: false }),
      db.from('order_items_for_device')
        .select('id, order_id, item_name, quantity, item_status, station'),
    ]);

    const itemsByOrder: Record<string, BarItem[]> = {};
    for (const item of rawItems ?? []) {
      if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
      itemsByOrder[item.order_id].push(item);
    }

    const enriched: BarOrder[] = (rawOrders ?? [])
      .map(o => ({
        ...o,
        items: (itemsByOrder[o.id] ?? []).filter(i => i.item_status !== 'void'),
      }))
      .filter(o => o.items.length > 0);

    const prevCount = prevCountRef.current;
    prevCountRef.current = enriched.length;

    if (enriched.length > prevCount) {
      if (audioUnlockedRef.current) {
        playChime(alertSoundEnabledRef.current);
      } else {
        setPendingChime(true);
      }
    }

    if (enriched.length === 0) {
      const { data: active } = await db.rpc('is_active_device');
      if (active === false) {
        setConnected(false);
        setRevokedOut(true);
        await db.auth.signOut();
        setPhase('pair');
        return;
      }
    }

    setOrders(enriched);
  }, []);

  const loadReadyOrders = useCallback(async () => {
    const [{ data: rawOrders }, { data: rawItems }] = await Promise.all([
      db.from('orders')
        .select('id, table_number, source, created_at, handled_by, ordered_by')
        // collected_at IS NULL is the authority; status IN ('ready','served') keeps orders
        // visible after the waiter marks served before the barman records collection.
        // business_day scopes this to tonight; without it uncollected ghosts stay forever.
        .in('status', ['ready', 'served'])
        .neq('source', 'counter')
        .is('collected_at', null)
        .eq('business_day', bizDayRef.current)
        .order('created_at', { ascending: false }),
      db.from('order_items_for_device')
        .select('id, order_id, item_name, quantity, item_status, station'),
    ]);

    const itemsByOrder: Record<string, BarItem[]> = {};
    for (const item of rawItems ?? []) {
      if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
      itemsByOrder[item.order_id].push(item);
    }

    const enriched: ReadyOrder[] = (rawOrders ?? [])
      .map(o => ({
        ...o,
        items: (itemsByOrder[o.id] ?? []).filter(i => i.item_status !== 'void'),
      }))
      .filter(o => o.items.length > 0);

    setReadyOrders(enriched);
  }, []);


  async function refreshLedgerRows() {
    if (!restaurantId) return;
    const day = bizDayRef.current;
    const [{ data: rows }, { data: counter }] = await Promise.all([
      db.rpc('venue_waiter_ledger', { p_restaurant_id: restaurantId, p_business_day: day }),
      db.rpc('venue_counter_sales', { p_restaurant_id: restaurantId, p_business_day: day }),
    ]);
    setLedgerRows((rows ?? []) as LedgerRow[]);
    const c = (counter as CounterSales[] | null)?.[0];
    setCounterSales(c ? { bottles: Number(c.bottles), total: Number(c.total) } : null);
  }

  async function loadBusinessDay(rid: string) {
    const { data } = await db.rpc('business_day_window', { p_restaurant_id: rid });
    const win = (Array.isArray(data) ? data[0] : data) as { starts_at?: string } | null;
    if (win?.starts_at) {
      const tz = tzRef.current;
      const d = tz
        ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(win.starts_at))
        : win.starts_at.slice(0, 10);
      bizDayRef.current = d;
      setLedgerDay(d);
    }
  }

  function startLive() {
    loadOrders();
    loadReadyOrders();
    loadRecentReady();
    refreshLedgerRows();

    const pollIv = setInterval(async () => {
      if (restaurantIdRef.current) await loadBusinessDay(restaurantIdRef.current);
      loadOrders();
      loadReadyOrders();
    }, 30000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        if (restaurantIdRef.current) loadBusinessDay(restaurantIdRef.current);
        loadOrders();
        loadReadyOrders();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    const heartbeatIv = setInterval(async () => {
      const { data: { session } } = await db.auth.getSession();
      if (!session) return;
      await db.from('devices')
        .update({ last_seen_at: new Date().toISOString() })
        .eq('auth_user_id', session.user.id);
    }, 30000);

    const channel = db.channel('bar-realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, () => {
        loadOrders();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, (payload) => {
        const status = (payload.new as { status: string }).status;
        const id = (payload.new as { id: string }).id;
        if (status === 'cancelled') {
          setOrders(prev => prev.filter(o => o.id !== id));
          setReadyOrders(prev => prev.filter(o => o.id !== id));
        } else if (status === 'served') {
          // Remove from pending board; reload ready-for-collection — served orders with
          // collected_at IS NULL must stay on the barman's board until he records collection.
          setOrders(prev => prev.filter(o => o.id !== id));
          loadReadyOrders();
        } else if (status === 'ready') {
          setOrders(prev => prev.filter(o => o.id !== id));
          loadReadyOrders();
        } else {
          loadOrders();
          loadReadyOrders();
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'order_items' }, () => {
        loadOrders();
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await loadOrders();
          await loadReadyOrders();
          setConnected(true);
        } else {
          setConnected(false);
        }
      });

    rtRef.current = channel;

    return () => {
      clearInterval(pollIv);
      clearInterval(heartbeatIv);
      document.removeEventListener('visibilitychange', onVisible);
      db.removeChannel(channel);
      rtRef.current = null;
    };
  }

  async function handlePair(e: React.FormEvent) {
    e.preventDefault();
    setPairError('');
    setPairLoading(true);
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/pair-device`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({ code: pairCode.toUpperCase() }),
      });
      const result = await res.json();
      if (!res.ok || result.error) {
        setPairError(result.error || 'Invalid code — check with your manager.');
        return;
      }
      const { error: otpErr } = await db.auth.verifyOtp({
        token_hash: result.hashed_token,
        type: 'magiclink',
      });
      if (otpErr) { setPairError('Pairing failed — please try again.'); return; }
      const { data: { session: newSess } } = await db.auth.getSession();
      if (newSess) {
        const { data: dev } = await db
          .from('devices')
          .select('id, name, restaurant_id, station_type, restaurants(name, alert_sound)')
          .eq('auth_user_id', newSess.user.id)
          .maybeSingle();
        if (dev) {
          setDeviceId(dev.id);
          setRestaurantId(dev.restaurant_id);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const r1 = dev.restaurants as any;
          setRestaurantName(r1?.name ?? '');
          setDeviceName(dev.name ?? '');
          setStationType(dev.station_type ?? '');
          alertSoundEnabledRef.current = r1?.alert_sound !== false;
        }
      }
      setPhase('live');
    } catch {
      setPairError('Connection error — check your network.');
    } finally {
      setPairLoading(false);
    }
  }

  function unlockAudio() {
    const ctx = getAudioCtx();
    const afterResume = () => {
      // Set the ref first so loadOrders knows the context is live.
      audioUnlockedRef.current = true;
      // Only hide the button once we know the context is actually running.
      // If resume() failed we never reach here — button stays visible to retry.
      if (!ctx || ctx.state === 'running') setAudioUnlocked(true);
      if (pendingChime) {
        playChime(alertSoundEnabledRef.current);
        setPendingChime(false);
      }
    };
    if (ctx) {
      ctx.resume().then(afterResume).catch(() => {});
    } else {
      afterResume();
    }
  }

  async function handleReady(orderId: string) {
    if (!audioUnlockedRef.current) unlockAudio();
    setReadying(prev => ({ ...prev, [orderId]: true }));
    setReadyError(prev => { const n = { ...prev }; delete n[orderId]; return n; });
    try {
      const order = orders.find(o => o.id === orderId);
      const { data: updated, error } = await db.from('orders')
        .update({ status: 'ready' })
        .eq('id', orderId)
        .in('status', ['pending', 'preparing'])
        .select('id');
      if (error) {
        setReadyError(prev => ({ ...prev, [orderId]: 'Could not mark ready: ' + (error.message ?? 'Unknown error') }));
        return;
      }
      if (!updated || updated.length === 0) {
        // 0 rows matched — order already moved on; remove from board silently
        setOrders(prev => prev.filter(o => o.id !== orderId));
        return;
      }
      setOrders(prev => prev.filter(o => o.id !== orderId));
      if (order) {
        const label = orderPersonLabel(order, staffNames);
        const deadline = Date.now() + 20000;
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        setUndoEntry({ id: orderId, label, items: order.items, deadline });
        setRecentReady(prev => [{ id: orderId, label, items: order.items, readiedAt: Date.now() }, ...prev].slice(0, 5));
        undoTimerRef.current = setTimeout(() => {
          setUndoEntry(null);
          undoTimerRef.current = null;
        }, 20000);
      }
    } finally {
      setReadying(prev => { const n = { ...prev }; delete n[orderId]; return n; });
    }
  }

  async function handleUndo() {
    if (!undoEntry) return;
    const { id } = undoEntry;
    if (undoTimerRef.current) { clearTimeout(undoTimerRef.current); undoTimerRef.current = null; }
    const { error } = await db.from('orders').update({ status: 'pending' }).eq('id', id);
    if (error) {
      setUndoError('Undo failed: ' + (error.message ?? 'Unknown error'));
      return;
    }
    setUndoError(null);
    setUndoEntry(null);
    setRecentReady(prev => prev.filter(r => r.id !== id));
  }

  async function handleCollect(order: ReadyOrder) {
    if (order.handled_by) {
      await doCollect(order.id, null);
    } else {
      // No waiter on this order — need the barman to identify who took it
      setCollectPickTarget(order.id);
      if (waiters.length === 0) {
        setWaitersLoading(true);
        const { data } = await db
          .from('staff')
          .select('id, name')
          .eq('restaurant_id', restaurantId!)
          .eq('role', 'waiter')
          .order('name');
        setWaiters((data ?? []) as WaiterStub[]);
        setWaitersLoading(false);
      }
    }
  }

  async function doCollect(orderId: string, waiterId: string | null) {
    setCollecting(prev => ({ ...prev, [orderId]: true }));
    setCollectError(prev => { const n = { ...prev }; delete n[orderId]; return n; });
    try {
      const { error } = await db.rpc('mark_order_collected', {
        p_order_id: orderId,
        p_waiter_id: waiterId,
      });
      if (error) {
        const msg = collectErrorMsg(error.message ?? '');
        setCollectError(prev => ({ ...prev, [orderId]: msg }));
        return;
      }
      setReadyOrders(prev => prev.filter(o => o.id !== orderId));
      setCollectPickTarget(null);
      refreshLedgerRows();
    } finally {
      setCollecting(prev => { const n = { ...prev }; delete n[orderId]; return n; });
    }
  }

  async function loadRecentReady() {
    const { data: rawOrders } = await db
      .from('orders')
      .select('id, table_number, ready_at')
      .eq('status', 'ready')
      .order('ready_at', { ascending: false });
    if (!rawOrders || rawOrders.length === 0) { setRecentReady([]); return; }
    const orderIds = rawOrders.map(o => o.id);
    const { data: rawItems } = await db
      .from('order_items_for_device')
      .select('id, order_id, item_name, quantity, item_status, station')
      .in('order_id', orderIds);
    const itemsByOrder: Record<string, BarItem[]> = {};
    for (const item of rawItems ?? []) {
      if (item.item_status === 'void') continue;
      if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
      itemsByOrder[item.order_id].push(item);
    }
    setRecentReady(
      rawOrders
        .filter(o => (itemsByOrder[o.id]?.length ?? 0) > 0)
        .slice(0, 5)
        .map(o => ({
          id: o.id,
          label: o.table_number != null ? `Table ${o.table_number}` : 'No table',
          items: itemsByOrder[o.id] ?? [],
          readiedAt: o.ready_at ? new Date(o.ready_at).getTime() : Date.now(),
        }))
    );
  }

  async function loadMenu() {
    if (!restaurantId) return;
    const { data } = await db
      .from('menu_items')
      .select('id, name, price, station, available, category_id, menu_categories(id, name, emoji)')
      .eq('restaurant_id', restaurantId)
      .order('sort_order');
    if (!data) return;
    const cats: MenuCategory[] = [];
    const seenCatIds = new Set<string>();
    const items: MenuItem[] = (data as unknown as Array<{
      id: string; name: string; price: number; station: string | null;
      available: boolean | null; category_id: string | null;
      menu_categories: { id: string; name: string; emoji: string | null } | null;
    }>).map(row => {
      const cat = row.menu_categories;
      if (cat && !seenCatIds.has(cat.id)) {
        seenCatIds.add(cat.id);
        cats.push({ id: cat.id, name: cat.name, emoji: cat.emoji });
      }
      return { id: row.id, name: row.name, price: row.price, station: row.station, available: row.available, category_id: row.category_id };
    });
    setMenuItems(items);
    setMenuCats(cats);
  }

  async function loadLedger(day: string) {
    if (!restaurantId) return;
    setLedgerLoading(true);
    setExpandedWaiter(null);
    setExpandedDetail([]);
    setCounterExpanded(false);
    setCounterDetail([]);
    setCounterSales(null);
    try {
      const [{ data: rows }, { data: counter }] = await Promise.all([
        db.rpc('venue_waiter_ledger', { p_restaurant_id: restaurantId, p_business_day: day }),
        db.rpc('venue_counter_sales', { p_restaurant_id: restaurantId, p_business_day: day }),
      ]);
      setLedgerRows((rows ?? []) as LedgerRow[]);
      const c = (counter as CounterSales[] | null)?.[0];
      setCounterSales(c ? { bottles: Number(c.bottles), total: Number(c.total) } : null);
    } finally {
      setLedgerLoading(false);
    }
  }

  async function loadDetail(collectedById: string, day: string) {
    if (!restaurantId) return;
    setExpandedLoading(true);
    try {
      const { data } = await db.rpc('waiter_collection_detail', {
        p_restaurant_id: restaurantId,
        p_waiter_id: collectedById,
        p_business_day: day,
      });
      setExpandedDetail((data ?? []) as DetailRow[]);
    } finally {
      setExpandedLoading(false);
    }
  }

  async function loadCounterDetail(day: string) {
    if (!restaurantId) return;
    setCounterDetailLoading(true);
    try {
      const { data } = await db.rpc('counter_sales_detail', {
        p_restaurant_id: restaurantId,
        p_business_day: day,
      });
      setCounterDetail((data ?? []) as DetailRow[]);
    } finally {
      setCounterDetailLoading(false);
    }
  }

  function openLedger() {
    const day = bizDayRef.current;
    setLedgerDay(day);
    setLedgerOpen(true);
    loadLedger(day);
  }

  async function handleCounterSave() {
    if (!deviceId || !restaurantId) return;
    const cartEntries = Object.entries(cart).filter(([, c]) => c.qty > 0);
    if (cartEntries.length === 0) return;
    if (counterSavingRef.current) return;
    counterSavingRef.current = true;
    setCounterSaving(true);
    setCounterError(null);
    try {
      const total = cartEntries.reduce((s, [, c]) => s + c.qty * c.price, 0);
      const tableNumRaw = counterTable.trim() ? parseInt(counterTable.trim(), 10) : null;
      const tableNum = tableNumRaw !== null && !isNaN(tableNumRaw) ? tableNumRaw : null;
      const orderPayload: Record<string, unknown> = {
        restaurant_id: restaurantId,
        source: 'counter',
        ordered_by: null,
        entered_by_device: deviceId,
        total,
        status: 'served',
      };
      if (tableNum !== null) orderPayload.table_number = tableNum;
      const { data: order, error: orderErr } = await db
        .from('orders')
        .insert(orderPayload)
        .select('id')
        .single();
      if (orderErr || !order) {
        setCounterError('Counter save failed (order): ' + (orderErr?.message ?? 'unknown error'));
        return;
      }
      const { error: itemsErr } = await db.from('order_items').insert(
        cartEntries.map(([itemId, c]) => {
          const mi = menuItems.find(m => m.id === itemId);
          return {
            order_id: order.id,
            menu_item_id: itemId,
            item_name: c.name,
            quantity: c.qty,
            price: c.price,
            station: mi?.station ?? null,
          };
        })
      );
      if (itemsErr) {
        setCounterError('Counter save failed (items): ' + itemsErr.message);
        return;
      }
      setCounterOpen(false);
      setCart({});
      setCounterTable('');
      refreshLedgerRows();
    } catch (err: unknown) {
      setCounterError('Counter save failed: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      counterSavingRef.current = false;
      setCounterSaving(false);
    }
  }

  function closeCounter() {
    if (counterSaving) return;
    setCounterOpen(false);
    setCart({});
    setCounterTable('');
    setCounterError(null);
  }

  const cartTotal = Object.values(cart).reduce((s, c) => s + c.qty * c.price, 0);
  const cartHasItems = Object.keys(cart).length > 0;

  // ── Phases ─────────────────────────────────────────────────────────────────

  function toggleTheme() {
    try {
      const current = document.documentElement.getAttribute('data-theme') ?? 'dark';
      const next = current === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('vw_theme_pref', next);
    } catch { /* storage unavailable */ }
  }

  if (phase === 'checking') {
    return (
      <div className="waiter-root" style={{ ...S.page, alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ color: 'var(--w-muted)', fontSize: 15 }}>Loading…</div>
      </div>
    );
  }

  if (phase === 'pair') {
    return (
      <div className="waiter-root" style={S.pairPage}>
        <div style={S.pairBox}>
          <div>
            <h1 style={S.pairTitle}>Bar screen</h1>
            <p style={S.pairSub}>Enter the screen code from your manager</p>
          </div>

          {revokedOut && (
            <p style={{ color: 'var(--w-urgent)', fontSize: 13, textAlign: 'center', margin: 0 }}>
              This screen has been signed out. Ask your manager for a new pairing code.
            </p>
          )}

          <form onSubmit={handlePair} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input
              style={S.pairInput}
              type="text"
              inputMode="text"
              maxLength={6}
              value={pairCode}
              onChange={e => setPairCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, ''))}
              placeholder="XXXXXX"
              autoFocus
              autoComplete="off"
            />
            {pairError && <p style={S.pairErr}>{pairError}</p>}
            <button
              type="submit"
              style={{ ...S.pairBtn, opacity: pairLoading ? 0.6 : 1 }}
              disabled={pairLoading || pairCode.length < 6}
            >
              {pairLoading ? 'Pairing…' : 'Pair this screen'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ── Live board ──────────────────────────────────────────────────────────────

  const totalLedgerOwed = ledgerRows.reduce((s, r) => s + Number(r.total_owed), 0);

  return (
    <div className="waiter-root" style={S.page}>

      {/* Disconnected banner */}
      {!connected && (
        <div style={S.connBanner}>
          DISCONNECTED — reconnecting…
        </div>
      )}

      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={{ ...S.connDot, background: connected ? 'var(--w-green)' : 'var(--w-faint)' }} />
          <span style={S.headerLabel}>
            {restaurantName ? `${restaurantName} · ${deviceName || stationType || 'Bar screen'}` : 'Bar screen'}
          </span>
        </div>
        <div style={S.headerRight}>
          {!audioUnlocked && (
            <button style={S.audioBtn} onClick={unlockAudio}>
              🔇 Tap to enable sound
            </button>
          )}
          <button style={S.themeBtn} onClick={toggleTheme} aria-label="Toggle theme">☀︎</button>
          <button
            style={S.counterBtn}
            onClick={() => { setCounterOpen(true); loadMenu(); }}
          >
            + Counter
          </button>
        </div>
      </div>

      {/* Controls strip */}
      <div style={S.controlsStrip}>
        <button style={S.controlBtn} onClick={openLedger}>
          <div style={S.controlLabel}>Waiters owing</div>
          <div style={S.controlAmount}>{fmtNaira(totalLedgerOwed)}</div>
          {ledgerRows.length > 0 && (
            <div style={S.controlMeta}>{ledgerRows.length} waiter{ledgerRows.length !== 1 ? 's' : ''}</div>
          )}
        </button>
        <button style={{ ...S.controlBtn, borderColor: counterSales && counterSales.total > 0 ? 'var(--w-bar-accent-border)' : 'var(--w-border-hi)' }} onClick={openLedger}>
          <div style={S.controlLabel}>Counter sales</div>
          <div style={{ ...S.controlAmount, color: counterSales && counterSales.total > 0 ? 'var(--w-bar-accent)' : 'var(--w-text)' }}>
            {counterSales ? fmtNaira(counterSales.total) : '₦0'}
          </div>
          {counterSales && counterSales.bottles > 0 && (
            <div style={S.controlMeta}>{counterSales.bottles} item{counterSales.bottles !== 1 ? 's' : ''}</div>
          )}
        </button>
      </div>

      {/* Order board */}
      <div style={{ ...S.board, paddingBottom: undoEntry ? 72 : 16 }}>

        {/* ── Ready for collection ─────────────────────────────────────────── */}
        {readyOrders.length > 0 && (
          <>
            <div style={S.sectionHd}>Ready for collection ({readyOrders.length})</div>
            {readyOrders.map(order => (
              <div key={order.id} style={{ ...S.card, border: '1px solid var(--w-bar-accent-line)' }}>
                <div style={S.cardTop}>
                  <div>
                    <div style={S.tableLabel}>{orderPersonLabel(order, staffNames)}</div>
                    <div style={S.sourceLabel}>
                      {order.source === 'counter' ? 'Counter entry' : order.source === 'customer' ? 'Customer order' : 'Waiter order'}
                    </div>
                  </div>
                  <div style={{ ...S.timeLabel, color: 'var(--w-bar-accent)' }}>{elapsed(order.created_at, now)}</div>
                </div>

                <hr style={S.divider} />

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {order.items.map(item => (
                    <div key={item.id} style={S.itemRow}>
                      <span style={S.qty}>{item.quantity}×</span>
                      <span>{item.item_name}</span>
                    </div>
                  ))}
                </div>

                {collectError[order.id] && (
                  <div style={{ background: 'var(--w-urgent-bg)', border: '1px solid var(--w-urgent-border)', borderRadius: 8, padding: '10px 14px', color: 'var(--w-urgent)', fontSize: 14 }}>
                    {collectError[order.id]}
                  </div>
                )}

                <button
                  style={{ ...S.collectBtn, opacity: collecting[order.id] ? 0.6 : 1 }}
                  onClick={() => handleCollect(order)}
                  disabled={!!collecting[order.id]}
                >
                  {collecting[order.id] ? 'Recording…' : 'Waiter collected'}
                </button>
              </div>
            ))}

            {orders.length > 0 && <div style={S.sectionHd}>Pending ({orders.length})</div>}
          </>
        )}

        {/* ── Pending orders ───────────────────────────────────────────────── */}
        {orders.length === 0 && readyOrders.length === 0 ? (
          <div style={S.empty}>No pending orders</div>
        ) : (
          orders.map(order => {
            const u = urgency(order.created_at, now);
            const timeColor = u === 'urgent' ? 'var(--w-urgent)' : u === 'warn' ? 'var(--w-amber)' : 'var(--w-muted)';
            const cardBorder = u === 'urgent' ? '1px solid var(--w-urgent-border)' : u === 'warn' ? '1px solid var(--w-amber-border)' : '1px solid var(--w-border)';
            const btnBg = readying[order.id] ? 'var(--w-faint)' : 'var(--w-accent)';

            return (
              <div key={order.id} style={{ ...S.card, border: cardBorder }}>
                <div style={S.cardTop}>
                  <div>
                    <div style={S.tableLabel}>
                      {orderPersonLabel(order, staffNames)}
                    </div>
                    <div style={S.sourceLabel}>
                      {order.source === 'counter' ? 'Counter entry' : order.source === 'customer' ? 'Customer order' : 'Waiter order'}
                    </div>
                  </div>
                  <div style={{ ...S.timeLabel, color: timeColor }}>
                    {elapsed(order.created_at, now)}
                  </div>
                </div>

                <hr style={S.divider} />

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {order.items.map(item => (
                    <div key={item.id} style={S.itemRow}>
                      <span style={S.qty}>{item.quantity}×</span>
                      <span>{item.item_name}</span>
                    </div>
                  ))}
                </div>

                {readyError[order.id] && (
                  <div style={{ background: 'var(--w-urgent-bg)', border: '1px solid var(--w-urgent-border)', borderRadius: 8, padding: '10px 14px', color: 'var(--w-urgent)', fontSize: 14 }}>
                    {readyError[order.id]}
                  </div>
                )}

                <button
                  style={{ ...S.readyBtn, background: btnBg, color: readying[order.id] ? 'var(--w-muted)' : 'var(--w-on-green)', opacity: readying[order.id] ? 0.6 : 1 }}
                  onClick={() => handleReady(order.id)}
                  disabled={!!readying[order.id]}
                >
                  {readying[order.id] ? 'Marking…' : 'READY'}
                </button>
              </div>
            );
          })
        )}

        {/* Recently ready — always visible amber band */}
        {recentReady.length > 0 && (
          <>
            <div style={S.recentHd}>
              <span style={S.recentHdLabel}>On the counter — recently ready ({recentReady.length})</span>
            </div>
            <div style={S.recentList}>
              {recentReady.map(entry => (
                <div key={entry.id + entry.readiedAt} style={S.recentItem}>
                  <span style={S.recentItemLabel}>{entry.label}</span>
                  <span style={S.recentItemItems}>{entry.items.map(i => `${i.quantity}× ${i.item_name}`).join(' · ')}</span>
                  <span style={S.recentItemTime}>{elapsed(new Date(entry.readiedAt).toISOString(), now)} ago</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Undo strip */}
      {undoEntry && (
        <div style={S.undoStrip}>
          <div>
            <span style={S.undoText}>{undoEntry.label} marked ready</span>
            {undoError && (
              <div style={{ fontSize: 12, color: 'var(--w-urgent)', marginTop: 3 }}>{undoError}</div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={S.undoCountdown}>{Math.max(0, Math.ceil((undoEntry.deadline - now) / 1000))}s</span>
            <button style={S.undoBtn} onClick={handleUndo}>Undo</button>
          </div>
        </div>
      )}

      {/* ── Waiter picker modal ─────────────────────────────────────────────── */}
      {collectPickTarget && (
        <div style={S.pickerOverlay} onClick={() => setCollectPickTarget(null)}>
          <div style={S.pickerBox} onClick={e => e.stopPropagation()}>
            <div style={S.pickerTitle}>
              Who collected it?
              <div style={S.pickerSub}>No waiter is on this order — tap the person who took it</div>
            </div>
            {collectError[collectPickTarget] && (
              <div style={S.pickerErr}>{collectError[collectPickTarget]}</div>
            )}
            <div style={S.pickerList}>
              {waitersLoading ? (
                <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '32px 0' }}>Loading…</div>
              ) : waiters.length === 0 ? (
                <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '32px 0' }}>
                  No waiters found on this venue.<br />
                  <span style={{ fontSize: 12, color: 'var(--w-muted)' }}>Add staff in the manager dashboard first.</span>
                </div>
              ) : (
                waiters.map(w => (
                  <div
                    key={w.id}
                    style={{ ...S.pickerRow, opacity: collecting[collectPickTarget] ? 0.5 : 1 }}
                    onClick={() => { if (!collecting[collectPickTarget]) doCollect(collectPickTarget, w.id); }}
                  >
                    {w.name}
                  </div>
                ))
              )}
            </div>
            <div style={S.pickerCancel} onClick={() => setCollectPickTarget(null)}>Cancel</div>
          </div>
        </div>
      )}

      {/* ── Counter entry panel ─────────────────────────────────────────────── */}
      {counterOpen && (
        <div style={S.counterOverlay} onClick={closeCounter}>
          <div style={S.counterPanel} onClick={e => e.stopPropagation()}>

            <div style={S.counterHeader}>
              <span style={{ color: 'var(--w-text)', fontSize: 17, fontWeight: 700 }}>Counter Entry</span>
              <button
                style={{ background: 'none', border: 'none', color: 'var(--w-muted)', fontSize: 22, cursor: 'pointer', padding: '4px 8px', lineHeight: 1 }}
                onClick={closeCounter}
                aria-label="Close"
              >✕</button>
            </div>

            <div style={S.counterScrollArea}>
              {menuCats.length === 0 ? (
                <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '32px 0' }}>Loading menu…</div>
              ) : (
                menuCats.map(cat => {
                  const catItems = menuItems.filter(mi => mi.category_id === cat.id && mi.available !== false);
                  if (catItems.length === 0) return null;
                  return (
                    <div key={cat.id}>
                      <div style={S.counterCatHd}>{cat.emoji ? `${cat.emoji} ` : ''}{cat.name}</div>
                      {catItems.map(item => {
                        const entry = cart[item.id];
                        const qty = entry?.qty ?? 0;
                        return (
                          <div key={item.id} style={S.counterItemRow}>
                            <div style={{ flex: 1, marginRight: 12 }}>
                              <div style={S.counterItemName}>{item.name}</div>
                              <div style={S.counterItemPrice}>₦{item.price.toLocaleString('en-NG')}</div>
                            </div>
                            <div style={S.counterQtyRow}>
                              {qty > 0 && (
                                <>
                                  <button
                                    style={{ ...S.counterQtyBtn, background: 'var(--w-hover-bg)', color: 'var(--w-text)' }}
                                    onClick={() => setCart(prev => {
                                      const n = { ...prev };
                                      if ((n[item.id]?.qty ?? 0) <= 1) { delete n[item.id]; return n; }
                                      return { ...n, [item.id]: { ...n[item.id], qty: n[item.id].qty - 1 } };
                                    })}
                                    aria-label={`Remove one ${item.name}`}
                                  >−</button>
                                  <span style={S.counterQtyNum}>{qty}</span>
                                </>
                              )}
                              <button
                                style={{ ...S.counterQtyBtn, background: 'var(--w-accent)', color: 'var(--w-on-green)' }}
                                onClick={() => setCart(prev => ({
                                  ...prev,
                                  [item.id]: { qty: (prev[item.id]?.qty ?? 0) + 1, price: item.price, name: item.name }
                                }))}
                                aria-label={qty === 0 ? `Add ${item.name}` : `Add one more ${item.name}`}
                              >+</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })
              )}
              <div style={{ height: 8 }} />
            </div>

            <div style={S.counterFooter}>
              {counterError && (
                <div style={{ background: 'var(--w-urgent-bg)', border: '1px solid var(--w-urgent-border)', borderRadius: 8, padding: '10px 14px', color: 'var(--w-urgent)', fontSize: 13 }}>
                  {counterError}
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--w-muted)', fontSize: 14, fontWeight: 600 }}>Total</span>
                <span style={{ color: 'var(--w-text)', fontSize: 20, fontWeight: 800 }}>
                  ₦{cartTotal.toLocaleString('en-NG')}
                </span>
              </div>
              <input
                style={S.counterTableInput}
                type="number"
                inputMode="numeric"
                placeholder="Table number (optional)"
                value={counterTable}
                onChange={e => setCounterTable(e.target.value)}
              />
              <button
                style={{ ...S.counterSaveBtn, opacity: (counterSaving || !cartHasItems) ? 0.5 : 1 }}
                disabled={counterSaving || !cartHasItems}
                onClick={handleCounterSave}
              >
                {counterSaving ? 'Saving…' : 'Save order'}
              </button>
              <button
                style={S.counterCancelBtn}
                disabled={counterSaving}
                onClick={closeCounter}
              >
                Cancel
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ── Ledger view ─────────────────────────────────────────────────────── */}
      {ledgerOpen && (
        <div style={S.ledgerOverlay}>

          <div style={S.ledgerHeader}>
            <div>
              <div style={S.ledgerTitle}>Waiters owing you</div>
              <div style={{ color: 'var(--w-muted)', fontSize: 13, marginTop: 2 }}>{restaurantName}</div>
            </div>
            <button style={S.ledgerClose} onClick={() => setLedgerOpen(false)}>Close</button>
          </div>

          <div style={S.ledgerScroll}>

            {/* Date picker */}
            <div style={S.ledgerDateRow}>
              <span style={S.ledgerDateLabel}>Business day</span>
              <input
                type="date"
                style={S.ledgerDateInput}
                value={ledgerDay}
                max={bizDayRef.current}
                onChange={e => {
                  const d = e.target.value;
                  if (!d) return;
                  setLedgerDay(d);
                  loadLedger(d);
                }}
              />
            </div>

            {ledgerLoading ? (
              <div style={{ color: 'var(--w-faint)', fontSize: 16, textAlign: 'center', padding: '48px 0' }}>Loading…</div>
            ) : !counterSales && ledgerRows.length === 0 ? (
              <div style={S.ledgerEmpty}>Nothing recorded yet for this day</div>
            ) : (
              <>
                {/* ── Section 1: Waiter collections (primary) ───────────── */}
                <div style={{ marginBottom: 24 }}>
                  {ledgerRows.length === 0 ? (
                    <div style={{ color: 'var(--w-faint)', fontSize: 15, padding: '12px 0' }}>No waiter collections yet</div>
                  ) : (
                    ledgerRows.map(row => {
                      const isExpanded = expandedWaiter === row.collected_by_id;
                      return (
                        <div key={row.collected_by_id}>
                          <div
                            style={S.ledgerRow}
                            onClick={() => {
                              if (isExpanded) {
                                setExpandedWaiter(null);
                              } else {
                                setExpandedWaiter(row.collected_by_id);
                                loadDetail(row.collected_by_id, ledgerDay);
                              }
                            }}
                          >
                            <div>
                              <div style={S.ledgerRowName}>{row.waiter_name}</div>
                              <div style={S.ledgerRowMeta}>{row.bottles} item{row.bottles !== 1 ? 's' : ''} · tap for breakdown</div>
                            </div>
                            <div style={S.ledgerRowAmount}>{fmtNaira(Number(row.total_owed))}</div>
                          </div>

                          {isExpanded && (
                            <div style={S.ledgerDetailBlock}>
                              {expandedLoading ? (
                                <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '20px 0' }}>Loading…</div>
                              ) : expandedDetail.length === 0 ? (
                                <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '20px 0' }}>No bar items found</div>
                              ) : (
                                <>
                                  {(() => {
                                    // Group adjacent items by ord_id so each order shows its collection time
                                    type Group = { ordId: string; collectedAt: string | null; tabNumber: number | null; items: DetailRow[] };
                                    const groups: Group[] = [];
                                    for (const d of expandedDetail) {
                                      const last = groups[groups.length - 1];
                                      if (last && last.ordId === d.ord_id) { last.items.push(d); }
                                      else { groups.push({ ordId: d.ord_id, collectedAt: d.collected_at, tabNumber: d.tab_number, items: [d] }); }
                                    }
                                    return groups.map(g => {
                                      const timeStr = g.collectedAt
                                        ? new Date(g.collectedAt).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })
                                        : '—';
                                      const groupTotal = g.items.reduce((s, i) => s + Number(i.line_total), 0);
                                      return (
                                        <div key={g.ordId}>
                                          <div style={{ color: 'var(--w-muted)', fontSize: 12, fontWeight: 700, padding: '10px 16px 4px', letterSpacing: '0.04em' }}>
                                            {timeStr} · {g.tabNumber != null ? `T${g.tabNumber}` : 'Quick order'}
                                          </div>
                                          {g.items.map((d, i) => (
                                            <div key={i} style={{ ...S.ledgerDetailRow, borderBottom: i < g.items.length - 1 ? '1px solid var(--w-border)' : 'none' }}>
                                              <div style={S.ledgerDetailName}>{d.drink_name}</div>
                                              <div style={S.ledgerDetailQty}>{d.qty}×</div>
                                              <div style={S.ledgerDetailTotal}>{fmtNaira(Number(d.line_total))}</div>
                                            </div>
                                          ))}
                                          <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '6px 16px 10px', borderBottom: '1px solid var(--w-border)' }}>
                                            <span style={{ color: 'var(--w-muted)', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{fmtNaira(groupTotal)}</span>
                                          </div>
                                        </div>
                                      );
                                    });
                                  })()}
                                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px 16px', borderTop: '1px solid var(--w-border-hi)' }}>
                                    <span style={{ color: 'var(--w-muted)', fontSize: 13, fontWeight: 600 }}>Total</span>
                                    <span style={{ color: 'var(--w-text)', fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{fmtNaira(Number(row.total_owed))}</span>
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  {/* Total owed */}
                  {ledgerRows.length > 0 && (
                    <div style={S.ledgerTotal}>
                      <span style={S.ledgerTotalLabel}>Total owed to bar</span>
                      <span style={S.ledgerTotalAmount}>{fmtNaira(totalLedgerOwed)}</span>
                    </div>
                  )}
                </div>

                {/* ── Section 2: Counter sales ──────────────────────────── */}
                {counterSales && (counterSales.bottles > 0 || counterSales.total > 0) && (
                  <div style={{ borderTop: '1px solid var(--w-border)', paddingTop: 20 }}>
                    <div style={{ color: 'var(--w-muted)', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' as const, marginBottom: 10 }}>
                      Counter sales — bar&apos;s own
                    </div>
                    <div>
                      <div
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--w-bar)', borderRadius: counterExpanded ? '12px 12px 0 0' : 12, padding: '18px 20px', cursor: 'pointer' }}
                        onClick={() => {
                          if (counterExpanded) {
                            setCounterExpanded(false);
                          } else {
                            setCounterExpanded(true);
                            loadCounterDetail(ledgerDay);
                          }
                        }}
                      >
                        <div>
                          <div style={{ color: 'var(--w-text)', fontSize: 20, fontWeight: 800 }}>Counter</div>
                          <div style={{ color: 'var(--w-muted)', fontSize: 14, marginTop: 3 }}>{counterSales.bottles} item{counterSales.bottles !== 1 ? 's' : ''} · {counterExpanded ? 'collapse' : 'tap to expand'}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <div style={{ color: 'var(--w-text)', fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums' as const }}>{fmtNaira(counterSales.total)}</div>
                          <span style={{ color: 'var(--w-faint)', fontSize: 12 }}>{counterExpanded ? '▲' : '▼'}</span>
                        </div>
                      </div>
                      {counterExpanded && (
                        <div style={{ ...S.ledgerDetailBlock, borderRadius: '0 0 12px 12px', borderTop: '1px solid var(--w-border)' }}>
                          {counterDetailLoading ? (
                            <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '20px 0' }}>Loading…</div>
                          ) : counterDetail.length === 0 ? (
                            <div style={{ color: 'var(--w-faint)', fontSize: 14, textAlign: 'center', padding: '20px 0' }}>No items found</div>
                          ) : (
                            (() => {
                              type CGroup = { ordId: string; saleAt: string | null; tabNumber: number | null; items: DetailRow[] };
                              const groups: CGroup[] = [];
                              for (const d of counterDetail) {
                                const last = groups[groups.length - 1];
                                if (last && last.ordId === d.ord_id) { last.items.push(d); }
                                else { groups.push({ ordId: d.ord_id, saleAt: d.collected_at, tabNumber: d.tab_number, items: [d] }); }
                              }
                              return groups.map(g => {
                                const timeStr = g.saleAt
                                  ? new Date(g.saleAt).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })
                                  : '—';
                                const groupTotal = g.items.reduce((s, i) => s + Number(i.line_total), 0);
                                return (
                                  <div key={g.ordId}>
                                    <div style={{ color: 'var(--w-muted)', fontSize: 12, fontWeight: 700, padding: '10px 16px 4px', letterSpacing: '0.04em' }}>
                                      {timeStr} · {g.tabNumber != null ? `T${g.tabNumber}` : 'Quick sale'}
                                    </div>
                                    {g.items.map((d, i) => (
                                      <div key={i} style={{ ...S.ledgerDetailRow, borderBottom: i < g.items.length - 1 ? '1px solid var(--w-border)' : 'none' }}>
                                        <div style={S.ledgerDetailName}>{d.drink_name}</div>
                                        <div style={S.ledgerDetailQty}>{d.qty}×</div>
                                        <div style={S.ledgerDetailPrice}>{fmtNaira(d.unit_price)}</div>
                                        <div style={S.ledgerDetailTotal}>{fmtNaira(Number(d.line_total))}</div>
                                      </div>
                                    ))}
                                    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '6px 16px 10px', borderBottom: '1px solid var(--w-border)' }}>
                                      <span style={{ color: 'var(--w-muted)', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{fmtNaira(groupTotal)}</span>
                                    </div>
                                  </div>
                                );
                              });
                            })()
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

              </>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
