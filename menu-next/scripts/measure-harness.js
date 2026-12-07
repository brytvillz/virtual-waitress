// Waiter layout measurement script
//
// Part 1 — static harness: overflow check + computed ready-band colours
// Part 2 — live app:       overflow check on the real signed-in waiter screen
//
// Requires .playwright-auth.json (created by: npm run save-auth).
// Starts the dev server automatically if port 3000 is not already open.
//
// Usage: node scripts/measure-harness.js

const { chromium } = require('playwright');
const { spawn }    = require('child_process');
const net          = require('net');
const path         = require('path');
const fs           = require('fs');

const HARNESS      = 'file://' + path.join(__dirname, 'waiter-harness.html');
const AUTH_FILE    = path.join(__dirname, '..', '.playwright-auth.json');
const PORT         = 3000;
const PROJECT_ROOT = path.join(__dirname, '..');

// ── Port helpers ──────────────────────────────────────────────────────

function isPortOpen(port) {
  return new Promise(resolve => {
    const sock = new net.Socket();
    sock.setTimeout(500);
    sock.on('connect', () => { sock.destroy(); resolve(true); });
    sock.on('error',   () => { sock.destroy(); resolve(false); });
    sock.on('timeout', () => { sock.destroy(); resolve(false); });
    sock.connect(port, '127.0.0.1');
  });
}

async function waitForPort(port, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortOpen(port)) return;
    await new Promise(r => setTimeout(r, 600));
  }
  throw new Error(`Dev server did not start in ${timeoutMs / 1000}s. Run 'npm run dev' in another terminal and try again.`);
}

// ── Dev server ────────────────────────────────────────────────────────

async function startDevServer() {
  if (await isPortOpen(PORT)) {
    console.log(`Port ${PORT} is already open — using existing server.`);
    return null;
  }
  console.log('Starting dev server (npm run dev)...');
  const server = spawn('npm', ['run', 'dev'], {
    cwd:   PROJECT_ROOT,
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  server.on('error', err => {
    throw new Error(`Dev server failed to spawn: ${err.message}`);
  });
  try {
    await waitForPort(PORT);
  } catch (err) {
    server.kill();
    throw err;
  }
  console.log('Dev server ready on port 3000.');
  return server;
}

// ── Shared overflow check ─────────────────────────────────────────────

async function checkOverflow(page, width) {
  await page.setViewportSize({ width, height: 812 });
  return page.evaluate(() => {
    const results = [];
    for (const el of document.querySelectorAll('*')) {
      const sw = el.scrollWidth;
      const cw = el.clientWidth;
      if (sw > cw + 1) {
        const tag = el.tagName.toLowerCase();
        const cls = typeof el.className === 'string'
          ? el.className.trim().split(/\s+/).slice(0, 3).join(' ')
          : '';
        const id = el.id ? `#${el.id}` : '';
        results.push({ tag, cls, id, scrollWidth: sw, clientWidth: cw, diff: sw - cw });
      }
    }
    return results;
  });
}

function printOverflow(results, width) {
  console.log(`\n── ${width}px viewport ──`);
  if (results.length === 0) {
    console.log('  Nothing overflows.');
  } else {
    for (const r of results) {
      const id = r.id ? ` ${r.id}` : '';
      console.log(`  <${r.tag}${id} class="${r.cls}">  scroll=${r.scrollWidth}  client=${r.clientWidth}  overflow=+${r.diff}px`);
    }
  }
}

// ── Part 1: static harness ────────────────────────────────────────────

async function runHarness(browser) {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║  PART 1 — STATIC HARNESS                 ║');
  console.log('╚══════════════════════════════════════════╝');

  const page = await browser.newPage();

  console.log('\n── Overflow check ──');
  for (const width of [320, 360]) {
    await page.goto(HARNESS, { waitUntil: 'load' });
    printOverflow(await checkOverflow(page, width), width);
  }

  // Computed band background colours
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto(HARNESS, { waitUntil: 'load' });

  const colors = await page.evaluate(() => {
    function srgbToHex(raw) {
      const rgb = raw.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      if (rgb) return '#' + [rgb[1], rgb[2], rgb[3]].map(x => parseInt(x).toString(16).padStart(2, '0')).join('');
      const col = raw.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
      if (col) return '#' + [col[1], col[2], col[3]].map(x => Math.round(parseFloat(x) * 255).toString(16).padStart(2, '0')).join('');
      return raw;
    }
    function toLin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
    function lum(hex) {
      const r = parseInt(hex.slice(1,3),16)/255, g = parseInt(hex.slice(3,5),16)/255, b = parseInt(hex.slice(5,7),16)/255;
      return 0.2126*toLin(r) + 0.7152*toLin(g) + 0.0722*toLin(b);
    }
    function cr(h1, h2) { const l1=lum(h1),l2=lum(h2); return ((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)).toFixed(2); }

    const bd = document.getElementById('band-dark');
    const bl = document.getElementById('band-light');
    const al = document.getElementById('ack-light');
    const darkBg   = srgbToHex(getComputedStyle(bd).backgroundColor);
    const lightBg  = srgbToHex(getComputedStyle(bl).backgroundColor);
    const darkTxt  = srgbToHex(getComputedStyle(bd.querySelector('.w-ready-band-id')).color);
    const lightTxt = srgbToHex(getComputedStyle(bl.querySelector('.w-ready-band-id')).color);
    const ackCol   = srgbToHex(getComputedStyle(al).color);
    const ackBg    = srgbToHex(getComputedStyle(al).backgroundColor);
    return {
      dark:  { bg: darkBg,  text: darkTxt,  cr: cr(darkTxt,  darkBg)  },
      light: { bg: lightBg, text: lightTxt, cr: cr(lightTxt, lightBg) },
      ack:   { color: ackCol, bg: ackBg,    cr: cr(ackCol,   ackBg)   },
    };
  });

  console.log('\n── Ready-band computed colours ──');
  console.log(`  Dark  bandBg=${colors.dark.bg}  greenText=${colors.dark.text}  contrast=${colors.dark.cr}:1`);
  console.log(`  Light bandBg=${colors.light.bg}  greenText=${colors.light.text}  contrast=${colors.light.cr}:1`);
  console.log(`  Ack button (light) ${colors.ack.color} on ${colors.ack.bg}  contrast=${colors.ack.cr}:1`);

  await page.close();
}

// ── Part 2: live app with auth ────────────────────────────────────────

async function runLive(browser) {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║  PART 2 — LIVE APP (signed-in)           ║');
  console.log('╚══════════════════════════════════════════╝');

  if (!fs.existsSync(AUTH_FILE)) {
    console.error('\n  No auth state found. Run: npm run save-auth\n');
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
  } catch {
    console.error('\n  Auth file is unreadable or corrupt. Run: npm run save-auth\n');
    return;
  }

  const { waiterUrl, ...storageState } = parsed;

  if (!waiterUrl) {
    console.error('\n  Auth file has no waiterUrl (saved with an older script). Run: npm run save-auth\n');
    return;
  }

  console.log(`\n  Waiter URL: ${waiterUrl}`);

  let context;
  try {
    context = await browser.newContext({ storageState });
  } catch {
    console.error('\n  Auth state is invalid or expired. Run: npm run save-auth\n');
    return;
  }

  const page = await context.newPage();

  try {
    await page.goto(waiterUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
  } catch {
    console.error(`\n  Could not reach ${waiterUrl} — dev server may not be running. Run: npm run save-auth\n`);
    await context.close();
    return;
  }

  if (await page.evaluate(() => !!document.querySelector('.w-login-wrap'))) {
    console.error('\n  Auth state is expired — landed on the login screen. Run: npm run save-auth\n');
    await context.close();
    return;
  }

  if (!await page.evaluate(() => !!document.querySelector('.waiter-root, .w-shell, .w-live'))) {
    console.error('\n  Waiter dashboard did not load. The URL may be stale. Run: npm run save-auth\n');
    await context.close();
    return;
  }

  console.log('  Dashboard loaded.\n── Overflow check ──');
  for (const width of [320, 360]) {
    await page.goto(waiterUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
    printOverflow(await checkOverflow(page, width), width);
  }

  await context.close();
}

// ── Main ──────────────────────────────────────────────────────────────

let devServer = null;

function shutdown(code = 0) {
  if (devServer) { devServer.kill(); devServer = null; }
  process.exit(code);
}

process.on('SIGINT',  () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

(async () => {
  try {
    devServer = await startDevServer();
    const browser = await chromium.launch();
    try {
      await runHarness(browser);
      await runLive(browser);
    } finally {
      await browser.close();
    }
  } catch (err) {
    console.error(`\n  Error: ${err.message}\n`);
    shutdown(1);
  }

  shutdown(0);
})();
