#!/usr/bin/env node
/**
 * ABISSAL — servidor local e API do diário de bordo.
 * Node.js 18+. Nenhuma dependência. Nenhum framework.
 *
 *   node server.mjs                  → http://localhost:4180
 *   node server.mjs --open           → abre o navegador também
 *   PORT=5000 HOST=0.0.0.0 node ...  → outra porta / rede local
 *   ABISSAL_DATA_DIR=/tmp/x node ...  → onde fica o diary.json (útil em testes)
 */
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.ABISSAL_DATA_DIR
  ? path.resolve(process.env.ABISSAL_DATA_DIR)
  : path.join(ROOT, 'var');
const DATA_FILE = path.join(DATA_DIR, 'diary.json');
const PORT = Number(process.env.PORT || 4180);
const HOST = process.env.HOST || '127.0.0.1';
const RATE_LIMIT_MS = Number(process.env.ABISSAL_RATE_LIMIT_MS || 5000);
const MAX_ENTRIES = 500;
const NAME_MAX = 24;
const MESSAGE_MAX = 140;
const BODY_MAX = 4096;
const VERSION = '1.0.0';

// Entradas de exemplo: aparecem sempre por último, marcadas como "exemplo" na interface.
const SEED_ENTRIES = [
  { id: 'exemplo-1', name: 'Equipe ABISSAL', message: 'A luz daqui não vem do Sol. Vem de quem resolveu descer.', at: null, sample: true },
  { id: 'exemplo-2', name: 'Lia', message: 'Nunca mais vou olhar para o mar do mesmo jeito. Ele é maior do que eu pensava.', at: null, sample: true },
  { id: 'exemplo-3', name: 'Tomás', message: 'Me perdi no escuro e achei um ponto de luz. Acho que era o cursor.', at: null, sample: true },
];

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/style.css', { file: 'style.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/favicon.svg', { file: 'favicon.svg', type: 'image/svg+xml' }],
  ['/og.png', { file: 'og.png', type: 'image/png' }],
  ['/fonts/fonts.css', { file: 'fonts/fonts.css', type: 'text/css; charset=utf-8' }],
]);

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const COMMON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CSP,
};

let store = { entries: [] };
let lastPostByIp = new Map();
let postLock = Promise.resolve();

// ---------------------------------------------------------------------------
// Persistência: JSON atômico (arquivo temporário + rename), em fila serializada
// ---------------------------------------------------------------------------
function isStoredEntry(entry) {
  return (
    entry &&
    typeof entry.id === 'string' &&
    typeof entry.name === 'string' &&
    typeof entry.message === 'string' &&
    typeof entry.at === 'string' &&
    entry.name.length > 0 &&
    entry.name.length <= NAME_MAX &&
    entry.message.length > 0 &&
    entry.message.length <= MESSAGE_MAX
  );
}

async function loadStore() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.entries)) throw new Error('Formato inesperado');
    store = { entries: parsed.entries.filter(isStoredEntry).slice(0, MAX_ENTRIES) };
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      store = { entries: [] };
    } else {
      // Um arquivo corrompido nunca é apagado: fica de lado e o diário começa vazio.
      const backup = `${DATA_FILE}.corrompido-${Date.now()}`;
      try { await fs.rename(DATA_FILE, backup); } catch { /* pode nem existir */ }
      console.error(`[diário] não consegui ler ${DATA_FILE}; preservado em ${backup}`);
      store = { entries: [] };
    }
  }
}

function persistStore() {
  // serializa gravações: cada POST espera o anterior terminar
  postLock = postLock.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const temporary = path.join(DATA_DIR, `.diary-${process.pid}-${Date.now()}.tmp`);
    const payload = JSON.stringify({ version: 1, entries: store.entries }, null, 2);
    await fs.writeFile(temporary, payload, 'utf8');
    await fs.rename(temporary, DATA_FILE);
  }).catch((error) => {
    console.error('[diário] falha ao gravar:', error.message);
  });
  return postLock;
}

// ---------------------------------------------------------------------------
// Utilidades HTTP
// ---------------------------------------------------------------------------
function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...COMMON_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, status, message, extraHeaders = {}) {
  sendJson(res, status, { ok: false, error: message }, extraHeaders);
}

function methodNotAllowed(res, allow) {
  sendError(res, 405, 'Método não permitido.', { Allow: allow });
}

function getAllEntries() {
  const reais = store.entries
    .slice()
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return [...reais, ...SEED_ENTRIES];
}

function cleanText(value) {
  if (typeof value !== 'string') return null;
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u2028\u2029\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > BODY_MAX) {
        done = true;
        reject(Object.assign(new Error('payload muito grande'), { status: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      if (!chunks.length) return reject(Object.assign(new Error('corpo vazio'), { status: 400 }));
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('forma inválida');
        resolve(parsed);
      } catch (error) {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', (error) => {
      if (!done) { done = true; reject(error); }
    });
  });
}

function clientIp(req) {
  return req.socket.remoteAddress || 'desconhecido';
}

async function handleDiaryPost(req, res) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return sendError(res, 415, 'Envie JSON: Content-Type: application/json.');
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    const status = error.status || 400;
    const message = status === 413 ? 'O texto é longo demais para o diário.' : 'Não consegui ler o JSON enviado.';
    return sendError(res, status, message);
  }

  // honeypot: campo invisível que só robô preenche. Aceita em silêncio, não grava nada.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return sendJson(res, 201, { ok: true, entry: null });
  }

  const name = cleanText(body.name);
  const message = cleanText(body.message);
  if (name === null || message === null) {
    return sendError(res, 400, 'Nome e mensagem precisam ser textos.');
  }
  if (name.length < 2) return sendError(res, 400, 'O nome precisa de pelo menos 2 caracteres.');
  if (name.length > NAME_MAX) return sendError(res, 400, `O nome pode ter até ${NAME_MAX} caracteres.`);
  if (message.length < 2) return sendError(res, 400, 'Escreva uma mensagem com pelo menos 2 caracteres.');
  if (message.length > MESSAGE_MAX) return sendError(res, 400, `A mensagem pode ter até ${MESSAGE_MAX} caracteres.`);

  const ip = clientIp(req);
  const now = Date.now();
  const last = lastPostByIp.get(ip) || 0;
  if (RATE_LIMIT_MS > 0 && now - last < RATE_LIMIT_MS) {
    const seconds = Math.max(1, Math.ceil((RATE_LIMIT_MS - (now - last)) / 1000));
    return sendError(res, 429, `Espere ${seconds} s antes de escrever outra linha.`, { 'Retry-After': String(seconds) });
  }
  lastPostByIp.set(ip, now);

  const entry = {
    id: randomUUID(),
    name,
    message,
    at: new Date(now).toISOString(),
  };

  await postLock;
  store.entries.push(entry);
  if (store.entries.length > MAX_ENTRIES) {
    store.entries = store.entries.slice(-MAX_ENTRIES);
  }
  await persistStore();

  return sendJson(res, 201, { ok: true, entry });
}

// ---------------------------------------------------------------------------
// Arquivos estáticos (lista branca: o servidor não expõe o restante da pasta)
// ---------------------------------------------------------------------------
function fileForPathname(pathname) {
  if (STATIC_FILES.has(pathname)) return STATIC_FILES.get(pathname);
  if (/^\/fonts\/[A-Za-z0-9._-]+\.woff2$/.test(pathname)) {
    return { file: pathname.slice(1), type: 'font/woff2' };
  }
  return null;
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
  const descriptor = fileForPathname(pathname);
  if (!descriptor) return sendError(res, 404, 'Página não encontrada.');

  const filePath = path.resolve(ROOT, descriptor.file);
  if (!filePath.startsWith(ROOT + path.sep)) return sendError(res, 404, 'Página não encontrada.');

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return sendError(res, 404, 'Página não encontrada.');
    const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ...COMMON_HEADERS, ETag: etag, 'Cache-Control': 'no-cache' });
      return res.end();
    }

    let data = await fs.readFile(filePath);
    const compressible = /^(text\/|font\/|image\/svg)/.test(descriptor.type);
    const wantsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
    let encoded = false;
    if (compressible && wantsGzip) {
      data = gzipSync(data);
      encoded = true;
    }

    const isFont = descriptor.type === 'font/woff2';
    const headers = {
      ...COMMON_HEADERS,
      'Content-Type': descriptor.type,
      'Content-Length': data.length,
      'Cache-Control': isFont ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag,
      ...(encoded ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    return res.end(data);
  } catch (error) {
    if (error && error.code === 'ENOENT') return sendError(res, 404, 'Página não encontrada.');
    console.error('[estático] erro:', error.message);
    return sendError(res, 500, 'Erro interno.');
  }
}

// ---------------------------------------------------------------------------
// Roteador
// ---------------------------------------------------------------------------
async function handle(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (error) {
    return sendError(res, 400, 'Endereço inválido.');
  }
  const pathname = url.pathname;

  if (pathname === '/api/health') {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET');
    return sendJson(res, 200, {
      ok: true,
      service: 'abissal',
      version: VERSION,
      node: process.version,
      entries: store.entries.length,
      uptime: Math.round(process.uptime()),
    });
  }

  if (pathname === '/api/diary') {
    if (req.method === 'GET') {
      const all = getAllEntries();
      return sendJson(res, 200, {
        ok: true,
        entries: all,
        total: all.length,
        saved: store.entries.length,
      });
    }
    if (req.method === 'POST') {
      try {
        return await handleDiaryPost(req, res);
      } catch (error) {
        console.error('[diário] erro inesperado:', error.message);
        if (!res.headersSent) return sendError(res, 500, 'Não consegui registrar sua linha agora. Tente de novo.');
        return res.end();
      }
    }
    return methodNotAllowed(res, 'GET, POST');
  }

  if (pathname.startsWith('/api/')) {
    return sendError(res, 404, 'API não encontrada.');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
  return serveStatic(req, res, pathname);
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
async function main() {
  await loadStore();
  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error('[servidor] erro inesperado:', error);
      if (!res.headersSent) sendError(res, 500, 'Erro interno.');
      else res.end();
    });
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 15000;

  server.listen(PORT, HOST, () => {
    const shown = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST;
    console.log('');
    console.log('  ABISSAL  ·  expedição digital');
    console.log(`  → http://${shown}:${PORT}`);
    if (HOST === '0.0.0.0' || HOST === '::') {
      for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
        for (const addr of addrs || []) {
          if (addr.family === 'IPv4' && !addr.internal) console.log(`  → http://${addr.address}:${PORT}   (${name})`);
        }
      }
    }
    console.log(`  diário: ${DATA_FILE}`);
    console.log('  Ctrl+C para encerrar.');
    console.log('');
    if (process.argv.includes('--open')) openBrowser(`http://${shown}:${PORT}`);
  });

  const shutdown = () => {
    console.log('\n  até mais, expedição encerrada.');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function openBrowser(url) {
  const platform = process.platform;
  const command = platform === 'win32' ? 'cmd' : platform === 'darwin' ? 'open' : 'xdg-open';
  const args = platform === 'win32' ? ['/c', 'start', '', url] : [url];
  execFile(command, args, { windowsHide: true }, () => {});
}

main().catch((error) => {
  console.error('Não consegui iniciar o ABISSAL:', error.message);
  process.exit(1);
});
