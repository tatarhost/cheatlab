import { newId, newSecret, secretHash, now, str } from './util.js';
import { sessionValid, adminOf } from './accounts.js';

const DAY = 24 * 60 * 60 * 1000;
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const fail = (status, error, extra = {}) => json({ error, ...extra }, status);

async function sessionActor(request, env) {
  const token = request.headers.get('x-cheatlab-session') || '';
  const client = request.headers.get('x-cheatlab-client') || '';
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token) || !/^[A-Za-z0-9_-]{16,64}$/.test(client)) return null;
  const tokenHash = await secretHash(token);
  const row = await env.STORE.getSession(tokenHash);
  if (!(await sessionValid(row, client))) return null;
  const user = await env.STORE.getUser(row.user_id);
  if (!user) return null;
  const ban = await env.STORE.activeBan(user.id);
  if (ban) return { error: fail(403, 'account is banned', { reason: ban.reason || '', until: ban.until_at }) };
  return { user, admin: adminOf(env, user.id), via: 'session' };
}

async function actor(request, env) {
  const signed = await sessionActor(request, env);
  if (signed) return signed;
  const raw = request.headers.get('x-ail-api-key') || '';
  if (!/^ail_[A-Za-z0-9_-]{24,100}$/.test(raw)) return null;
  const hash = await secretHash(raw);
  const row = await env.DB.prepare(
    `SELECT k.id AS key_id, k.user_id, k.expires_at, u.id, u.nick
       FROM ail_api_keys k JOIN user u ON u.id = k.user_id
      WHERE k.key_hash = ? AND k.revoked_at IS NULL LIMIT 1`,
  ).bind(hash).first();
  if (!row) return null;
  const user = await env.STORE.getUser(row.user_id);
  if (!user) return null;
  const isAdmin = adminOf(env, user.id);
  if (!isAdmin && Number(row.expires_at || 0) <= now()) return null;
  const ban = await env.STORE.activeBan(user.id);
  if (ban) return { error: fail(403, 'account is banned') };
  env.waitUntil?.(env.DB.prepare('UPDATE ail_api_keys SET last_used_at = ? WHERE id = ?').bind(now(), row.key_id).run().catch(() => {}));
  return { user, admin: isAdmin, via: 'api_key' };
}

async function readPayload(request, limit = 24_000) {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > limit) throw new Error('request too large');
  return raw.byteLength ? JSON.parse(new TextDecoder().decode(raw)) : {};
}

function equalSecret(a, b) {
  const x = new TextEncoder().encode(String(a || ''));
  const y = new TextEncoder().encode(String(b || ''));
  if (!x.length || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}


const REMOTE_MCP_TOOLS = [
  {
    name: 'cheatlab_get_my_account',
    description: 'Use this to retrieve the connected CHEATLAB account profile and counters. Read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'cheatlab_list_my_publications',
    description: 'Use this to list publications owned by the connected CHEATLAB account. Returns metadata only. Read-only.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 25 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'cheatlab_search_my_publications',
    description: 'Use this to search titles, tags, and text in the connected account own publications. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 100, description: 'Text to find in title, body, or tags.' },
        limit: { type: 'integer', minimum: 1, maximum: 25 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'cheatlab_read_my_publication',
    description: 'Use this to read one publication owned by the connected account. Only the owner can access it. Read-only.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', minLength: 4, maxLength: 16 } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },

  {
    name: 'pc_get_system_info',
    description: 'Read basic OS and device information from the owner-approved connected PC. Read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'pc_list_shared_files',
    description: 'List supported text files in the explicitly shared CheatLab-Shared folder on the owner-approved PC. Read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'pc_read_shared_file',
    description: 'Read one named .txt, .md, .json, or .csv file from the top level of CheatLab-Shared on the owner-approved PC. Files are limited to 64 KB.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', minLength: 1, maxLength: 120 } },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
];

function remoteRpc(id, result) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'MCP-Protocol-Version': '2025-03-26' },
  });
}
function remoteRpcError(id, code, message) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'MCP-Protocol-Version': '2025-03-26' },
  });
}
function remoteToolResult(value, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: 'text', text: text.slice(0, 48_000) }], isError };
}

async function runPcBridgeTool(env, serverId, userId, name, args) {
  const allowedTools = new Set(['pc_get_system_info', 'pc_list_shared_files', 'pc_read_shared_file']);
  if (!allowedTools.has(name)) throw new Error('Unknown PC tool.');
  if (name === 'pc_read_shared_file') {
    const filename = typeof args.name === 'string' ? args.name.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}\.(?:txt|md|json|csv)$/i.test(filename)
      || filename === '.' || filename === '..') {
      throw new Error('Укажите имя текстового файла из общей папки. Путь к файлу передавать нельзя.');
    }
  }
  const permit = await env.STORE.throttle('mcp-pc-call:' + serverId, 'tool', { cap: 30, windowMs: 60_000 });
  if (!permit) throw new Error('Достигнут лимит запросов к подключённому ПК.');
  const connection = await env.DB.prepare(
    "SELECT id FROM mcp_connections WHERE server_id = ? AND user_id = ? AND status = 'approved' AND last_seen_at > ? ORDER BY last_seen_at DESC LIMIT 1"
  ).bind(serverId, userId, now() - 45_000).first();
  if (!connection) throw new Error('ПК не подключён или ещё не подтверждён владельцем.');
  const t = now();
  await env.DB.prepare(
    "UPDATE mcp_pc_jobs SET status = 'expired' WHERE status IN ('queued','processing') AND expires_at <= ?"
  ).bind(t).run();
  await env.DB.prepare('DELETE FROM mcp_pc_jobs WHERE created_at < ?')
    .bind(t - DAY).run();
  const jobId = newId(12);
  await env.DB.prepare(
    "INSERT INTO mcp_pc_jobs (id, connection_id, server_id, user_id, tool_name, arguments_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)"
  ).bind(jobId, connection.id, serverId, userId, name, JSON.stringify(args || {}), t, t + 20_000).run();

  for (let attempt = 0; attempt < 40; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    const job = await env.DB.prepare(
      'SELECT status, response_json, expires_at FROM mcp_pc_jobs WHERE id = ? AND connection_id = ?'
    ).bind(jobId, connection.id).first();
    if (!job) throw new Error('PC request disappeared.');
    if (job.status === 'completed' || job.status === 'failed') {
      let value = {};
      try { value = JSON.parse(job.response_json || '{}'); } catch { throw new Error('ПК вернул некорректный ответ.'); }
      if (value && typeof value.error === 'string') throw new Error(value.error);
      return value;
    }
    if (job.status === 'expired' || Number(job.expires_at) <= now()) break;
  }
  await env.DB.prepare(
    "UPDATE mcp_pc_jobs SET status = 'expired' WHERE id = ? AND status IN ('queued','processing')"
  ).bind(jobId).run();
  throw new Error('ПК не ответил за 20 секунд. Проверьте, что приложение запущено и подключено.');
}

async function runRemoteMcpTool(env, serverId, userId, name, args) {
  if (String(name || '').startsWith('pc_')) return await runPcBridgeTool(env, serverId, userId, name, args);
  if (name === 'cheatlab_get_my_account') {
    const row = await env.DB.prepare(
      'SELECT nick, bio, posts, followers, following, created_at FROM user WHERE id = ? LIMIT 1'
    ).bind(userId).first();
    if (!row) throw new Error('Account not found.');
    return {
      nickname: row.nick, bio: row.bio || '', publications: Number(row.posts) || 0,
      followers: Number(row.followers) || 0, following: Number(row.following) || 0,
      createdAt: Number(row.created_at) || 0,
    };
  }
  if (name === 'cheatlab_list_my_publications') {
    const limit = Math.max(1, Math.min(25, Number.isInteger(args.limit) ? args.limit : 15));
    const rows = await env.DB.prepare(
      'SELECT i.id, i.type, i.title, i.language, i.tags, i.visibility, i.hits, i.likes, i.comments, i.created_at, i.updated_at ' +
      'FROM items i JOIN item_owner o ON o.item_id = i.id WHERE o.user_id = ? ORDER BY i.created_at DESC LIMIT ?'
    ).bind(userId, limit).all();
    return { publications: (rows.results || []).map(row => ({
      id: row.id, type: row.type, title: row.title, language: row.language, tags: row.tags,
      visibility: row.visibility, views: row.hits, likes: row.likes, comments: row.comments,
      createdAt: row.created_at, updatedAt: row.updated_at,
    })) };
  }
  if (name === 'cheatlab_search_my_publications') {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 100) : '';
    if (!query) throw new Error('Укажите поисковый запрос.');
    const limit = Math.max(1, Math.min(25, Number.isInteger(args.limit) ? args.limit : 15));
    const rows = await env.DB.prepare(
      'SELECT i.id, i.type, i.title, i.language, i.tags, i.visibility, i.hits, i.likes, i.comments, i.created_at ' +
      'FROM items i JOIN item_owner o ON o.item_id = i.id ' +
      'WHERE o.user_id = ? AND (instr(lower(i.title), lower(?)) > 0 OR instr(lower(i.body), lower(?)) > 0 OR instr(lower(i.tags), lower(?)) > 0) ' +
      'ORDER BY i.created_at DESC LIMIT ?'
    ).bind(userId, query, query, query, limit).all();
    return { query, publications: (rows.results || []).map(row => ({
      id: row.id, type: row.type, title: row.title, language: row.language, tags: row.tags,
      visibility: row.visibility, views: row.hits, likes: row.likes, comments: row.comments,
      createdAt: row.created_at,
    })) };
  }
  if (name === 'cheatlab_read_my_publication') {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (!/^[A-Za-z0-9]{4,16}$/.test(id)) throw new Error('Некорректный ID публикации.');
    const row = await env.DB.prepare(
      'SELECT i.id, i.type, i.title, i.body, i.language, i.tags, i.visibility, i.created_at, i.updated_at ' +
      'FROM items i JOIN item_owner o ON o.item_id = i.id WHERE o.user_id = ? AND i.id = ? LIMIT 1'
    ).bind(userId, id).first();
    if (!row) throw new Error('Публикация не найдена в вашем аккаунте.');
    const body = String(row.body || '');
    return {
      id: row.id, type: row.type, title: row.title, language: row.language, tags: row.tags,
      visibility: row.visibility, body: body.slice(0, 24_000), truncated: body.length > 24_000,
      createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }
  throw new Error('Unknown CHEATLAB tool.');
}

async function handleRemoteMcp(request, env, match) {
  if (request.method !== 'POST') {
    return new Response('MCP Streamable HTTP accepts POST requests.', {
      status: 405, headers: { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const serverId = match[1];
  const token = match[2];
  if (!/^mcpr_[A-Za-z0-9_-]{32}$/.test(token)) return fail(401, 'invalid MCP endpoint');
  const server = await env.DB.prepare(
    'SELECT id, user_id, revoked_at FROM mcp_servers WHERE id = ? AND remote_secret_hash = ? LIMIT 1'
  ).bind(serverId, await secretHash(token)).first();
  if (!server || server.revoked_at) return fail(401, 'invalid or revoked MCP endpoint');

  const allowed = await env.STORE.throttle('mcp-remote:' + server.id, 'rpc', { cap: 180, windowMs: 60_000 });
  if (!allowed) return fail(429, 'MCP request limit reached');
  await env.DB.prepare('UPDATE mcp_servers SET remote_last_used_at = ? WHERE id = ?')
    .bind(now(), server.id).run();

  let message;
  try { message = await readPayload(request, 96_000); }
  catch { return remoteRpcError(null, -32700, 'Invalid JSON-RPC request.'); }
  const hasId = message && Object.prototype.hasOwnProperty.call(message, 'id');
  const id = hasId ? message.id : null;
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return remoteRpcError(id, -32600, 'Invalid JSON-RPC request.');
  }
  if (!hasId) return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });

  if (message.method === 'initialize') {
    const requested = message.params?.protocolVersion;
    const protocolVersion = ['2025-03-26', '2025-06-18'].includes(requested) ? requested : '2025-03-26';
    return remoteRpc(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'CHEATLAB MCP', version: '1.0.0' },
      instructions: 'Read-only access to the connected CHEATLAB account and, when the owner has approved an online PC agent, basic PC information and text files from the explicit CheatLab-Shared folder. No shell, command execution, process launch, arbitrary filesystem access, or file modification is available.',
    });
  }
  if (message.method === 'notifications/initialized') return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  if (message.method === 'ping') return remoteRpc(id, {});
  if (message.method === 'tools/list') return remoteRpc(id, { tools: REMOTE_MCP_TOOLS });
  if (message.method === 'tools/call') {
    const name = message.params?.name;
    const args = message.params?.arguments && typeof message.params.arguments === 'object' && !Array.isArray(message.params.arguments)
      ? message.params.arguments : {};
    try { return remoteRpc(id, remoteToolResult(await runRemoteMcpTool(env, server.id, server.user_id, name, args))); }
    catch (error) { return remoteRpc(id, remoteToolResult(String(error?.message || 'Tool call failed.'), true)); }
  }
  return remoteRpcError(id, -32601, 'Method not found.');
}

async function trainingStatus(env) {
  const latest = await env.DB.prepare(
    'SELECT * FROM ail_training_sessions ORDER BY created_at DESC LIMIT 1'
  ).first().catch(() => null);
  const recent = await env.DB.prepare(
    'SELECT id, run_id, status, parameters, total_steps, session_steps, train_loss, validation_loss, best_validation_loss, elapsed_seconds, compute, created_at FROM ail_training_sessions ORDER BY created_at DESC LIMIT 30'
  ).all().catch(() => ({ results: [] }));
  const sessions = (recent.results || []).map(x => ({
    id: x.id, runId: x.run_id, status: x.status, parameters: x.parameters,
    totalSteps: x.total_steps, sessionSteps: x.session_steps, trainLoss: x.train_loss,
    validationLoss: x.validation_loss, bestValidationLoss: x.best_validation_loss,
    elapsedSeconds: x.elapsed_seconds, compute: x.compute, createdAt: x.created_at,
  }));
  return {
    status: latest?.status || 'not_started',
    connected: !!latest,
    message: latest ? (latest.status === 'training' ? 'Обучение идёт сейчас: метрики поступают из активной сессии.' : latest.status === 'session_failed' ? 'Последняя сессия завершилась с ошибкой.' : 'Последняя сессия обучения зарегистрирована в Cloudflare.') : 'Ожидание первой регистрации сессии обучения.',
    progress: null,
    step: Number(latest?.total_steps || 0),
    loss: latest?.validation_loss ?? null,
    latest: sessions[0] || null,
    sessions,
    targetParameters: 1_000_000_000,
  };
}

const GROQ_DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const GROQ_DEFAULT_CHAT_MODEL = 'qwen/qwen3.8-27b';
const GROQ_DEFAULT_VISION_MODEL = 'qwen/qwen3.8-27b';
const GROQ_DEFAULT_AUDIO_MODEL = 'whisper-large-v3-turbo';

function groqBaseUrl(value) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : GROQ_DEFAULT_BASE_URL;
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error('Некорректный API URL. Нужен https://api.groq.com/openai/v1'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.groq.com'
    || parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash
    || !['/openai/v1', '/openai/v1/'].includes(parsed.pathname)) {
    throw new Error('Для Groq укажи официальный адрес https://api.groq.com/openai/v1');
  }
  return GROQ_DEFAULT_BASE_URL;
}

function groqModelId(value, fallback) {
  const model = typeof value === 'string' ? value.trim() : '';
  if (!model) return fallback;
  if (model.length > 160 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(model) || model.includes('..')) {
    throw new Error('Некорректный ID модели Groq.');
  }
  return model;
}

function groqNumber(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function groqErrorMessage(payload, status) {
  const raw = payload?.error?.message || payload?.message || payload?.error || '';
  const message = String(raw || 'Groq не вернул описание ошибки.')
    .replace(/gsk_[A-Za-z0-9_-]+/g, '[ключ скрыт]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 320);
  return 'Groq API ' + status + ': ' + message;
}

export async function handleAil(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (method === 'GET' && path === '/api/spisal/status') {
    const apiKey = (request.headers.get('x-groq-api-key') || '').trim();
    if (!apiKey) {
      return json({
        ok: false, configured: false, provider: 'Groq',
        baseUrl: GROQ_DEFAULT_BASE_URL,
        defaults: {
          chatModel: GROQ_DEFAULT_CHAT_MODEL,
          visionModel: GROQ_DEFAULT_VISION_MODEL,
          transcriptionModel: GROQ_DEFAULT_AUDIO_MODEL,
        },
      });
    }
    if (apiKey.length > 512) return fail(400, 'Ключ слишком длинный. Вставь только Groq API-ключ без пробелов.');
    let baseUrl;
    try { baseUrl = groqBaseUrl(url.searchParams.get('baseUrl')); }
    catch (error) { return fail(400, error.message); }
    try {
      const probe = await fetch(baseUrl + '/models', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
        cache: 'no-store',
      });
      const result = await probe.json().catch(() => ({}));
      if (!probe.ok) {
        const detail = groqErrorMessage(result, probe.status);
        const status = [400, 401, 403, 429].includes(probe.status) ? probe.status : 502;
        return fail(status, detail);
      }
      if (!Array.isArray(result?.data)) {
        return fail(502, 'Groq ответил, но список моделей имеет неожиданный формат.');
      }
      const models = result.data
        .filter((item) => item && typeof item.id === 'string' && item.id.length <= 160 && item.active !== false)
        .map((item) => item.id)
        .slice(0, 200);
      return json({
        ok: true, configured: true, provider: 'Groq', baseUrl,
        models,
        defaults: {
          chatModel: GROQ_DEFAULT_CHAT_MODEL,
          visionModel: GROQ_DEFAULT_VISION_MODEL,
          transcriptionModel: GROQ_DEFAULT_AUDIO_MODEL,
        },
      });
    } catch (error) {
      console.error('[spisal] Groq key check failed', String(error?.message || error).slice(0, 180));
      return fail(502, 'Не удалось связаться с api.groq.com. Проверь интернет и доступность Groq.');
    }
  }

  // The key is supplied by the phone browser for each request. The Worker
  // forwards it over HTTPS but never writes it to KV, D1, logs, or settings.
  if (method === 'POST' && path === '/api/spisal/chat') {
    const apiKey = (request.headers.get('x-groq-api-key') || '').trim();
    if (!apiKey || apiKey.length > 512) return fail(401, 'Сначала добавь действующий Groq API-ключ в панели телефона.');
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const allowed = await env.STORE.throttle('spisal-groq-chat:' + ip, 'ai', { cap: 25, windowMs: 60_000 });
    if (!allowed) return fail(429, 'Слишком много запросов за минуту. Подожди немного.');

    let payload;
    try { payload = await readPayload(request, 4_800_000); }
    catch { return fail(400, 'Запрос некорректен или слишком большой.'); }
    const message = str(payload.message, 8_000);
    const image = typeof payload.image === 'string' ? payload.image : '';
    const imageOk = image.length <= 4_600_000
      && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image);
    if (!message && !imageOk) return fail(400, 'Напиши вопрос или приложи фотографию.');
    if (image && !imageOk) return fail(400, 'Фото должно быть JPEG, PNG или WebP.');

    const config = payload.config && typeof payload.config === 'object' && !Array.isArray(payload.config)
      ? payload.config : {};
    let baseUrl, model;
    try {
      baseUrl = groqBaseUrl(config.baseUrl);
      model = imageOk
        ? groqModelId(config.visionModel, GROQ_DEFAULT_VISION_MODEL)
        : groqModelId(config.chatModel, GROQ_DEFAULT_CHAT_MODEL);
    } catch (error) { return fail(400, error.message); }

    const maxCompletionTokens = Math.round(groqNumber(config.maxCompletionTokens, 1200, 64, 8192));
    const temperature = groqNumber(config.temperature, 0.6, 0, 2);
    const reasoning = typeof config.reasoningEffort === 'string' ? config.reasoningEffort.trim() : '';
    if (reasoning && !['none', 'low', 'medium', 'high'].includes(reasoning)) {
      return fail(400, 'Параметр reasoning effort должен быть auto, none, low, medium или high.');
    }

    const history = Array.isArray(payload.history) ? payload.history.slice(-6) : [];
    const instruction = 'Ты — Spisal AI, универсальный помощник. Отвечай на языке пользователя, обычно по-русски. Помогай с вопросами, объяснениями и программированием. Анализируй приложенные фотографии и не выдумывай то, чего на них не видно. Отвечай ясно и по делу.';
    const prompt = (message || 'Опиши фотографию и ответь на вопрос по ней.') + '\n\n' + instruction;
    const userContent = imageOk
      ? [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: image } },
        ]
      : prompt;
    const messages = [
      ...history.filter(x => x && ['user', 'assistant'].includes(x.role) && typeof x.content === 'string')
        .map(x => ({ role: x.role, content: x.content.slice(0, 2_000) })),
      { role: 'user', content: userContent },
    ];
    const requestBody = {
      model, messages, max_completion_tokens: maxCompletionTokens,
      temperature, stream: false,
    };
    if (reasoning) requestBody.reasoning_effort = reasoning;

    try {
      const upstream = await fetch(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });
      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const detail = groqErrorMessage(result, upstream.status);
        const status = [400, 401, 403, 429].includes(upstream.status) ? upstream.status : 502;
        return fail(status, detail, { model });
      }
      const answer = typeof result?.choices?.[0]?.message?.content === 'string'
        ? result.choices[0].message.content.trim() : '';
      if (!answer) return fail(502, 'Groq вернул пустой ответ. Попробуй другую модель или настройки.', { model });
      return json({ answer, model, provider: 'Groq' });
    } catch (error) {
      console.error('[spisal] Groq inference failed', String(error?.message || error).slice(0, 180));
      return fail(502, 'Не удалось связаться с Groq. Проверь интернет и адрес API.');
    }
  }

  if (method === 'POST' && path === '/api/spisal/transcribe') {
    const apiKey = (request.headers.get('x-groq-api-key') || '').trim();
    if (!apiKey || apiKey.length > 512) return fail(401, 'Сначала добавь действующий Groq API-ключ в панели телефона.');
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const allowed = await env.STORE.throttle('spisal-groq-audio:' + ip, 'ai', { cap: 15, windowMs: 60_000 });
    if (!allowed) return fail(429, 'Слишком много голосовых запросов. Подожди минуту.');
    if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('audio/wav')) {
      return fail(415, 'Ожидается WAV PCM mono audio.');
    }
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > 220_000) return fail(413, 'Запись должна быть короче пяти секунд.');
    const raw = await request.arrayBuffer();
    if (raw.byteLength < 48 || raw.byteLength > 220_000) return fail(413, 'Запись должна быть короче пяти секунд.');

    let baseUrl, model;
    try {
      baseUrl = groqBaseUrl(url.searchParams.get('baseUrl'));
      model = groqModelId(url.searchParams.get('model'), GROQ_DEFAULT_AUDIO_MODEL);
    } catch (error) { return fail(400, error.message); }

    try {
      const form = new FormData();
      form.append('file', new Blob([raw], { type: 'audio/wav' }), 'spisal-audio.wav');
      form.append('model', model);
      form.append('language', 'ru');
      form.append('response_format', 'json');
      const upstream = await fetch(baseUrl + '/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey },
        body: form,
      });
      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const detail = groqErrorMessage(result, upstream.status);
        const status = [400, 401, 403, 429].includes(upstream.status) ? upstream.status : 502;
        return fail(status, detail, { model });
      }
      const transcript = typeof result?.text === 'string' ? result.text.trim() : '';
      if (!transcript) return fail(502, 'Groq не вернул распознанный текст.', { model });
      return json({ text: transcript, model, provider: 'Groq' });
    } catch (error) {
      console.error('[spisal] Groq transcription failed', String(error?.message || error).slice(0, 180));
      return fail(502, 'Не удалось связаться с Groq для распознавания речи.');
    }
  }


  // MCP PC bridge: secrets are issued once, then stored only as SHA-256 hashes.
  if (method === 'POST' && path === '/api/mcp/servers') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    let payload;
    try { payload = await readPayload(request, 2048); } catch { return fail(400, 'invalid json'); }
    const name = str(payload.name, 40, 'Мой компьютер').replace(/[\r\n\t]/g, ' ').trim() || 'Мой компьютер';
    const id = newId(12);
    const secret = 'mcp_' + newSecret();
    const remoteSecret = 'mcpr_' + newSecret();
    const createdAt = now();
    try {
      await env.DB.prepare(
        'INSERT INTO mcp_servers (id, user_id, name, secret_hash, secret_prefix, remote_secret_hash, remote_secret_prefix, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(id, who.user.id, name, await secretHash(secret), secret.slice(0, 12), await secretHash(remoteSecret), remoteSecret.slice(0, 13), createdAt).run();
    } catch (error) {
      if (/MCP server limit/i.test(String(error?.message || error))) return fail(409, 'Можно создать не более пяти MCP-подключений.');
      throw error;
    }
    return json({ secret, remoteSecret, remoteUrl: 'https://cheatlab.tatarhost.workers.dev/mcp/' + id + '/' + remoteSecret, server: { id, name, prefix: secret.slice(0, 12), remotePrefix: remoteSecret.slice(0, 13), remoteReady: true, createdAt } }, 201);
  }

  if (method === 'GET' && path === '/api/mcp/servers') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const rows = await env.DB.prepare(
      "SELECT s.id, s.name, s.secret_prefix, s.remote_secret_prefix, s.remote_secret_hash, s.remote_last_used_at, s.created_at, s.revoked_at, " +
      "(SELECT COUNT(*) FROM mcp_connections c WHERE c.server_id = s.id AND c.status = 'pending' AND c.expires_at > ?) AS pending_count, " +
      "(SELECT COUNT(*) FROM mcp_connections c WHERE c.server_id = s.id AND c.status = 'approved' AND c.last_seen_at > ?) AS online_count " +
      "FROM mcp_servers s WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 20"
    ).bind(now(), now() - 45_000, who.user.id).all();
    return json({ servers: (rows.results || []).map(row => ({
      id: row.id, name: row.name, prefix: row.secret_prefix, createdAt: row.created_at,
      remotePrefix: row.remote_secret_prefix || '', remoteReady: !!row.remote_secret_hash,
      remoteLastUsedAt: row.remote_last_used_at || null,
      revoked: !!row.revoked_at, pendingCount: Number(row.pending_count) || 0,
      onlineCount: Number(row.online_count) || 0,
    })) });
  }

  const remoteEndpoint = /^\/mcp\/([A-Za-z0-9_-]{8,24})\/(mcpr_[A-Za-z0-9_-]{32})$/.exec(path);
  if (remoteEndpoint) return handleRemoteMcp(request, env, remoteEndpoint);

  const rotateRemoteKey = /^\/api\/mcp\/servers\/([A-Za-z0-9_-]{8,24})\/remote-key$/.exec(path);
  if (method === 'POST' && rotateRemoteKey) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const remoteSecret = 'mcpr_' + newSecret();
    const result = await env.DB.prepare(
      'UPDATE mcp_servers SET remote_secret_hash = ?, remote_secret_prefix = ?, remote_last_used_at = NULL WHERE id = ? AND user_id = ? AND revoked_at IS NULL'
    ).bind(await secretHash(remoteSecret), remoteSecret.slice(0, 13), rotateRemoteKey[1], who.user.id).run();
    if (!(Number(result.meta?.changes || 0) > 0)) return fail(404, 'MCP server not found or revoked');
    return json({
      remoteSecret,
      remoteUrl: 'https://cheatlab.tatarhost.workers.dev/mcp/' + rotateRemoteKey[1] + '/' + remoteSecret,
    }, 201);
  }

  const rotateLocalKey = /^\/api\/mcp\/servers\/([A-Za-z0-9_-]{8,24})\/pc-key$/.exec(path);
  if (method === 'POST' && rotateLocalKey) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const secret = 'mcp_' + newSecret();
    const t = now();
    const result = await env.DB.prepare(
      'UPDATE mcp_servers SET secret_hash = ?, secret_prefix = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL'
    ).bind(await secretHash(secret), secret.slice(0, 12), rotateLocalKey[1], who.user.id).run();
    if (!(Number(result.meta?.changes || 0) > 0)) return fail(404, 'MCP server not found or revoked');
    await env.DB.prepare(
      "UPDATE mcp_connections SET status = 'revoked', disconnected_at = ? WHERE server_id = ? AND status IN ('pending','approved')"
    ).bind(t, rotateLocalKey[1]).run();
    await env.DB.prepare(
      "UPDATE mcp_pc_jobs SET status = 'failed', response_json = ?, completed_at = ? WHERE server_id = ? AND status IN ('queued','processing')"
    ).bind(JSON.stringify({ error: 'Код подключения ПК был перевыпущен.' }), t, rotateLocalKey[1]).run();
    return json({ secret, prefix: secret.slice(0, 12) }, 201);
  }

  const serverConnections = /^\/api\/mcp\/servers\/([A-Za-z0-9_-]{8,24})\/connections$/.exec(path);
  if (method === 'GET' && serverConnections) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const server = await env.DB.prepare('SELECT id FROM mcp_servers WHERE id = ? AND user_id = ?')
      .bind(serverConnections[1], who.user.id).first();
    if (!server) return fail(404, 'MCP server not found');
    await env.DB.prepare(
      "UPDATE mcp_connections SET status = 'expired' WHERE server_id = ? AND status = 'pending' AND expires_at <= ?",
    ).bind(server.id, now()).run();
    const rows = await env.DB.prepare(
      'SELECT id, device_name, platform, python_version, status, created_at, expires_at, approved_at, last_seen_at ' +
      'FROM mcp_connections WHERE server_id = ? ORDER BY created_at DESC LIMIT 40'
    ).bind(server.id).all();
    return json({ connections: (rows.results || []).map(row => ({
      id: row.id, deviceName: row.device_name, platform: row.platform, pythonVersion: row.python_version,
      status: row.status, createdAt: row.created_at, expiresAt: row.expires_at,
      approvedAt: row.approved_at, lastSeenAt: row.last_seen_at,
      online: row.status === 'approved' && Number(row.last_seen_at || 0) > now() - 45_000,
    })) });
  }

  const revokeServer = /^\/api\/mcp\/servers\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'DELETE' && revokeServer) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const t = now();
    const result = await env.DB.prepare(
      'UPDATE mcp_servers SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
    ).bind(t, revokeServer[1], who.user.id).run();
    await env.DB.prepare(
      "UPDATE mcp_connections SET status = 'revoked', disconnected_at = ? WHERE server_id = ? AND status IN ('pending','approved')",
    ).bind(t, revokeServer[1]).run();
    return json({ ok: Number(result.meta?.changes || 0) > 0 });
  }

  const connectionAction = /^\/api\/mcp\/connections\/([A-Za-z0-9_-]{8,24})\/(approve|deny)$/.exec(path);
  if (method === 'POST' && connectionAction) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const t = now();
    const next = connectionAction[2] === 'approve' ? 'approved' : 'denied';
    const timestampColumn = next === 'approved' ? 'approved_at' : 'disconnected_at';
    const result = await env.DB.prepare(
      "UPDATE mcp_connections SET status = ?, " + timestampColumn + " = ? " +
      "WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ? " +
      "AND EXISTS (SELECT 1 FROM mcp_servers s WHERE s.id = mcp_connections.server_id AND s.revoked_at IS NULL)"
    ).bind(next, t, connectionAction[1], who.user.id, t).run();
    if (!(Number(result.meta?.changes || 0) > 0)) return fail(409, 'Запрос уже обработан или истёк.');
    return json({ ok: true, status: next });
  }

  const revokeConnection = /^\/api\/mcp\/connections\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'DELETE' && revokeConnection) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const result = await env.DB.prepare(
      "UPDATE mcp_connections SET status = 'revoked', disconnected_at = ? " +
      "WHERE id = ? AND user_id = ? AND status IN ('pending','approved')"
    ).bind(now(), revokeConnection[1], who.user.id).run();
    return json({ ok: Number(result.meta?.changes || 0) > 0 });
  }

  const agentSecret = request.headers.get('x-cheatlab-mcp-secret') || '';
  const agentServer = /^mcp_[A-Za-z0-9_-]{32}$/.test(agentSecret)
    ? await env.DB.prepare('SELECT id, user_id, revoked_at FROM mcp_servers WHERE secret_hash = ? LIMIT 1')
      .bind(await secretHash(agentSecret)).first()
    : null;

  if (method === 'POST' && path === '/api/mcp/agent/connect') {
    if (!agentServer || agentServer.revoked_at) return fail(401, 'invalid or revoked MCP secret');
    const allowed = await env.STORE.throttle('mcp-connect:' + agentServer.id, 'connect', { cap: 12, windowMs: 60_000 });
    if (!allowed) return fail(429, 'Слишком много попыток подключения.');
    let payload;
    try { payload = await readPayload(request, 2048); } catch { return fail(400, 'invalid json'); }
    const deviceName = str(payload.deviceName, 64, 'Новый компьютер').replace(/[\r\n\t]/g, ' ');
    const platform = str(payload.platform, 40);
    const pythonVersion = str(payload.pythonVersion, 32);
    const id = newId(12);
    const createdAt = now();
    const expiresAt = createdAt + 5 * 60_000;
    await env.DB.prepare(
      "INSERT INTO mcp_connections (id, server_id, user_id, device_name, platform, python_version, status, created_at, expires_at, last_seen_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)"
    ).bind(id, agentServer.id, agentServer.user_id, deviceName, platform, pythonVersion, createdAt, expiresAt, createdAt).run();
    return json({ connectionId: id, status: 'pending', expiresAt }, 201);
  }

  const agentStatus = /^\/api\/mcp\/agent\/status\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'GET' && agentStatus) {
    if (!agentServer) return fail(401, 'invalid MCP secret');
    const row = await env.DB.prepare(
      'SELECT id, server_id, status, expires_at FROM mcp_connections WHERE id = ? AND server_id = ?',
    ).bind(agentStatus[1], agentServer.id).first();
    if (!row) return fail(404, 'connection not found');
    if (agentServer.revoked_at) {
      await env.DB.prepare(
        "UPDATE mcp_connections SET status = 'revoked', disconnected_at = ? WHERE id = ? AND status IN ('pending','approved')",
      ).bind(now(), row.id).run();
      return json({ status: 'revoked' });
    }
    if (row.status === 'pending' && Number(row.expires_at) <= now()) {
      await env.DB.prepare("UPDATE mcp_connections SET status = 'expired' WHERE id = ?").bind(row.id).run();
      return json({ status: 'expired' });
    }
    const allowed = await env.STORE.throttle('mcp-status:' + agentServer.id, 'heartbeat', { cap: 90, windowMs: 60_000 });
    if (!allowed) return fail(429, 'heartbeat rate limited');
    await env.DB.prepare('UPDATE mcp_connections SET last_seen_at = ? WHERE id = ?').bind(now(), row.id).run();
    return json({ status: row.status });
  }

  const agentNext = /^\/api\/mcp\/agent\/next\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'POST' && agentNext) {
    if (!agentServer || agentServer.revoked_at) return fail(401, 'invalid or revoked MCP secret');
    const connection = await env.DB.prepare(
      'SELECT c.id, c.status, s.revoked_at FROM mcp_connections c JOIN mcp_servers s ON s.id = c.server_id WHERE c.id = ? AND c.server_id = ? LIMIT 1'
    ).bind(agentNext[1], agentServer.id).first();
    if (!connection) return fail(404, 'connection not found');
    if (connection.revoked_at || !['pending','approved'].includes(connection.status)) return json({ status: connection.status, job: null });
    if (connection.status !== 'approved') return json({ status: 'pending', job: null });
    const allowed = await env.STORE.throttle('mcp-agent-next:' + agentServer.id, 'poll', { cap: 150, windowMs: 60_000 });
    if (!allowed) return fail(429, 'poll rate limited');
    const t = now();
    await env.DB.prepare('UPDATE mcp_connections SET last_seen_at = ? WHERE id = ?').bind(t, connection.id).run();
    const job = await env.DB.prepare(
      "SELECT id, tool_name, arguments_json FROM mcp_pc_jobs WHERE connection_id = ? AND status = 'queued' AND expires_at > ? ORDER BY created_at LIMIT 1"
    ).bind(connection.id, t).first();
    if (!job) return json({ status: 'approved', job: null });
    const claimed = await env.DB.prepare(
      "UPDATE mcp_pc_jobs SET status = 'processing', claimed_at = ? WHERE id = ? AND status = 'queued' AND expires_at > ?"
    ).bind(t, job.id, t).run();
    if (!(Number(claimed.meta?.changes || 0) > 0)) return json({ status: 'approved', job: null });
    let args = {};
    try { args = JSON.parse(job.arguments_json || '{}'); } catch { args = {}; }
    return json({ status: 'approved', job: { id: job.id, tool: job.tool_name, arguments: args } });
  }

  const agentResult = /^\/api\/mcp\/agent\/result\/([A-Za-z0-9_-]{8,24})\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'POST' && agentResult) {
    if (!agentServer || agentServer.revoked_at) return fail(401, 'invalid or revoked MCP secret');
    const connection = await env.DB.prepare(
      "SELECT id, status FROM mcp_connections WHERE id = ? AND server_id = ? AND status = 'approved' LIMIT 1"
    ).bind(agentResult[1], agentServer.id).first();
    if (!connection) return fail(403, 'PC connection is not approved');
    let payload;
    try { payload = await readPayload(request, 64_000); } catch { return fail(400, 'invalid result payload'); }
    if (!payload || !payload.result || typeof payload.result !== 'object' || Array.isArray(payload.result)) {
      return fail(400, 'result object required');
    }
    const encoded = JSON.stringify(payload.result);
    if (new TextEncoder().encode(encoded).byteLength > 48_000) return fail(413, 'PC result is too large');
    const t = now();
    const result = await env.DB.prepare(
      "UPDATE mcp_pc_jobs SET status = 'completed', response_json = ?, completed_at = ? WHERE id = ? AND connection_id = ? AND server_id = ? AND status = 'processing' AND expires_at > ?"
    ).bind(encoded, t, agentResult[2], connection.id, agentServer.id, t).run();
    if (!(Number(result.meta?.changes || 0) > 0)) return fail(409, 'PC job is no longer active');
    await env.DB.prepare('UPDATE mcp_connections SET last_seen_at = ? WHERE id = ?').bind(t, connection.id).run();
    return json({ ok: true });
  }

  const agentDisconnect = /^\/api\/mcp\/agent\/disconnect\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'POST' && agentDisconnect) {
    if (!agentServer) return fail(401, 'invalid MCP secret');
    const result = await env.DB.prepare(
      "UPDATE mcp_connections SET status = 'disconnected', disconnected_at = ? " +
      "WHERE id = ? AND server_id = ? AND status IN ('pending','approved')"
    ).bind(now(), agentDisconnect[1], agentServer.id).run();
    return json({ ok: Number(result.meta?.changes || 0) > 0 });
  }

  if (method === 'POST' && path === '/api/ail/training/report') {
    const authorization = request.headers.get('authorization') || '';
    const supplied = authorization.replace(/^Bearer\s+/i, '').trim();
    // Do not assume a fixed GitHub token length; GitHub API verification below is authoritative.
    if (!supplied || /[\r\n\s]/.test(supplied)) {
      console.warn('[ail] missing Actions authorization header', JSON.stringify({ headerPresent: !!authorization, tokenLength: supplied.length }));
      return fail(401, 'GitHub Actions token required', { headerPresent: !!authorization, tokenLength: supplied.length });
    }
    let p;
    try { p = await readPayload(request, 12_000); } catch { return fail(400, 'invalid training report'); }
    const runId = str(p.run_id, 24);
    const status = ['training', 'session_completed', 'session_failed'].includes(p.status) ? p.status : '';
    if (!/^\d+$/.test(runId) || !status) return fail(400, 'run_id and a valid status are required');
    let run;
    try {
      const verify = await fetch('https://api.github.com/repos/tatarhost/cheatlab/actions/runs/' + runId, {
        headers: { Authorization: 'Bearer ' + supplied, Accept: 'application/vnd.github+json', 'User-Agent': 'CHEATLAB-AIL-Training' },
      });
      if (!verify.ok) return fail(401, 'GitHub run verification failed');
      run = await verify.json();
    } catch { return fail(502, 'could not verify GitHub Actions run'); }
    // Pin verification to the repository's AIL workflow ID. The workflow-run
    // API may expose path differently across token/API versions.
    const isAilWorkflow = Number(run?.workflow_id) === 412488269
      || run?.path === '.github/workflows/ail-cpu-training.yml';
    if (Number(run?.id) !== Number(runId)
      || !isAilWorkflow
      || run?.head_sha !== p.commit) {
      console.warn('[ail] rejected training report', JSON.stringify({
        runId: run?.id ?? null, workflowId: run?.workflow_id ?? null,
        path: run?.path ?? null, shaMatches: run?.head_sha === p.commit,
      }));
      return fail(403, 'run is not an authorized CHEATLAB AIL workflow', {
        verification: {
          requestedRunId: runId,
          verifiedRunId: run?.id ?? null,
          workflowId: run?.workflow_id ?? null,
          workflowPath: run?.path ?? null,
          commitMatches: run?.head_sha === p.commit,
        },
      });
    }
    const n = (v, max = 1e12) => Number.isFinite(Number(v)) ? Math.max(0, Math.min(max, Number(v))) : 0;
    const details = {
      workflow: str(p.workflow, 120), commit: str(p.commit, 80),
      note: str(p.note, 500), checkpoint_saved: p.checkpoint_saved === true,
      next_session_requested: p.next_session_requested === true,
    };
    await env.DB.prepare(
      `INSERT INTO ail_training_sessions
       (id, run_id, status, parameters, total_steps, session_steps, train_loss, validation_loss,
        best_validation_loss, elapsed_seconds, compute, initialized_from_random_weights,
        pretrained_model_used, created_at, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET status=excluded.status, parameters=excluded.parameters,
        total_steps=excluded.total_steps, session_steps=excluded.session_steps,
        train_loss=excluded.train_loss, validation_loss=excluded.validation_loss,
        best_validation_loss=excluded.best_validation_loss, elapsed_seconds=excluded.elapsed_seconds,
        created_at=excluded.created_at, details_json=excluded.details_json`
    ).bind(
      newId(12), runId, status, n(p.parameters), n(p.total_steps), n(p.session_steps),
      Number.isFinite(Number(p.train_loss)) ? n(p.train_loss) : null,
      Number.isFinite(Number(p.validation_loss)) ? n(p.validation_loss) : null,
      Number.isFinite(Number(p.best_validation_loss)) ? n(p.best_validation_loss) : null,
      n(p.elapsed_seconds), str(p.compute || 'GitHub Actions CPU', 80),
      p.initialized_from_random_weights === true ? 1 : 0,
      p.pretrained_model_used === true ? 1 : 0, now(), JSON.stringify(details),
    ).run();
    return json({ ok: true, recorded: true, runId, training: await trainingStatus(env) }, 201);
  }

  if (method === 'GET' && path === '/api/ail/status') {
    const training = await trainingStatus(env);
    return json({
      service: 'AIL AI',
      version: 'continuous-training-preview',
      targetParameters: 1_000_000_000,
      inference: {
        available: !!env.AI,
        provider: env.AI ? 'Cloudflare Workers AI' : null,
        model: env.AIL_INFERENCE_MODEL || '@cf/meta/llama-3.1-8b-instruct-fast',
        isAilTrainedModel: false,
      },
      training,
      updatedAt: now(),
    });
  }

  if (method === 'POST' && path === '/api/ail/transcribe') {
    const who = await actor(request, env);
    if (!who) return fail(401, 'Войдите в CHEATLAB или передайте x-ail-api-key.');
    if (who.error) return who.error;
    if (!env.AI) return fail(503, 'Workers AI binding is not available');
    const allowed = await env.STORE.throttle('ail-audio:' + who.user.id, 'ai', { cap: 8, windowMs: 60_000 });
    if (!allowed) return fail(429, 'Слишком много голосовых запросов. Подождите минуту.');
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('audio/wav')) return fail(415, 'Ожидается WAV PCM mono audio.');
    const raw = await request.arrayBuffer();
    if (raw.byteLength < 48 || raw.byteLength > 220_000) return fail(413, 'Аудиозапись должна быть короче пяти секунд.');
    const model = env.AIL_TRANSCRIPTION_MODEL || '@cf/openai/whisper-large-v3-turbo';
    try {
      const result = await env.AI.run(model, {
        audio: new Uint8Array(raw),
        task: 'transcribe',
        language: 'russian',
      });
      const transcript = typeof result?.text === 'string' ? result.text
        : typeof result?.transcription === 'string' ? result.transcription : '';
      if (!transcript.trim()) return fail(502, 'Не удалось распознать речь.');
      return json({ text: transcript.trim(), model, provider: 'Cloudflare Workers AI' });
    } catch (error) {
      console.error('[ail] transcription failed', String(error?.message || error).slice(0, 400));
      return fail(502, 'Не удалось распознать аудио в Workers AI.');
    }
  }

  if (method === 'POST' && path === '/api/ail/chat') {
    const who = await actor(request, env);
    if (!who) return fail(401, 'Войдите в CHEATLAB или передайте x-ail-api-key.');
    if (who.error) return who.error;
    if (!env.AI) return fail(503, 'Workers AI binding is not available');
    const allowed = await env.STORE.throttle('ail:' + who.user.id, 'ai', { cap: 20, windowMs: 60_000 });
    if (!allowed) return fail(429, 'Слишком много запросов. Подождите минуту.');
    let payload;
    try { payload = await readPayload(request, 4_800_000); }
    catch { return fail(400, 'Некорректный или слишком большой запрос.'); }

    const message = str(payload.message, 8_000);
    const image = typeof payload.image === 'string' ? payload.image : '';
    const imageOk = image.length <= 4_600_000
      && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image);
    if (!message && !imageOk) return fail(400, 'Добавьте вопрос или фотографию.');
    if (image && !imageOk) return fail(400, 'Фотография должна быть JPEG, PNG или WebP и не больше 3.5 МБ.');

    const history = Array.isArray(payload.history) ? payload.history.slice(-8) : [];
    // The browser sends an alias, never an arbitrary provider model ID.
    // This keeps model selection bounded to the models configured by the operator.
    const selectedModel = payload.model === 'gemma'
      ? (env.AIL_VISION_MODEL || '@cf/google/gemma-4-26b-a4b-it')
      : (env.AIL_INFERENCE_MODEL || '@cf/meta/llama-3.1-8b-instruct-fast');
    const model = imageOk
      ? (env.AIL_VISION_MODEL || '@cf/google/gemma-4-26b-a4b-it')
      : selectedModel;
    const userContent = imageOk
      ? [
          { type: 'text', text: (message || 'Кратко опиши фото и помоги разобраться с заданием.') +
            '\nОтвечай кратко: сначала главное, затем 1–3 коротких пояснения. Не выдумывай детали, которых не видно.' },
          { type: 'image_url', image_url: { url: image } },
        ]
      : (message + '\nОтвечай кратко, понятным русским языком. Сначала дай главный ответ, затем короткое объяснение.');
    const messages = [
      { role: 'system', content: 'Ты — Spisal AI, краткий помощник. Отвечай на языке пользователя. Для учебных вопросов объясняй ход решения коротко, не ограничивайся голым ответом. Не утверждай, что ты обученная модель AIL: сейчас используется подключённая модель Cloudflare Workers AI.' },
      ...history.filter(x => x && ['user', 'assistant'].includes(x.role) && typeof x.content === 'string')
        .map(x => ({ role: x.role, content: x.content.slice(0, 2_500) })),
      { role: 'user', content: userContent },
    ];
    try {
      const result = await env.AI.run(model, {
        messages,
        max_tokens: 420,
        temperature: 0.25,
      });
      const answer = typeof result?.response === 'string' ? result.response
        : typeof result?.output_text === 'string' ? result.output_text
        : typeof result?.result?.response === 'string' ? result.result.response : '';
      if (!answer.trim()) return fail(502, 'Модель вернула пустой ответ.');
      return json({ answer: answer.trim(), model, provider: 'Cloudflare Workers AI', isAilTrainedModel: false });
    } catch (error) {
      const detail = String(error?.message || error || 'unknown inference error').slice(0, 400);
      console.error('[ail] inference failed', JSON.stringify({
        model, name: error?.name || 'Error', message: detail,
        status: error?.status || error?.statusCode || null, code: error?.code || null,
      }));
      return fail(502, 'Cloudflare Workers AI не смог выполнить запрос.', { model, reason: detail });
    }
  }

  if (method === 'POST' && path === '/api/ail/keys') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    let payload = {};
    try { payload = await readPayload(request, 2048); } catch { return fail(400, 'invalid json'); }
    const key = 'ail_' + newSecret();
    const id = newId(12);
    const createdAt = now();
    const expiresAt = who.admin ? null : createdAt + 10 * DAY;
    const label = str(payload.label || 'Мой API-ключ', 40);
    await env.DB.prepare(
      'INSERT INTO ail_api_keys (id, user_id, label, key_hash, key_prefix, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(id, who.user.id, label, await secretHash(key), key.slice(0, 12), createdAt, expiresAt).run();
    return json({ key, item: { id, label, prefix: key.slice(0, 12), createdAt, expiresAt, unlimited: who.admin } }, 201);
  }

  if (method === 'GET' && path === '/api/ail/keys') {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const rows = await env.DB.prepare(
      'SELECT id, label, key_prefix, created_at, expires_at, last_used_at, revoked_at FROM ail_api_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
    ).bind(who.user.id).all();
    return json({ keys: (rows.results || []).map(row => ({
      id: row.id, label: row.label, prefix: row.key_prefix, createdAt: row.created_at,
      expiresAt: row.expires_at, lastUsedAt: row.last_used_at, revoked: !!row.revoked_at,
      unlimited: who.admin,
    })) });
  }

  const revoke = /^\/api\/ail\/keys\/([A-Za-z0-9_-]{8,24})$/.exec(path);
  if (method === 'DELETE' && revoke) {
    const who = await sessionActor(request, env);
    if (!who) return fail(401, 'login required');
    if (who.error) return who.error;
    const result = await env.DB.prepare(
      'UPDATE ail_api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
    ).bind(now(), revoke[1], who.user.id).run();
    return json({ ok: Number(result.meta?.changes || 0) > 0 });
  }

  return null;
}
