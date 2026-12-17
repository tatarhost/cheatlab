import { newId, newSecret, secretHash, now } from './util.js';
import { sessionValid, adminOf } from './accounts.js';

const PRICE_UNITS = 100_000; // 100 SPN (1 SPN = 1000 units)
const PLAN_MS = 30 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});
const fail = (status, error) => json({ error }, status);

function b64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function unb64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
async function configCryptoKey(env) {
  const secret = String(env.KAGGLE_CONFIG_ENCRYPTION_KEY || '');
  if (secret.length < 32) throw new Error('KAGGLE_CONFIG_ENCRYPTION_KEY is not configured (minimum 32 characters).');
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encryptApiKey(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await configCryptoKey(env);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value));
  return `v1.${b64(iv)}.${b64(new Uint8Array(cipher))}`;
}
async function decryptApiKey(env, value) {
  const parts = String(value || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('Stored Kaggle API key cannot be decrypted.');
  const key = await configCryptoKey(env);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(parts[1]) }, key, unb64(parts[2]));
  return new TextDecoder().decode(plain);
}

function safeTunnelUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 500) throw new Error('Укажите HTTPS URL Kaggle-туннеля.');
  let url;
  try { url = new URL(raw.trim()); } catch { throw new Error('Некорректный URL туннеля.'); }
  const host = url.hostname.toLowerCase();
  const ipLiteral = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
    || /^\[?[0-9a-f]*:[0-9a-f:.]+\]?$/i.test(host);
  const privateHost = ipLiteral || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
    || host.endsWith('.internal') || host === '0.0.0.0' || host === '::1'
    || /^127\./.test(host) || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || /^169\.254\./.test(host);
  if (url.protocol !== 'https:' || !host || privateHost || url.username || url.password
      || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error('Разрешён только публичный HTTPS URL без логина, пути и query-параметров.');
  }
  return url.origin;
}

async function getConfig(db) {
  return (await db.prepare('SELECT tunnel_url, api_key_encrypted, updated_at, updated_by FROM ai_kaggle_config WHERE id=1').first()) || null;
}
async function resolveConfig(env) {
  const row = await getConfig(env.DB);
  if (!row?.api_key_encrypted) return null;
  let apiKey;
  try { apiKey = await decryptApiKey(env, row.api_key_encrypted); }
  catch (error) {
    console.error('[kaggle-ai] config decrypt failed', String(error?.message || error).slice(0, 120));
    return null;
  }
  return { apiKey };
}

function tunnelStub(env) {
  if (!env.KAGGLE_TUNNEL) return null;
  return env.KAGGLE_TUNNEL.get(env.KAGGLE_TUNNEL.idFromName('main'));
}

async function tunnelOnline(env) {
  const stub = tunnelStub(env);
  if (!stub) return false;
  try {
    const response = await stub.fetch('https://kaggle-tunnel.internal/health');
    const data = await response.json();
    return response.ok && data.online === true;
  } catch {
    return false;
  }
}

/**
 * Send one HTTP request over the persistent Kaggle -> Worker WebSocket.
 * Request bodies are bounded before base64 encoding; responses remain streams.
 */
async function relayToKaggle(env, { method, path, headers = {}, body = new Uint8Array(), signal }) {
  const stub = tunnelStub(env);
  if (!stub) return fail(503, 'Kaggle GPU node offline');
  const bytes = body instanceof Uint8Array ? body : new Uint8Array(body || 0);
  if (bytes.byteLength > 16 * 1024 * 1024) return fail(413, 'Тело запроса слишком большое для WebSocket-туннеля.');
  const payload = {
    method,
    path,
    headers,
    body_b64: bytes.byteLength ? b64(bytes) : '',
  };
  try {
    const internal = new Request('https://kaggle-tunnel.internal/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    });
    return await stub.fetch(internal);
  } catch (error) {
    console.error('[kaggle-ai] reverse tunnel request failed', String(error?.message || error).slice(0, 160));
    return fail(502, 'Не удалось передать запрос узлу Kaggle.');
  }
}

async function tunnelConnect(request, env) {
  if (request.method !== 'GET' || (request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
    return fail(426, 'Требуется WebSocket upgrade.');
  }
  const expected = String(env.KAGGLE_TUNNEL_SECRET || '');
  if (expected.length < 32) return fail(503, 'KAGGLE_TUNNEL_SECRET не настроен в Worker.');
  const url = new URL(request.url);
  const authorization = request.headers.get('Authorization') || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1] || '';
  const supplied = bearer || url.searchParams.get('token') || '';
  if (!supplied || !(await secretMatches(supplied, await secretHash(expected)))) {
    return fail(401, 'Неверный секрет Kaggle tunnel.');
  }
  const stub = tunnelStub(env);
  if (!stub) return fail(503, 'KAGGLE_TUNNEL binding не настроен.');
  try {
    // Forward the original upgrade Request. Reconstructing it with new Request()
    // can reject/strip the special Upgrade header and break the 101 handshake.
    return await stub.fetch(request);
  } catch (error) {
    console.error('[kaggle-ai] WebSocket upgrade failed', String(error?.message || error).slice(0, 160));
    return fail(502, 'Не удалось открыть WebSocket-туннель.');
  }
}

async function sessionActor(request, env) {
  const token = request.headers.get('x-cheatlab-session') || '';
  const client = request.headers.get('x-cheatlab-client') || '';
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token) || !/^[A-Za-z0-9_-]{16,64}$/.test(client)) return null;
  const row = await env.STORE.getSession(await secretHash(token));
  if (!(await sessionValid(row, client))) return null;
  const user = await env.STORE.getUser(row.user_id);
  if (!user) return null;
  const ban = await env.STORE.activeBan(user.id);
  if (ban) return { error: fail(403, 'Аккаунт временно ограничен.') };
  return { user, admin: adminOf(env, user.id), via: 'session' };
}

async function entitledActor(request, env) {
  const authorization = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(kag_[A-Za-z0-9_-]{24,100})$/i.exec(authorization);
  if (match) {
    const keyHash = await secretHash(match[1]);
    const row = await env.DB.prepare(
      `SELECT t.id AS token_id, t.user_id, u.nick
         FROM ai_kaggle_tokens t
         JOIN user u ON u.id=t.user_id
         JOIN ai_kaggle_access a ON a.user_id=t.user_id
        WHERE t.key_hash=? AND t.revoked_at IS NULL
          AND t.expires_at>? AND a.expires_at>?
        LIMIT 1`,
    ).bind(keyHash, now(), now()).first();
    if (!row) return null;
    const user = await env.STORE.getUser(row.user_id);
    if (!user) return null;
    const ban = await env.STORE.activeBan(user.id);
    if (ban) return { error: fail(403, 'Аккаунт временно ограничен.') };
    return { user, admin: adminOf(env, user.id), via: 'api_key' };
  }

  const signed = await sessionActor(request, env);
  if (!signed || signed.error) return signed;
  const access = await env.DB.prepare('SELECT expires_at FROM ai_kaggle_access WHERE user_id=?').bind(signed.user.id).first();
  if (!access || Number(access.expires_at) <= now()) return null;
  return signed;
}

async function activeAccess(env, userId) {
  return env.DB.prepare('SELECT purchased_at,expires_at FROM ai_kaggle_access WHERE user_id=? AND expires_at>?')
    .bind(userId, now()).first();
}

async function currentBalance(env, userId) {
  await env.DB.prepare('INSERT OR IGNORE INTO spinog_wallet(user_id,balance_units,updated_at) VALUES(?,0,?)')
    .bind(userId, now()).run();
  const wallet = await env.DB.prepare('SELECT balance_units FROM spinog_wallet WHERE user_id=?').bind(userId).first();
  return Number(wallet?.balance_units || 0);
}

async function issueToken(env, userId) {
  const access = await activeAccess(env, userId);
  if (!access) return null;
  const token = 'kag_' + newSecret();
  const tokenHash = await secretHash(token);
  const id = newId(12);
  await env.DB.prepare('UPDATE ai_kaggle_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL')
    .bind(now(), userId).run();
  await env.DB.prepare(
    'INSERT INTO ai_kaggle_tokens(id,user_id,key_hash,key_prefix,created_at,expires_at) VALUES(?,?,?,?,?,?)',
  ).bind(id, userId, tokenHash, token.slice(0, 12), now(), Number(access.expires_at)).run();
  return token;
}

function publicAccess(access) {
  const expiresAt = access ? Number(access.expires_at) : 0;
  return {
    active: expiresAt > now(),
    purchasedAt: access ? Number(access.purchased_at) : null,
    expiresAt: expiresAt || null,
    planDays: 30,
    unlimited: true,
  };
}

function copyUpstreamHeaders(upstream, streaming = false) {
  const headers = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  for (const name of ['x-request-id', 'retry-after']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('Cache-Control', streaming ? 'no-cache, no-transform' : 'no-store');
  headers.set('X-Accel-Buffering', 'no');
  headers.set('X-Content-Type-Options', 'nosniff');
  return headers;
}

async function proxyOpenAI(request, env, path) {
  const actor = await entitledActor(request, env);
  if (!actor) return fail(403, 'Нужен активный месячный доступ к Kaggle AI.');
  if (actor.error) return actor.error;

  if (!/^[A-Za-z0-9._/-]+$/.test(path) || path.includes('..') || path.includes('//')) {
    return fail(400, 'Недопустимый путь OpenAI API.');
  }
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) return fail(405, 'Метод не поддерживается.');
  const config = await resolveConfig(env);
  if (!config) return fail(503, 'Kaggle local API key не настроен. Обратитесь к администратору.');

  let body = new Uint8Array();
  try {
    if (!['GET', 'HEAD'].includes(request.method)) body = new Uint8Array(await request.arrayBuffer());
  } catch {
    return fail(400, 'Не удалось прочитать тело запроса.');
  }
  const headers = {};
  for (const name of ['accept', 'content-type']) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  // The user's kag_ token is never forwarded to the local model server.
  headers.authorization = 'Bearer ' + config.apiKey;
  const url = new URL(request.url);
  return relayToKaggle(env, {
    method: request.method,
    path: '/v1/' + path + url.search,
    headers,
    body,
    signal: request.signal,
  });
}

async function requireAdmin(request, env) {
  const who = await sessionActor(request, env);
  if (!who) return { response: fail(401, 'Войдите в CHEATLAB.') };
  if (who.error) return { response: who.error };
  if (!adminOf(env, who.user.id)) return { response: fail(403, 'Только администратор.') };
  return { who };
}

async function adminConfigRoute(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.response) return auth.response;
  if (request.method === 'GET') {
    const row = await getConfig(env.DB);
    return json({
      configured: !!row?.api_key_encrypted,
      transport: 'durable-object-websocket',
      tunnelOnline: await tunnelOnline(env),
      tunnelUrl: '',
      apiKeySet: !!row?.api_key_encrypted,
      updatedAt: row?.updated_at || null,
      encryptionReady: String(env.KAGGLE_CONFIG_ENCRYPTION_KEY || '').length >= 32,
    });
  }
  if (request.method !== 'POST') return fail(405, 'Метод не поддерживается.');
  let payload;
  try {
    const raw = await request.arrayBuffer();
    if (raw.byteLength > 8_000) return fail(413, 'Слишком большой запрос.');
    payload = raw.byteLength ? JSON.parse(new TextDecoder().decode(raw)) : {};
  } catch { return fail(400, 'Некорректный JSON.'); }

  const existing = await getConfig(env.DB);
  let encrypted = existing?.api_key_encrypted || '';
  const supplied = typeof payload.api_key === 'string' ? payload.api_key.trim() : '';
  if (supplied) {
    if (supplied.length > 2_000 || /[\r\n]/.test(supplied)) return fail(400, 'Некорректный Kaggle local API key.');
    try { encrypted = await encryptApiKey(env, supplied); }
    catch (error) { return fail(503, error.message); }
  } else if (!encrypted) {
    return fail(400, 'Добавьте API key локального FastAPI-сервера.');
  }

  // Keep the legacy NOT NULL column for migration compatibility, but no
  // request is ever sent to this value after the reverse tunnel is enabled.
  const sql = [
    "INSERT INTO ai_kaggle_config(id,tunnel_url,api_key_encrypted,updated_at,updated_by)",
    "VALUES(1,'',?,?,?)",
    "ON CONFLICT(id) DO UPDATE SET tunnel_url='',",
    "api_key_encrypted=excluded.api_key_encrypted,updated_at=excluded.updated_at,updated_by=excluded.updated_by",
  ].join(" ");
  await env.DB.prepare(sql).bind(encrypted, now(), auth.who.user.id).run();
  return json({
    ok: true,
    configured: true,
    transport: 'durable-object-websocket',
    tunnelOnline: await tunnelOnline(env),
    tunnelUrl: '',
    apiKeySet: true,
    updatedAt: now(),
  });
}

async function proxyAdmin(request, env, upstreamPath, method, body) {
  const auth = await requireAdmin(request, env);
  if (auth.response) return auth.response;
  const config = await resolveConfig(env);
  if (!config) return fail(503, 'Сначала настройте API key локального FastAPI-сервера.');

  const headers = {
    'x-admin-token': config.apiKey,
    'accept': request.headers.get('accept') || 'application/json',
  };
  const bytes = body === undefined ? new Uint8Array() : encoder.encode(body);
  return relayToKaggle(env, {
    method,
    path: upstreamPath,
    headers,
    body: bytes,
    signal: request.signal,
  });
}

export async function handleKaggleAi(request, env, getIdentity) {
  if (request.method === 'OPTIONS') return null;
  const { pathname, search } = new URL(request.url);
  const method = request.method;

  // External Kaggle clients authenticate with the dedicated tunnel secret;
  // no CHEATLAB cookie, browser Origin, or CSRF token is involved.
  if (pathname === '/api/kaggle-ai/tunnel/ws') return tunnelConnect(request, env);

  if (pathname === '/api/kaggle-ai/me' && method === 'GET') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'Войдите в CHEATLAB.');
    if (who.error) return who.error;
    const balanceUnits = await currentBalance(env, who.user.id);
    const access = await env.DB.prepare('SELECT purchased_at,expires_at FROM ai_kaggle_access WHERE user_id=?')
      .bind(who.user.id).first();
    return json({
      balance: balanceUnits / 1000,
      balanceUnits,
      price: 100,
      priceUnits: PRICE_UNITS,
      access: publicAccess(access),
      admin: adminOf(env, who.user.id),
    });
  }

  if (pathname === '/api/kaggle-ai/buy' && method === 'POST') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'Войдите в CHEATLAB.');
    if (who.error) return who.error;
    let payload;
    try {
      const raw = await request.arrayBuffer();
      if (raw.byteLength > 2_000) return fail(413, 'Слишком большой запрос.');
      payload = raw.byteLength ? JSON.parse(new TextDecoder().decode(raw)) : {};
    } catch { return fail(400, 'Некорректный JSON.'); }
    const requestId = String(payload.requestId || '');
    if (!/^[A-Za-z0-9_-]{12,80}$/.test(requestId)) return fail(400, 'Не задан идентификатор покупки.');
    const alreadyActive = await activeAccess(env, who.user.id);
    if (alreadyActive) {
      const balance = await currentBalance(env, who.user.id);
      return json({
        ok: true, alreadyActive: true, duplicate: true, token: null,
        access: publicAccess(alreadyActive), balance: balance / 1000,
        message: 'У тебя уже есть активный доступ. Повторное списание не требуется.',
      });
    }
    await currentBalance(env, who.user.id);
    const token = 'kag_' + newSecret();
    const id = newId(12);
    const createdAt = now();
    try {
      await env.DB.prepare(
        `INSERT INTO ai_kaggle_purchases(id,user_id,request_id,amount_units,key_hash,key_prefix,created_at)
         SELECT ?,?,?,?,?,?,?
         WHERE NOT EXISTS (SELECT 1 FROM ai_kaggle_purchases WHERE user_id=? AND request_id=?)`,
      ).bind(
        id, who.user.id, requestId, PRICE_UNITS, await secretHash(token), token.slice(0, 12), createdAt,
        who.user.id, requestId,
      ).run();
    } catch (error) {
      if (String(error?.message || error).includes('ACCESS_ALREADY_ACTIVE')) {
        const access = await env.DB.prepare('SELECT purchased_at,expires_at FROM ai_kaggle_access WHERE user_id=?')
          .bind(who.user.id).first();
        const balance = await currentBalance(env, who.user.id);
        return json({
          ok: true, alreadyActive: true, duplicate: true, token: null,
          access: publicAccess(access), balance: balance / 1000,
          message: 'У тебя уже есть активный доступ. Повторное списание не требуется.',
        });
      }
      if (String(error?.message || error).includes('INSUFFICIENT_SPN')) {
        const balance = await currentBalance(env, who.user.id);
        return fail(409, 'Недостаточно SPN для покупки месячного доступа. Требуется 100 SPN.', { balance: balance / 1000 });
      }
      console.error('[kaggle-ai] purchase failed', String(error?.message || error).slice(0, 180));
      return fail(500, 'Не удалось выполнить покупку. Средства не должны быть списаны.');
    }
    const purchase = await env.DB.prepare(
      'SELECT id FROM ai_kaggle_purchases WHERE user_id=? AND request_id=?',
    ).bind(who.user.id, requestId).first();
    const access = await env.DB.prepare('SELECT purchased_at,expires_at FROM ai_kaggle_access WHERE user_id=?')
      .bind(who.user.id).first();
    const balance = await currentBalance(env, who.user.id);
    const inserted = purchase?.id === id;
    return json({
      ok: true,
      duplicate: !inserted,
      token: inserted ? token : null,
      access: publicAccess(access),
      balance: balance / 1000,
      message: inserted ? 'Доступ активирован на 30 дней.' : 'Эта покупка уже была обработана. При необходимости выпустите новый API-токен.',
    }, inserted ? 201 : 200);
  }

  if (pathname === '/api/kaggle-ai/token' && method === 'POST') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'Войдите в CHEATLAB.');
    if (who.error) return who.error;
    const token = await issueToken(env, who.user.id);
    if (!token) return fail(403, 'Нет активного доступа. Сначала купите месячную подписку.');
    return json({ ok: true, token, expiresAt: (await activeAccess(env, who.user.id)).expires_at });
  }

  if (pathname.startsWith('/api/kaggle-ai/v1/')) {
    const path = pathname.slice('/api/kaggle-ai/v1/'.length);
    return proxyOpenAI(request, env, path);
  }

  if (pathname === '/api/kaggle-ai/admin/config') return adminConfigRoute(request, env);

  if (pathname === '/api/kaggle-ai/admin/status' && method === 'GET') {
    return proxyAdmin(request, env, '/api/status', 'GET');
  }
  if (pathname === '/api/kaggle-ai/admin/logs' && method === 'GET') {
    return proxyAdmin(request, env, '/api/logs', 'GET');
  }
  const control = /^\/api\/kaggle-ai\/admin\/control\/(restart|stop)$/.exec(pathname);
  if (control && method === 'POST') {
    let raw = await request.arrayBuffer();
    if (raw.byteLength > 16_000) return fail(413, 'Слишком большой запрос настроек.');
    const body = raw.byteLength ? new TextDecoder().decode(raw) : '{}';
    try { JSON.parse(body); } catch { return fail(400, 'Некорректный JSON настроек.'); }
    return proxyAdmin(request, env, '/api/control/' + control[1], 'POST', body);
  }

  if (pathname.startsWith('/api/kaggle-ai/')) return fail(404, 'Неизвестный маршрут Kaggle AI.');
  return null;
}
