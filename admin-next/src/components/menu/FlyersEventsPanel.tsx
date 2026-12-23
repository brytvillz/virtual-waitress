'use client';

import { useEffect, useState, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';
import { resizeToWebP } from '@/lib/image';

type Slide = {
  id: string; image_url: string; caption: string | null; title: string | null;
  description: string | null; event_date: string | null; start_time: string | null;
  end_time: string | null; entry_info: string | null; show_until: string | null;
  is_published: boolean | null; sort_order: number; created_at: string;
};

const inputCls = 'bg-ad-surface border border-[var(--ad-border-hi)] rounded-xl px-4 py-3 text-foreground text-sm placeholder-ad-faint outline-none focus:border-brand/50 transition-colors w-full';

export default function FlyersEventsPanel() {
  const restaurant = useRestaurant();
  const [slides, setSlides] = useState<Slide[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: '', description: '', event_date: '', start_time: '', end_time: '',
    entry_info: '', show_until: '', is_published: true, caption: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [existingImage, setExistingImage] = useState('');
  const [pendingRemove, setPendingRemove] = useState<Slide | null>(null);

  const load = useCallback(async (rid: string) => {
    const supabase = createClient();
    const { data } = await supabase.from('hero_slides').select('*').eq('restaurant_id', rid).order('sort_order').order('created_at');
    setSlides((data ?? []) as Slide[]);
    setLoading(false);
  }, []);

  useEffect(() => { if (restaurant) load(restaurant.id); }, [restaurant, load]);

  function reset() {
    setEditingId(null); setFile(null); setPreview(''); setExistingImage('');
    setForm({ title: '', description: '', event_date: '', start_time: '', end_time: '', entry_info: '', show_until: '', is_published: true, caption: '' });
  }
  function edit(s: Slide) {
    setEditingId(s.id); setFile(null); setPreview(s.image_url); setExistingImage(s.image_url);
    setForm({
      title: s.title ?? s.caption ?? '', description: s.description ?? '', event_date: s.event_date ?? '',
      start_time: s.start_time ?? '', end_time: s.end_time ?? '', entry_info: s.entry_info ?? '',
      show_until: s.show_until ?? '', is_published: s.is_published !== false, caption: s.caption ?? '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!restaurant) return;
    if (!file && !existingImage) { setError('Choose a flyer image first.'); return; }
    if (!form.title.trim()) { setError('Enter an event title.'); return; }
    setSaving(true); setError('');
    try {
      const supabase = createClient();
      let imageUrl = existingImage;
      if (file) {
        const resized = await resizeToWebP(file, 1600, 0.82);
        const isWebp = resized.type === 'image/webp';
        const path = `venue/${restaurant.id}/${crypto.randomUUID()}.${isWebp ? 'webp' : 'jpg'}`;
        const contentType = isWebp ? 'image/webp' : 'image/jpeg';
        const { error: upErr } = await supabase.storage.from('menu-images').upload(path, resized, { contentType });
        if (upErr) throw upErr;
        imageUrl = supabase.storage.from('menu-images').getPublicUrl(path).data.publicUrl;
      }
      const payload = {
        restaurant_id: restaurant.id,
        image_url: imageUrl,
        caption: form.caption.trim() || null,
        title: form.title.trim(),
        description: form.description.trim() || null,
        event_date: form.event_date || null,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        entry_info: form.entry_info.trim() || null,
        show_until: form.show_until || null,
        is_published: form.is_published,
      };
      if (editingId) {
        const { error: err } = await supabase.from('hero_slides').update(payload).eq('id', editingId);
        if (err) throw err;
      } else {
        if (slides.length >= 8) { setError('Maximum 8 flyers reached. Remove one first.'); setSaving(false); return; }
        const nextOrder = slides.reduce((m, s) => Math.max(m, s.sort_order), -1) + 1;
        const { error: err } = await supabase.from('hero_slides').insert({ ...payload, sort_order: nextOrder });
        if (err) throw err;
      }
      await load(restaurant.id);
      reset();
    } catch {
      setError('Could not save the flyer. Please try again.');
    } finally { setSaving(false); }
  }

  async function remove(s: Slide) {
    const supabase = createClient();
    try {
      const match = s.image_url.match(/\/menu-images\/(.+)$/);
      if (match) await supabase.storage.from('menu-images').remove([match[1]]);
    } catch { /* non-fatal */ }
    await supabase.from('hero_slides').delete().eq('id', s.id);
    if (editingId === s.id) reset();
    if (restaurant) load(restaurant.id);
  }

  async function move(s: Slide, dir: -1 | 1) {
    const idx = slides.findIndex(x => x.id === s.id);
    const swap = slides[idx + dir];
    if (!swap) return;
    const supabase = createClient();
    await Promise.all([
      supabase.from('hero_slides').update({ sort_order: swap.sort_order }).eq('id', s.id),
      supabase.from('hero_slides').update({ sort_order: s.sort_order }).eq('id', swap.id),
    ]);
    if (restaurant) load(restaurant.id);
  }

  if (!restaurant) return null;

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">Flyers &amp; events</h1>
        <p className="text-ad-muted text-sm mt-1">Upload show flyers. The flyer image is shown whole on the menu with nothing over it; the details appear separately beneath it.</p>
      </div>

      <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5 mb-6">
        <h2 className="text-foreground text-sm font-semibold mb-4">{editingId ? 'Edit flyer' : 'Add a flyer'}</h2>
        {error && <p className="text-ad-urgent text-sm mb-4 bg-ad-urgent/10 border border-ad-urgent/20 rounded-xl px-4 py-3">{error}</p>}
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="border border-dashed border-[var(--ad-border-hi)] rounded-xl p-4 flex flex-col sm:flex-row gap-4">
            <div className="w-full sm:w-36 shrink-0 bg-background border border-[var(--ad-border)] rounded-lg p-2">
              {preview ? <img src={preview} alt="Flyer preview" className="block w-full h-auto object-contain rounded" /> : <p className="text-ad-faint text-xs text-center py-8">No image yet</p>}
            </div>
            <div className="flex-1 flex flex-col gap-2">
              <label className="inline-flex self-start cursor-pointer items-center justify-center bg-brand hover:bg-brand-hover text-white text-sm font-semibold px-4 py-2.5 rounded-xl">
                {file || existingImage ? 'Change flyer image' : 'Choose flyer image'}
                <input
                  type="file" accept="image/*" className="sr-only"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setFile(f); setPreview(URL.createObjectURL(f));
                  }}
                />
              </label>
              <p className="text-ad-faint text-xs leading-relaxed"><strong className="text-ad-muted">Full image, never cropped.</strong> Nothing is placed over the flyer on the menu.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-ad-muted text-xs font-medium">Event title</span>
              <input className={inputCls} value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="e.g. New Year Pool Party" />
            </label>
            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-ad-muted text-xs font-medium">Short description</span>
              <textarea className={`${inputCls} min-h-20`} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="One or two sentences customers see under the flyer." />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-ad-muted text-xs font-medium">Event date</span>
              <input type="date" className={inputCls} value={form.event_date} onChange={e => setForm(f => ({ ...f, event_date: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-ad-muted text-xs font-medium">Entry / ticket details (optional)</span>
              <input className={inputCls} value={form.entry_info} onChange={e => setForm(f => ({ ...f, entry_info: e.target.value }))} placeholder="e.g. Free entry" />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-ad-muted text-xs font-medium">Start time</span>
              <input type="time" className={inputCls} value={form.start_time} onChange={e => setForm(f => ({ ...f, start_time: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-ad-muted text-xs font-medium">End time</span>
              <input type="time" className={inputCls} value={form.end_time} onChange={e => setForm(f => ({ ...f, end_time: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-ad-muted text-xs font-medium">Stop showing after (optional)</span>
              <input type="date" className={inputCls} value={form.show_until} onChange={e => setForm(f => ({ ...f, show_until: e.target.value }))} />
              <span className="text-ad-faint text-xs">Leave blank to keep it until you remove it.</span>
            </label>
            <label className="flex items-center gap-3 pt-6">
              <input type="checkbox" checked={form.is_published} onChange={e => setForm(f => ({ ...f, is_published: e.target.checked }))} className="w-4 h-4 accent-[var(--brand)]" />
              <span className="text-ad-muted text-xs font-medium">Show on the customer menu now</span>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors">
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Save event'}
            </button>
            {editingId && <button type="button" onClick={reset} className="border border-[var(--ad-border-hi)] text-ad-muted text-sm px-4 py-2.5 rounded-xl">Cancel</button>}
          </div>
        </form>
      </section>

      <section className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-foreground text-sm font-semibold">Current flyers</h2>
          <span className="text-ad-faint text-xs">{slides.length} / 8</span>
        </div>
        {loading ? <p className="text-ad-muted text-sm">Loading…</p> : slides.length === 0 ? (
          <p className="text-ad-faint text-sm">No flyers yet. Add your first event above.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {slides.map((s, idx) => (
              <div key={s.id} className="border border-[var(--ad-border)] rounded-xl p-3 flex flex-col sm:flex-row gap-3">
                <div className="flex gap-3 min-w-0 flex-1">
                  <img src={s.image_url} alt="" className="w-14 h-20 rounded-lg object-contain bg-background shrink-0 border border-[var(--ad-border)]" />
                  <div className="flex-1 min-w-0">
                    <p className="text-foreground text-sm font-medium truncate">{s.title || s.caption || 'Untitled flyer'}</p>
                    <p className="text-ad-muted text-xs mt-0.5">{s.event_date || 'No date'}{s.start_time ? ` · ${s.start_time}` : ''}{s.is_published === false ? ' · Hidden' : ''}</p>
                    {s.description && <p className="text-ad-faint text-xs mt-1 line-clamp-2">{s.description}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-stretch sm:shrink-0">
                  <div className="flex gap-2">
                    <button type="button" onClick={() => move(s, -1)} disabled={idx === 0} aria-label={`Move ${s.title || 'flyer'} up`} className="min-h-11 min-w-11 px-2 py-2 text-xs text-ad-muted border border-[var(--ad-border)] rounded-lg disabled:opacity-30 flex items-center justify-center">↑</button>
                    <button type="button" onClick={() => move(s, 1)} disabled={idx === slides.length - 1} aria-label={`Move ${s.title || 'flyer'} down`} className="min-h-11 min-w-11 px-2 py-2 text-xs text-ad-muted border border-[var(--ad-border)] rounded-lg disabled:opacity-30 flex items-center justify-center">↓</button>
                  </div>
                  <button type="button" onClick={() => edit(s)} className="min-h-11 px-3 py-2 text-xs text-ad-muted border border-[var(--ad-border-hi)] rounded-lg hover:bg-[var(--ad-hover)] hover:text-foreground flex items-center justify-center">Edit</button>
                  <button type="button" onClick={() => setPendingRemove(s)} className="min-h-11 px-3 py-2 text-xs text-ad-urgent border border-ad-urgent/30 rounded-lg hover:bg-ad-urgent/10 flex items-center justify-center">Remove</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {pendingRemove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" role="dialog" aria-modal="true" aria-label="Remove flyer">
          <div className="bg-ad-surface-2 border border-[var(--ad-border-hi)] rounded-2xl w-full max-w-sm p-6">
            <h2 className="text-foreground text-lg font-semibold mb-2">Remove flyer?</h2>
            <p className="text-ad-muted text-sm mb-5">
              Remove “{pendingRemove.title || pendingRemove.caption || 'this flyer'}”? It will disappear from the customer menu. This cannot be undone.
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={() => setPendingRemove(null)} className="flex-1 min-h-11 px-4 rounded-xl border border-[var(--ad-border-hi)] text-ad-muted text-sm font-medium hover:bg-[var(--ad-hover)] transition-colors">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { const s = pendingRemove; setPendingRemove(null); remove(s); }}
                className="flex-1 min-h-11 px-4 rounded-xl border border-ad-urgent/50 bg-ad-urgent/10 text-ad-urgent text-sm font-semibold hover:bg-ad-urgent/20 transition-colors"
              >
                Remove flyer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
