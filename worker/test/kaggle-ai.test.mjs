/**
 * Kaggle AI monthly access, encrypted admin configuration and streaming proxy.
 * Run with: node --experimental-sqlite worker/test/kaggle-ai.test.mjs
 */
import worker from '../src/index.js';
import { makeEnv, call, request } from './harness.mjs';
import { secretHash } from '../src/util.js';

let pass = 0;
let fail = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) { pass++; return; }
  fail++;
  failures.push(`${name}${detail ? ' -- ' + detail : ''}`);
}

async function makeAccount(env, id, nick, balance = 0) {
  const t = Date.now();
  const session = 'site-session-token-' + id;
  const client = 'client-id-for-' + id + '-0123456789';
  await env.DB.prepare(
    `INSERT INTO user(id,nick,nick_key,pass_hash,pass_salt,iterations,created_at,last_seen_at)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).bind(id, nick, nick.toLowerCase(), 'hash', 'salt', 1000, t, t).run();
  await env.DB.prepare(
    'INSERT INTO session(token_hash,user_id,created_at,expires_at,client_id,user_agent) VALUES(?,?,?,?,?,?)',
  ).bind(await secretHash(session), id, t, t + 60 * 60 * 1000, client, 'test').run();
  await env.DB.prepare('INSERT INTO spinog_wallet(user_id,balance_units,updated_at) VALUES(?,?,?)')
    .bind(id, balance, t).run();
  return { session, client };
}

const env = makeEnv({
  ADMIN_IDS: 'u_kaggle_admin',
  KAGGLE_CONFIG_ENCRYPTION_KEY: 'test-only-kaggle-encryption-key-long-enough-123456',
});
const user = await makeAccount(env, 'u_kaggle_user', 'kaggleuser', 150_000);
const poor = await makeAccount(env, 'u_kaggle_poor', 'kagglepoor', 99_999);
const admin = await makeAccount(env, 'u_kaggle_admin', 'kaggleadmin', 0);

try {
  const bought = await call(worker, env, '/api/kaggle-ai/buy', {
    method: 'POST', session: user.session, client: user.client,
    body: { requestId: 'purchase-request-0001' },
  });
  check('purchase returns 201', bought.status === 201, `${bought.status} ${bought.text}`);
  check('personal token returned once', /^kag_[A-Za-z0-9_-]{24,100}$/.test(bought.json?.token || ''));
  check('price in SPN is 100', bought.json?.balance === 50, JSON.stringify(bought.json));
  check('access active for 30 days', bought.json?.access?.active === true
    && bought.json.access.expiresAt > Date.now() + 29 * 24 * 60 * 60 * 1000);

  const wallet = await env.DB.prepare('SELECT balance_units FROM spinog_wallet WHERE user_id=?').bind('u_kaggle_user').first();
  const ledger = await env.DB.prepare('SELECT amount_units,kind FROM spinog_ledger WHERE from_user=?').bind('u_kaggle_user').all();
  check('100000 internal units debited', Number(wallet?.balance_units) === 50_000, String(wallet?.balance_units));
  check('ledger records one subscription debit', ledger.results?.length === 1
    && Number(ledger.results[0].amount_units) === 100_000
    && ledger.results[0].kind === 'kaggle_ai_monthly');

  const duplicate = await call(worker, env, '/api/kaggle-ai/buy', {
    method: 'POST', session: user.session, client: user.client,
    body: { requestId: 'purchase-request-0001' },
  });
  check('same idempotency key is not charged twice', duplicate.status === 200 && duplicate.json?.duplicate === true);
  const activeRetry = await call(worker, env, '/api/kaggle-ai/buy', {
    method: 'POST', session: user.session, client: user.client,
    body: { requestId: 'purchase-request-0002' },
  });
  check('active access prevents second purchase', activeRetry.status === 200 && activeRetry.json?.alreadyActive === true);
  let triggerBlocked = false;
  try {
    await env.DB.prepare(
      'INSERT INTO ai_kaggle_purchases(id,user_id,request_id,amount_units,key_hash,key_prefix,created_at) VALUES(?,?,?,?,?,?,?)',
    ).bind('direct-race-purchase-0001', 'u_kaggle_user', 'direct-race-request-0001',
      100_000, await secretHash('kag_direct-race-token'), 'kag_direct-r', Date.now()).run();
  } catch (error) {
    triggerBlocked = String(error?.message || error).includes('ACCESS_ALREADY_ACTIVE');
  }
  check('D1 trigger blocks parallel active purchase', triggerBlocked);
  const walletAfterRetry = await env.DB.prepare('SELECT balance_units FROM spinog_wallet WHERE user_id=?').bind('u_kaggle_user').first();
  const ledgerAfterRetry = await env.DB.prepare('SELECT COUNT(*) AS n FROM spinog_ledger WHERE from_user=?').bind('u_kaggle_user').first();
  check('retries leave wallet and ledger unchanged', Number(walletAfterRetry?.balance_units) === 50_000 && Number(ledgerAfterRetry?.n) === 1);

  const insufficient = await call(worker, env, '/api/kaggle-ai/buy', {
    method: 'POST', session: poor.session, client: poor.client,
    body: { requestId: 'purchase-request-poor-01' },
  });
  check('insufficient balance returns 409', insufficient.status === 409, `${insufficient.status} ${insufficient.text}`);
  const poorWallet = await env.DB.prepare('SELECT balance_units FROM spinog_wallet WHERE user_id=?').bind('u_kaggle_poor').first();
  check('insufficient balance cannot go negative', Number(poorWallet?.balance_units) === 99_999);

  const configSaved = await call(worker, env, '/api/kaggle-ai/admin/config', {
    method: 'POST', session: admin.session, client: admin.client,
    body: { tunnel_url: 'https://kaggle-proxy.example.test', api_key: 'secret-kaggle-upstream-key' },
  });
  check('admin can save tunnel config', configSaved.status === 200 && configSaved.json?.apiKeySet === true);
  const configRow = await env.DB.prepare('SELECT tunnel_url,api_key_encrypted FROM ai_kaggle_config WHERE id=1').first();
  check('upstream key is encrypted at rest', !!configRow?.api_key_encrypted
    && !String(configRow.api_key_encrypted).includes('secret-kaggle-upstream-key'));
  const configRead = await call(worker, env, '/api/kaggle-ai/admin/config', {
    session: admin.session, client: admin.client,
  });
  check('admin can read non-secret config', configRead.status === 200 && configRead.json?.apiKeySet === true
    && !JSON.stringify(configRead.json).includes('secret-kaggle-upstream-key'));
  const deniedAdmin = await call(worker, env, '/api/kaggle-ai/admin/config', {
    session: user.session, client: user.client,
  });
  check('non-admin cannot read admin config', deniedAdmin.status === 403);

  const keyHash = await secretHash(bought.json.token);
  const tokenRow = await env.DB.prepare('SELECT key_hash,expires_at,revoked_at FROM ai_kaggle_tokens WHERE user_id=?')
    .bind('u_kaggle_user').first();
  check('only token hash is stored', tokenRow?.key_hash === keyHash && !tokenRow?.revoked_at);

  const originalFetch = globalThis.fetch;
  const upstreamCalls = [];
  globalThis.fetch = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    upstreamCalls.push({ url: String(url), headers, method: init.method || 'GET' });
    if (String(url).endsWith('/api/status')) {
      return new Response(JSON.stringify({ status: 'ready', gpus: [{ name: 'Tesla T4', vram_used_gb: 10, vram_total_gb: 16 }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n', {
      status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  };
  try {
    const proxyRequest = request('/api/kaggle-ai/v1/chat/completions', {
      method: 'POST',
      client: user.client,
      headers: { Authorization: 'Bearer ' + bought.json.token, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: { model: 'qwen4-35b-a3b', messages: [{ role: 'user', content: 'hello' }], stream: true },
    });
    const proxied = await worker.fetch(proxyRequest, env);
    const sse = await proxied.text();
    const proxyCall = upstreamCalls.find((entry) => entry.url.includes('/v1/chat/completions'));
    check('OpenAI proxy streams SSE content type', proxied.status === 200
      && (proxied.headers.get('content-type') || '').includes('text/event-stream'));
    check('OpenAI proxy disables buffering and caching', (proxied.headers.get('cache-control') || '').includes('no-cache')
      && proxied.headers.get('x-accel-buffering') === 'no');
    check('OpenAI proxy forwards the Kaggle key, not site token', proxyCall?.headers.get('Authorization') === 'Bearer secret-kaggle-upstream-key'
      && !proxyCall?.headers.get('Authorization')?.includes(bought.json.token));
    check('OpenAI proxy leaves SSE body readable', sse.includes('hello') && sse.includes('[DONE]'));
    check('OpenAI path targets configured tunnel', proxyCall?.url === 'https://kaggle-proxy.example.test/v1/chat/completions');

    const status = await call(worker, env, '/api/kaggle-ai/admin/status', {
      session: admin.session, client: admin.client,
    });
    const adminCall = upstreamCalls.find((entry) => entry.url.endsWith('/api/status'));
    check('admin status is proxied with X-Admin-Token', status.status === 200
      && adminCall?.headers.get('X-Admin-Token') === 'secret-kaggle-upstream-key');
    check('admin status returns GPU metrics', status.json?.gpus?.[0]?.name === 'Tesla T4');

    const noAccess = await worker.fetch(request('/api/kaggle-ai/v1/models', {
      method: 'GET', client: poor.client,
    }), env);
    check('unpaid user cannot use model proxy', noAccess.status === 403);
  } finally {
    globalThis.fetch = originalFetch;
  }
} catch (error) {
  fail++;
  failures.push('test threw: ' + (error?.stack || error));
}

console.log(`Kaggle AI: ${pass} passed, ${fail} failed`);
for (const item of failures) console.error(' - ' + item);
if (fail) process.exitCode = 1;
