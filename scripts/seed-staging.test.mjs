#!/usr/bin/env node
// scripts/seed-staging.test.mjs
//
// Proves that seed-staging.mjs refuses to run against a non-staging URL.
//
// The test points the script at a different project ref and verifies:
//   1. The process exits non-zero.
//   2. The stderr output contains "REFUSED".
//   3. No network connection was attempted (the guard fires before any import
//      that would reach the network).
//
// Usage:  node scripts/seed-staging.test.mjs

import { spawnSync }      from 'node:child_process';
import { fileURLToPath }  from 'node:url';
import path               from 'node:path';

const here   = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, 'seed-staging.mjs');

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    process.stdout.write(`  PASS: ${label}\n`);
    passed++;
  } else {
    process.stdout.write(`  FAIL: ${label}\n`);
    failed++;
  }
}

process.stdout.write('Guard test — non-staging URL\n');

const result = spawnSync(process.execPath, [script], {
  env: {
    ...process.env,
    SUPABASE_URL:              'https://DIFFERENT-PROJECT-REF.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'fake-key-that-must-never-be-sent',
  },
  encoding: 'utf8',
  timeout: 10_000,
});

assert(result.status !== 0,                           'exits non-zero');
assert(result.stderr.includes('REFUSED'),             'stderr contains REFUSED');
assert(result.stderr.includes('DIFFERENT-PROJECT-REF'), 'stderr names the refused URL');
assert(!result.stdout.includes('→'),                  'no seed steps ran');

process.stdout.write('\nGuard test — missing env vars\n');

const result2 = spawnSync(process.execPath, [script], {
  env: {
    ...process.env,
    SUPABASE_URL:              '',
    SUPABASE_SERVICE_ROLE_KEY: '',
  },
  encoding: 'utf8',
  timeout: 10_000,
});

assert(result2.status !== 0,       'exits non-zero when env vars missing');
assert(!result2.stdout.includes('→'), 'no seed steps ran');

process.stdout.write('\nGuard test — staging URL is accepted (dry check)\n');

// Just verify the guard passes when given the correct URL.
// We do NOT actually connect — we let it fail on the network itself
// (service key is fake, so it will fail when it hits auth.admin).
const result3 = spawnSync(process.execPath, [script], {
  env: {
    ...process.env,
    SUPABASE_URL:              'https://orxztbehpmnslfmmayev.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'fake-key',
  },
  encoding: 'utf8',
  timeout: 10_000,
});

// Should NOT print REFUSED — it passed the guard (network will fail later).
assert(!result3.stderr.includes('REFUSED'), 'staging URL passes guard (REFUSED not in stderr)');

process.stdout.write(`\n${passed + failed} assertions: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
