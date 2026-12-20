// Measure every visible line of text on the new customer menu against the
// actual pixels behind it. Fails (exit code 1) if any line is below 4.5:1.
//
// Run against a running menu-next server:
//   node scripts/check-menu-contrast.mjs --base http://localhost:3000
//
// Optional:
//   --venue payment-test,ngwangwa-test-lounge
//   --widths 320,390,1024,1440
//
// The script uses Playwright and sharp from menu-next/node_modules.

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../menu-next/package.json'));
const { chromium } = require('playwright');
const sharp = require('sharp');

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : argv[i + 1];
};
const base = opt('--base', 'http://localhost:3000').replace(/\/+$/, '');
const venueArg = opt('--venue', 'payment-test,ngwangwa-test-lounge');
const widthArg = opt('--widths', '320,390,1024,1440');
const venues = venueArg.split(',').map(s => s.trim()).filter(Boolean);
const widths = widthArg.split(',').map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n > 0);
const HEIGHT = 900;
const THRESHOLD = 4.5;

if (!venues.length || !widths.length) {
  console.error('No venues or widths to measure.');
  process.exit(2);
}

// sRGB channel -> linear light, precomputed.
const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const luminance = (r, g, b) => 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
const contrast = (l1, l2) => {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
};
const parseColor = (s) => {
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i);
  if (!m) return null;
  return {
    r: Math.round(Number(m[1])),
    g: Math.round(Number(m[2])),
    b: Math.round(Number(m[3])),
    a: m[4] === undefined ? 1 : Number(m[4]),
  };
};
const rgbText = (c) => `rgb(${c.r}, ${c.g}, ${c.b})`;

const FREEZE_CSS = `
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
  html, body, .cat-rail { scroll-behavior: auto !important; }
  html[data-vw-hide-text="1"] *,
  html[data-vw-hide-text="1"] *::before,
  html[data-vw-hide-text="1"] *::after {
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
    text-shadow: none !important;
    caret-color: transparent !important;
  }
`;

async function waitForStableScroll(page) {
  let last = null;
  for (let i = 0; i < 60; i++) {
    const y = await page.evaluate(() => window.scrollY);
    if (y === last) return y;
    last = y;
    await page.waitForTimeout(50);
  }
  return last;
}

async function settle(page) {
  await waitForStableScroll(page);
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    for (const anim of document.getAnimations()) {
      try { anim.finish(); } catch {}
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  // Let any height publisher / layout effect settle.
  await page.waitForTimeout(60);
  await waitForStableScroll(page);
  await page.evaluate(async () => {
    for (const anim of document.getAnimations()) {
      try { anim.finish(); } catch {}
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

// Collect text lines that are fully visible in the current viewport and not
// hidden behind a fixed/sticky overlay (the action bar, sticky hero, rail).
async function collectTextLines(page) {
  return page.evaluate(() => {
    const out = [];
    const hiddenTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TITLE', 'OPTION', 'TEXTAREA']);
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const overlays = [];
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && s.position !== 'sticky') continue;
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
      overlays.push({ el, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } });
    }

    const selectorFor = (el) => {
      const tag = el.tagName.toLowerCase();
      const cls = typeof el.className === 'string'
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3)
        : [];
      return tag + (cls.length ? '.' + cls.join('.') : '');
    };

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const raw = node.nodeValue;
      if (!raw || !raw.trim()) continue;
      const el = node.parentElement;
      if (!el || hiddenTags.has(el.tagName)) continue;

      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter(r => r.width >= 1 && r.height >= 1);
      if (!rects.length) continue;

      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') continue;
      if (cs.webkitTextFillColor && cs.webkitTextFillColor.includes('rgba(0, 0, 0, 0)')) continue;

      let opacity = 1;
      let cur = el;
      let visible = true;
      while (cur && cur !== document.documentElement) {
        const s = getComputedStyle(cur);
        if (s.display === 'none' || s.visibility === 'hidden') { visible = false; break; }
        const o = parseFloat(s.opacity);
        if (Number.isFinite(o)) opacity *= o;
        cur = cur.parentElement;
      }
      if (!visible || opacity <= 0.001) continue;

      let lineNo = 0;
      for (const r of rects) {
        // Only fully visible lines in this viewport.
        if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) continue;

        let blocked = false;
        for (const o of overlays) {
          if (o.el.contains(el) || el.contains(o.el)) continue;
          const or = o.rect;
          if (r.left < or.right - 0.5 && r.right > or.left + 0.5 &&
              r.top < or.bottom - 0.5 && r.bottom > or.top + 0.5) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        out.push({
          text: raw.replace(/\s+/g, ' ').trim(),
          lineNo: ++lineNo,
          selector: selectorFor(el),
          color: cs.color,
          opacity,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          fontFamily: cs.fontFamily,
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        });
      }
    }

    return out;
  });
}

async function measureLinesAtViewport(page, lines, meta) {
  if (!lines.length) return [];
  const normalBuf = await page.screenshot({ fullPage: false, type: 'png' });
  await page.evaluate(() => document.documentElement.setAttribute('data-vw-hide-text', '1'));
  const hiddenBuf = await page.screenshot({ fullPage: false, type: 'png' });
  await page.evaluate(() => document.documentElement.removeAttribute('data-vw-hide-text'));

  const { data, info } = await sharp(hiddenBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const normal = await sharp(normalBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const normalData = normal.data;
  const imgW = info.width;
  const imgH = info.height;
  const channels = info.channels;
  if (normal.info.width !== imgW || normal.info.height !== imgH || normal.info.channels !== channels) {
    throw new Error('Text and background screenshots have different dimensions.');
  }

  const results = [];
  for (const line of lines) {
    const fg = parseColor(line.color);
    if (!fg) continue;
    const fgAlpha = fg.a * line.opacity;
    if (fgAlpha <= 0.001) continue;

    const x0 = Math.max(0, Math.floor(line.rect.x));
    const y0 = Math.max(0, Math.floor(line.rect.y));
    const x1 = Math.min(imgW, Math.ceil(line.rect.x + line.rect.width));
    const y1 = Math.min(imgH, Math.ceil(line.rect.y + line.rect.height));
    if (x1 <= x0 || y1 <= y0) continue;

    let worst = null;
    const fullAlpha = fgAlpha >= 0.999;

    const scanPixel = (idx) => {
      const br = data[idx], bg = data[idx + 1], bb = data[idx + 2];
      let fr, fgc, fb;
      if (fullAlpha) {
        fr = fg.r; fgc = fg.g; fb = fg.b;
      } else {
        fr = Math.round(fg.r * fgAlpha + br * (1 - fgAlpha));
        fgc = Math.round(fg.g * fgAlpha + bg * (1 - fgAlpha));
        fb = Math.round(fg.b * fgAlpha + bb * (1 - fgAlpha));
      }
      const ratio = contrast(luminance(fr, fgc, fb), luminance(br, bg, bb));
      if (!worst || ratio < worst.ratio) {
        worst = {
          ratio,
          bg: { r: br, g: bg, b: bb },
          fg: fullAlpha ? { r: fg.r, g: fg.g, b: fg.b } : { r: fr, g: fgc, b: fb },
        };
      }
    };

    // Measure only pixels that carry glyph ink: compare normal and text-hidden
    // screenshots. This avoids rounded shapes and tight boxes including pixels
    // beside the glyphs.
    const diffAt = (idx) => Math.max(
      Math.abs(normalData[idx] - data[idx]),
      Math.abs(normalData[idx + 1] - data[idx + 1]),
      Math.abs(normalData[idx + 2] - data[idx + 2])
    );
    const scanWithThreshold = (threshold) => {
      let count = 0;
      for (let y = y0; y < y1; y++) {
        let idx = (y * imgW + x0) * channels;
        for (let x = x0; x < x1; x++, idx += channels) {
          if (threshold > 0 && diffAt(idx) < threshold) continue;
          count++;
          scanPixel(idx);
        }
      }
      return count;
    };
    // Prefer glyph cores over antialiased fringes and rounded shape edges.
    let inkPixels = scanWithThreshold(60);
    if (inkPixels === 0) inkPixels = scanWithThreshold(3);
    if (inkPixels === 0) scanWithThreshold(0);
    if (!worst) continue;

    results.push({
      ...meta,
      ...line,
      ratio: worst.ratio,
      background: rgbText(worst.bg),
      foreground: rgbText(worst.fg),
      effectiveOpacity: line.opacity,
    });
  }
  return results;
}

async function measureState(page, meta) {
  await settle(page);
  const positions = await page.evaluate((collapsed) => {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (maxScroll <= 20 || !collapsed) return [0];
    const step = Math.max(240, Math.floor(window.innerHeight / 2));
    const ys = [];
    for (let y = 0; y < maxScroll; y += step) ys.push(y);
    ys.push(maxScroll);
    return ys;
  }, meta.state.startsWith('collapsed'));

  const all = [];
  for (const y of positions) {
    await page.evaluate(yy => window.scrollTo(0, yy), y);
    await settle(page);
    const lines = await collectTextLines(page);
    const measured = await measureLinesAtViewport(page, lines, meta);
    all.push(...measured);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  return { results: all };
}

async function openPage(context, url, expectsSlides) {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForSelector('.menu-hero', { timeout: 120000 });
  await page.waitForFunction(() => {
    const name = document.querySelector('.menu-hero-vname')?.textContent?.trim();
    return !!name && document.querySelectorAll('.cat-tile-label').length > 0;
  }, null, { timeout: 120000 });
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  if (expectsSlides) {
    await page.waitForFunction(() => document.querySelectorAll('.menu-hero-slide').length >= 2, null, { timeout: 60000 }).catch(() => {});
  }
  await page.waitForTimeout(500);
  await page.addStyleTag({ content: FREEZE_CSS });
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.complete ? null : new Promise(r => {
      img.addEventListener('load', r, { once: true });
      img.addEventListener('error', r, { once: true });
    })));
  });
  await settle(page);
  return page;
}

async function swipeHero(cdp, width, x0, x1) {
  const y = 120;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: x0, y, id: 1 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: x1, y, id: 1 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
}

async function measureVenue(browser, slug, width) {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    hasTouch: true,
    isMobile: width < 500,
  });
  const page = await openPage(context, `${base}/${slug}/1`, slug === 'payment-test');
  const cdp = await context.newCDPSession(page);
  const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme') || '(unset)');
  const slides = await page.locator('.menu-hero-slide').count();
  const states = [];

  // 1. Expanded, at the top, first slide.
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  const expanded = await measureState(page, { slug, theme, width, state: 'expanded' });
  states.push({ state: 'expanded', ...expanded });

  // 2. Slide change, still expanded.
  if (slides >= 2) {
    const beforeCaption = await page.locator('.menu-hero-caption').first().textContent().catch(() => '');
    await swipeHero(cdp, width, Math.round(width * 0.75), Math.round(width * 0.2));
    await page.waitForFunction(
      prev => {
        const el = document.querySelector('.menu-hero-caption');
        return el && el.textContent !== prev;
      },
      beforeCaption,
      { timeout: 5000 }
    ).catch(() => {});
    await settle(page);
    const slideChange = await measureState(page, { slug, theme, width, state: 'slide-change' });
    states.push({ state: 'slide-change', ...slideChange });
  }

  // 3. Collapsed via tapping the first category (also opens its item list).
  const tile = page.locator('.cat-tile-btn:not([aria-hidden="true"])').first();
  await tile.click({ force: true });
  await page.waitForFunction(() => {
    const hero = document.querySelector('.menu-hero');
    return hero && hero.classList.contains('menu-hero-small') && document.querySelectorAll('.rail-item-row').length > 0;
  }, null, { timeout: 5000 }).catch(() => {});
  await settle(page);
  const collapsed = await measureState(page, { slug, theme, width, state: 'collapsed-category-open' });
  states.push({ state: 'collapsed-category-open', ...collapsed });

  const labelSizes = await page.evaluate(() => {
    const sizes = new Set();
    document.querySelectorAll('.cat-tile-label').forEach(el => sizes.add(getComputedStyle(el).fontSize));
    return [...sizes];
  });

  await context.close();
  return { theme, slides, states, labelSizes };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const raw = [];
  const labelSizes = new Set();
  const themes = new Set();

  try {
    for (const slug of venues) {
      for (const width of widths) {
        process.stderr.write(`measuring ${slug} at ${width}px...\n`);
        const r = await measureVenue(browser, slug, width);
        themes.add(r.theme);
        r.labelSizes.forEach(s => labelSizes.add(s));
        for (const st of r.states) raw.push(...st.results);
      }
    }
  } finally {
    await browser.close();
  }

  const settleSuspects = raw.filter(r => Math.abs(r.ratio - 1) < 0.0005);
  if (settleSuspects.length) {
    console.error('\nSETTLE ERROR: readings of exactly 1.00:1 were produced. Settle logic is wrong; no numbers reported.');
    for (const r of settleSuspects.slice(0, 20)) {
      console.error(`  ${r.slug} ${r.width} ${r.state} ${r.selector} "${r.text}" ${r.ratio.toFixed(3)}:1`);
    }
    process.exit(2);
  }

  // Collapse repeated readings of the same text line across scroll positions,
  // keeping the worst ratio.
  const grouped = new Map();
  for (const r of raw) {
    const key = [r.slug, r.width, r.theme, r.state, r.selector, r.text, r.lineNo, r.fontSize].join('|');
    const prev = grouped.get(key);
    if (!prev || r.ratio < prev.ratio) grouped.set(key, r);
  }
  const all = [...grouped.values()];

  const sorted = [...all].sort((a, b) => a.ratio - b.ratio);
  const worst = sorted[0];
  const failures = sorted.filter(r => r.ratio < THRESHOLD);

  console.log(`\nMeasured ${all.length} distinct text lines (${raw.length} readings across scroll positions) across ${venues.length} venues x ${widths.length} widths.`);
  console.log(`Themes seen: ${[...themes].join(', ')}`);
  console.log(`Category rail label computed font-size(s): ${[...labelSizes].join(', ')}`);
  console.log('\nWORST RATIO');
  if (worst) {
    console.log(
      `  ${worst.ratio.toFixed(2)}:1  ${worst.slug} @ ${worst.width}px [${worst.theme}] state=${worst.state}\n` +
      `    element: ${worst.selector}  font=${worst.fontSize}\n` +
      `    text: "${worst.text}"\n` +
      `    colour: ${worst.foreground} on ${worst.background}  (opacity ${worst.effectiveOpacity.toFixed(2)})`
    );
  } else {
    console.log('  no text measured');
  }

  console.log(`\nFAILURES BELOW ${THRESHOLD}:1 (${failures.length})`);
  if (!failures.length) {
    console.log('  none');
  } else {
    for (const f of failures) {
      console.log(
        `  ${f.ratio.toFixed(2)}:1  ${f.slug} @ ${f.width}px [${f.theme}] state=${f.state} ` +
        `element=${f.selector} font=${f.fontSize} line=${f.lineNo}\n` +
        `    "${f.text}"\n` +
        `    ${f.foreground} on ${f.background} (opacity ${f.effectiveOpacity.toFixed(2)})`
      );
    }
  }

  if (failures.length) process.exitCode = 1;
}

main().catch(err => {
  console.error(err);
  process.exit(2);
});
