'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRestaurant } from '@/components/DashboardShell';
import CopyButton from '@/components/CopyButton';
import { SHOW_TABLES } from '@/lib/features';

const APP_ORIGIN = 'https://app.virtualwaitress.com';
const WA = 'https://wa.me/2347018814381';

type Table = { table_number: number };

function qrUrl(slug: string, tableNumber: number) {
  return `${APP_ORIGIN}/${slug}/${tableNumber}`;
}

function qrImageSrc(url: string) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=6&color=1A1A1A&bgcolor=FFF8F0&data=${encodeURIComponent(url)}`;
}

export default function QrPage() {
  const restaurant = useRestaurant();
  const [tables, setTables] = useState<Table[]>([]);
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);

  function toSlug(str: string) {
    return str.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  const load = useCallback(async (restaurantId: string) => {
    const supabase = createClient();
    const { data: rest } = await supabase
      .from('restaurants').select('slug, name, tagline').eq('id', restaurantId).single();
    if (rest) {
      setName(rest.name ?? 'Restaurant');
      setTagline(rest.tagline ?? '');

      if (rest.slug) {
        setSlug(rest.slug);
      } else {
        const base = toSlug(rest.name ?? 'restaurant') || 'restaurant';
        let candidate = base;
        let counter = 2;
        while (true) {
          const { data: existing } = await supabase
            .from('restaurants')
            .select('id')
            .eq('slug', candidate)
            .maybeSingle();
          if (!existing) break;
          candidate = `${base}-${counter++}`;
        }
        await supabase.from('restaurants').update({ slug: candidate }).eq('id', restaurantId);
        setSlug(candidate);
      }
    }
    if (SHOW_TABLES) {
      const { data: tbls } = await supabase
        .from('tables').select('table_number').eq('restaurant_id', restaurantId).order('table_number');
      setTables((tbls ?? []) as Table[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!restaurant) return;
    load(restaurant.id);
  }, [restaurant, load]);

  function handlePrint() {
    const tableNums = tables.map(t => t.table_number).join(',');
    const params = new URLSearchParams({ r: slug, name, tagline, tables: tableNums });
    window.open(`${APP_ORIGIN}/qr-cards?${params.toString()}`, '_blank');
  }

  async function downloadQr() {
    if (!menuUrl || !name) return;
    setDownloading(true);
    try {
      const W = 1000;
      const H = 1300;
      const QR_SIZE = 700;
      const PAD = 70;
      const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif`;

      // Fetch QR image: black on white, no built-in margin
      const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=${QR_SIZE}x${QR_SIZE}&margin=0&color=000000&bgcolor=ffffff&data=${encodeURIComponent(menuUrl)}`;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Failed to load QR image'));
        img.src = qrSrc;
      });

      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;

      // White background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      // Venue name: shrink to fit, then word-wrap
      let fontSize = 72;
      ctx.font = `bold ${fontSize}px ${FONT}`;
      while (ctx.measureText(name).width > W - PAD * 2 && fontSize > 32) {
        fontSize -= 4;
        ctx.font = `bold ${fontSize}px ${FONT}`;
      }
      const lineHeight = fontSize * 1.25;
      const words = name.split(' ');
      const nameLines: string[] = [];
      let cur = '';
      for (const w of words) {
        const test = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(test).width > W - PAD * 2 && cur) {
          nameLines.push(cur);
          cur = w;
        } else {
          cur = test;
        }
      }
      if (cur) nameLines.push(cur);

      ctx.fillStyle = '#000000';
      const nameY = 90;
      nameLines.forEach((line, i) => ctx.fillText(line, W / 2, nameY + i * lineHeight));

      // QR code
      const qrY = nameY + nameLines.length * lineHeight + 60;
      ctx.drawImage(img, (W - QR_SIZE) / 2, qrY, QR_SIZE, QR_SIZE);

      // "Scan to see our menu"
      ctx.fillStyle = '#1a1a1a';
      ctx.font = `500 36px ${FONT}`;
      ctx.fillText('Scan to see our menu', W / 2, qrY + QR_SIZE + 55);

      // "Powered by Virtual Waitress"
      ctx.fillStyle = '#999999';
      ctx.font = `400 22px ${FONT}`;
      ctx.fillText('Powered by Virtual Waitress', W / 2, H - 55);

      // Trigger download
      const safeName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'venue';
      const a = document.createElement('a');
      a.download = `${safeName}-menu-qr.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    } catch {
      alert('Download failed. Check your connection and try again.');
    } finally {
      setDownloading(false);
    }
  }

  if (!restaurant) return null;

  const menuUrl = slug ? `${APP_ORIGIN}/${slug}/1` : '';

  return (
    <div className="p-8 max-w-5xl mx-auto">

      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-foreground text-2xl font-bold tracking-tight">QR Code</h1>
          <p className="text-ad-muted text-sm mt-1">Customers scan to view your menu</p>
        </div>
        {SHOW_TABLES && tables.length > 0 && (
          <button
            onClick={handlePrint}
            className="bg-brand hover:bg-brand-hover text-white text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors"
          >
            Print QR Cards
          </button>
        )}
      </div>

      {/* ── Menu link bar ───────────────────────────────────────────── */}
      {menuUrl && (
        <div className="bg-ad-surface border border-[var(--ad-border)] rounded-xl px-4 py-3 flex items-center gap-3 mb-8 flex-wrap">
          <span className="text-ad-muted text-xs font-medium shrink-0">Your menu link:</span>
          <a
            href={menuUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-ad-muted text-xs hover:text-foreground transition-colors flex-1 truncate"
          >
            {menuUrl}
          </a>
          <CopyButton text={menuUrl} />
        </div>
      )}

      {loading || !slug ? (
        <div className="flex items-center gap-2 text-ad-muted text-sm">
          <span className="w-4 h-4 border-2 border-ad-muted border-t-transparent rounded-full animate-spin" />
          Loading…
        </div>
      ) : !SHOW_TABLES ? (
        /* ── Single venue QR code ──────────────────────────────────── */
        <div className="flex justify-start">
          <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-6 flex flex-col items-center gap-3 w-56">
            <div className="w-full aspect-square rounded-xl overflow-hidden bg-ad-surface">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrImageSrc(menuUrl)}
                alt="QR code for your menu"
                className="w-full h-full object-contain"
              />
            </div>
            <p className="text-foreground text-sm font-semibold">Your menu code</p>
            <CopyButton text={menuUrl} label="Copy link" />
            <button
              onClick={downloadQr}
              disabled={downloading}
              className="flex items-center gap-1.5 justify-center w-full text-ad-muted hover:text-foreground text-xs font-medium border border-[var(--ad-border)] hover:bg-[var(--ad-hover)] px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              {downloading ? 'Downloading…' : 'Download card'}
            </button>
          </div>
        </div>
      ) : tables.length === 0 ? (
        /* ── No tables yet (SHOW_TABLES = true) ───────────────────── */
        <div className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-12 text-center">
          <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-ad-surface-2 flex items-center justify-center">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--ad-faint)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
              <rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="3" height="3"/>
            </svg>
          </div>
          <h2 className="text-foreground text-lg font-semibold mb-2">No tables yet</h2>
          <p className="text-ad-muted text-sm mb-6">
            Add your tables first — each table gets its own QR code.
          </p>
          <Link
            href="/dashboard/tables"
            className="inline-block bg-brand hover:bg-brand-hover text-white text-sm font-semibold px-5 py-3 rounded-xl transition-colors"
          >
            Go to Tables →
          </Link>
        </div>
      ) : (
        /* ── Per-table QR grid (SHOW_TABLES = true) ───────────────── */
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {tables.map(table => {
            const url = qrUrl(slug, table.table_number);
            return (
              <div
                key={table.table_number}
                className="bg-ad-surface border border-[var(--ad-border)] rounded-2xl p-4 flex flex-col items-center gap-3"
              >
                <div className="w-full aspect-square rounded-xl overflow-hidden bg-ad-surface">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrImageSrc(url)}
                    alt={`QR code for Table ${table.table_number}`}
                    loading="lazy"
                    className="w-full h-full object-contain"
                  />
                </div>
                <p className="text-foreground text-sm font-semibold">Table {table.table_number}</p>
                <CopyButton text={url} label="Copy link" />
              </div>
            );
          })}
        </div>
      )}

      {/* ── Physical cards prompt ────────────────────────────────────── */}
      <div className="mt-10 pt-8 border-t border-[var(--ad-border)] flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <p className="text-ad-muted text-sm flex-1">
          Want these printed properly on cards or stickers?
        </p>
        <a
          href={WA}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 bg-ad-surface border border-[var(--ad-border-hi)] hover:border-white/[0.16] text-foreground text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors"
        >
          Message us
        </a>
      </div>

    </div>
  );
}
