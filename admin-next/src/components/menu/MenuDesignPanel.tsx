'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';

const DESIGNS = [
  { value: 'poolside-pop', label: 'Poolside Pop (default)', description: 'Turquoise, coral and sunny yellow. Wave header, flyer card and category tiles that open a sliding bottom sheet.', colors: ['#0798ae', '#ff6c5c', '#ffd05a', '#fff8e9'] },
  { value: 'vinyl-lounge', label: 'Vinyl Lounge', description: 'Cream, cherry red and teal. Framed poster flyer, ticket details and record-sleeve categories that open a bottom sheet.', colors: ['#f3e7d4', '#d8412f', '#0d6965', '#c69734'] },
  { value: 'neon-marquee', label: 'Neon Marquee', description: 'Black, hot pink, cyan and acid lime. Late-night club poster style with neon category tiles.', colors: ['#07050c', '#ff2e93', '#52e7ff', '#d8ff3e'] },
  { value: 'after-hours-editorial', label: 'After Hours Editorial', description: 'Charcoal, warm bone and burnt orange. Magazine layout with serif headlines and a numbered category list.', colors: ['#0e0d0b', '#f2e8d5', '#ff6a3d', '#a7a27d'] },
  { value: 'acid-brutalist', label: 'Acid Brutalist', description: 'Acid yellow, cobalt blue and raw black borders. Oversized type and a full-screen category stage.', colors: ['#0a0a0a', '#f2ff00', '#183cff', '#fafaf5'] },
];

export default function MenuDesignPanel() {
  const restaurant = useRestaurant();
  const [theme, setTheme] = useState('poolside-pop');
  const [savedTheme, setSavedTheme] = useState('poolside-pop');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!restaurant) return;
    const supabase = createClient();
    supabase.from('restaurants').select('menu_theme').eq('id', restaurant.id).single().then(({ data }) => {
      const t = (data as { menu_theme?: string } | null)?.menu_theme ?? 'poolside-pop';
      const valid = DESIGNS.some(d => d.value === t) ? t : 'poolside-pop';
      setTheme(valid);
      setSavedTheme(valid);
      setLoading(false);
    });
  }, [restaurant]);

  async function save() {
    if (!restaurant) return;
    setStatus('saving');
    setError('');
    const supabase = createClient();
    const { error } = await supabase.from('restaurants').update({ menu_theme: theme }).eq('id', restaurant.id);
    if (error) {
      setError('Failed to save the menu design. Please try again.');
      setStatus('error');
    } else {
      setSavedTheme(theme);
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 2500);
    }
  }

  if (!restaurant) return null;

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">Menu design</h1>
        <p className="text-ad-muted text-sm mt-1">Choose how customers see your menu. Poolside Pop is the default for every venue.</p>
      </div>
      {loading ? (
        <p className="text-ad-muted text-sm">Loading…</p>
      ) : (
        <>
          <div className="grid gap-3">
            {DESIGNS.map(d => {
              const selected = theme === d.value;
              return (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => { setTheme(d.value); setStatus('idle'); }}
                  className={`text-left bg-ad-surface border rounded-2xl p-4 flex gap-4 items-start transition-colors ${
                    selected ? 'border-brand ring-1 ring-brand/40' : 'border-[var(--ad-border)] hover:border-[var(--ad-border-hi)]'
                  }`}
                >
                  <span className="flex w-16 h-16 rounded-xl overflow-hidden shrink-0 border border-[var(--ad-border)]">
                    {d.colors.map(c => <span key={c} className="flex-1" style={{ background: c }} />)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="text-foreground text-sm font-semibold">{d.label}</span>
                      {savedTheme === d.value && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-ad-paid/10 text-ad-paid">Current</span>}
                    </span>
                    <span className="block text-ad-muted text-xs mt-1 leading-relaxed">{d.description}</span>
                  </span>
                  <span className={`w-4 h-4 rounded-full border-2 shrink-0 mt-1 ${selected ? 'border-brand bg-brand' : 'border-[var(--ad-border-hi)]'}`} />
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-3 mt-5">
            <button
              type="button"
              onClick={save}
              disabled={status === 'saving' || theme === savedTheme}
              className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors"
            >
              {status === 'saving' ? 'Saving…' : 'Save design'}
            </button>
            {status === 'saved' && <span className="text-ad-paid text-sm">Saved!</span>}
            {status === 'error' && <span className="text-ad-urgent text-sm">{error}</span>}
          </div>
        </>
      )}
    </div>
  );
}
