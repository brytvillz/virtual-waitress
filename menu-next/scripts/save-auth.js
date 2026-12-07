// Saves Playwright auth state for measure-harness.js.
// Starts the dev server if needed, opens a browser at the site root,
// wait for you to navigate to the waiter screen, press Enter to save.
//
// Usage: npm run save-auth

const { chromium } = require('playwright');
const { spawn }    = require('child_process');
const net          = require('net');
const path         = require('path');
const fs           = require('fs');
const readline     = require('readline');

const STATE_FILE = path.join(__dirname, '..', '.playwright-auth.json');
const PORT       = 3000;
const BASE_URL   = `http://localhost:${PORT}`;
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
    return null; // not our process to kill
  }
  console.log('Starting dev server (npm run dev)...');
  const server = spawn('npm', ['run', 'dev'], {
    cwd:   PROJECT_ROOT,
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  server.on('error', err => {
    console.error(`Dev server failed to spawn: ${err.message}`);
    process.exit(1);
  });
  try {
    await waitForPort(PORT);
  } catch (err) {
    console.error(err.message);
    server.kill();
    process.exit(1);
  }
  console.log('Dev server ready on port 3000.');
  return server;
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

    console.log(`\nOpening browser at ${BASE_URL}`);
    console.log('Navigate to your waiter screen, sign in if prompted.');
    console.log('When the waiter dashboard is fully loaded, come back here and press Enter.\n');

    const browser = await chromium.launch({ headless: false });
    const context = await browser.newContext();
    const page    = await context.newPage();
    await page.goto(BASE_URL);

    await new Promise(resolve => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question('Press Enter to save state... ', () => { rl.close(); resolve(); });
    });

    const waiterUrl = page.url();
    const state     = await context.storageState();

    fs.writeFileSync(STATE_FILE, JSON.stringify({ ...state, waiterUrl }, null, 2));

    console.log(`\nSaved:`);
    console.log(`  Waiter URL: ${waiterUrl}`);
    console.log(`  File:       ${STATE_FILE}`);
    console.log('  (Gitignored — stays on this machine only.)\n');

    await browser.close();
  } catch (err) {
    console.error(`\nError: ${err.message}`);
    shutdown(1);
  }

  shutdown(0);
})();
