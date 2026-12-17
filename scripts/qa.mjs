/**
 * QA de experiência do ABISSAL por CDP (Chrome/Edge headless na porta 9333).
 * Cobre desktop, interação com mouse, teclado/som, diário de ponta a ponta,
 * celular com toque emulado e prefers-reduced-motion.
 *
 *   node scripts/qa.mjs http://127.0.0.1:4181
 *
 * O servidor de QA deve usar um ABISSAL_DATA_DIR descartável (o roteiro grava
 * linhas no diário). Nada aqui depende de bibliotecas externas.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const CDP = process.env.CDP || 'http://127.0.0.1:9333';
const BASE = (process.argv[2] || 'http://127.0.0.1:4181').replace(/\/$/, '');
const OUT = path.resolve('screenshots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = { startedAt: new Date().toISOString(), base: BASE, checks: [], pages: [], errors: [] };
let failures = 0;

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: ok ? undefined : String(detail).slice(0, 600) });
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
  return Boolean(ok);
}

class Page {
  static async open({ width, height, mobile = false, reduced = false, url = `${BASE}/` }) {
    const target = await (await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
    const page = new Page(target, { width, height, mobile, reduced });
    await page.connect();
    await page.setup(url);
    return page;
  }

  constructor(target, opts) {
    this.target = target;
    this.opts = opts;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.waiters = new Map();
    this.logs = [];
    this.pageErrors = [];
    this.requests = [];
  }

  async connect() {
    this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('não consegui conectar no CDP'));
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} ${msg.error.data || ''}`));
        else p.resolve(msg.result);
        return;
      }
      this.onEvent(msg);
    };
  }

  onEvent(msg) {
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      this.logs.push(`EXCEPTION: ${d.exception?.description || d.text}`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
      this.logs.push(`CONSOLE ${msg.params.type}: ${text}`);
    }
    if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) {
      this.logs.push(`LOG ${msg.params.entry.level}: ${msg.params.entry.text}`);
    }
    if (msg.method === 'Network.responseReceived') {
      const r = msg.params.response;
      this.requests.push({ url: r.url, status: r.status, type: msg.params.type, mime: r.mimeType });
    }
    const list = this.waiters.get(msg.method);
    if (list?.length) {
      this.waiters.delete(msg.method);
      list.forEach((resolve) => resolve(msg.params));
    }
  }

  send(method, params = {}, timeout = 30000) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout em ${method}`));
      }, timeout);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitFor(method) {
    return new Promise((resolve) => {
      const list = this.waiters.get(method) || [];
      list.push(resolve);
      this.waiters.set(method, list);
    });
  }

  async setup(url) {
    const { opts } = this;
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Network.setCacheDisabled', { cacheDisabled: true });
    await this.send('Log.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: opts.mobile,
    });
    if (opts.mobile) {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await this.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
    }
    await this.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: opts.reduced ? 'reduce' : 'no-preference' }],
    });
    const loaded = this.waitFor('Page.loadEventFired');
    await this.send('Page.navigate', { url });
    await loaded;
    await sleep(1100);
    await this.eval('document.fonts.ready.then(() => true)');
    await sleep(150);
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error(`eval falhou: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    }
    return r.result?.value;
  }

  async waitForExpr(expression, timeout = 7000, interval = 120) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        const value = await this.eval(expression);
        if (value) return value;
      } catch { /* tentativa */ }
      await sleep(interval);
    }
    throw new Error(`waitForExpr estourou: ${expression}`);
  }

  async shot(name) {
    await fs.mkdir(OUT, { recursive: true });
    const shot = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(OUT, name);
    await fs.writeFile(file, Buffer.from(shot.data, 'base64'));
    return file;
  }

  async scrollTo(expression, wait = 500) {
    await this.eval(expression);
    await sleep(wait);
  }

  async mouseClick(selector) {
    const rect = await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({block:'center', behavior:'instant'}); const r = el.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`);
    if (!rect) throw new Error(`mouseClick: ${selector} não existe`);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y, button: 'none' });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  }

  async mouseMovePath(toX, toY, steps = 16, startX = null, startY = null) {
    const { width, height } = this.opts;
    const x0 = startX ?? width * 0.3;
    const y0 = startY ?? height * 0.35;
    for (let i = 1; i <= steps; i++) {
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: x0 + (toX - x0) * (i / steps),
        y: y0 + (toY - y0) * (i / steps),
        button: 'none',
      });
      await sleep(16);
    }
  }

  async close() {
    try { await this.send('Page.close'); } catch { /* já fechou */ }
    try { this.ws.close(); } catch { /* ok */ }
    const errors = this.logs.filter((line) => !line.includes('favicon'));
    report.pages.push({ viewport: `${this.opts.width}x${this.opts.height}`, mobile: this.opts.mobile, reduced: this.opts.reduced, console: errors });
    if (errors.length) {
      failures += errors.length;
      report.errors.push(...errors);
    }
  }
}

const noOverflow = `({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, cw: document.documentElement.clientWidth })`;

// ===========================================================================
// 1) DESKTOP — rolagem, luz, som, diário e segurança do texto
// ===========================================================================
console.log('\n▶ desktop 1440×900');
const desktop = await Page.open({ width: 1440, height: 900 });
await desktop.waitForExpr(`document.querySelectorAll('#diary-list .diary-entry').length >= 3`);

check('desktop · sem overflow horizontal no topo', (await desktop.eval(noOverflow)).sw <= 1440, await desktop.eval(noOverflow));
check('desktop · um único h1 e ele é ABISSAL', await desktop.eval(`document.querySelectorAll('h1').length === 1 && document.querySelector('h1').getAttribute('aria-label') === 'ABISSAL'`));
check('desktop · fontes self-hosted carregadas', await desktop.eval(`document.fonts.check('1em "Instrument Serif"') && document.fonts.check('1em "Manrope"') && document.fonts.check('1em "JetBrains Mono"')`));
check('desktop · canvas do oceano com tamanho real', await desktop.eval(`(() => { const c = document.querySelector('#sea'); return c.width > 1000 && c.height > 600; })()`));
check('desktop · diário carregado do servidor com 3 exemplos', await desktop.eval(`document.querySelector('#diary-mode').dataset.state === 'ready' && document.querySelectorAll('#diary-list .diary-entry').length === 3`));
check('desktop · nenhum recurso externo bloqueado/carregado', desktop.requests.filter((r) => r.url.startsWith('http')).every((r) => r.url.startsWith(BASE) || r.url.startsWith('data:')));
await desktop.shot('desktop-hero.png');

// som: o clique programático não vale como gesto; usamos o mouse de verdade do CDP
await desktop.mouseClick('#sound-toggle');
await sleep(500);
check('som · liga ao clique com gesto real (aria-pressed=true)', (await desktop.eval(`document.querySelector('#sound-toggle').getAttribute('aria-pressed')`)) === 'true');
check('som · barras animam quando ligado', (await desktop.eval(`getComputedStyle(document.querySelector('.sound__bars i')).animationPlayState`)) === 'running');
await desktop.shot('desktop-som-ligado.png');
await desktop.mouseClick('#sound-toggle');
await sleep(400);
check('som · desliga no segundo clique (aria-pressed=false)', (await desktop.eval(`document.querySelector('#sound-toggle').getAttribute('aria-pressed')`)) === 'false');

// CTA: Iniciar a descida
await desktop.eval(`window.scrollTo({top: 0, behavior: 'instant'}); document.querySelector('.hero__intro a.btn').click(); 'click'`);
await sleep(1100);
check('CTA “Iniciar a descida” rola até o manifesto (hash #manifesto)', await desktop.eval(`location.hash === '#manifesto' && window.scrollY > 400`));
check('manifesto · palavras acendem com a rolagem (primeiras visíveis, últimas ainda apagadas)', await desktop.eval(`(() => { const ws = [...document.querySelectorAll('#manifesto-text .w')]; const ops = ws.map((w) => parseFloat(getComputedStyle(w).opacity)); return ops.slice(0, 3).every((o) => o > 0.7) && ops.slice(-4).every((o) => o < 0.4); })()`), await desktop.eval(`[...document.querySelectorAll('#manifesto-text .w')].map((w) => getComputedStyle(w).opacity).join(',')`));
await desktop.shot('desktop-manifesto.png');

await desktop.scrollTo(`(() => { const el = document.querySelector('#manifesto'); const r = el.getBoundingClientRect(); const range = Math.max(0, r.height - innerHeight); window.scrollTo({top: r.top + scrollY + range * 0.95, left: 0, behavior: 'instant'}); return true; })()`, 400);
check('manifesto · no fim da rolagem, a última linha está acesa', await desktop.eval(`parseFloat(getComputedStyle([...document.querySelectorAll('#manifesto-text .w')].at(-1)).opacity) > 0.85`));

const zoneChecks = [
  ['#zona-200', '200', '200 m', 'desktop-01-epipelagica.png'],
  ['#zona-1000', '1.000', '1.000 m', 'desktop-02-crepusculo.png'],
  ['#zona-4000', '4.000', '4.000 m', 'desktop-03-meia-noite.png'],
  ['#zona-6000', '6.000', '6.000 m', 'desktop-04-abissal.png'],
];
for (const [selector, expected, label, file] of zoneChecks) {
  await desktop.scrollTo(`(() => { const el = document.querySelector('${selector}'); const r = el.getBoundingClientRect(); const range = Math.max(0, r.height - innerHeight); window.scrollTo({top: r.top + scrollY + range * 0.5, left: 0, behavior: 'instant'}); return window.scrollY; })()`, 520);
  const info = await desktop.eval(`(() => {
    const zone = document.querySelector('${selector}');
    const copy = zone.querySelector('.zone__copy');
    const title = zone.querySelector('.zone__title');
    const r = title.getBoundingClientRect();
    return { depth: document.querySelector('#depth-value').textContent, opacity: parseFloat(getComputedStyle(copy).opacity), titleVisible: r.top >= 0 && r.bottom <= innerHeight, title: title.innerText, p: zone.style.getPropertyValue('--p'), sw: document.documentElement.scrollWidth, iw: innerWidth };
  })()`);
  check(`${label} · profundidade no HUD confere`, info.depth === expected, JSON.stringify(info));
  check(`${label} · conteúdo revelado (opacidade > .95)`, info.opacity > 0.95, JSON.stringify(info));
  check(`${label} · título dentro da viewport`, info.titleVisible, JSON.stringify(info));
  check(`${label} · sem overflow horizontal`, info.sw <= info.iw, JSON.stringify(info));
  await desktop.shot(file);
}

// interação de luz: mover o mouse sobre a zona batipelágica
await desktop.scrollTo(`(() => { const el = document.querySelector('#zona-4000'); const r = el.getBoundingClientRect(); const range = Math.max(0, r.height - innerHeight); window.scrollTo({top: r.top + scrollY + range * 0.5, left: 0, behavior: 'instant'}); return true; })()`, 450);
await desktop.mouseMovePath(790, 470, 18);
await sleep(420);
await desktop.shot('desktop-03-interacao.png');
check('luz interativa · o texto de instrução está visível (mouse)', await desktop.eval(`(() => { const el = document.querySelector('.hint--fine'); const r = el.getBoundingClientRect(); return getComputedStyle(el).display !== 'none' && r.width > 0; })()`));
await sleep(2800);

await desktop.scrollTo(`(() => { const el = document.querySelector('#fundo'); const r = el.getBoundingClientRect(); const range = Math.max(0, r.height - innerHeight); window.scrollTo({top: r.top + scrollY + range * 0.5, left: 0, behavior: 'instant'}); return true; })()`, 850);
check('finale · HUD some ao chegar ao fundo (sem overlay nos botões)', (await desktop.eval(`parseFloat(getComputedStyle(document.querySelector('.hud')).opacity)`)) === 0);
check('finale · 10.935 metros e título visíveis', await desktop.eval(`(() => { const t = document.querySelector('#titulo-fundo'); const r = t.getBoundingClientRect(); return t.textContent.includes('10.935') && r.top >= 0 && r.bottom <= innerHeight; })()`));
check('finale · sem overflow horizontal', (await desktop.eval(noOverflow)).sw <= 1440);
await desktop.shot('desktop-05-hadal.png');

// diário
await desktop.eval(`window.scrollTo({top: document.querySelector('#diario').getBoundingClientRect().top + scrollY - 15, left: 0, behavior: 'instant'}); true`);
await sleep(1300);
check('diário · bloco revelado após rolar', await desktop.eval(`getComputedStyle(document.querySelector('.diary__intro')).opacity === '1'`));
check('diário · contagem inicial = 3 linhas', (await desktop.eval(`document.querySelector('#diary-count').textContent`)).trim() === '3 linhas');
await desktop.shot('desktop-06-diario.png');

await desktop.eval(`document.querySelector('#diary-form').requestSubmit(); true`);
await sleep(250);
check('diário · validação impede envio vazio e marca os campos', await desktop.eval(`document.querySelector('#diary-name').getAttribute('aria-invalid') === 'true' && document.querySelector('#message-error').textContent.length > 0`));

await desktop.eval(`(() => { const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; set(document.querySelector('#diary-name'), 'Caio QA'); set(document.querySelector('#diary-message'), 'Desci até o fim e voltei com uma pergunta.'); return document.querySelector('#message-count').textContent; })()`);
check('diário · contador de caracteres atualiza', (await desktop.eval(`document.querySelector('#message-count').textContent`)).startsWith('42/140'));
await desktop.eval(`document.querySelector('#diary-form').requestSubmit(); true`);
await desktop.waitForExpr(`document.querySelector('#diary-status').dataset.state === 'success'`, 6000);
const diaryAfter = await desktop.eval(`(() => { const first = document.querySelector('#diary-list .diary-entry'); return { name: first.querySelector('.diary-entry__name').textContent, text: first.querySelector('.diary-entry__text').textContent, tag: first.querySelector('.diary-entry__tag')?.textContent || null, time: first.querySelector('.diary-entry__time')?.textContent || null, count: document.querySelector('#diary-count').textContent, status: document.querySelector('#diary-status').textContent, entries: document.querySelectorAll('#diary-list .diary-entry').length }; })()`);
check('diário · POST guarda e mostra a linha como primeira', diaryAfter.name === 'Caio QA' && diaryAfter.text === 'Desci até o fim e voltei com uma pergunta.' && diaryAfter.entries === 4, JSON.stringify(diaryAfter));
check('diário · entrada nova não é marcada como exemplo e ganha horário relativo', diaryAfter.tag === null && typeof diaryAfter.time === 'string' && diaryAfter.time.length > 0, JSON.stringify(diaryAfter));
check('diário · status confirma e contagem sobe para 4', diaryAfter.count === '4 linhas' && /registrada/i.test(diaryAfter.status), JSON.stringify(diaryAfter));
await desktop.shot('desktop-07-diario-registrado.png');

// XSS: texto do visitante deve virar TEXTO, nunca marcação
await desktop.eval(`(() => { const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; set(document.querySelector('#diary-name'), 'Teste <i>seguro</i>'); set(document.querySelector('#diary-message'), '<img src=x onerror="window.__xss=1"> <b>negrito</b>'); document.querySelector('#diary-form').requestSubmit(); return true; })()`);
await desktop.waitForExpr(`document.querySelector('#diary-status').dataset.state === 'success' && document.querySelectorAll('#diary-list .diary-entry').length >= 5`, 7000);
const xss = await desktop.eval(`(() => { const first = document.querySelector('#diary-list .diary-entry'); return { xss: window.__xss === 1, imgs: first.querySelectorAll('img,b,i,script').length, text: first.querySelector('.diary-entry__text').textContent, entries: document.querySelectorAll('#diary-list .diary-entry').length }; })()`);
check('diário · HTML no texto é exibido como texto (sem executar, sem criar tags)', xss.xss === false && xss.imgs === 0 && xss.text.includes('<b>negrito</b>'), JSON.stringify(xss));

const afterDesktop = await (await fetch(`${BASE}/api/diary`)).json();
check('servidor · realmente persistiu 2 entradas reais além dos 3 exemplos', afterDesktop.saved === 2 && afterDesktop.entries.length === 5, `saved=${afterDesktop.saved}`);
await desktop.close();

// ===========================================================================
// 2) CELULAR — 390×844, toque emulado
// ===========================================================================
console.log('\n▶ mobile 390×844');
const mobile = await Page.open({ width: 390, height: 844, mobile: true });
await mobile.waitForExpr(`document.querySelectorAll('#diary-list .diary-entry').length >= 3`);
check('mobile · viewport 390 sem overflow horizontal no topo', (await mobile.eval(noOverflow)).sw === 390, await mobile.eval(noOverflow));
check('mobile · pílula de profundidade existe e HUD grande está desligado', await mobile.eval(`getComputedStyle(document.querySelector('.hud')).display === 'none' && getComputedStyle(document.querySelector('.topbar__depth')).display !== 'none'`));
check('mobile · título do hero cabe na viewport', await mobile.eval(`(() => { const r = document.querySelector('.hero__title').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; })()`));
check('mobile · toque emulado é reconhecido (pointer coarse)', await mobile.eval(`matchMedia('(pointer: coarse)').matches`));
await mobile.shot('mobile-hero.png');

for (const [selector, file] of [['#zona-200', 'mobile-01-epipelagica.png'], ['#zona-4000', 'mobile-03-meia-noite.png'], ['#zona-6000', 'mobile-04-abissal.png']]) {
  await mobile.scrollTo(`(() => { const el = document.querySelector('${selector}'); const top = el.getBoundingClientRect().top + scrollY - 70; window.scrollTo({top, left: 0, behavior: 'instant'}); return top; })()`, 1150);
  const info = await mobile.eval(`(() => { const el = document.querySelector('${selector}'); const copy = el.querySelector('.zone__copy'); const r = copy.getBoundingClientRect(); return { opacity: parseFloat(getComputedStyle(copy).opacity), sw: document.documentElement.scrollWidth, iw: innerWidth, inReveal: el.classList.contains('is-in'), isDiving: document.body.classList.contains('is-diving'), pill: parseFloat(getComputedStyle(document.querySelector('.topbar__depth')).opacity), visible: r.top < innerHeight && r.bottom > 0 }; })()`);
  check(`mobile ${selector} · sem overflow horizontal`, info.sw === info.iw, JSON.stringify(info));
  check(`mobile ${selector} · conteúdo revelado e dentro da área útil`, info.opacity > 0.95 && info.inReveal !== false && info.visible, JSON.stringify(info));
  check(`mobile ${selector} · pílula de profundidade aparece ao rolar`, info.isDiving && info.pill > 0.85, JSON.stringify(info));
  await mobile.shot(file);
}
await mobile.scrollTo(`(() => { document.querySelector('#zona-4000').scrollIntoView({block: 'start', behavior: 'instant'}); window.scrollBy(0, 70); return true; })()`, 500);
const hint = await mobile.eval(`(() => { const fine = getComputedStyle(document.querySelector('.hint--fine')).display; const coarse = getComputedStyle(document.querySelector('.hint--coarse')).display; return { fine, coarse }; })()`);
check('mobile · dica de interação fala em tocar (não em cursor)', hint.fine === 'none' && hint.coarse !== 'none', JSON.stringify(hint));

await mobile.scrollTo(`(() => { const el = document.querySelector('#fundo'); window.scrollTo({top: el.getBoundingClientRect().top + scrollY, left: 0, behavior: 'instant'}); return true; })()`, 900);
check('mobile · finale sem overflow e sem HUD sobre os botões', await mobile.eval(`document.documentElement.scrollWidth === 390 && getComputedStyle(document.querySelector('.hud')).display === 'none'`));
await mobile.shot('mobile-05-hadal.png');

await mobile.scrollTo(`(() => { const el = document.querySelector('#diario'); window.scrollTo({top: el.getBoundingClientRect().top + scrollY - 10, left: 0, behavior: 'instant'}); return true; })()`, 1200);
check('mobile · diário sem overflow horizontal', (await mobile.eval(noOverflow)).sw === 390, await mobile.eval(noOverflow));
check('mobile · formulário e campos cabem na viewport', await mobile.eval(`(() => { const f = document.querySelector('#diary-form').getBoundingClientRect(); return f.left >= 0 && f.right <= innerWidth; })()`));
await mobile.shot('mobile-06-diario.png');
await mobile.close();

// ===========================================================================
// 3) MOVIMENTO REDUZIDO
// ===========================================================================
console.log('\n▶ prefers-reduced-motion');
const reducedPage = await Page.open({ width: 1440, height: 900, reduced: true });
await reducedPage.waitForExpr(`document.querySelectorAll('#diary-list .diary-entry').length >= 3`);
check('reduced · preferência de mídia respeitada', await reducedPage.eval(`matchMedia('(prefers-reduced-motion: reduce)').matches`));
check('reduced · letras do hero não animam e estão visíveis', await reducedPage.eval(`getComputedStyle(document.querySelector('.hero__char')).animationName === 'none' && parseFloat(getComputedStyle(document.querySelector('.hero__char')).opacity) === 1`));
await reducedPage.scrollTo(`(() => { const el = document.querySelector('#zona-1000'); const r = el.getBoundingClientRect(); window.scrollTo({top: r.top + scrollY + Math.max(0, r.height - innerHeight) * 0.5, left: 0, behavior: 'instant'}); return true; })()`, 500);
const reducedInfo = await reducedPage.eval(`(() => { const c = document.querySelector('#zona-1000 .zone__copy'); return { opacity: parseFloat(getComputedStyle(c).opacity), transform: getComputedStyle(c).transform, depth: document.querySelector('#depth-value').textContent, scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior }; })()`);
check('reduced · conteúdo continua visível sem as transições ligadas à rolagem', reducedInfo.opacity === 1 && (reducedInfo.transform === 'none' || reducedInfo.transform === 'matrix(1, 0, 0, 1, 0, 0)') && reducedInfo.scrollBehavior === 'auto', JSON.stringify(reducedInfo));
check('reduced · HUD de profundidade ainda funciona', reducedInfo.depth === '1.000', JSON.stringify(reducedInfo));
await reducedPage.shot('desktop-reduced-motion.png');
await reducedPage.close();

// ===========================================================================
// Relatório
// ===========================================================================
report.finishedAt = new Date().toISOString();
report.failures = failures;
report.total = report.checks.length;
report.passed = report.checks.filter((c) => c.ok).length;
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, 'qa-report.json'), JSON.stringify(report, null, 2));
console.log(`\n${report.passed}/${report.total} verificações passaram · ${failures} falha(s)`);
if (report.errors.length) {
  console.log('\nErros de console/página:');
  for (const err of report.errors) console.log(' -', err);
}
console.log('Relatório → screenshots/qa-report.json');
process.exit(failures ? 1 : 0);
