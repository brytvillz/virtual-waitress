import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/app/globals.css'),
  'utf8'
);

function extractWTokens(css, selector) {
  const idx = css.indexOf(selector);
  if (idx === -1) return new Set();
  const start = css.indexOf('{', idx);
  let depth = 0, pos = start, end = -1;
  for (; pos < css.length; pos++) {
    if (css[pos] === '{') depth++;
    else if (css[pos] === '}') { depth--; if (depth === 0) { end = pos; break; } }
  }
  const block = css.slice(start + 1, end);
  const tokens = new Set();
  const re = /--(w-[a-zA-Z0-9-]+)\s*:/g;
  let m;
  while ((m = re.exec(block)) !== null) tokens.add(m[1]);
  return tokens;
}

const dark  = extractWTokens(css, '.waiter-root {');
const light = extractWTokens(css, '[data-theme="light"] .waiter-root {');

const onlyInDark  = [...dark].filter(t => !light.has(t));
const onlyInLight = [...light].filter(t => !dark.has(t));

if (onlyInDark.length || onlyInLight.length) {
  console.error('Token mismatch in .waiter-root:');
  if (onlyInDark.length)  console.error('  Only in dark: ', onlyInDark);
  if (onlyInLight.length) console.error('  Only in light:', onlyInLight);
  process.exit(1);
}

console.log(`OK — ${dark.size} tokens defined in both dark and light.`);
