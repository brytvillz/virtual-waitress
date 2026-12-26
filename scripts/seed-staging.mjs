#!/usr/bin/env node
// scripts/seed-staging.mjs
//
// Seeds the staging Supabase project with enough data to test every screen:
//   - one owner account
//   - two venues under that owner
//   - menu categories and items for both (some unavailable)
//   - hero slides: one live, one expired per venue
//   - two waiters and one manager per venue
//   - orders across all statuses: pending, preparing, ready, served, paid
//
// Idempotent: safe to run multiple times. Nothing is duplicated.
//
// GUARD: refuses to run against any project other than orxztbehpmnslfmmayev.
// If pointed at any other URL, the script prints which project it was aimed at
// and exits non-zero before making any network request.
//
// Usage:
//   SUPABASE_URL=https://orxztbehpmnslfmmayev.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
//   node scripts/seed-staging.mjs
//
// Credentials are written to scripts/.staging-credentials.local.txt (gitignored).

import { createRequire } from 'node:module';
import { fileURLToPath }  from 'node:url';
import path               from 'node:path';
import fs                 from 'node:fs';

// ── GUARD — must be first, before any network activity ───────────────────────
// Hardcode the only permitted staging project ref. If the SUPABASE_URL does not
// contain this ref, refuse to run. This prevents accidents where the script is
// accidentally pointed at a production project.
const STAGING_REF = 'orxztbehpmnslfmmayev';

const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

if (!SUPABASE_URL || !SERVICE_KEY) {
  process.stderr.write(
    'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.\n' +
    'Example:\n' +
    '  SUPABASE_URL=https://orxztbehpmnslfmmayev.supabase.co \\\n' +
    '  SUPABASE_SERVICE_ROLE_KEY=<key> node scripts/seed-staging.mjs\n'
  );
  process.exit(1);
}

if (!SUPABASE_URL.includes(STAGING_REF)) {
  process.stderr.write(
    `REFUSED: this script may only run against project ${STAGING_REF}.\n` +
    `The URL provided points at: ${SUPABASE_URL}\n` +
    'Point it at the staging project and retry.\n'
  );
  process.exit(1);
}
// ─────────────────────────────────────────────────────────────────────────────

const here    = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../menu-next/package.json'));
const { createClient } = require('@supabase/supabase-js');

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ── Seed constants ────────────────────────────────────────────────────────────
// These are fixed identifiers. Changing them and re-running creates new rows;
// it does not update existing ones. If you change a slug or email, run a full
// teardown of the old data first.

const OWNER_EMAIL    = 'staging-owner@virtualwaitress.internal';
const OWNER_PASSWORD = 'StagingOwner!2026';

const VENUE1 = { slug: 'ichiban-staging', name: 'Ichiban Staging', timezone: 'Europe/London' };
const VENUE2 = { slug: 'staghorn-staging', name: 'The Staghorn (Staging)', timezone: 'Europe/London' };

// Waiter entries per venue. code is the access code used in the waiter app.
// role defaults to 'waiter' — the manager entry has no code (logs in via dashboard).
const STAFF = [
  { key: 'v1_waiter_a', name: 'Alice',      email: 'stg-alice@virtualwaitress.internal',   password: 'AliceWaiter!2026',   venue: 1, role: 'waiter',  code: 'STG-1001' },
  { key: 'v1_waiter_b', name: 'Bob',        email: 'stg-bob@virtualwaitress.internal',     password: 'BobWaiter!2026',     venue: 1, role: 'waiter',  code: 'STG-1002' },
  { key: 'v1_manager',  name: 'Manager V1', email: 'stg-mgr-v1@virtualwaitress.internal',  password: 'ManagerV1!2026',     venue: 1, role: 'manager', code: null       },
  { key: 'v2_waiter_a', name: 'Carol',      email: 'stg-carol@virtualwaitress.internal',   password: 'CarolWaiter!2026',   venue: 2, role: 'waiter',  code: 'STG-2001' },
  { key: 'v2_waiter_b', name: 'Dan',        email: 'stg-dan@virtualwaitress.internal',     password: 'DanWaiter!2026',     venue: 2, role: 'waiter',  code: 'STG-2002' },
  { key: 'v2_manager',  name: 'Manager V2', email: 'stg-mgr-v2@virtualwaitress.internal',  password: 'ManagerV2!2026',     venue: 2, role: 'manager', code: null       },
];

// Fixed client_order_ids so orders are not duplicated on re-runs.
// These UUIDs are only used for idempotency keying — they carry no other meaning.
const ORDER_IDS = {
  v1_pending:    '5eed0001-0001-0001-0001-000000000001',
  v1_preparing:  '5eed0001-0001-0001-0001-000000000002',
  v1_ready:      '5eed0001-0001-0001-0001-000000000003',
  v1_served:     '5eed0001-0001-0001-0001-000000000004',
  v1_paid:       '5eed0001-0001-0001-0001-000000000005',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function die(msg, err) {
  process.stderr.write(`ERROR: ${msg}${err ? ` — ${err.message ?? err}` : ''}\n`);
  process.exit(1);
}

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

// Try to create an auth user. If the email is already registered, find them by
// listing users. Returns the auth user UUID.
async function findOrCreateAuthUser(email, password) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (!error) return data.user.id;

  const msg = error.message?.toLowerCase() ?? '';
  if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
    // User exists — find them
    let page = 1;
    while (true) {
      const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (listErr) die(`listUsers(page ${page})`, listErr);
      const found = list.users.find(u => u.email === email);
      if (found) return found.id;
      if (!list.nextPage) die(`user ${email} reported as existing but not found in listUsers`);
      page = list.nextPage;
    }
  }

  die(`createUser(${email})`, error);
}

// Insert a row; ignore unique-constraint violations (the row already exists).
// Returns true if inserted, false if skipped.
async function insertOrSkip(table, row, conflictMsg) {
  const { error } = await admin.from(table).insert(row);
  if (!error) return true;
  if (error.code === '23505') return false; // unique_violation
  die(`insert ${table}${conflictMsg ? ` (${conflictMsg})` : ''}`, error);
}

// Find a row by one column value.
async function findOne(table, column, value) {
  const { data, error } = await admin.from(table).select('*').eq(column, value).maybeSingle();
  if (error) die(`findOne ${table}.${column}=${value}`, error);
  return data;
}

// ── 1. Owner ──────────────────────────────────────────────────────────────────
log('→ Owner…');
const ownerId = await findOrCreateAuthUser(OWNER_EMAIL, OWNER_PASSWORD);
log('  OK');

// ── 2. Venues ─────────────────────────────────────────────────────────────────
log('→ Venues…');

async function getOrCreateVenue(slug, name, timezone) {
  const inserted = await insertOrSkip('restaurants', {
    name,
    slug,
    timezone,
    owner_id: ownerId,
    accent_color: '#C41E3A',
    plan: 'pro',
    plan_status: 'active',
    customer_ordering_enabled: true,
  }, slug);
  if (inserted) log(`  created: ${name}`);
  else log(`  exists:  ${name}`);
  const row = await findOne('restaurants', 'slug', slug);
  if (!row) die(`venue ${slug} not found after insert`);
  return row.id;
}

const venue1Id = await getOrCreateVenue(VENUE1.slug, VENUE1.name, VENUE1.timezone);
const venue2Id = await getOrCreateVenue(VENUE2.slug, VENUE2.name, VENUE2.timezone);
const venueIds = [venue1Id, venue2Id]; // index 0 = venue 1, index 1 = venue 2

// Owner's own staff record (manager) lives on venue 1.
// (staff.id is PK referencing auth.users, so an owner can only have one staff row.)
await insertOrSkip('staff', { id: ownerId, restaurant_id: venue1Id, name: 'Owner', role: 'manager' }, 'owner staff v1');
log('  OK');

// ── 3. Staff ──────────────────────────────────────────────────────────────────
log('→ Staff…');
const staffIds = {};

for (const s of STAFF) {
  const venueId = venueIds[s.venue - 1];
  const userId  = await findOrCreateAuthUser(s.email, s.password);
  staffIds[s.key] = userId;

  const row = { id: userId, restaurant_id: venueId, name: s.name, role: s.role };
  if (s.code) row.access_code = s.code;
  const inserted = await insertOrSkip('staff', row, `${s.key}`);
  log(`  ${inserted ? 'created' : 'exists'}: ${s.name} (${s.role}${s.code ? `, code: [hidden]` : ''})`);
}
log('  OK');

// ── 4. Menu — venue 1 ─────────────────────────────────────────────────────────
log('→ Menu — Ichiban Staging…');

async function getOrCreateCategory(restaurantId, slug, name, emoji, sortOrder) {
  await insertOrSkip('menu_categories', { restaurant_id: restaurantId, slug, name, emoji, sort_order: sortOrder }, slug);
  const { data, error } = await admin.from('menu_categories')
    .select('id').eq('restaurant_id', restaurantId).eq('slug', slug).single();
  if (error) die(`category ${slug}`, error);
  return data.id;
}

async function getOrCreateItem(restaurantId, categoryId, name, price, station, available = true, sortOrder = 0) {
  const { data: existing } = await admin.from('menu_items')
    .select('id').eq('restaurant_id', restaurantId).eq('name', name).maybeSingle();
  if (existing) return existing.id;
  const { data, error } = await admin.from('menu_items').insert({
    restaurant_id: restaurantId, category_id: categoryId,
    name, price, station, available, sort_order: sortOrder,
  }).select('id').single();
  if (error) die(`menu item ${name}`, error);
  return data.id;
}

const v1_starters = await getOrCreateCategory(venue1Id, 'starters',  'Starters', '🥟', 0);
const v1_mains    = await getOrCreateCategory(venue1Id, 'mains',     'Mains',    '🍜', 1);
const v1_drinks   = await getOrCreateCategory(venue1Id, 'drinks',    'Drinks',   '🍺', 2);

const v1_gyoza    = await getOrCreateItem(venue1Id, v1_starters, 'Gyoza Dumplings', 2000, 'kitchen', true,  0);
const v1_edamame  = await getOrCreateItem(venue1Id, v1_starters, 'Edamame',         1500, 'kitchen', true,  1);
const v1_ramen_c  = await getOrCreateItem(venue1Id, v1_mains,    'Chicken Ramen',   5500, 'kitchen', true,  0);
const v1_ramen_t  = await getOrCreateItem(venue1Id, v1_mains,    'Tonkotsu Ramen',  6000, 'kitchen', true,  1);
/* unavailable — sold out state */
await getOrCreateItem(venue1Id, v1_mains, 'Veggie Ramen', 5000, 'kitchen', false, 2);
const v1_sapporo  = await getOrCreateItem(venue1Id, v1_drinks,   'Sapporo Beer',    1800, 'bar',     true,  0);
const v1_sake     = await getOrCreateItem(venue1Id, v1_drinks,   'Sake',            2500, 'bar',     true,  1);
/* unavailable */
await getOrCreateItem(venue1Id, v1_drinks, 'Plum Wine', 3000, 'bar', false, 2);

log('  OK');

// ── 5. Menu — venue 2 ─────────────────────────────────────────────────────────
log('→ Menu — The Staghorn…');

const v2_food   = await getOrCreateCategory(venue2Id, 'food',   'Food',   '🍔', 0);
const v2_drinks = await getOrCreateCategory(venue2Id, 'drinks', 'Drinks', '🍻', 1);

const v2_fisch  = await getOrCreateItem(venue2Id, v2_food,   'Fish & Chips', 4500, 'kitchen', true,  0);
const v2_burger = await getOrCreateItem(venue2Id, v2_food,   'Beef Burger',  4000, 'kitchen', true,  1);
/* unavailable */
await getOrCreateItem(venue2Id, v2_food,   'Mac & Cheese',  3500, 'kitchen', false, 2);
await getOrCreateItem(venue2Id, v2_drinks, 'Lager Pint',    1500, 'bar',     true,  0);
await getOrCreateItem(venue2Id, v2_drinks, 'Stout Pint',    1600, 'bar',     true,  1);
/* unavailable */
await getOrCreateItem(venue2Id, v2_drinks, 'Guest Ale', 1700, 'bar', false, 2);

log('  OK');

// ── 6. Hero slides ────────────────────────────────────────────────────────────
log('→ Hero slides…');

// Liveness follows hero_slide_is_live which compares show_until against
// order_business_day(). We use dates well in the past / future to make the
// live/expired states unambiguous in any timezone.
const future  = new Date(); future.setMonth(future.getMonth() + 3);
const past    = new Date(); past.setMonth(past.getMonth() - 1);
const fmtDate = d => d.toISOString().slice(0, 10);

async function getOrCreateSlide(restaurantId, caption, showUntil) {
  const { data: existing } = await admin.from('hero_slides')
    .select('id').eq('restaurant_id', restaurantId).eq('caption', caption).maybeSingle();
  if (existing) return;
  const { error } = await admin.from('hero_slides').insert({
    restaurant_id: restaurantId,
    image_url: 'https://placehold.co/800x400/1a1a1a/ffffff?text=Seed+Slide',
    caption,
    show_until: showUntil,
    sort_order: 0,
  });
  if (error) die(`hero_slide ${caption}`, error);
}

await getOrCreateSlide(venue1Id, 'SEED: Ichiban Live Flyer',    fmtDate(future));
await getOrCreateSlide(venue1Id, 'SEED: Ichiban Expired Flyer', fmtDate(past));
await getOrCreateSlide(venue2Id, 'SEED: Staghorn Live Flyer',   fmtDate(future));
await getOrCreateSlide(venue2Id, 'SEED: Staghorn Expired Flyer',fmtDate(past));

log('  OK');

// ── 7. Orders ─────────────────────────────────────────────────────────────────
// Orders are on venue 1, table 3. We use fixed client_order_ids for idempotency.
// The service-role key bypasses RLS triggers that would otherwise enforce
// waiter-only transitions; direct inserts with any status are allowed.
log('→ Orders…');

async function getOrCreateOrder(clientOrderId, restaurantId, tableNumber, status, isPaid, paymentMethod, orderedById) {
  const { data: existing } = await admin.from('orders')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('client_order_id', clientOrderId)
    .maybeSingle();
  if (existing) return existing.id;

  const row = {
    restaurant_id: restaurantId,
    table_number: tableNumber,
    client_order_id: clientOrderId,
    source: 'waiter',
    status,
    is_paid: isPaid,
    total: 0, // recompute_order_total trigger sets this after items are inserted
  };
  if (paymentMethod) row.payment_method = paymentMethod;
  if (isPaid) {
    row.paid_at = new Date().toISOString();
    row.paid_by = orderedById;
  }
  if (orderedById) row.ordered_by = orderedById;

  const { data, error } = await admin.from('orders').insert(row).select('id').single();
  if (error) die(`order ${clientOrderId}`, error);
  return data.id;
}

async function addItems(orderId, items) {
  // Skip if order already has items (idempotency: order existed on re-run).
  const { count } = await admin.from('order_items')
    .select('*', { count: 'exact', head: true })
    .eq('order_id', orderId);
  if (count > 0) return;

  for (const { menuItemId, name, qty } of items) {
    const { error } = await admin.from('order_items').insert({
      order_id: orderId,
      menu_item_id: menuItemId,
      item_name: name,
      quantity: qty,
      // price and station are filled by enforce_waiter_order_item_insert trigger
    });
    if (error) die(`order_item ${name} on order ${orderId}`, error);
  }
}

const waiterAId = staffIds['v1_waiter_a'];

const ordPending   = await getOrCreateOrder(ORDER_IDS.v1_pending,   venue1Id, 3, 'pending',   false, null,   waiterAId);
const ordPreparing = await getOrCreateOrder(ORDER_IDS.v1_preparing, venue1Id, 3, 'preparing', false, null,   waiterAId);
const ordReady     = await getOrCreateOrder(ORDER_IDS.v1_ready,     venue1Id, 3, 'ready',     false, null,   waiterAId);
const ordServed    = await getOrCreateOrder(ORDER_IDS.v1_served,    venue1Id, 5, 'served',    false, null,   waiterAId);
const ordPaid      = await getOrCreateOrder(ORDER_IDS.v1_paid,      venue1Id, 5, 'served',    true,  'cash', ownerId);

await addItems(ordPending,   [{ menuItemId: v1_gyoza,   name: 'Gyoza Dumplings', qty: 1 },
                               { menuItemId: v1_sapporo, name: 'Sapporo Beer',   qty: 1 }]);
await addItems(ordPreparing, [{ menuItemId: v1_ramen_c, name: 'Chicken Ramen',   qty: 1 }]);
await addItems(ordReady,     [{ menuItemId: v1_ramen_t, name: 'Tonkotsu Ramen',  qty: 1 },
                               { menuItemId: v1_sake,   name: 'Sake',            qty: 1 }]);
await addItems(ordServed,    [{ menuItemId: v1_ramen_c, name: 'Chicken Ramen',   qty: 1 },
                               { menuItemId: v1_sapporo, name: 'Sapporo Beer',   qty: 2 }]);
await addItems(ordPaid,      [{ menuItemId: v1_gyoza,   name: 'Gyoza Dumplings', qty: 2 },
                               { menuItemId: v1_sake,   name: 'Sake',            qty: 1 }]);

log('  OK');

// ── 8. Credentials file ───────────────────────────────────────────────────────
// Written to scripts/.staging-credentials.local.txt (gitignored).
// NEVER print credential values to stdout or stderr.
const credPath = path.join(here, '.staging-credentials.local.txt');

const credLines = [
  '=== Virtual Waitress Staging Credentials ===',
  `Seed run: ${new Date().toISOString()}`,
  `Project:  ${STAGING_REF}`,
  `URL:      ${SUPABASE_URL}`,
  '',
  '── OWNER (admin dashboard login) ────────────────────────',
  `  Email:    ${OWNER_EMAIL}`,
  `  Password: ${OWNER_PASSWORD}`,
  '',
  '── VENUE 1: Ichiban Staging ──────────────────────────────',
  `  Slug: ${VENUE1.slug}`,
  `  Waiter app URL (local):  http://localhost:3000/${VENUE1.slug}/1`,
  '',
];

for (const s of STAFF) {
  const venueLabel = `Venue ${s.venue}`;
  if (s.role === 'waiter') {
    credLines.push(`  [${venueLabel}] ${s.name} — Waiter`);
    credLines.push(`    Access code: ${s.code}`);
    credLines.push(`    Email:       ${s.email}`);
    credLines.push('');
  } else {
    credLines.push(`  [${venueLabel}] ${s.name} — Manager (dashboard login)`);
    credLines.push(`    Email:    ${s.email}`);
    credLines.push(`    Password: ${s.password}`);
    credLines.push('');
  }
}

credLines.push('── VENUE 2: The Staghorn (Staging) ───────────────────────');
credLines.push(`  Slug: ${VENUE2.slug}`);
credLines.push(`  Waiter app URL (local):  http://localhost:3000/${VENUE2.slug}/1`);
credLines.push('');
credLines.push('── WAITER LOGIN FLOW ─────────────────────────────────────');
credLines.push('  1. Open the waiter app (http://localhost:3001)');
credLines.push('  2. Enter the access code (e.g. STG-1001)');
credLines.push('  3. Enter the venue slug when prompted (e.g. ichiban-staging)');
credLines.push('');

fs.writeFileSync(credPath, credLines.join('\n') + '\n', 'utf8');

log('');
log('Seed complete.');
log('credentials written to scripts/.staging-credentials.local.txt');
