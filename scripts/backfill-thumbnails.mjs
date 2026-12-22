// Backfill 96x96 WebP item thumbnails for existing menu_items rows.
//
// Idempotent: only rows with image_url set and thumbnail_url NULL are processed.
// The service-role key MUST come from the environment at run time:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-thumbnails.mjs
//
// Production is refused unless --allow-production is passed explicitly.
// Run staging first; do not run against production without Bright's approval.

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../admin-next/package.json'));
const sharp = require('sharp');
const { createClient } = require('@supabase/supabase-js');

const BUCKET = 'menu-images';
const THUMB_SIZE = 96;
const THUMB_QUALITY = 72;
const PAGE = 200;
const PRODUCTION_REF = 'rewdizxixvfytxnkcjyh';

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.');
  process.exit(2);
}

if (supabaseUrl.includes(PRODUCTION_REF) && !process.argv.includes('--allow-production')) {
  console.error('Refusing to run against production. Pass --allow-production only after Bright approves.');
  process.exit(2);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function loadTargets() {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('menu_items')
      .select('id, restaurant_id, image_url, thumbnail_url')
      .not('image_url', 'is', null)
      .is('thumbnail_url', null)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data?.length) break;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

async function main() {
  console.log(`Target: ${new URL(supabaseUrl).host}`);
  const targets = await loadTargets();
  console.log(`Found ${targets.length} item(s) without a thumbnail.`);

  let processed = 0;
  let failed = 0;
  let totalBytes = 0;

  for (const row of targets) {
    const label = `${row.id}`;
    try {
      const res = await fetch(row.image_url);
      if (!res.ok) throw new Error(`fetch original failed: HTTP ${res.status}`);
      const input = Buffer.from(await res.arrayBuffer());

      const thumb = await sharp(input)
        .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'cover', position: 'centre' })
        .webp({ quality: THUMB_QUALITY })
        .toBuffer();

      const thumbPath = `${row.restaurant_id}/${row.id}_thumb.webp`;
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(thumbPath, thumb, { upsert: true, contentType: 'image/webp' });
      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage.from(BUCKET).getPublicUrl(thumbPath);
      const { error: updateError } = await supabase
        .from('menu_items')
        .update({ thumbnail_url: publicUrl })
        .eq('id', row.id);
      if (updateError) throw updateError;

      processed += 1;
      totalBytes += thumb.length;
      console.log(`[${processed}/${targets.length}] ${label} -> ${thumb.length} bytes`);
    } catch (err) {
      failed += 1;
      console.error(`[failed] ${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log(`Done. processed=${processed} failed=${failed} thumbnails=${totalBytes} bytes.`);
  if (failed > 0) process.exit(1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
