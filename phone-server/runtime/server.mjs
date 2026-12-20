import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalD1 } from './d1.mjs';
import { LocalKV } from './kv.mjs';
import { adminOf, sessionValid, secretHash } from '../../worker/src/accounts.js';
import guard from '../../worker/src/guard.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const PUBLIC = resolve(ROOT, 'public');
const DATA = resolve(process.env.CHEATLAB_DATA_DIR || resolve(HERE, '../data'));
const CONFIG = resolve(process.env.CHEATLAB_CONFIG_DIR || resolve(HERE, '../config'));
async function loadEnvFile() {
  const file = join(CONFIG, 'runtime.env');
  try {
    const source = await readFile(file, 'utf8');
    for (const line of source.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch { /* optional local configuration */ }
}

await loadEnvFile();
const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || '0.0.0.0';

async function persistentSecret(name) {
  const file = join(CONFIG, 'runtime-secrets.json');
  let saved = {};
  try { saved = JSON.parse(await readFile(file, 'utf8')); } catch { /* first start */ }
  if (!saved[name]) {
    saved[name] = randomBytes(48).toString('base64url');
    const { mkdir, writeFile, chmod } = await import('node:fs/promises');
    await mkdir(CONFIG, { recursive: true });
    await writeFile(file, JSON.stringify(saved, null, 2), { mode: 0o600 });
    await chmod(file, 0o600).catch(() => {});
  }
  return process.env[name] || saved[name];
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp4': 'video/mp4',
  '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8',
};

const dbPath = process.env.CHEATLAB_DB_PATH || join(DATA, 'cheatlab.sqlite3');
const DB = new LocalD1(dbPath);
const BUCKET = new LocalKV(join(DATA, 'kv'));

const env = {
  DB, BUCKET,
  LOCAL_FILE_STORE: '1',
  MAX_FILE_MB: process.env.MAX_FILE_MB || '50',
  MAX_TEXT_KB: process.env.MAX_TEXT_KB || '256',
  MAX_FILES: process.env.MAX_FILES || '60',
  TITLE_MAX: process.env.TITLE_MAX || '120',
  LABEL_MAX: process.env.LABEL_MAX || '24',
  WRITE_CAP: process.env.WRITE_CAP || '90',
  READ_CAP: process.env.READ_CAP || '240',
  ALLOW_ORIGIN: process.env.ALLOW_ORIGIN || 'https://cheatlab.fun,https://www.cheatlab.fun,http://localhost:8787,http://127.0.0.1:8787',
  SITE_URL: process.env.SITE_URL || 'https://cheatlab.fun',
  DENY_EXT: process.env.DENY_EXT || '',
  DENY_SHA: process.env.DENY_SHA || '',
  WEBHOOK_URL: process.env.WEBHOOK_URL || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  LOGIN_KEY_SECRET: await persistentSecret('LOGIN_KEY_SECRET'),
  CAPTCHA_SECRET: await persistentSecret('CAPTCHA_SECRET'),
  KAGGLE_CONFIG_ENCRYPTION_KEY: await persistentSecret('KAGGLE_CONFIG_ENCRYPTION_KEY'),
  KAGGLE_TUNNEL_SECRET: await persistentSecret('KAGGLE_TUNNEL_SECRET'),
  PHONE_ADMIN_TOKEN: await persistentSecret('PHONE_ADMIN_TOKEN'),
  ADMIN_IDS: process.env.ADMIN_IDS || '',
  MOD_TEXT_MODEL: process.env.MOD_TEXT_MODEL || '',
  MOD_IMAGE_MODEL: process.env.MOD_IMAGE_MODEL || '',
  waitUntil(promise) { void Promise.resolve(promise).catch((error) => console.error('[waitUntil]', error)); },
};

if (process.env.MODERATION_API_URL && process.env.MODERATION_API_KEY) {
  const endpoint = process.env.MODERATION_API_URL.replace(/\/+$/, '');
  env.AI = {
    async run(model, input) {
      const image = Array.isArray(input?.image) ? Buffer.from(input.image).toString('base64') : null;
      const userContent = image
        ? [{ type: 'text', text: input.prompt || 'Classify this image for safety.' },
           { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image } }]
        : (input.messages || []).map((m) => ({ role: m.role, content: m.content }));
      const messages = image ? [{ role: 'user', content: userContent }] : userContent;
      const response = await fetch(endpoint.endsWith('/chat/completions') ? endpoint : endpoint + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + process.env.MODERATION_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: process.env.MODERATION_MODEL || model, messages, max_tokens: image ? 12 : 80 }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error('Moderation provider HTTP ' + response.status);
      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      const text = Array.isArray(content) ? content.map((x) => x.text || '').join(' ') : String(content || '');
      return image ? { description: text } : { response: text };
    },
  };
}

async function serveStatic(url, method, res) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end('Bad path'); return true; }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin.html';
  const target = resolve(PUBLIC, '.' + pathname);
  if (target !== PUBLIC && !target.startsWith(PUBLIC + sep)) {
    res.writeHead(403).end('Forbidden'); return true;
  }
  let info;
  try { info = await stat(target); } catch { return false; }
  if (!info.isFile()) return false;
  let bytes = await readFile(target);
  if (target.endsWith(join('public', 'index.html'))) {
    bytes = Buffer.from(bytes.toString('utf8').replace(
      /(<meta\s+name=["']cheatlab-api["']\s+content=["'])[^"']*(["']\s*\/?>)/i,
      '$1$2',
    ));
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
    'Content-Length': bytes.length,
    'Cache-Control': extname(target).toLowerCase() === '.html' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  if (method === 'HEAD') res.end(); else res.end(bytes);
  return true;
}

async function readRequestBody(req, max = 60 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function phoneAdminApi(request, url) {
  const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
  const supplied = (request.headers.get('authorization') || '').replace(/^Bearer\\s+/i, '');
  const expected = Buffer.from(String(env.PHONE_ADMIN_TOKEN || ''));
  const candidate = Buffer.from(supplied);
  const tokenOk = expected.length > 0 && candidate.length === expected.length && timingSafeEqual(candidate, expected);
  let admin = { id: 'phone-admin', nick: 'Phone Admin' };
  if (!tokenOk) {
    const token = request.headers.get('x-cheatlab-session') || '';
    const clientId = request.headers.get('x-cheatlab-client') || '';
    if (!token || !clientId) return json({ error: 'Введите Admin Token из config/runtime-secrets.json.' }, 401);
    const tokenHash = await secretHash(token);
    const session = await DB.prepare('SELECT * FROM session WHERE token_hash = ?').bind(tokenHash).first();
    if (!(await sessionValid(session, clientId))) return json({ error: 'Сессия недействительна. Войдите заново.' }, 401);
    const user = await DB.prepare('SELECT id,nick,created_at FROM user WHERE id = ?').bind(session.user_id).first();
    if (!user || !adminOf(env, user.id)) return json({ error: 'Нет прав администратора.' }, 403);
    admin = user;
  }
  if (request.method !== 'GET' || url.pathname !== '/api/phone-admin/overview') return json({ error: 'Not found' }, 404);
  const count = async (table) => Number((await DB.prepare('SELECT COUNT(*) AS n FROM ' + table).first())?.n || 0);
  const [users, items, files, conversations, messages, mailboxes, reports, bans, moderators, wallets] = await Promise.all([
    count('user'), count('items'), count('files'), count('conversation'), count('message'),
    count('mail_mailbox'), count('report'), count('ban'),
    DB.prepare("SELECT COUNT(*) AS n FROM user WHERE role = 'moderator'").first().then(x => Number(x?.n || 0)),
    count('spinog_wallet'),
  ]);
  const latestUsers = (await DB.prepare('SELECT id,nick,created_at,role FROM user ORDER BY created_at DESC LIMIT 12').all()).results;
  const latestReports = (await DB.prepare('SELECT id,target_type,target_id,reason,status,created_at FROM report ORDER BY created_at DESC LIMIT 8').all()).results;
  return json({ ok: true, admin: { id: admin.id, nick: admin.nick }, stats: { users, items, files, conversations, messages, mailboxes, reports, bans, moderators, wallets }, latestUsers, latestReports, runtime: { node: process.version, platform: process.platform, uptimeSeconds: Math.floor(process.uptime()), port: PORT, database: 'SQLite', ai: 'disabled' } });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost'));
    if (url.pathname.startsWith('/api/phone-admin/')) {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
      const response = await phoneAdminApi(new Request(url, { method: req.method || 'GET', headers }), url);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!url.pathname.startsWith('/api/') && !/^\/(?:f|r|m|a)\//.test(url.pathname)) {
        if (await serveStatic(url, req.method, res)) return;
      }
    }
    if (req.headers.upgrade?.toLowerCase() === 'websocket') {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Локальный WebSocket-модуль ещё не подключён.' }));
      return;
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) headers.set(key, value.join(', '));
      else if (value !== undefined) headers.set(key, String(value));
    }
    const method = req.method || 'GET';
    const body = ['GET', 'HEAD'].includes(method) ? undefined : await readRequestBody(req);
    const request = new Request(url, { method, headers, body });
    const pending = [];
    const ctx = { waitUntil(promise) { pending.push(Promise.resolve(promise).catch((e) => console.error('[waitUntil]', e))); } };
    const response = await guard.fetch(request, env, ctx);
    const responseHeaders = {};
    response.headers.forEach((value, key) => { responseHeaders[key] = value; });
    const payload = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, responseHeaders);
    res.end(method === 'HEAD' ? undefined : payload);
    for (const promise of pending) void promise;
  } catch (error) {
    console.error('[phone-runtime]', error?.stack || error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: error.message === 'Request body too large' ? error.message : 'Internal server error' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log('CHEATLAB Phone Runtime listening on http://' + HOST + ':' + server.address().port);
  console.log('Database:', dbPath);
  console.log('Website: same-origin API mode');
  console.log('Email OTP:', env.RESEND_API_KEY ? 'Resend configured' : 'NOT CONFIGURED (registration/login email codes unavailable)');
  console.log('Moderation AI:', env.AI ? 'configured' : 'NOT CONFIGURED (guarded content writes fail closed)');
  console.log('WebSocket rooms and Kaggle tunnel: not enabled in this runtime build');
});

const shutdown = () => {
  server.close(() => {
    try { DB.close(); } catch { /* already closed */ }
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
