'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant, useOwnedRestaurants } from '@/components/DashboardShell';
import { setActiveRestaurant } from '@/app/dashboard/actions';
import { SHOW_TABLES } from '@/lib/features';
import { resizeToWebP } from '@/lib/image';

function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
      <line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
      <circle cx="12" cy="12" r="3"/>
    </svg>
  );
}

type RestaurantSettings = {
  name: string;
  tagline: string;
  whatsapp: string;
  address: string;
  phone: string;
  accent_color: string;
  max_tables_per_waiter: number;
  menu_theme: string;
};

type AlertSettings = {
  staff_phones:      boolean;
  sound:             boolean;
  allow_call_waiter: boolean;
};

const MENU_DESIGNS = [
  {
    value: 'nightlife-dark',
    label: 'New dark menu (current default)',
    description: 'Deep navy and bright cyan, with a photo header and moving category tiles.',
  },
  {
    value: 'heritage-gold',
    label: 'Heritage gold',
    description: 'Deep forest green and gold, with category lists that open one at a time.',
  },
  {
    value: 'pure-luxury',
    label: 'Pure luxury',
    description: 'Near black and champagne gold, clean and minimal.',
  },
  {
    value: 'street-energy',
    label: 'Street energy',
    description: 'Deep navy and vibrant orange, bold and urban.',
  },
  {
    value: 'tropical-bright',
    label: 'Tropical bright',
    description: 'Light mint green and white, fresh and bright.',
  },
  {
    value: 'cafe-light',
    label: 'Cafe light',
    description: 'Warm cream and forest green, light and easy to read.',
  },
  {
    value: 'custom',
    label: 'Custom accent',
    description: 'The dark menu using your own brand accent colour.',
  },
];

const ALERT_DB_KEY: Record<keyof AlertSettings, string> = {
  staff_phones:      'alert_staff_phones',
  sound:             'alert_sound',
  allow_call_waiter: 'allow_call_waiter',
};

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

type Device = {
  id: string;
  name: string;
  station_type: string;
  last_seen_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type HeroSlide = {
  id: string;
  image_url: string;
  caption: string | null;
  show_until: string | null;
  sort_order: number;
  created_at: string;
};

function StatusMsg({ status, errorText }: { status: SaveStatus; errorText: string }) {
  if (status === 'idle') return null;
  if (status === 'saving') return <span className="text-ad-muted text-sm">Saving…</span>;
  if (status === 'error') return <span className="text-ad-urgent text-sm">{errorText}</span>;
  return <span className="text-ad-paid text-sm">Saved!</span>;
}

export default function SettingsPage() {
  const restaurant = useRestaurant();
  const ownedRestaurants = useOwnedRestaurants();
  const router = useRouter();

  // Section routing
  const [section, setSection] = useState('restaurant');
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('section') || 'restaurant';
    setSection(s);
  }, []);
  function goSection(s: string) {
    setSection(s);
    router.replace(`/dashboard/settings?section=${s}`, { scroll: false });
  }

  // Restaurant settings state
  const [settings, setSettings] = useState<RestaurantSettings>({
    name: '', tagline: '', whatsapp: '', address: '', phone: '',
    accent_color: '#C41E3A', max_tables_per_waiter: 3, menu_theme: 'nightlife-dark',
  });
  const [restStatus, setRestStatus] = useState<SaveStatus>('idle');
  const [restError, setRestError] = useState('');

  // Alert settings state
  const [alerts, setAlerts] = useState<AlertSettings>({ staff_phones: false, sound: true, allow_call_waiter: false });
  const [canManageAlerts, setCanManageAlerts] = useState(false);
  const [alertStatus, setAlertStatus] = useState<SaveStatus>('idle');
  const [alertError, setAlertError] = useState('');


  // Account state
  const [userEmail, setUserEmail] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [accountStatus, setAccountStatus] = useState<SaveStatus>('idle');
  const [accountMsg, setAccountMsg] = useState('');
  const [accountIsError, setAccountIsError] = useState(false);

  // Station screens / devices
  const [devices, setDevices]             = useState<Device[]>([]);
  const [pairingCode, setPairingCode]     = useState<string | null>(null);
  const [pairingExpiry, setPairingExpiry] = useState<string | null>(null);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [codeError, setCodeError]         = useState('');
  const [revoking, setRevoking]           = useState<Record<string, boolean>>({});
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [revokeError, setRevokeError]     = useState('');
  const [copiedCode, setCopiedCode]       = useState(false);
  const [copiedLink, setCopiedLink]       = useState(false);

  // Delete account
  const [deleteOpen, setDeleteOpen]       = useState(false);
  const [deleteInput, setDeleteInput]     = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError]     = useState('');

  // Delete this venue (only shown when owner has >1 venue)
  const [deleteVenueOpen, setDeleteVenueOpen]           = useState(false);
  const [deleteVenueInput, setDeleteVenueInput]         = useState('');
  const [deleteVenueLoading, setDeleteVenueLoading]     = useState(false);
  const [deleteVenueError, setDeleteVenueError]         = useState('');
  const [deleteVenuePreview, setDeleteVenuePreview]     = useState<{tbl: string; cnt: number}[] | null>(null);
  const [deleteVenuePreviewErr, setDeleteVenuePreviewErr] = useState('');
  const [deleteVenueAcked, setDeleteVenueAcked]         = useState(false);

  // Hero slides
  const [isOwner, setIsOwner]                           = useState(false);
  const [slides, setSlides]                             = useState<HeroSlide[]>([]);
  const [slidesLoading, setSlidesLoading]               = useState(false);
  const [uploadingSlide, setUploadingSlide]             = useState(false);
  const [slideError, setSlideError]                     = useState('');
  const [confirmDeleteSlide, setConfirmDeleteSlide]     = useState<string | null>(null);
  const [newCaption, setNewCaption]                     = useState('');
  const [newShowUntil, setNewShowUntil]                 = useState('');
  const [editingSlide, setEditingSlide]                 = useState<string | null>(null);
  const [editCaption, setEditCaption]                   = useState('');
  const [editShowUntil, setEditShowUntil]               = useState('');

  const load = useCallback(async (restaurantId: string) => {
    setRestStatus('idle');
    setRestError('');
    setAlertStatus('idle');
    setAlertError('');
    setCodeError('');
    setRevokeError('');
    setConfirmRevoke(null);
    setRevoking({});
    setCopiedCode(false);
    setCopiedLink(false);
    setSlidesLoading(true);
    setSlides([]);
    setSlideError('');
    setConfirmDeleteSlide(null);
    setEditingSlide(null);
    const supabase = createClient();
    const [{ data }, authResult, devResult, pcResult, slidesResult] = await Promise.all([
      supabase
        .from('restaurants')
        .select('name, tagline, whatsapp, address, phone, accent_color, max_tables_per_waiter, menu_theme, alert_staff_phones, alert_sound, allow_call_waiter, owner_id')
        .eq('id', restaurantId)
        .single(),
      supabase.auth.getUser(),
      supabase
        .from('devices')
        .select('id, name, station_type, last_seen_at, revoked_at, created_at')
        .eq('restaurant_id', restaurantId)
        .order('created_at'),
      supabase
        .from('device_pairing_codes')
        .select('code, expires_at')
        .eq('restaurant_id', restaurantId)
        .is('used_at', null)
        .gte('expires_at', new Date().toISOString())
        .maybeSingle(),
      supabase
        .from('hero_slides')
        .select('id, image_url, caption, show_until, sort_order, created_at')
        .eq('restaurant_id', restaurantId)
        .order('sort_order')
        .order('created_at')
        .limit(8),
    ]);

    setDevices(devResult.data ?? []);
    setSlides((slidesResult.data ?? []) as HeroSlide[]);
    setSlidesLoading(false);
    setPairingCode(pcResult.data?.code ?? null);
    setPairingExpiry(pcResult.data?.expires_at ?? null);

    const user = authResult.data.user;
    if (user) setUserEmail(user.email ?? '');

    if (data) {
      setSettings({
        name: data.name ?? '',
        tagline: data.tagline ?? '',
        whatsapp: data.whatsapp ?? '',
        address: (data as { address?: string }).address ?? '',
        phone: (data as { phone?: string }).phone ?? '',
        accent_color: data.accent_color ?? '#C41E3A',
        max_tables_per_waiter: data.max_tables_per_waiter ?? 3,
        menu_theme: data.menu_theme ?? 'nightlife-dark',
      });

      const loaded: AlertSettings = {
        staff_phones:      data.alert_staff_phones ?? false,
        sound:             data.alert_sound ?? true,
        allow_call_waiter: (data as { allow_call_waiter?: boolean }).allow_call_waiter ?? false,
      };
      setAlerts(loaded);

      if (user) {
        const ownerCheck = (data as { owner_id?: string }).owner_id === user.id;
        setIsOwner(ownerCheck);
        if (ownerCheck) {
          setCanManageAlerts(true);
        } else {
          const { data: staffRow } = await supabase
            .from('staff')
            .select('role')
            .eq('id', user.id)
            .maybeSingle();
          setCanManageAlerts(staffRow?.role === 'manager');
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!restaurant) return;
    load(restaurant.id);
  }, [restaurant, load]);

  async function handleSaveRestaurant(e: React.FormEvent) {
    e.preventDefault();
    if (!restaurant) return;
    setRestStatus('saving');
    setRestError('');

    const supabase = createClient();
    const { error } = await supabase.from('restaurants').update({
      name: settings.name,
      tagline: settings.tagline,
      whatsapp: settings.whatsapp,
      address: settings.address || null,
      phone: settings.phone || null,
      max_tables_per_waiter: settings.max_tables_per_waiter,
      menu_theme: settings.menu_theme,
    }).eq('id', restaurant.id);

    if (error) {
      setRestError('Failed to save — please try again.');
      setRestStatus('error');
    } else {
      setRestStatus('saved');
      setTimeout(() => setRestStatus('idle'), 3000);
    }
  }

  async function handleAlertToggle(key: keyof AlertSettings, value: boolean) {
    if (!restaurant) return;
    const next = { ...alerts, [key]: value };
    setAlerts(next);
    setAlertStatus('saving');
    setAlertError('');
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await supabase.from('restaurants').update({ [ALERT_DB_KEY[key]]: value } as any).eq('id', restaurant.id);
    if (error) {
      setAlerts(prev => ({ ...prev, [key]: !value }));
      setAlertError('Failed to save — try again.');
      setAlertStatus('error');
    } else {
      setAlertStatus('saved');
      setTimeout(() => setAlertStatus('idle'), 2000);
    }
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    setAccountMsg('');
    setAccountIsError(false);

    if (!newEmail && !newPassword) {
      setAccountMsg('Enter a new email or password to update.');
      setAccountIsError(true);
      return;
    }
    if (newPassword && newPassword.length < 8) {
      setAccountMsg('Password must be at least 8 characters.');
      setAccountIsError(true);
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      setAccountMsg('Passwords do not match.');
      setAccountIsError(true);
      return;
    }
    if (newPassword && !currentPassword) {
      setAccountMsg('Enter your current password to set a new one.');
      setAccountIsError(true);
      return;
    }

    setAccountStatus('saving');
    const supabase = createClient();

    // Verify current password before allowing a password change
    if (newPassword) {
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: userEmail.replace(' (pending confirmation)', ''),
        password: currentPassword,
      });
      if (verifyErr) {
        setAccountMsg('Current password is incorrect.');
        setAccountIsError(true);
        setAccountStatus('idle');
        return;
      }
    }

    const updates: { email?: string; password?: string } = {};
    if (newEmail) updates.email = newEmail;
    if (newPassword) updates.password = newPassword;

    const { error } = await supabase.auth.updateUser(updates);
    if (error) {
      setAccountMsg(error.message);
      setAccountIsError(true);
      setAccountStatus('idle');
    } else {
      const msg = newEmail
        ? 'Done! Check your new email address to confirm the change.'
        : 'Password updated successfully.';
      setAccountMsg(msg);
      setAccountIsError(false);
      setAccountStatus('idle');
      if (newEmail) setUserEmail(newEmail + ' (pending confirmation)');
      setNewEmail('');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => setAccountMsg(''), 5000);
    }
  }

  async function handleDeleteAccount() {
    if (deleteInput !== 'DELETE') return;
    setDeleteLoading(true);
    setDeleteError('');

    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setDeleteError('Session expired — refresh and try again.'); setDeleteLoading(false); return; }

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/delete-account`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${session.access_token}` },
        }
      );
      const data = await res.json();
      if (!res.ok || data.error) {
        setDeleteError(data.error || 'Failed to delete account. Try again or contact support.');
        setDeleteLoading(false);
        return;
      }

      await supabase.auth.signOut();
      router.push('/signup');
    } catch {
      setDeleteError('Network error — check your connection and try again.');
      setDeleteLoading(false);
    }
  }

  async function openDeleteVenueModal() {
    if (!restaurant) return;
    setDeleteVenueOpen(true);
    setDeleteVenueInput('');
    setDeleteVenueError('');
    setDeleteVenueAcked(false);
    setDeleteVenuePreview(null);
    setDeleteVenuePreviewErr('');

    const supabase = createClient();
    const { data, error } = await supabase.rpc('venue_delete_preview', {
      p_restaurant_id: restaurant.id,
    });

    if (error) {
      setDeleteVenuePreviewErr('Could not load preview — ' + error.message);
      return;
    }
    setDeleteVenuePreview((data as {tbl: string; cnt: number}[]) ?? []);
  }

  async function handleDeleteVenue() {
    if (!restaurant || deleteVenueInput !== restaurant.name) return;
    setDeleteVenueLoading(true);
    setDeleteVenueError('');

    const supabase = createClient();
    const { error } = await supabase.rpc('delete_venue', {
      p_restaurant_id: restaurant.id,
    });

    if (error) {
      const msg =
        error.message === 'not_venue_owner'       ? 'You do not own this venue.' :
        error.message === 'only_venue'            ? 'You cannot delete your only venue. Use Delete my account to remove everything.' :
        error.message === 'venue_has_real_orders' ? 'This venue has real orders and cannot be deleted.' :
        'Failed to delete venue — try again or contact support.';
      setDeleteVenueError(msg);
      setDeleteVenueLoading(false);
      return;
    }

    // Switch the active venue cookie to any remaining venue before reloading.
    const remaining = ownedRestaurants.find(r => r.id !== restaurant.id);
    if (remaining) {
      await setActiveRestaurant(remaining.id);
    }
    router.refresh();
  }

  async function handleGenerateCode() {
    if (!restaurant) return;
    setGeneratingCode(true);
    setCodeError('');
    const supabase = createClient();
    const { data, error } = await supabase.rpc('create_pairing_code', {
      p_restaurant_id: restaurant.id,
    });
    if (error) {
      console.error('[create_pairing_code]', error.code, error.message, error.details);
      if (error.code === '42501') {
        setCodeError('You do not have permission to do this.');
      } else if ((error.message ?? '').includes('active_code_exists')) {
        setCodeError('There is already an active screen code for this venue.');
      } else {
        setCodeError('Could not generate a code. Please try again.');
      }
    } else if (data?.[0]) {
      setPairingCode(data[0].code);
      setPairingExpiry(data[0].expires_at);
    }
    setGeneratingCode(false);
  }

  async function handleRevoke(deviceId: string) {
    if (!restaurant) return;
    setRevoking(prev => ({ ...prev, [deviceId]: true }));
    setRevokeError('');
    const supabase = createClient();
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('devices')
      .update({ revoked_at: now })
      .eq('id', deviceId)
      .eq('restaurant_id', restaurant.id);
    if (!error) {
      setDevices(prev => prev.map(d => d.id === deviceId ? { ...d, revoked_at: now } : d));
    } else {
      setRevokeError(error.code === '42501' ? 'You do not have permission to do this.' : 'Failed to disconnect — please try again.');
    }
    setRevoking(prev => { const n = { ...prev }; delete n[deviceId]; return n; });
  }

  async function handleSlideUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !restaurant) return;
    if (slides.length >= 8) { setSlideError('Maximum 8 photos reached.'); return; }
    setUploadingSlide(true);
    setSlideError('');
    try {
      const resized = await resizeToWebP(file, 1600, 0.82);
      const supabase = createClient();
      const fileId = crypto.randomUUID();
      const path = `venue/${restaurant.id}/${fileId}.webp`;
      const { error: uploadError } = await supabase.storage
        .from('menu-images')
        .upload(path, resized, { contentType: 'image/webp' });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage.from('menu-images').getPublicUrl(path);
      const nextOrder = slides.reduce((m, s) => Math.max(m, s.sort_order), -1) + 1;
      const { data: inserted, error: dbError } = await supabase
        .from('hero_slides')
        .insert({
          restaurant_id: restaurant.id,
          image_url: publicUrl,
          caption: newCaption.trim() || null,
          show_until: newShowUntil || null,
          sort_order: nextOrder,
        })
        .select('id, image_url, caption, show_until, sort_order, created_at')
        .single();
      if (dbError) throw dbError;
      setSlides(prev => [...prev, inserted as HeroSlide]);
      setNewCaption('');
      setNewShowUntil('');
    } catch (err) {
      console.error('[hero_slides upload]', err);
      setSlideError('Upload failed — please try again.');
    } finally {
      setUploadingSlide(false);
      e.target.value = '';
    }
  }

  async function handleMoveSlide(id: string, dir: 'up' | 'down') {
    const idx = slides.findIndex(s => s.id === id);
    if (idx === -1) return;
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= slides.length) return;
    const a = slides[idx];
    const b = slides[swapIdx];
    const supabase = createClient();
    if (a.sort_order === b.sort_order) {
      const renumbered = slides.map((s, i) => ({ ...s, sort_order: i }));
      setSlides(renumbered);
      await Promise.all(renumbered.map((s, i) =>
        supabase.from('hero_slides').update({ sort_order: i }).eq('id', s.id)
      ));
    } else {
      const reordered = slides.map(s =>
        s.id === a.id ? { ...s, sort_order: b.sort_order } :
        s.id === b.id ? { ...s, sort_order: a.sort_order } : s
      );
      reordered.sort((x, y) => x.sort_order - y.sort_order || x.created_at.localeCompare(y.created_at));
      setSlides(reordered);
      await Promise.all([
        supabase.from('hero_slides').update({ sort_order: b.sort_order }).eq('id', a.id),
        supabase.from('hero_slides').update({ sort_order: a.sort_order }).eq('id', b.id),
      ]);
    }
  }

  async function handleDeleteSlide(slide: HeroSlide) {
    setConfirmDeleteSlide(null);
    const supabase = createClient();
    try {
      const match = slide.image_url.match(/\/menu-images\/(.+)$/);
      if (match) await supabase.storage.from('menu-images').remove([match[1]]);
    } catch { /* storage delete failure is non-fatal */ }
    await supabase.from('hero_slides').delete().eq('id', slide.id);
    setSlides(prev => prev.filter(s => s.id !== slide.id));
  }

  async function handleUpdateSlide(id: string) {
    const supabase = createClient();
    const { error } = await supabase
      .from('hero_slides')
      .update({ caption: editCaption.trim() || null, show_until: editShowUntil || null })
      .eq('id', id);
    if (!error) {
      setSlides(prev => prev.map(s =>
        s.id === id ? { ...s, caption: editCaption.trim() || null, show_until: editShowUntil || null } : s
      ));
      setEditingSlide(null);
    }
  }

  if (!restaurant) return null;

  return (
    <div className="p-8 max-w-2xl mx-auto">
      <div className="mb-5">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-ad-muted text-sm mt-1">{restaurant.name}</p>
      </div>

      {/* ── Section tabs ── */}
      <nav className="flex -mx-4 md:-mx-8 px-4 md:px-8 mb-6 border-b border-[var(--ad-border)] overflow-x-auto">
        {([
          { key: 'restaurant', label: 'Business',  show: true,             urgent: false },
          { key: 'alerts',     label: 'Alerts',    show: canManageAlerts,  urgent: false },
          { key: 'screens',    label: 'Screens',   show: canManageAlerts,  urgent: false },
          { key: 'photos',     label: 'Menu header', show: canManageAlerts,  urgent: false },
          { key: 'account',    label: 'Account',   show: true,             urgent: false },
          { key: 'delete',     label: 'Danger',    show: true,             urgent: true  },
        ] as const).filter(t => t.show).map(t => (
          <button
            key={t.key}
            type="button"
            onClick={() => goSection(t.key)}
            className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors -mb-px ${
              section === t.key
                ? (t.urgent ? 'border-ad-urgent text-ad-urgent' : 'border-brand text-foreground')
                : 'border-transparent text-ad-muted hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* ── Restaurant settings ── */}
      {section === 'restaurant' && (
      <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-6 mb-6">
        <h2 className="text-foreground text-sm font-semibold mb-5">Your business</h2>

        <form onSubmit={handleSaveRestaurant} className="flex flex-col gap-5">

          <Field label="Business name">
            <input
              type="text"
              value={settings.name}
              onChange={e => setSettings(s => ({ ...s, name: e.target.value }))}
              placeholder="Nnewi Buka"
              className={inputCls}
            />
          </Field>

          <Field label="Tagline" hint="Shown on your customer menu">
            <input
              type="text"
              value={settings.tagline}
              onChange={e => setSettings(s => ({ ...s, tagline: e.target.value }))}
              placeholder="Authentic Nigerian flavours"
              className={inputCls}
            />
          </Field>

          <Field label="WhatsApp number" hint="For order notifications (include country code)">
            <input
              type="text"
              value={settings.whatsapp}
              onChange={e => setSettings(s => ({ ...s, whatsapp: e.target.value }))}
              placeholder="+2349023049395"
              className={inputCls}
            />
          </Field>

          <Field label="Address" hint="Shown on your customer menu (optional)">
            <input
              type="text"
              value={settings.address}
              onChange={e => setSettings(s => ({ ...s, address: e.target.value }))}
              placeholder="12 Nkemdirim Road, Nnewi"
              className={inputCls}
            />
          </Field>

          <Field label="Phone number" hint="Shown on your customer menu (optional)">
            <input
              type="text"
              value={settings.phone}
              onChange={e => setSettings(s => ({ ...s, phone: e.target.value }))}
              placeholder="+2348012345678"
              className={inputCls}
            />
          </Field>

          <Field label="Menu design" hint="How your customer menu looks when they open it">
            <select
              value={settings.menu_theme}
              onChange={e => setSettings(s => ({ ...s, menu_theme: e.target.value }))}
              className={inputCls}
            >
              {MENU_DESIGNS.map(design => (
                <option key={design.value} value={design.value}>
                  {design.label}: {design.description}
                </option>
              ))}
            </select>
            <span className="text-ad-faint text-xs">
              {MENU_DESIGNS.find(design => design.value === settings.menu_theme)?.description
                ?? 'Choose the look for your customer menu.'}
            </span>
          </Field>

          {SHOW_TABLES && (
            <Field label="Max Tables Per Waiter" hint="Soft cap — you'll be asked to confirm if exceeded">
              <input
                type="number"
                min={1}
                max={20}
                value={settings.max_tables_per_waiter}
                onChange={e => setSettings(s => ({ ...s, max_tables_per_waiter: Number(e.target.value) }))}
                className={`${inputCls} w-24`}
              />
            </Field>
          )}

          <div className="flex items-center gap-4 pt-1">
            <button
              type="submit"
              disabled={restStatus === 'saving'}
              className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors"
            >
              {restStatus === 'saving' ? 'Saving…' : 'Save changes'}
            </button>
            <StatusMsg status={restStatus} errorText={restError} />
          </div>
        </form>
      </section>
      )}

      {/* ── Alerts ── */}
      {section === 'alerts' && canManageAlerts && (
        <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-6 mb-6">
          <div className="flex items-start justify-between mb-5">
            <div>
              <h2 className="text-foreground text-sm font-semibold">Alerts</h2>
              <p className="text-ad-faint text-xs mt-0.5">How staff are notified of new orders and waiter calls</p>
            </div>
            <StatusMsg status={alertStatus} errorText={alertError} />
          </div>

          <div className="flex flex-col gap-5">
            <AlertToggle
              label="Send alerts to staff phones"
              hint="Sends a push notification to all logged-in staff browsers"
              checked={alerts.staff_phones}
              onChange={v => handleAlertToggle('staff_phones', v)}
            />
            <AlertToggle
              label="Play a sound for new orders"
              hint="Plays a chime in the admin dashboard when a new order arrives"
              checked={alerts.sound}
              onChange={v => handleAlertToggle('sound', v)}
            />
            <AlertToggle
              label="Let customers call a waiter from their phone"
              hint="Shows the Call Waiter button on your customer menu. Off by default."
              checked={alerts.allow_call_waiter}
              onChange={v => handleAlertToggle('allow_call_waiter', v)}
            />
          </div>
        </section>
      )}

      {/* ── Station Screens ── */}
      {section === 'screens' && canManageAlerts && (
        <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-6 mb-6">
          <div className="flex items-start justify-between mb-5">
            <div>
              <h2 className="text-foreground text-sm font-semibold">Bar screens</h2>
              <p className="text-ad-faint text-xs mt-0.5">Paired bar and kitchen screens</p>
            </div>
            <button
              type="button"
              onClick={handleGenerateCode}
              disabled={generatingCode}
              className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-colors"
            >
              {generatingCode ? 'Generating…' : 'New screen code'}
            </button>
          </div>

          {pairingCode && pairingExpiry && new Date(pairingExpiry) > new Date() && (
            <div className="bg-ad-surface border border-brand/20 rounded-xl p-4 mb-5">
              <p className="text-ad-muted text-xs mb-2 font-medium">Screen code — valid for 10 minutes</p>
              <div className="flex items-center justify-center gap-2">
                <p className="text-foreground text-4xl font-black tracking-[0.25em] font-mono text-center py-2">{pairingCode}</p>
                <button
                  type="button"
                  onClick={() => { navigator.clipboard.writeText(pairingCode); setCopiedCode(true); setTimeout(() => setCopiedCode(false), 2000); }}
                  className="flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-ad-muted hover:text-foreground hover:bg-[var(--ad-hover)] transition-colors flex-shrink-0"
                  title="Copy code"
                  aria-label="Copy screen code"
                >
                  {copiedCode ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="9" width="13" height="13" rx="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                  )}
                </button>
              </div>
              <p className="text-ad-muted text-sm text-center mt-3 mb-2">
                Open this address on the bar tablet, then enter the code:
              </p>
              <div className="flex items-center justify-center gap-2">
                <p className="text-foreground text-xl font-mono font-semibold text-center select-all break-all">
                  app.virtualwaitress.com/bar
                </p>
                <button
                  type="button"
                  onClick={() => { navigator.clipboard.writeText('https://app.virtualwaitress.com/bar'); setCopiedLink(true); setTimeout(() => setCopiedLink(false), 2000); }}
                  className="flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-ad-muted hover:text-foreground hover:bg-[var(--ad-hover)] transition-colors flex-shrink-0"
                  title="Copy link"
                  aria-label="Copy pairing link"
                >
                  {copiedLink ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="9" width="13" height="13" rx="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
          )}

          {codeError && (
            <p className="text-amber-400 text-xs bg-amber-400/10 border border-amber-400/20 rounded-xl px-3 py-2 mb-4">
              {codeError}
            </p>
          )}

          {devices.length === 0 ? (
            <p className="text-ad-faint text-sm">No screens connected yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {devices.map(device => {
                const isActive = !device.revoked_at;
                const confirming = confirmRevoke === device.id;
                return (
                  <div
                    key={device.id}
                    className={`flex items-center justify-between gap-4 px-4 py-3 rounded-xl border ${isActive ? 'bg-ad-surface border-[var(--ad-border)]' : 'bg-background border-[var(--ad-border)] opacity-60'}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full flex-shrink-0 ${isActive ? 'bg-ad-paid' : 'bg-ad-faint'}`} />
                        <span className={`text-sm font-medium truncate ${isActive ? 'text-ad-muted-hi' : 'text-ad-faint'}`}>{device.name}</span>
                        <span className="text-ad-faint text-xs capitalize">{device.station_type}</span>
                      </div>
                      {device.last_seen_at && (
                        <p className="text-ad-faint text-xs mt-0.5 ml-4">
                          Last seen {new Date(device.last_seen_at).toLocaleString()}
                        </p>
                      )}
                    </div>
                    {!isActive && (
                      <span className="flex-shrink-0 text-xs font-semibold px-2.5 py-1 rounded-md bg-ad-urgent/10 text-ad-urgent border border-ad-urgent/20">
                        Disconnected
                      </span>
                    )}
                    {isActive && !confirming && (
                      <button
                        type="button"
                        onClick={() => setConfirmRevoke(device.id)}
                        className="flex-shrink-0 border border-ad-urgent/30 text-ad-urgent text-xs font-medium px-3 py-1.5 rounded-lg hover:bg-ad-urgent/10 transition-colors"
                      >
                        Disconnect
                      </button>
                    )}
                    {isActive && confirming && (
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="text-ad-muted-hi text-xs whitespace-nowrap">Disconnect {device.name}?</span>
                        <button
                          type="button"
                          onClick={() => { setConfirmRevoke(null); handleRevoke(device.id); }}
                          disabled={!!revoking[device.id]}
                          className="border border-ad-urgent/50 bg-ad-urgent/10 text-ad-urgent text-xs font-semibold px-3 py-1.5 rounded-lg hover:bg-ad-urgent/20 disabled:opacity-50 transition-colors"
                        >
                          {revoking[device.id] ? 'Disconnecting…' : 'Yes, disconnect'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevoke(null)}
                          className="text-ad-muted text-xs px-2 py-1.5 rounded-lg hover:text-ad-muted-hi transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {revokeError && (
            <p className="text-amber-400 text-xs bg-amber-400/10 border border-amber-400/20 rounded-xl px-3 py-2 mt-3">
              {revokeError}
            </p>
          )}
        </section>
      )}

      {/* ── Menu header images and flyers ── */}
      {section === 'photos' && (
      <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-6 mb-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-foreground text-sm font-semibold">Menu header</h2>
          <span className="text-ad-faint text-xs">{slides.length} / 8</span>
        </div>
        <p className="text-ad-muted text-xs leading-relaxed mb-5">
          These appear at the top of your menu, large, behind your venue name. Use a photograph of your place, or a flyer for a show. A flyer can be given a date and will come down by itself after that.
        </p>

        {slideError && (
          <p className="text-ad-urgent text-sm mb-4 bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3">{slideError}</p>
        )}

        {slidesLoading ? (
          <p className="text-ad-muted text-sm">Loading…</p>
        ) : (
          <>
            {slides.length > 0 && (
              <div className="flex flex-col gap-3 mb-5">
                {slides.map((slide, idx) => {
                  const today = new Date().toISOString().split('T')[0];
                  const expired = slide.show_until !== null && slide.show_until < today;
                  const isEditing = editingSlide === slide.id;
                  return (
                    <div key={slide.id} className="border border-[var(--ad-border)] rounded-xl p-3 flex gap-3">
                      <img src={slide.image_url} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0 bg-white/5" />
                      <div className="flex-1 min-w-0">
                        {isEditing ? (
                          <div className="flex flex-col gap-2">
                            <input type="text" value={editCaption} onChange={e => setEditCaption(e.target.value)} placeholder="Caption (optional)" className={inputCls} />
                            <input type="date" value={editShowUntil} onChange={e => setEditShowUntil(e.target.value)} className={inputCls} />
                            <div className="flex gap-2 mt-1">
                              <button type="button" onClick={() => handleUpdateSlide(slide.id)} className="px-3 py-1.5 text-xs font-semibold bg-brand hover:bg-brand/90 text-white rounded-lg transition-colors">Save</button>
                              <button type="button" onClick={() => setEditingSlide(null)} className="px-3 py-1.5 text-xs font-medium text-ad-muted border border-[var(--ad-border-hi)] rounded-lg hover:text-foreground transition-colors">Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="text-foreground text-sm truncate">
                              {slide.caption ? slide.caption : <span className="text-ad-faint italic text-sm">No caption</span>}
                            </p>
                            <p className={`text-xs mt-0.5 ${expired ? 'text-amber-500' : 'text-ad-muted'}`}>
                              {slide.show_until
                                ? (expired ? `Expired · ${slide.show_until}` : `Until ${slide.show_until}`)
                                : 'Permanent'}
                            </p>
                          </>
                        )}
                      </div>
                      {isOwner && !isEditing && (
                        <div className="flex flex-col gap-1 items-end shrink-0">
                          <div className="flex gap-0.5">
                            <button type="button" onClick={() => handleMoveSlide(slide.id, 'up')} disabled={idx === 0} className="p-1.5 text-ad-muted hover:text-foreground disabled:opacity-25 transition-colors" aria-label="Move up">
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
                            </button>
                            <button type="button" onClick={() => handleMoveSlide(slide.id, 'down')} disabled={idx === slides.length - 1} className="p-1.5 text-ad-muted hover:text-foreground disabled:opacity-25 transition-colors" aria-label="Move down">
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                            </button>
                          </div>
                          <button type="button" onClick={() => { setEditingSlide(slide.id); setEditCaption(slide.caption ?? ''); setEditShowUntil(slide.show_until ?? ''); }} className="p-1.5 text-ad-muted hover:text-foreground transition-colors" aria-label="Edit">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                          </button>
                          {confirmDeleteSlide === slide.id ? (
                            <div className="flex gap-1">
                              <button type="button" onClick={() => handleDeleteSlide(slide)} className="px-2 py-1 text-xs font-semibold bg-ad-urgent hover:bg-ad-urgent-hi text-white rounded-lg transition-colors">Remove</button>
                              <button type="button" onClick={() => setConfirmDeleteSlide(null)} className="px-2 py-1 text-xs font-medium text-ad-muted border border-[var(--ad-border-hi)] rounded-lg transition-colors">Keep</button>
                            </div>
                          ) : (
                            <button type="button" onClick={() => setConfirmDeleteSlide(slide.id)} className="p-1.5 text-ad-muted hover:text-ad-urgent transition-colors" aria-label="Remove photo">
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {isOwner && slides.length < 8 && (
              <div className="border border-dashed border-[var(--ad-border-hi)] rounded-xl p-5">
                <p className="text-ad-muted text-xs font-medium mb-3">
                  {slides.length === 0 ? 'No menu header images yet. Add your first one.' : 'Add another photo or flyer'}
                </p>
                <div className="flex flex-col gap-3">
                  <input type="text" value={newCaption} onChange={e => setNewCaption(e.target.value)} placeholder="Caption (optional)" className={inputCls} />
                  <label className="flex flex-col gap-1">
                    <span className="text-ad-faint text-xs">Show until (optional — leave blank for a permanent photo)</span>
                    <input type="date" value={newShowUntil} onChange={e => setNewShowUntil(e.target.value)} className={inputCls} />
                  </label>
                  <label className="relative cursor-pointer">
                    <input type="file" accept="image/*" className="sr-only" disabled={uploadingSlide} onChange={handleSlideUpload} />
                    <span className={`flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold transition-colors ${uploadingSlide ? 'bg-brand/40 text-white/60 cursor-not-allowed' : 'bg-brand hover:bg-brand/90 text-white'}`}>
                      {uploadingSlide ? 'Uploading…' : (
                        <>
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                          Choose photo
                        </>
                      )}
                    </span>
                  </label>
                </div>
              </div>
            )}

            {isOwner && slides.length >= 8 && (
              <p className="text-center text-ad-muted text-sm py-3">Maximum 8 photos reached. Remove one to add another.</p>
            )}
          </>
        )}
      </section>
      )}

      {/* ── My Account ── */}
      {section === 'account' && (
      <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-6">
        <h2 className="text-foreground text-sm font-semibold mb-1">My account</h2>
        {userEmail && (
          <p className="text-ad-muted text-xs mb-5">Signed in as: {userEmail}</p>
        )}

        <form onSubmit={handleSaveAccount} className="flex flex-col gap-4">

          <Field label="New email" hint="Leave blank to keep current email">
            <input
              type="email"
              value={newEmail}
              onChange={e => setNewEmail(e.target.value)}
              placeholder="new@example.com"
              autoComplete="email"
              className={inputCls}
            />
          </Field>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-ad-muted text-xs font-medium uppercase tracking-wider">Current Password</span>
              <a href="/reset-password" className="text-ad-muted hover:text-brand text-xs transition-colors">Forgot password?</a>
            </div>
            <span className="text-ad-faint text-xs -mt-0.5">Required to set a new password</span>
            <div className="relative">
              <input
                type={showCurrentPass ? 'text' : 'password'}
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                placeholder="Your current password"
                autoComplete="current-password"
                className={`${inputCls} pr-11`}
              />
              <button type="button" onClick={() => setShowCurrentPass(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ad-faint hover:text-ad-muted transition-colors p-1">
                <EyeIcon open={showCurrentPass} />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-ad-muted text-xs font-medium uppercase tracking-wider">New Password</span>
            <span className="text-ad-faint text-xs -mt-0.5">Minimum 8 characters — leave blank to keep current</span>
            <div className="relative">
              <input
                type={showNewPass ? 'text' : 'password'}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                className={`${inputCls} pr-11`}
              />
              <button type="button" onClick={() => setShowNewPass(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ad-faint hover:text-ad-muted transition-colors p-1">
                <EyeIcon open={showNewPass} />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-ad-muted text-xs font-medium uppercase tracking-wider">Confirm New Password</span>
            <div className="relative">
              <input
                type={showConfirmPass ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                className={`${inputCls} pr-11`}
              />
              <button type="button" onClick={() => setShowConfirmPass(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ad-faint hover:text-ad-muted transition-colors p-1">
                <EyeIcon open={showConfirmPass} />
              </button>
            </div>
          </div>

          {accountMsg && (
            <p className={`text-sm px-4 py-3 rounded-xl border ${
              accountIsError
                ? 'text-ad-urgent bg-ad-urgent/10 border-ad-urgent/20'
                : 'text-ad-paid bg-ad-paid/10 border-ad-paid/20'
            }`}>
              {accountMsg}
            </p>
          )}

          <div className="pt-1">
            <button
              type="submit"
              disabled={accountStatus === 'saving'}
              className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors"
            >
              {accountStatus === 'saving' ? 'Updating…' : 'Update account'}
            </button>
          </div>
        </form>
      </section>
      )}

      {/* ── Danger Zone ── */}
      {section === 'delete' && (
      <section className="bg-ad-surface border border-ad-urgent/20 rounded-2xl p-6 mt-6">
        <h2 className="text-ad-urgent text-sm font-semibold mb-1">Delete</h2>
        <p className="text-ad-muted text-xs mb-5">
          Permanent actions. These cannot be undone.
        </p>
        <div className="flex flex-col gap-3">
          {ownedRestaurants.length > 1 && (
            <div className="flex items-center justify-between gap-4 py-3 border-b border-[var(--ad-border)]">
              <div>
                <p className="text-ad-muted-hi text-sm font-medium">Delete this venue</p>
                <p className="text-ad-faint text-xs mt-0.5">Remove {restaurant?.name} and all its data. Only available when you have no real orders.</p>
              </div>
              <button
                type="button"
                onClick={openDeleteVenueModal}
                className="shrink-0 border border-ad-urgent/40 text-ad-urgent text-sm font-medium px-4 py-2 rounded-xl hover:bg-ad-urgent/10 transition-colors"
              >
                Delete venue
              </button>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="text-ad-muted-hi text-sm font-medium">Delete my account</p>
              <p className="text-ad-faint text-xs mt-0.5">Permanently delete your account and all venue data.</p>
            </div>
            <button
              type="button"
              onClick={() => { setDeleteOpen(true); setDeleteInput(''); setDeleteError(''); }}
              className="shrink-0 border border-ad-urgent/40 text-ad-urgent text-sm font-medium px-4 py-2 rounded-xl hover:bg-ad-urgent/10 transition-colors"
            >
              Delete account
            </button>
          </div>
        </div>
      </section>
      )}

      {/* ── Delete confirmation modal ── */}
      {deleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="bg-ad-surface-2 border border-[var(--ad-border-hi)] rounded-2xl w-full max-w-sm p-6">
            <h2 className="text-foreground text-lg font-semibold mb-2">Delete account?</h2>
            <p className="text-ad-muted text-sm mb-1 leading-relaxed">
              This will permanently delete:
            </p>
            <ul className="text-ad-muted text-sm mb-5 list-disc list-inside space-y-0.5 leading-relaxed">
              <li>Your business profile and settings</li>
              <li>All menu items and categories</li>
              <li>All tables, staff, and orders</li>
              <li>Your login account</li>
            </ul>
            <p className="text-ad-muted text-sm mb-3">
              Type <span className="text-ad-urgent font-mono font-bold">DELETE</span> to confirm:
            </p>
            <input
              type="text"
              value={deleteInput}
              onChange={e => setDeleteInput(e.target.value)}
              placeholder="DELETE"
              autoFocus
              className="bg-ad-surface border border-[var(--ad-border-hi)] rounded-xl px-4 py-3 text-foreground text-sm placeholder-ad-faint outline-none focus:border-ad-urgent/40 transition-colors w-full mb-4 font-mono"
            />
            {deleteError && (
              <p className="text-ad-urgent text-sm mb-4 bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3">
                {deleteError}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={deleteLoading}
                className="flex-1 py-3 rounded-xl border border-[var(--ad-border-hi)] text-ad-muted text-sm font-medium hover:bg-[var(--ad-hover)] disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={deleteInput !== 'DELETE' || deleteLoading}
                className="flex-1 py-3 rounded-xl bg-ad-urgent hover:bg-ad-urgent-hi disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
              >
                {deleteLoading ? 'Deleting…' : 'Delete everything'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete venue confirmation modal ── */}
      {deleteVenueOpen && restaurant && (() => {
        const preview = deleteVenuePreview;
        const previewMap = Object.fromEntries((preview ?? []).map(r => [r.tbl, r.cnt]));
        const needsAck = (previewMap['staff'] ?? 0) > 0
                      || (previewMap['devices'] ?? 0) > 0
                      || (previewMap['open_tabs'] ?? 0) > 0;
        const ackSatisfied = !needsAck || deleteVenueAcked;
        const realOrders = previewMap['real_orders'] ?? 0;
        // Exclude real_orders and open_tabs from the general count list —
        // real_orders gets its own prominent row; open_tabs feeds the ack text.
        const nonZero = (preview ?? []).filter(r => r.cnt > 0 && r.tbl !== 'open_tabs' && r.tbl !== 'real_orders');
        const ackParts: string[] = [];
        if ((previewMap['staff'] ?? 0) > 0) ackParts.push(`${previewMap['staff']} staff member${previewMap['staff'] !== 1 ? 's' : ''}`);
        if ((previewMap['devices'] ?? 0) > 0) ackParts.push(`${previewMap['devices']} paired device${previewMap['devices'] !== 1 ? 's' : ''}`);
        if ((previewMap['open_tabs'] ?? 0) > 0) ackParts.push(`${previewMap['open_tabs']} open tab${previewMap['open_tabs'] !== 1 ? 's' : ''}`);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
            <div className="bg-ad-surface-2 border border-[var(--ad-border-hi)] rounded-2xl w-full max-w-sm p-6 max-h-[90vh] overflow-y-auto">
              <h2 className="text-foreground text-lg font-semibold mb-1">Delete {restaurant.name}?</h2>
              <p className="text-ad-muted text-sm mb-4 leading-relaxed">
                Your other venues are not affected.
              </p>

              {/* Preview counts */}
              {!preview && !deleteVenuePreviewErr && (
                <p className="text-ad-faint text-sm mb-4">Loading…</p>
              )}
              {deleteVenuePreviewErr && (
                <div className="mb-4">
                  <p className="text-ad-urgent text-sm bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3 mb-2">
                    {deleteVenuePreviewErr}
                  </p>
                  <button
                    type="button"
                    onClick={openDeleteVenueModal}
                    className="text-ad-muted text-sm underline underline-offset-2 hover:text-ad-muted-hi transition-colors"
                  >
                    Try again
                  </button>
                </div>
              )}
              {/* Real orders row — always shown when preview is loaded.
                  Zero means deletion will proceed; non-zero means delete_venue
                  will refuse with venue_has_real_orders. */}
              {preview && (
                realOrders > 0 ? (
                  <div className="mb-3 px-4 py-3 rounded-xl border border-[var(--ad-border-hi)] bg-ad-surface text-sm text-ad-muted">
                    <span className="font-semibold text-ad-muted-hi">{realOrders} real order{realOrders !== 1 ? 's' : ''}.</span>{' '}
                    This venue is protected and cannot be deleted.
                  </div>
                ) : (
                  <div className="mb-3 px-4 py-3 rounded-xl border border-ad-urgent/30 bg-ad-urgent/10 text-sm text-foreground">
                    <span className="font-semibold">No real orders.</span>{' '}
                    Confirming will permanently delete this venue and everything in it.
                  </div>
                )
              )}
              {preview && nonZero.length > 0 && (
                <div className="mb-4 bg-ad-surface border border-[var(--ad-border)] rounded-xl px-4 py-3">
                  <p className="text-ad-muted text-xs font-medium mb-2">What will be deleted</p>
                  <div className="space-y-1">
                    {nonZero.map(r => (
                      <div key={r.tbl} className="flex justify-between text-sm">
                        <span className="text-ad-muted-hi">{r.tbl.replace(/_/g, ' ')}</span>
                        <span className="text-foreground font-mono font-semibold tabular-nums">{r.cnt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {preview && nonZero.length === 0 && (
                <div className="mb-4 bg-ad-surface border border-[var(--ad-border)] rounded-xl px-4 py-3">
                  <p className="text-ad-faint text-sm">This venue has no data beyond the venue record itself.</p>
                </div>
              )}

              {/* Secondary acknowledgement for staff / devices / open tabs */}
              {preview && needsAck && (
                <label className="flex items-start gap-3 mb-4 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={deleteVenueAcked}
                    onChange={e => setDeleteVenueAcked(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-ad-urgent"
                  />
                  <span className="text-ad-muted-hi text-sm leading-relaxed">
                    I understand this will permanently delete {ackParts.join(', ')}.
                  </span>
                </label>
              )}

              {/* Venue name confirmation — only shown after ack if required */}
              {preview && ackSatisfied && (
                <>
                  <p className="text-ad-muted text-sm mb-3">
                    Type <span className="text-ad-urgent font-mono font-bold">{restaurant.name}</span> to confirm:
                  </p>
                  <input
                    type="text"
                    value={deleteVenueInput}
                    onChange={e => setDeleteVenueInput(e.target.value)}
                    placeholder={restaurant.name}
                    className="bg-ad-surface border border-[var(--ad-border-hi)] rounded-xl px-4 py-3 text-foreground text-sm placeholder-ad-faint outline-none focus:border-ad-urgent/40 transition-colors w-full mb-4"
                  />
                </>
              )}

              {deleteVenueError && (
                <p className="text-ad-urgent text-sm mb-4 bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3">
                  {deleteVenueError}
                </p>
              )}

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setDeleteVenueOpen(false)}
                  disabled={deleteVenueLoading}
                  className="flex-1 py-3 rounded-xl border border-[var(--ad-border-hi)] text-ad-muted text-sm font-medium hover:bg-[var(--ad-hover)] disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDeleteVenue}
                  disabled={!preview || !ackSatisfied || deleteVenueInput !== restaurant.name || deleteVenueLoading}
                  className="flex-1 py-3 rounded-xl bg-ad-urgent hover:bg-ad-urgent-hi disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
                >
                  {deleteVenueLoading ? 'Deleting…' : 'Delete venue'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

const inputCls = 'bg-ad-surface border border-[var(--ad-border-hi)] rounded-xl px-4 py-3 text-foreground text-sm placeholder-ad-faint outline-none focus:border-brand/50 transition-colors w-full';

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-ad-muted text-xs font-medium">{label}</span>
      {hint && <span className="text-ad-faint text-xs -mt-0.5">{hint}</span>}
      {children}
    </label>
  );
}

function AlertToggle({ label, hint, checked, onChange }: {
  label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full flex items-start justify-between gap-4 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/50 rounded-xl"
    >
      <div className="min-w-0">
        <p className="text-ad-muted-hi text-sm font-medium">{label}</p>
        {hint && <p className="text-ad-faint text-xs mt-0.5 leading-relaxed">{hint}</p>}
      </div>
      <span className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${
        checked ? 'bg-brand' : 'bg-white/[0.12]'
      }`}>
        <span className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform absolute top-0.5 ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`} />
      </span>
    </button>
  );
}
