/**
 * Verifies that every query filtering on 'cancelled' in admin-next src also
 * filters on is_test, so test orders are excluded from revenue figures.
 *
 * Run: node scripts/check-is-test-filter.mjs
 * Exit 1 if any violation found.
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC_DIR = new URL('../src', import.meta.url).pathname;

function walk(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walk(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

const files = walk(SRC_DIR);
let violations = 0;

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');

  // Find lines that filter/compare on 'cancelled' status (but not in comments or strings
  // that are clearly not query-related, e.g. STATUS_META definitions).
  // We look for patterns like:
  //   .eq('status', 'cancelled')
  //   === 'cancelled'  / !== 'cancelled'  (used in filter() calls for revenue figures)
  // but we skip:
  //   o.status === 'cancelled'  that feeds display logic (not revenue)
  //
  // The rule: if a .filter() or .eq() on cancelled appears in a function/block
  // that also does arithmetic (revenue figure), it must be paired with is_test.
  // For simplicity we flag any source file that contains BOTH:
  //   - a revenue-related filter on 'cancelled' (negation: !== 'cancelled', or .neq('status','cancelled'))
  //   - but NOT an is_test filter anywhere nearby (within ±15 lines)

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Pattern: query-side cancelled exclusion
    const isCancelledQuery =
      /\.neq\(\s*['"]status['"]\s*,\s*['"]cancelled['"]\s*\)/.test(line) ||
      /\.eq\(\s*['"]status['"]\s*,\s*['"]cancelled['"]\s*\)/.test(line);

    // Pattern: client-side filter that feeds a sum/revenue figure
    // e.g. .filter(o => o.status !== 'cancelled')
    const isCancelledClientFilter =
      /\.filter\([^)]*status[^)]*!==\s*['"]cancelled['"]/.test(line) ||
      /\.filter\([^)]*['"]cancelled['"]\s*!==\s*[^)]*status/.test(line);

    if (!isCancelledQuery && !isCancelledClientFilter) continue;

    // Allow explicit suppression for display-only code that is not a revenue figure
    if (/is_test-ok/.test(line)) continue;

    // Check ±15 lines for is_test
    const start = Math.max(0, i - 15);
    const end   = Math.min(lines.length - 1, i + 15);
    const context = lines.slice(start, end + 1).join('\n');

    const hasIsTestFilter =
      /is_test/.test(context);

    if (!hasIsTestFilter) {
      const rel = relative(process.cwd(), file);
      console.error(`FAIL ${rel}:${i + 1} — filters on 'cancelled' but no is_test filter within ±15 lines`);
      console.error(`     ${line.trim()}`);
      violations++;
    }
  }
}

if (violations === 0) {
  console.log('OK — all cancelled-status filters are paired with is_test filters.');
  process.exit(0);
} else {
  console.error(`\n${violations} violation(s) found.`);
  process.exit(1);
}
