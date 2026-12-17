/**
 * Utilitário de QA visual via CDP (Chrome/Edge headless com --remote-debugging-port=9333).
 *
 *   node scripts/shot.mjs --w=1440 --h=900 --out=screenshots/hero.png --y=0
 *   node scripts/shot.mjs --w=390 --h=844 --mobile=1 --out=... --y=3000
 *   node scripts/shot.mjs --eval="document.title" ...
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)=(.*)$/.exec(a);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ''), '1'];
  }),
);

const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const URL_TO_OPEN = args.url || 'http://127.0.0.1:4180/';
const W = Number(args.w || 1440);
const H = Number(args.h || 900);
const MOBILE = args.mobile === '1';
const OUTDIR = path.resolve(args.outdir || 'screenshots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openTarget() {
  const res = await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' });
  return res.json();
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let seq = 0;
  const pending = new Map();
  const waiters = new Map();
  const logs = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} ${JSON.stringify(msg.error.data || '')}`));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      logs.push(`EXCEPTION: ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      logs.push(`CONSOLE ${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      logs.push(`LOG: ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
    }
    const wait = waiters.get(msg.method);
    if (wait?.length) {
      waiters.delete(msg.method);
      wait.forEach((fn) => fn(msg.params));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const waitFor = (method) => new Promise((resolve) => {
    const list = waiters.get(method) || [];
    list.push(resolve);
    waiters.set(method, list);
  });
  return { ws, send, waitFor, logs };
}

const target = await openTarget();
const cdp = await connect(target.webSocketDebuggerUrl);
const { send, waitFor, logs } = cdp;

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Log.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', {
  width: W, height: H, deviceScaleFactor: Number(args.dpr || 1), mobile: MOBILE,
});
if (MOBILE) {
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
}
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-reduced-motion', value: args.reduced === '1' ? 'reduce' : 'no-preference' }],
});

const loaded = waitFor('Page.loadEventFired');
await send('Page.navigate', { url: URL_TO_OPEN });
await loaded;
await sleep(Number(args.wait ?? 1400));

let evalExpr = args.eval || '';
if (args.evalfile) evalExpr = await fs.readFile(path.resolve(args.evalfile), 'utf8');
if (evalExpr) {
  const r = await send('Runtime.evaluate', { expression: evalExpr, returnByValue: true, awaitPromise: true });
  console.log(JSON.stringify(r.result?.value ?? r.exceptionDetails ?? null, null, 2));
}

if (args.y !== undefined) {
  await send('Runtime.evaluate', {
    expression: `window.scrollTo({top:${Number(args.y)},left:0,behavior:'instant'}); 'scrolled'`,
    returnByValue: true,
  });
  await sleep(Number(args.after ?? 650));
}

if (args.shift) {
  // rola a partir do centro de um seletor: --shift="#zona-1000:0.5" ou --shift="body:0"
  const idx = args.shift.lastIndexOf(':');
  const selector = idx > 0 ? args.shift.slice(0, idx) : args.shift;
  const ratio = idx > 0 ? Number(args.shift.slice(idx + 1)) : 0.5;
  const expr = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'no el'; const r = el.getBoundingClientRect(); const range = Math.max(0, r.height - innerHeight); window.scrollTo({top: r.top + scrollY + range * ${ratio}, left: 0, behavior: 'instant'}); return window.scrollY; })()`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  console.log('shift →', r.result?.value);
  await sleep(Number(args.after ?? 650));
}

if (args.shot !== '0') {
  if (args.mouse) {
    const [mx, my] = String(args.mouse).split(',').map(Number);
    for (let i = 1; i <= 16; i++) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: (W * 0.3) + (mx - W * 0.3) * (i / 16),
        y: (H * 0.35) + (my - H * 0.35) * (i / 16),
        button: 'none',
      });
      await sleep(16);
    }
    await sleep(Number(args.mwait ?? 550));
  }
  await fs.mkdir(OUTDIR, { recursive: true });
  const name = args.out || `shot-${W}x${H}.png`;
  const outPath = path.join(OUTDIR, name);
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.writeFile(outPath, Buffer.from(shot.data, 'base64'));
  console.log('shot →', outPath);
}

if (logs.length) {
  console.log('--- console/errors ---');
  for (const line of logs) console.log(line);
}

await send('Page.close').catch(() => {});
cdp.ws.close();
