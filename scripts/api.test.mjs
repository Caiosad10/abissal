/**
 * Testes de contrato da API e do servidor estático do ABISSAL.
 * Usa o test runner nativo do Node (18+), sem dependências.
 *
 *   npm test        → node --test scripts/api.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const RATE_MS = 350;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base, child) {
  let lastError;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`servidor encerrou cedo (${child.exitCode})`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(100);
  }
  throw new Error(`servidor não respondeu: ${lastError?.message}`);
}

async function startServer(dataDir, port) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      ABISSAL_DATA_DIR: dataDir,
      ABISSAL_RATE_LIMIT_MS: String(RATE_MS),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(base, child);
  } catch (error) {
    child.kill();
    throw new Error(`${error.message}\n${log}`);
  }
  return { child, base, getLog: () => log };
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* já foi */ }
      resolve();
    }, 900);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

const jsonPost = (body, headers = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('ABISSAL — servidor estático + API do diário', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'abissal-test-'));
  const port = await freePort();
  let server = await startServer(dataDir, port);
  let base = server.base;

  t.after(async () => {
    await stopServer(server.child);
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  await t.test('health responde com o contrato mínimo', async () => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/json/);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'abissal');
    assert.equal(body.version, '1.0.0');
    assert.equal(body.entries, 0);
    assert.equal(typeof body.node, 'string');
  });

  await t.test('o diário inicial traz só linhas de exemplo, marcadas', async () => {
    const res = await fetch(`${base}/api/diary`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.entries.length, 3);
    assert.ok(body.entries.every((e) => e.sample === true && e.at === null));
    assert.equal(body.saved, 0);
  });

  await t.test('o HTML é servido com CSP e cabeçalhos de segurança', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const html = await res.text();
    assert.match(html, /ABISSAL/);
    assert.match(html, /<canvas id="sea"/);
  });

  await t.test('a lista branca não expõe código-fonte, dados ou arquivos fora do site', async () => {
    for (const pathname of ['/server.mjs', '/package.json', '/README.md', '/var/diary.json', '/scripts/api.test.mjs', '/.gitignore']) {
      const res = await fetch(`${base}${pathname}`);
      assert.equal(res.status, 404, pathname);
    }
  });

  await t.test('fontes e CSS são servidos com o tipo correto e comprimidos quando o cliente aceita', async () => {
    const css = await fetch(`${base}/style.css`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    assert.equal(css.headers.get('content-encoding'), 'gzip');
    const text = await css.text();
    assert.match(text, /--accent-rgb/);

    const woff2 = await fetch(`${base}/fonts/InstrumentSerif-normal-400-4.woff2`);
    assert.equal(woff2.status, 200);
    assert.equal(woff2.headers.get('content-type'), 'font/woff2');
    assert.match(woff2.headers.get('cache-control') || '', /immutable/);

    const ico = await fetch(`${base}/favicon.svg`);
    assert.equal(ico.status, 200);
    assert.match(ico.headers.get('content-type'), /image\/svg\+xml/);
  });

  await t.test('métodos errados são recusados com 405 e Allow', async () => {
    const res = await fetch(`${base}/api/diary`, { method: 'DELETE' });
    assert.equal(res.status, 405);
    assert.match(res.headers.get('allow') || '', /GET, POST/);
    const api = await fetch(`${base}/api/nao-existe`);
    assert.equal(api.status, 404);
  });

  await t.test('POST exige JSON e corpo válido', async () => {
    let res = await fetch(`${base}/api/diary`, {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"name":"x","message":"y"}',
    });
    assert.equal(res.status, 415);

    res = await fetch(`${base}/api/diary`, jsonPost('{isto não é json'));
    assert.equal(res.status, 400);

    res = await fetch(`${base}/api/diary`, jsonPost({ name: 42, message: ['oi'] }));
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /textos/i);
  });

  await t.test('valida nome e mensagem no servidor, não só no HTML', async () => {
    const cases = [
      [{ name: 'A', message: 'uma linha' }, /nome/i],
      [{ name: 'Ana', message: 'x' }, /mensagem/i],
      [{ name: 'x'.repeat(25), message: 'uma linha' }, /nome/i],
      [{ name: 'Ana', message: 'x'.repeat(141) }, /mensagem/i],
      [{ name: '   ', message: '   ' }, /nome/i],
    ];
    for (const [payload, pattern] of cases) {
      const res = await fetch(`${base}/api/diary`, jsonPost(payload));
      assert.equal(res.status, 400, JSON.stringify(payload));
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.match(body.error, pattern);
    }
    const after = await (await fetch(`${base}/api/diary`)).json();
    assert.equal(after.saved, 0, 'nenhuma tentativa inválida pode ter sido gravada');
  });

  await t.test('corpo acima de 4 KB é recusado com 413', async () => {
    const res = await fetch(`${base}/api/diary`, jsonPost({ name: 'Ana', message: 'x'.repeat(6000) }));
    assert.equal(res.status, 413);
  });

  await t.test('honeypot é aceito em silêncio e não grava nada', async () => {
    const res = await fetch(`${base}/api/diary`, jsonPost({ name: 'Robô', message: 'compre o meu produto', website: 'https://spam.example' }));
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.entry, null);
    const after = await (await fetch(`${base}/api/diary`)).json();
    assert.equal(after.saved, 0);
  });

  let firstId;

  await t.test('POST válido grava, normaliza espaços e devolve a entrada', async () => {
    await sleep(RATE_MS + 30);
    const res = await fetch(`${base}/api/diary`, jsonPost({
      name: '  Caio   Teste  ',
      message: '  Primeira   linha\npara o diário.  ',
    }));
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.entry.name, 'Caio Teste');
    assert.equal(body.entry.message, 'Primeira linha para o diário.');
    assert.match(body.entry.id, /^[0-9a-f-]{36}$/);
    assert.ok(!Number.isNaN(Date.parse(body.entry.at)));
    assert.equal(body.entry.sample, undefined);
    firstId = body.entry.id;

    const after = await (await fetch(`${base}/api/diary`)).json();
    assert.equal(after.saved, 1);
    assert.equal(after.total, 4);
    assert.equal(after.entries[0].id, firstId, 'entrada nova deve vir primeiro');
    assert.equal(after.entries.filter((e) => e.sample).length, 3);
    assert.ok(after.entries.slice(1).every((e) => e.sample === true));
  });

  await t.test('rate limit: segundo POST imediato recebe 429 com Retry-After', async () => {
    const res = await fetch(`${base}/api/diary`, jsonPost({ name: 'Ana', message: 'outra linha agora' }));
    assert.equal(res.status, 429);
    const retry = Number(res.headers.get('retry-after'));
    assert.ok(retry >= 1);
    assert.match((await res.json()).error, /espere/i);
    const after = await (await fetch(`${base}/api/diary`)).json();
    assert.equal(after.saved, 1);
  });

  await t.test('depois da pausa, um novo POST funciona e o arquivo em disco tem as duas entradas', async () => {
    await sleep(RATE_MS + 60);
    const res = await fetch(`${base}/api/diary`, jsonPost({ name: 'Bia', message: 'Segunda linha, agora com acento: coração.' }));
    assert.equal(res.status, 201);
    const saved = JSON.parse(await fs.readFile(path.join(dataDir, 'diary.json'), 'utf8'));
    assert.equal(saved.entries.length, 2);
    assert.ok(saved.entries.some((e) => e.id === firstId));
    assert.ok(saved.entries.some((e) => e.message.includes('coração')));
  });

  await t.test('os dados sobrevivem ao reinício do servidor', async () => {
    await stopServer(server.child);
    server = await startServer(dataDir, port);
    base = server.base;
    const after = await (await fetch(`${base}/api/diary`)).json();
    assert.equal(after.saved, 2);
    assert.equal(after.entries[0].name, 'Bia');
    assert.equal(after.entries.filter((e) => e.sample).length, 3);
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.entries, 2);
  });
});
