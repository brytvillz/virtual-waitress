'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant, useOwnedRestaurants } from '@/components/DashboardShell';
import CopyButton from '@/components/CopyButton';
import { SHOW_TABLES } from '@/lib/features';

const APP_ORIGIN = 'https://app.virtualwaitress.com';

type StaffMember = {
  id: string;
  name: string;
  role: 'waiter' | 'manager';
  access_code: string | null;
  suspended_at: string | null;
  removed_at: string | null;
  restaurant_id: string;
};

type WaiterStats = { orders: number; revenue: number };

function fallbackDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fallbackStartOfDay() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function generateCode() {
  return 'WTR-' + Math.floor(1000 + Math.random() * 9000);
}

function fmt(n: number) {
  return '₦' + n.toLocaleString('en-NG');
}

export default function StaffPage() {
  const restaurant = useRestaurant();
  const ownedRestaurants = useOwnedRestaurants();
  const isOwner = ownedRestaurants.length > 0;
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [waiterTables, setWaiterTables] = useState<Record<string, number[]>>({});
  const [waiterStats, setWaiterStats] = useState<Record<string, WaiterStats>>({});
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [waiterName, setWaiterName] = useState('');
  const [addError, setAddError] = useState('');
  const [creating, setCreating] = useState(false);
  const [newWaiter, setNewWaiter] = useState<{ name: string; access_code: string } | null>(null);
  const [managerModalOpen, setManagerModalOpen] = useState(false);
  const [managerName, setManagerName] = useState('');
  const [managerError, setManagerError] = useState('');
  const [creatingManager, setCreatingManager] = useState(false);
  const [newManager, setNewManager] = useState<{ name: string; access_code: string } | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState<string | null>(null);
  const [suspending, setSuspending]         = useState<Record<string, boolean>>({});
  const [suspendWarning, setSuspendWarning] = useState<string | null>(null);
  const [confirmReactivate, setConfirmReactivate] = useState<string | null>(null);
  const [reactivating, setReactivating]           = useState<Record<string, boolean>>({});
  const [reactivateWarning, setReactivateWarning] = useState<string | null>(null);
  const [reactivatedWaiter, setReactivatedWaiter] = useState<{ name: string; access_code: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Record<string, boolean>>({});
  const [removeWarning, setRemoveWarning] = useState<string | null>(null);
  const [removeEligibility, setRemoveEligibility] = useState<Record<string, { canDelete: boolean } | 'checking'>>({});
  const [dialogVenueId, setDialogVenueId] = useState<string | null>(null);
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [editNameSaving, setEditNameSaving] = useState(false);
  const [editNameError, setEditNameError] = useState('');

  const load = useCallback(async (restaurantId: string, tz: string) => {
    const supabase = createClient();

    // Fetch server-authoritative business day window.
    const { data: winRows } = await supabase.rpc('business_day_window', { p_restaurant_id: restaurantId });
    type WinRow = { starts_at: string; ends_at: string };
    const win = Array.isArray(winRows) && winRows[0] ? winRows[0] as WinRow : null;
    const today = win
      ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(win.starts_at))
      : fallbackDate();
    const winStart = win?.starts_at ?? fallbackStartOfDay();
    const winEnd   = win?.ends_at   ?? new Date(Date.now() + 86400000).toISOString();

    const [{ data: staffList }, { data: assignments }, { data: orders }] = await Promise.all([
      supabase.from('staff').select('*').eq('restaurant_id', restaurantId).order('name'),
      supabase
        .from('shift_assignments')
        .select('waiter_id, tables(table_number)')
        .eq('restaurant_id', restaurantId)
        .eq('assigned_date', today),
      supabase
        .from('orders')
        .select('handled_by, total')
        .eq('restaurant_id', restaurantId)
        .gte('created_at', winStart)
        .lt('created_at', winEnd),
    ]);

    const tables: Record<string, number[]> = {};
    (assignments ?? []).forEach((a: { waiter_id: string; tables: { table_number: number }[] | null }) => {
      if (!tables[a.waiter_id]) tables[a.waiter_id] = [];
      const nums = Array.isArray(a.tables) ? a.tables.map(t => t.table_number) : [];
      tables[a.waiter_id].push(...nums);
    });

    const stats: Record<string, WaiterStats> = {};
    (orders ?? []).forEach((o: { handled_by: string; total: number }) => {
      if (!o.handled_by) return;
      if (!stats[o.handled_by]) stats[o.handled_by] = { orders: 0, revenue: 0 };
      stats[o.handled_by].orders++;
      stats[o.handled_by].revenue += o.total;
    });

    setStaff((staffList ?? []) as StaffMember[]);
    setWaiterTables(tables);
    setWaiterStats(stats);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!restaurant) return;
    const rid = restaurant.id;
    const tz = restaurant.timezone ?? 'Africa/Lagos';
    load(rid, tz);

    function onVisible() {
      if (document.visibilityState === 'visible') load(rid, tz);
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [restaurant, load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!restaurant || !waiterName.trim()) return;
    setCreating(true);
    setAddError('');

    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setAddError('Session expired — refresh and try again.'); setCreating(false); return; }

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/create-waiter`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ name: waiterName.trim(), restaurant_id: restaurant.id }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Failed to create waiter');

      setNewWaiter({ name: result.staff.name, access_code: result.staff.access_code });
      setModalOpen(false);
      setWaiterName('');
      await load(restaurant.id, restaurant.timezone ?? 'Africa/Lagos');
    } catch (err) {
      setAddError((err as Error).message || 'Something went wrong. Try again.');
    } finally {
      setCreating(false);
    }
  }

  async function handleCreateManager(e: React.FormEvent) {
    e.preventDefault();
    if (!restaurant || !managerName.trim()) return;
    setCreatingManager(true);
    setManagerError('');

    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setManagerError('Session expired — refresh and try again.'); setCreatingManager(false); return; }

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/create-waiter`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ name: managerName.trim(), restaurant_id: restaurant.id, role: 'manager' }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Failed to create manager');

      setNewManager({ name: result.staff.name, access_code: result.staff.access_code });
      setManagerModalOpen(false);
      setManagerName('');
      await load(restaurant.id, restaurant.timezone ?? 'Africa/Lagos');
    } catch (err) {
      setManagerError((err as Error).message || 'Something went wrong. Try again.');
    } finally {
      setCreatingManager(false);
    }
  }

  async function handleSaveName(member: StaffMember) {
    const name = editNameValue.trim();
    if (!name) return;
    setEditNameSaving(true);
    setEditNameError('');
    const supabase = createClient();
    const { error } = await supabase
      .from('staff')
      .update({ name })
      .eq('id', member.id)
      .eq('restaurant_id', restaurant!.id);
    if (error) {
      setEditNameError('Failed to save — try again.');
    } else {
      setEditingNameId(null);
      await load(restaurant!.id, restaurant!.timezone ?? 'Africa/Lagos');
    }
    setEditNameSaving(false);
  }

  async function handleRegenCode(staffId: string) {
    const supabase = createClient();
    const { data: target } = await supabase.from('staff').select('suspended_at').eq('id', staffId).eq('restaurant_id', restaurant!.id).maybeSingle();
    if (target?.suspended_at) {
      alert('This account is suspended. Use Reactivate to restore access.');
      return;
    }
    let newCode = '';
    for (let i = 0; i < 5; i++) {
      const candidate = generateCode();
      const { data } = await supabase.from('staff').select('id').eq('access_code', candidate).maybeSingle();
      if (!data) { newCode = candidate; break; }
    }
    if (!newCode) { alert('Could not generate a unique code — try again.'); return; }
    const { error } = await supabase.from('staff').update({ access_code: newCode }).eq('id', staffId);
    if (error) { alert('Failed to update code.'); return; }
    await load(restaurant!.id, restaurant!.timezone ?? 'Africa/Lagos');
  }

  async function handleSuspend(member: StaffMember) {
    if (restaurant?.id !== dialogVenueId) {
      setSuspendWarning('You have switched venue. This action was cancelled.');
      setConfirmSuspend(null);
      return;
    }
    setSuspending(prev => ({ ...prev, [member.id]: true }));
    setSuspendWarning(null);
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setSuspending(prev => { const n = { ...prev }; delete n[member.id]; return n; }); return; }
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/suspend-staff`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
          body: JSON.stringify({ staff_id: member.id }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) {
        setSuspendWarning(`Could not suspend ${member.name}: ${result.error || 'server error'}`);
      } else {
        if (!result.session_killed) {
          setSuspendWarning(`${member.name} suspended. Their active session could not be terminated — it will expire on its own.`);
        }
        await load(restaurant!.id, restaurant!.timezone ?? 'Africa/Lagos');
      }
    } catch {
      setSuspendWarning(`Network error suspending ${member.name} — check your connection.`);
    } finally {
      setSuspending(prev => { const n = { ...prev }; delete n[member.id]; return n; });
      setConfirmSuspend(null);
    }
  }

  async function handleReactivate(member: StaffMember) {
    if (restaurant?.id !== dialogVenueId) {
      setReactivateWarning('You have switched venue. This action was cancelled.');
      setConfirmReactivate(null);
      return;
    }
    setReactivating(prev => ({ ...prev, [member.id]: true }));
    setReactivateWarning(null);
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setReactivating(prev => { const n = { ...prev }; delete n[member.id]; return n; }); return; }
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/reactivate-staff`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
          body: JSON.stringify({ staff_id: member.id }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) {
        setReactivateWarning(`Could not reactivate ${member.name}: ${result.error || 'server error'}`);
      } else {
        setReactivatedWaiter({ name: member.name, access_code: result.access_code });
        await load(restaurant!.id, restaurant!.timezone ?? 'Africa/Lagos');
      }
    } catch {
      setReactivateWarning(`Network error reactivating ${member.name} — check your connection.`);
    } finally {
      setReactivating(prev => { const n = { ...prev }; delete n[member.id]; return n; });
      setConfirmReactivate(null);
    }
  }

  async function checkRemoveEligibility(waiterId: string) {
    setRemoveEligibility(prev => ({ ...prev, [waiterId]: 'checking' }));
    const supabase = createClient();
    const rid = restaurant!.id;
    const [{ count: c1 }, { count: c2 }, { count: c3 }, { count: c4 }, { count: c5 }] =
      await Promise.all([
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('handled_by', waiterId),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('ordered_by', waiterId),
        supabase.from('void_requests').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('requested_by', waiterId),
        supabase.from('void_requests').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('decided_by', waiterId),
        supabase.from('waiter_calls').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('acknowledged_by', waiterId),
      ]);
    const canDelete = (c1 || 0) + (c2 || 0) + (c3 || 0) + (c4 || 0) + (c5 || 0) === 0;
    setRemoveEligibility(prev => ({ ...prev, [waiterId]: { canDelete } }));
  }

  async function handleRemove(member: StaffMember) {
    if (restaurant?.id !== dialogVenueId) {
      setRemoveWarning('You have switched venue. This action was cancelled.');
      setConfirmRemove(null);
      return;
    }
    const eligibility = removeEligibility[member.id];
    const action = typeof eligibility === 'object' && eligibility.canDelete ? 'delete' : 'remove';
    setRemoving(prev => ({ ...prev, [member.id]: true }));
    setRemoveWarning(null);
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setRemoving(prev => { const n = { ...prev }; delete n[member.id]; return n; }); return; }
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/remove-staff`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
          body: JSON.stringify({ staff_id: member.id, action }),
        }
      );
      const result = await res.json();
      if (!res.ok || result.error) {
        setRemoveWarning(`Could not remove ${member.name}: ${result.error || 'server error'}`);
      } else {
        await load(restaurant!.id, restaurant!.timezone ?? 'Africa/Lagos');
      }
    } catch {
      setRemoveWarning(`Network error removing ${member.name} — check your connection.`);
    } finally {
      setRemoving(prev => { const n = { ...prev }; delete n[member.id]; return n; });
      setConfirmRemove(null);
      setRemoveEligibility(prev => { const n = { ...prev }; delete n[member.id]; return n; });
    }
  }

  if (!restaurant) return null;

  const waiters = staff.filter(s => s.role === 'waiter' && !s.removed_at);
  const managers = staff.filter(s => s.role === 'manager');
  const removedWaiters = staff.filter(s => s.role === 'waiter' && !!s.removed_at);

  return (
    <div className="p-8 max-w-4xl mx-auto">

      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-foreground text-2xl font-bold tracking-tight">Staff</h1>
          <p className="text-ad-muted text-sm mt-1">
            {waiters.length} waiter{waiters.length !== 1 ? 's' : ''} · {managers.length} manager{managers.length !== 1 ? 's' : ''}{removedWaiters.length > 0 ? ` · ${removedWaiters.length} past` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isOwner && (
            <button
              onClick={() => { setManagerModalOpen(true); setManagerName(''); setManagerError(''); }}
              className="bg-[var(--ad-hover)] border border-[var(--ad-border-hi)] text-ad-muted hover:text-foreground text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors"
            >
              + Add manager
            </button>
          )}
          <button
            onClick={() => { setModalOpen(true); setWaiterName(''); setAddError(''); }}
            className="bg-brand hover:bg-brand-hover text-white text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors"
          >
            + Add waiter
          </button>
        </div>
      </div>

      {/* Waiter login instructions */}
      {restaurant.slug && (() => {
        const waiterUrl = `${APP_ORIGIN}/${restaurant.slug}/waiter`;
        return (
          <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5 mb-6">
            <p className="text-foreground text-sm font-semibold mb-1">How waiters log in</p>
            <p className="text-ad-muted text-xs mb-4 leading-relaxed">
              Share the link below with your waiter. They open it on their phone and enter the code you give them — that&apos;s it.
            </p>
            <div className="flex items-center gap-3 bg-ad-surface border border-[var(--ad-border)] rounded-xl px-4 py-2.5 flex-wrap">
              <span className="text-ad-faint text-xs shrink-0">Waiter link:</span>
              <a
                href={waiterUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-ad-muted text-xs hover:text-foreground transition-colors flex-1 truncate"
              >
                {waiterUrl}
              </a>
              <CopyButton text={waiterUrl} />
            </div>
          </div>
        );
      })()}

      {/* New waiter success banner */}
      {newWaiter && restaurant.slug && (() => {
        const waiterUrl = `${APP_ORIGIN}/${restaurant.slug}/waiter`;
        const shareMsg = `Hi ${newWaiter.name}! Here are your login details for ${restaurant.name}:\n\n🔗 Link: ${waiterUrl}\n🔑 Code: ${newWaiter.access_code}\n\nOpen the link on your phone and enter the code to start receiving orders.`;
        return (
          <div className="bg-ad-paid/10 border border-ad-paid/20 rounded-2xl p-5 mb-6">
            <div className="flex items-start justify-between gap-4 mb-4">
              <p className="text-ad-paid text-sm font-semibold">Waiter created — {newWaiter.name}</p>
              <button onClick={() => setNewWaiter(null)} className="text-ad-faint hover:text-ad-muted transition-colors shrink-0 p-1">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <div className="flex flex-col gap-2 mb-4">
              <div className="flex items-center gap-3 bg-black/20 rounded-xl px-4 py-2.5">
                <span className="text-ad-muted text-xs shrink-0">Login link:</span>
                <span className="text-ad-muted text-xs flex-1 truncate">{waiterUrl}</span>
              </div>
              <div className="flex items-center gap-3 bg-black/20 rounded-xl px-4 py-2.5">
                <span className="text-ad-muted text-xs shrink-0">Code:</span>
                <span className="text-foreground font-mono font-bold text-sm flex-1">{newWaiter.access_code}</span>
                <CopyButton text={newWaiter.access_code} />
              </div>
            </div>
            <CopyButton text={shareMsg} label="Copy message to send waiter" />
          </div>
        );
      })()}

      {/* New manager success banner */}
      {newManager && (
        <div className="bg-ad-paid/10 border border-ad-paid/20 rounded-2xl p-5 mb-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <p className="text-ad-paid text-sm font-semibold">Manager created — {newManager.name}</p>
            <button onClick={() => setNewManager(null)} className="text-ad-faint hover:text-ad-muted transition-colors shrink-0 p-1">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
          <p className="text-ad-muted text-xs mb-3">Give this code to {newManager.name}. They use it to sign in the same way as a waiter.</p>
          <div className="flex items-center gap-3 bg-black/20 rounded-xl px-4 py-2.5">
            <span className="text-ad-muted text-xs shrink-0">Code:</span>
            <span className="text-foreground font-mono font-bold text-sm flex-1">{newManager.access_code}</span>
            <CopyButton text={newManager.access_code} />
          </div>
        </div>
      )}

      {/* Reactivated waiter banner */}
      {reactivatedWaiter && restaurant.slug && (() => {
        const waiterUrl = `${APP_ORIGIN}/${restaurant.slug}/waiter`;
        const shareMsg = `Hi ${reactivatedWaiter.name}! You've been reactivated on ${restaurant.name}.\n\n🔗 Link: ${waiterUrl}\n🔑 Code: ${reactivatedWaiter.access_code}\n\nOpen the link on your phone and enter the code to start receiving orders.`;
        return (
          <div className="bg-ad-paid/10 border border-ad-paid/20 rounded-2xl p-5 mb-6">
            <div className="flex items-start justify-between gap-4 mb-4">
              <p className="text-ad-paid text-sm font-semibold">Reactivated — {reactivatedWaiter.name}</p>
              <button onClick={() => setReactivatedWaiter(null)} className="text-ad-faint hover:text-ad-muted transition-colors shrink-0 p-1">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <div className="flex flex-col gap-2 mb-4">
              <div className="flex items-center gap-3 bg-black/20 rounded-xl px-4 py-2.5">
                <span className="text-ad-muted text-xs shrink-0">Login link:</span>
                <span className="text-ad-muted text-xs flex-1 truncate">{waiterUrl}</span>
              </div>
              <div className="flex items-center gap-3 bg-black/20 rounded-xl px-4 py-2.5">
                <span className="text-ad-muted text-xs shrink-0">New code:</span>
                <span className="text-foreground font-mono font-bold text-sm flex-1">{reactivatedWaiter.access_code}</span>
                <CopyButton text={reactivatedWaiter.access_code} />
              </div>
            </div>
            <CopyButton text={shareMsg} label="Copy message to send waiter" />
          </div>
        );
      })()}

      {loading ? (
        <div className="flex items-center gap-2 text-ad-muted text-sm">
          <span className="w-4 h-4 border-2 border-ad-muted border-t-transparent rounded-full animate-spin" />
          Loading staff…
        </div>
      ) : staff.length === 0 ? (
        <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-12 text-center">
          <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-ad-surface-2 flex items-center justify-center">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--ad-faint)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          </div>
          <h2 className="text-foreground text-lg font-semibold mb-2">No staff yet</h2>
          <p className="text-ad-muted text-sm mb-6">Add waiters and share their login code.</p>
          <button
            onClick={() => setModalOpen(true)}
            className="bg-brand hover:bg-brand-hover text-white text-sm font-semibold px-5 py-3 rounded-xl transition-colors"
          >
            + Add your first waiter
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">

          {/* Waiters */}
          {suspendWarning && (
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3 mb-2">
              <p className="text-amber-400 text-xs">{suspendWarning}</p>
            </div>
          )}
          {reactivateWarning && (
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3 mb-2">
              <p className="text-amber-400 text-xs">{reactivateWarning}</p>
            </div>
          )}
          {removeWarning && (
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3 mb-2">
              <p className="text-amber-400 text-xs">{removeWarning}</p>
            </div>
          )}

          {waiters.map(member => {
            const tables = (waiterTables[member.id] ?? []).sort((a, b) => a - b);
            const stats = waiterStats[member.id] ?? { orders: 0, revenue: 0 };
            const isSuspended = !!member.suspended_at;
            const confirming = confirmSuspend === member.id;
            const confirmingReactivate = confirmReactivate === member.id;
            const confirmingRemove = confirmRemove === member.id;
            const eligibility = removeEligibility[member.id];
            return (
              <div key={member.id} className={`border rounded-2xl p-5 ${isSuspended ? 'bg-ad-surface border-[var(--ad-border)] opacity-60' : 'bg-ad-surface border-[var(--ad-border)]'}`}>
                <div className="flex items-start justify-between gap-4 mb-3">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${isSuspended ? 'bg-white/[0.04]' : 'bg-brand/15'}`}>
                      <span className={`text-sm font-bold ${isSuspended ? 'text-ad-faint' : 'text-brand'}`}>
                        {(member.name || '?')[0].toUpperCase()}
                      </span>
                    </div>
                    <div>
                      {editingNameId === member.id ? (
                        <form
                          onSubmit={e => { e.preventDefault(); handleSaveName(member); }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={editNameValue}
                            onChange={e => setEditNameValue(e.target.value)}
                            autoFocus
                            className="bg-ad-surface border border-brand/40 rounded-lg px-2.5 py-1 text-foreground text-sm font-semibold outline-none focus:border-brand/70 transition-colors w-36"
                          />
                          <button
                            type="submit"
                            disabled={editNameSaving || !editNameValue.trim()}
                            className="text-xs font-semibold text-brand border border-brand/30 hover:bg-brand/10 px-2 py-1 rounded-lg transition-colors disabled:opacity-50"
                          >
                            {editNameSaving ? '…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => { setEditingNameId(null); setEditNameError(''); }}
                            className="text-ad-muted text-xs px-1.5 py-1 rounded-lg hover:text-ad-muted transition-colors"
                          >
                            ✕
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className={`text-sm font-semibold ${isSuspended ? 'text-ad-faint' : 'text-foreground'}`}>
                            {member.name || 'Unnamed'}
                          </span>
                          <button
                            onClick={() => { setEditingNameId(member.id); setEditNameValue(member.name); setEditNameError(''); }}
                            className="text-ad-faint hover:text-ad-muted transition-colors p-0.5"
                            title="Edit name"
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                              <path d="m18.5 2.5 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                            </svg>
                          </button>
                        </div>
                      )}
                      {editNameError && editingNameId === member.id && (
                        <p className="text-ad-urgent text-xs mt-1">{editNameError}</p>
                      )}
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className={`inline-block text-[12px] font-semibold px-2 py-0.5 rounded-full ${isSuspended ? 'bg-white/[0.04] text-ad-faint' : 'bg-brand/10 text-brand'}`}>
                          waiter
                        </span>
                        {isSuspended && (
                          <span className="inline-block text-xs font-semibold px-2 py-0.5 rounded-md bg-ad-urgent/10 text-ad-urgent border border-ad-urgent/20">
                            Suspended
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 flex flex-col items-end gap-2">
                    <Link
                      href={`/dashboard/staff/${member.id}`}
                      className="text-xs font-semibold text-ad-muted hover:text-foreground border border-[var(--ad-border-hi)] hover:bg-[var(--ad-hover)] px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap"
                    >
                      View report →
                    </Link>
                    {!isSuspended && (
                      <div className="text-right">
                        <p className="text-foreground text-sm font-semibold">{fmt(stats.revenue)}</p>
                        <p className="text-ad-muted text-xs">{stats.orders} order{stats.orders !== 1 ? 's' : ''} today</p>
                      </div>
                    )}
                  </div>
                </div>

                {!isSuspended && SHOW_TABLES && (
                  <p className="text-ad-muted text-xs mb-3">
                    {tables.length
                      ? 'Tables today: ' + tables.join(', ')
                      : 'No tables assigned today'}
                  </p>
                )}

                {/* Access code / action row */}
                <div className="flex items-center gap-2 flex-wrap">
                  {!isSuspended && (
                    <>
                      <span className="bg-ad-surface-2 border border-[var(--ad-border-hi)] text-foreground font-mono text-sm px-3 py-1.5 rounded-lg">
                        {member.access_code ?? 'No code'}
                      </span>
                      {member.access_code && <CopyButton text={member.access_code} />}
                      <button
                        onClick={() => handleRegenCode(member.id)}
                        className="px-2.5 py-1 rounded-lg text-xs font-medium bg-[var(--ad-hover)] text-ad-muted border border-[var(--ad-border-hi)] hover:bg-[var(--ad-hover)] transition-colors"
                      >
                        ↺ New code
                      </button>
                    </>
                  )}

                  {!isSuspended && !confirming && !confirmingRemove && (
                    <div className="flex items-center gap-2 ml-auto">
                      <button
                        onClick={() => { setConfirmSuspend(member.id); setSuspendWarning(null); setDialogVenueId(restaurant?.id ?? null); }}
                        className="min-h-11 px-3 py-2 rounded-lg text-xs font-medium border border-ad-urgent/20 text-ad-urgent hover:bg-ad-urgent/10 transition-colors flex items-center justify-center"
                      >
                        Suspend
                      </button>
                      <button
                        onClick={() => { setConfirmRemove(member.id); setRemoveWarning(null); checkRemoveEligibility(member.id); setDialogVenueId(restaurant?.id ?? null); }}
                        className="min-h-11 px-3 py-2 rounded-lg text-xs font-medium border border-[var(--ad-border-hi)] text-ad-muted hover:text-ad-muted hover:bg-[var(--ad-hover)] transition-colors flex items-center justify-center"
                      >
                        Remove…
                      </button>
                    </div>
                  )}

                  {!isSuspended && confirming && !confirmingRemove && (
                    <div className="flex items-center gap-2 ml-auto flex-wrap">
                      <span className="text-ad-muted-hi text-xs whitespace-nowrap">Suspend {member.name}?</span>
                      <button
                        onClick={() => handleSuspend(member)}
                        disabled={!!suspending[member.id]}
                        className="border border-ad-urgent/50 bg-ad-urgent/10 text-ad-urgent text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-ad-urgent/20 disabled:opacity-50 transition-colors min-h-11 flex items-center justify-center"
                      >
                        {suspending[member.id] ? 'Suspending…' : 'Yes, suspend'}
                      </button>
                      <button
                        onClick={() => setConfirmSuspend(null)}
                        className="text-ad-muted text-xs px-2 py-1.5 rounded-lg hover:text-ad-muted-hi transition-colors min-h-11 flex items-center justify-center"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {isSuspended && !confirmingReactivate && !confirmingRemove && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => { setConfirmReactivate(member.id); setReactivateWarning(null); setDialogVenueId(restaurant?.id ?? null); }}
                        className="min-h-11 px-3 py-2 rounded-lg text-xs font-medium border border-ad-paid/30 text-ad-paid hover:bg-ad-paid/10 transition-colors flex items-center justify-center"
                      >
                        Reactivate…
                      </button>
                      <button
                        onClick={() => { setConfirmRemove(member.id); setRemoveWarning(null); checkRemoveEligibility(member.id); setDialogVenueId(restaurant?.id ?? null); }}
                        className="min-h-11 px-3 py-2 rounded-lg text-xs font-medium border border-[var(--ad-border-hi)] text-ad-muted hover:text-ad-muted hover:bg-[var(--ad-hover)] transition-colors flex items-center justify-center"
                      >
                        Remove…
                      </button>
                    </div>
                  )}

                  {isSuspended && confirmingReactivate && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-ad-muted-hi text-xs whitespace-nowrap">Reactivate {member.name}?</span>
                      <button
                        onClick={() => handleReactivate(member)}
                        disabled={!!reactivating[member.id]}
                        className="border border-ad-paid/50 bg-ad-paid/10 text-ad-paid text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-ad-paid/20 disabled:opacity-50 transition-colors min-h-11 flex items-center justify-center"
                      >
                        {reactivating[member.id] ? 'Reactivating…' : 'Yes, reactivate'}
                      </button>
                      <button
                        onClick={() => setConfirmReactivate(null)}
                        className="text-ad-muted text-xs px-2 py-1.5 rounded-lg hover:text-ad-muted-hi transition-colors min-h-11 flex items-center justify-center"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                {/* Remove confirm block */}
                {confirmingRemove && (
                  <div className="mt-3 border-t border-[var(--ad-border)] pt-3">
                    {eligibility === 'checking' ? (
                      <p className="text-ad-muted text-xs">Checking records…</p>
                    ) : typeof eligibility === 'object' && eligibility.canDelete ? (
                      <>
                        <p className="text-ad-muted-hi text-xs mb-2.5">
                          Delete {member.name} permanently? This waiter has no past orders or records. Their account will be erased completely. This cannot be undone.
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            onClick={() => handleRemove(member)}
                            disabled={!!removing[member.id]}
                            className="border border-ad-urgent/50 bg-ad-urgent/10 text-ad-urgent text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-ad-urgent/20 disabled:opacity-50 transition-colors min-h-11 flex items-center justify-center"
                          >
                            {removing[member.id] ? 'Deleting…' : 'Yes, delete permanently'}
                          </button>
                          <button
                            onClick={() => { setConfirmRemove(null); setRemoveEligibility(prev => { const n = { ...prev }; delete n[member.id]; return n; }); }}
                            className="text-ad-muted text-xs px-2 py-1.5 rounded-lg hover:text-ad-muted-hi transition-colors min-h-11 flex items-center justify-center"
                          >
                            Cancel
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="text-ad-muted-hi text-xs mb-2.5">
                          Remove {member.name}? They will lose access immediately and disappear from this list. Their past orders will stay in your records with their name attached. You can see them under Past staff below.
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            onClick={() => handleRemove(member)}
                            disabled={!!removing[member.id]}
                            className="border border-amber-500/50 bg-amber-500/10 text-amber-400 text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-amber-500/20 disabled:opacity-50 transition-colors min-h-11 flex items-center justify-center"
                          >
                            {removing[member.id] ? 'Removing…' : 'Yes, remove'}
                          </button>
                          <button
                            onClick={() => { setConfirmRemove(null); setRemoveEligibility(prev => { const n = { ...prev }; delete n[member.id]; return n; }); }}
                            className="text-ad-muted text-xs px-2 py-1.5 rounded-lg hover:text-ad-muted-hi transition-colors min-h-11 flex items-center justify-center"
                          >
                            Cancel
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Managers */}
          {managers.map(member => (
            <div key={member.id} className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5 flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-[var(--ad-hover)] flex items-center justify-center shrink-0">
                <span className="text-ad-muted text-sm font-bold">
                  {(member.name || '?')[0].toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-foreground text-sm font-semibold">{member.name || 'Unnamed'}</p>
                <span className="inline-block mt-0.5 bg-white/[0.06] text-ad-muted text-[12px] font-semibold px-2 py-0.5 rounded-full">
                  manager
                </span>
              </div>
            </div>
          ))}

          {/* Past staff */}
          {removedWaiters.length > 0 && (
            <div className="mt-4">
              <p className="text-ad-muted text-xs font-semibold mb-2 px-1">Past staff</p>
              {removedWaiters.map(member => (
                <Link key={member.id} href={`/dashboard/staff/${member.id}`} className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl px-4 py-3 flex items-center gap-3 mb-2 hover:border-[var(--ad-border)] transition-colors">
                  <div className="w-8 h-8 rounded-full bg-[var(--ad-hover)] flex items-center justify-center shrink-0">
                    <span className="text-xs font-bold text-ad-faint">
                      {(member.name || '?')[0].toUpperCase()}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-ad-faint text-sm font-medium">{member.name || 'Unnamed'}</p>
                    <p className="text-ad-faint text-xs">
                      Removed {member.removed_at
                        ? new Date(member.removed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
                        : ''}
                    </p>
                  </div>
                  <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-[var(--ad-hover)] text-ad-faint shrink-0">
                    waiter
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add Manager Modal — owner-only; server enforces the restriction */}
      {managerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="bg-ad-surface-2 border border-[var(--ad-border-hi)] rounded-2xl w-full max-w-sm p-6">
            <h2 className="text-foreground text-lg font-semibold mb-1">Add Manager</h2>
            <p className="text-ad-muted text-xs mb-5">
              A manager can cancel orders, approve requests, pair screens, and suspend waiters.
              A login code will be generated.
            </p>

            <form onSubmit={handleCreateManager} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-ad-muted text-xs font-medium">Manager Name *</span>
                <input
                  type="text"
                  required
                  value={managerName}
                  onChange={e => setManagerName(e.target.value)}
                  placeholder="e.g. Adeola Obi"
                  autoFocus
                  className="bg-ad-surface border border-[var(--ad-border-hi)] rounded-xl px-4 py-3 text-foreground text-sm placeholder-ad-faint outline-none focus:border-brand/50 transition-colors"
                />
              </label>

              {managerError && (
                <p className="text-ad-urgent text-sm bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3">
                  {managerError}
                </p>
              )}

              <div className="flex gap-3 mt-1">
                <button
                  type="button"
                  onClick={() => setManagerModalOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-[var(--ad-border-hi)] text-ad-muted text-sm font-medium hover:bg-[var(--ad-hover)] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingManager}
                  className="flex-1 py-3 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {creatingManager ? 'Creating…' : 'Create Manager'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Waiter Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="bg-ad-surface-2 border border-[var(--ad-border-hi)] rounded-2xl w-full max-w-sm p-6">
            <h2 className="text-foreground text-lg font-semibold mb-1">Add Waiter</h2>
            <p className="text-ad-muted text-xs mb-5">A login code will be generated automatically.</p>

            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-ad-muted text-xs font-medium">Waiter Name *</span>
                <input
                  type="text"
                  required
                  value={waiterName}
                  onChange={e => setWaiterName(e.target.value)}
                  placeholder="e.g. Chidi Okafor"
                  autoFocus
                  className="bg-ad-surface border border-[var(--ad-border-hi)] rounded-xl px-4 py-3 text-foreground text-sm placeholder-ad-faint outline-none focus:border-brand/50 transition-colors"
                />
              </label>

              {addError && (
                <p className="text-ad-urgent text-sm bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3">
                  {addError}
                </p>
              )}

              <div className="flex gap-3 mt-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-[var(--ad-border-hi)] text-ad-muted text-sm font-medium hover:bg-[var(--ad-hover)] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="flex-1 py-3 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {creating ? 'Creating…' : 'Create Waiter'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
