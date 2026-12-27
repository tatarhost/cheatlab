/**
 * CHEATLAB crypto payments.
 *
 * Provider: Crypto Pay API (@CryptoBot). The API token is the Worker secret
 * PAYMENT_PROVIDER_SECRET; the optional PAYMENT_PROVIDER_URL switches to the
 * testnet (https://testnet-pay.crypt.bot/api).
 *
 * Money model (all amounts are integer USD cents, 1 USDT = 100 cents):
 *   - top-up: CryptoBot invoice, paid invoice credits the buyer's balance 100%;
 *   - paid prompt: the buyer pays from balance or through an invoice; the author
 *     is credited 95%, the remaining 5% is the CHEATLAB fee (never credited);
 *   - withdrawal: the seller saves a payout wallet first, then requests a
 *     withdrawal from balance. The request debits balance immediately; an admin
 *     pays it from the CryptoBot app balance to that wallet and marks it paid
 *     with a transaction hash, or rejects it and the debit is refunded.
 *
 * Every ledger credit uses a deterministic id and INSERT OR IGNORE, so a
 * repeated webhook, a poll after a webhook, or a double click cannot pay twice.
 */
import { newId, now, str, hexEquals } from './util.js';
import { adminOf } from './accounts.js';

export const PAYMENT_FEE_PERCENT = 5;
export const INVOICE_ASSET = 'USDT';
export const MIN_TOPUP_CENTS = 100;          // $1
export const MAX_TOPUP_CENTS = 1_000_000;    // $10 000
export const MIN_WITHDRAW_CENTS = 100;       // $1
const INVOICE_TTL_SEC = 3600;
const MAX_BODY_BYTES = 64 * 1024;
const BASE58 = '1-9A-HJ-NP-Za-km-z';

/**
 * Payout destinations we can verify by shape. A wallet is only a string we show
 * back and hand to the admin for the payout, so validation protects against
 * typos and junk, not against a wrong-network transfer.
 */
export const PAYOUT_METHODS = {
  usdt_trc20: { asset: 'USDT', network: 'TRC20', label: 'USDT · TRC-20', placeholder: 'T…', re: new RegExp(`^T[${BASE58}]{33}$`) },
  usdt_ton: { asset: 'USDT', network: 'TON', label: 'USDT · TON', placeholder: 'UQ… или EQ…', re: /^(?:(?:UQ|EQ)[A-Za-z0-9_-]{46}|[0-9a-fA-F]{64})$/ },
  ton: { asset: 'TON', network: 'TON', label: 'TON', placeholder: 'UQ… или EQ…', re: /^(?:(?:UQ|EQ)[A-Za-z0-9_-]{46}|[0-9a-fA-F]{64})$/ },
  usdt_erc20: { asset: 'USDT', network: 'ERC20', label: 'USDT · ERC-20', placeholder: '0x…', re: /^0x[0-9a-fA-F]{40}$/ },
  eth: { asset: 'ETH', network: 'ERC20', label: 'ETH · ERC-20', placeholder: '0x…', re: /^0x[0-9a-fA-F]{40}$/ },
  btc: { asset: 'BTC', network: 'BTC', label: 'BTC', placeholder: 'bc1…', re: /^(?:bc1[a-z0-9]{20,70}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/ },
};

export class ProviderError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

/* --------------------------------------------------------------- responses */

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const jsonRes = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
const failRes = (status, error, extra = {}) => jsonRes({ error, ...extra }, status);

async function readBodyJson(request, limit = MAX_BODY_BYTES) {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > limit) return { tooLarge: true, json: null };
  if (!raw.byteLength) return { json: {}, raw };
  try {
    return { json: JSON.parse(new TextDecoder().decode(raw)), raw };
  } catch {
    return { badJson: true, json: null, raw };
  }
}

/* ----------------------------------------------------------- CryptoBot API */

function providerBase(env) {
  return String(env.PAYMENT_PROVIDER_URL || 'https://pay.crypt.bot/api').replace(/\/+$/, '');
}

function providerToken(env) {
  const token = String(env.PAYMENT_PROVIDER_SECRET || '').trim();
  if (!token) throw new ProviderError('Платёжный провайдер не настроен: секрет PAYMENT_PROVIDER_SECRET отсутствует.', 503);
  return token;
}

async function providerFetch(env, method, { params = null, body = null, timeoutMs = 15000 } = {}) {
  const token = providerToken(env);
  const url = new URL(`${providerBase(env)}/${method}`);
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue;
    url.searchParams.set(k, String(v));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: body === null ? 'GET' : 'POST',
      headers: body === null
        ? { 'Crypto-Pay-API-Token': token }
        : { 'Crypto-Pay-API-Token': token, 'Content-Type': 'application/json' },
      body: body === null ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true) {
      const reason = data?.error?.message || data?.error?.name || `HTTP ${res.status}`;
      throw new ProviderError(`CryptoBot: ${reason}`, 502);
    }
    return data.result;
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(err?.name === 'AbortError' ? 'CryptoBot не ответил вовремя.' : 'CryptoBot недоступен.', 502);
  } finally {
    clearTimeout(timer);
  }
}

const cryptoGet = (env, method, params, timeoutMs) => providerFetch(env, method, { params, timeoutMs });

/** Registers the webhook once per deployment. Polling still works if it fails. */
async function ensureWebhook(env, origin) {
  const target = `${origin}/api/payments/webhook/crypto`;
  if (!/^https:\/\//i.test(target)) return;
  try {
    const cached = await env.DB.prepare('SELECT value FROM payment_setting WHERE key = ?').bind('webhook_url').first();
    if (cached?.value === target) return;
    await providerFetch(env, 'setWebhook', { body: { url: target }, timeoutMs: 8000 });
    await env.DB.prepare(
      'INSERT INTO payment_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).bind('webhook_url', target).run();
  } catch (err) {
    console.warn('payment webhook setup failed', err?.message || err);
  }
}

/** HMAC-SHA256(key = SHA-256(api_token), message = raw request body), hex. */
async function webhookSignature(token, rawBody) {
  const enc = new TextEncoder();
  const keyBytes = await crypto.subtle.digest('SHA-256', enc.encode(token));
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------- accounting */

const sellerShare = (priceCents) => Math.floor((priceCents * (100 - PAYMENT_FEE_PERCENT)) / 100);

function money(cents) {
  return `${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;
}

async function addLedger(env, { id, userId, kind, amountCents, invoiceId = null, promptId = null, withdrawalId = null, note = '', at }) {
  const result = await env.DB.prepare(
    'INSERT OR IGNORE INTO payment_ledger (id, user_id, kind, amount_cents, invoice_id, prompt_id, withdrawal_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(id, userId, kind, amountCents, invoiceId, promptId, withdrawalId, note, at).run();
  return Number(result.meta?.changes || 0) > 0;
}

async function balanceOf(env, userId) {
  const row = await env.DB.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS balance FROM payment_ledger WHERE user_id = ?').bind(userId).first();
  return Math.trunc(Number(row?.balance) || 0);
}

/**
 * Applies a confirmed CryptoBot invoice exactly once. Safe to call from the
 * webhook and from the status poll at the same time: the purchase row and every
 * ledger row have a fixed primary key and are inserted with OR IGNORE, and the
 * invoice is only marked paid at the end.
 */
async function settleInvoice(env, invoice) {
  if (!invoice || invoice.status === 'paid') return invoice;
  const at = now();
  if (invoice.purpose === 'topup') {
    await addLedger(env, {
      id: 'topup_' + invoice.id, userId: invoice.user_id, kind: 'topup', amountCents: invoice.amount_cents,
      invoiceId: invoice.id, note: 'Пополнение баланса через CryptoBot', at,
    });
  } else if (invoice.purpose === 'prompt') {
    const prompt = invoice.prompt_id
      ? await env.DB.prepare('SELECT id, author_id, title, status FROM jailbreak_prompt WHERE id = ?').bind(invoice.prompt_id).first()
      : null;
    const unavailable = !prompt || prompt.status !== 'published' || prompt.author_id === invoice.user_id;
    if (unavailable) {
      // The prompt was removed or taken down while the invoice was open: the
      // buyer gets the full amount back as balance instead of access.
      await addLedger(env, {
        id: 'refund_' + invoice.id, userId: invoice.user_id, kind: 'refund', amountCents: invoice.amount_cents,
        invoiceId: invoice.id, promptId: invoice.prompt_id || null, note: 'Возврат: промпт недоступен', at,
      });
    } else {
      // The buyer already paid the provider, so nothing is debited from the
      // internal balance; the purchase row is what grants access and records
      // the spend. Only the seller's share enters the ledger.
      await env.DB.prepare(
        'INSERT OR IGNORE INTO prompt_purchase (prompt_id, user_id, price_cents, invoice_id, created_at) VALUES (?, ?, ?, ?, ?)',
      ).bind(prompt.id, invoice.user_id, invoice.amount_cents, invoice.id, at).run();
      const share = sellerShare(invoice.amount_cents);
      if (prompt.author_id && share > 0) {
        await addLedger(env, {
          id: 'sale_inv_' + invoice.id, userId: prompt.author_id, kind: 'sale', amountCents: share,
          invoiceId: invoice.id, promptId: prompt.id, note: 'Продажа промпта: ' + prompt.title, at,
        });
      }
    }
  }
  await env.DB.prepare("UPDATE payment_invoice SET status = 'paid', paid_at = ?, credited = 1 WHERE id = ? AND status = 'active'").bind(at, invoice.id).run();
  return env.DB.prepare('SELECT * FROM payment_invoice WHERE id = ?').bind(invoice.id).first();
}

/** Reconciles an active invoice with the provider. Returns the fresh row. */
async function refreshInvoice(env, invoice) {
  if (!invoice || invoice.status !== 'active' || !invoice.provider_invoice_id) return invoice;
  try {
    const result = await cryptoGet(env, 'getInvoices', { invoice_ids: String(invoice.provider_invoice_id), count: 1 }, 10000);
    const items = Array.isArray(result?.items) ? result.items : [];
    const paid = items.some((item) => Number(item.invoice_id) === Number(invoice.provider_invoice_id) && item.status === 'paid');
    if (paid) return settleInvoice(env, invoice);
  } catch (err) {
    // A status check must never mask the invoice itself; the webhook or the next
    // poll will settle it.
    console.warn('invoice refresh failed', err?.message || err);
  }
  return env.DB.prepare('SELECT * FROM payment_invoice WHERE id = ?').bind(invoice.id).first();
}

/* -------------------------------------------------------------- providers */

async function createProviderInvoice(env, request, { id, amountCents, description }) {
  const created = await cryptoGet(env, 'createInvoice', {
    asset: INVOICE_ASSET,
    amount: money(amountCents),
    description: str(description, 1000),
    payload: id,
    expires_in: INVOICE_TTL_SEC,
    allow_comments: 'false',
    allow_anonymous: 'false',
  }, 15000);
  const providerId = Number(created?.invoice_id);
  const payUrl = String(created?.pay_url || '');
  if (!Number.isFinite(providerId) || providerId <= 0 || !/^https?:\/\//i.test(payUrl)) {
    throw new ProviderError('CryptoBot вернул некорректный счёт.', 502);
  }
  await ensureWebhook(env, new URL(request.url).origin);
  return { providerId, payUrl, hash: str(created?.hash, 128) };
}

async function providerHealth(env) {
  if (!String(env.PAYMENT_PROVIDER_SECRET || '').trim()) {
    return { configured: false, ok: false, error: 'PAYMENT_PROVIDER_SECRET не задан в секретах Worker.' };
  }
  try {
    const [me, balance] = await Promise.all([
      cryptoGet(env, 'getMe', null, 8000),
      cryptoGet(env, 'getBalance', null, 8000),
    ]);
    return {
      configured: true,
      ok: true,
      app: { name: String(me?.name || ''), username: String(me?.username || '') },
      balance: Array.isArray(balance)
        ? balance.map((item) => ({ asset: String(item?.asset || ''), available: String(item?.available ?? '0') }))
        : [],
    };
  } catch (err) {
    return { configured: true, ok: false, error: err?.message || 'CryptoBot недоступен.' };
  }
}

/* ------------------------------------------------------------------ views */

const invoiceView = (row) => ({
  id: row.id,
  purpose: row.purpose,
  promptId: row.prompt_id || null,
  amountCents: Number(row.amount_cents) || 0,
  asset: row.asset || INVOICE_ASSET,
  status: row.status,
  payUrl: row.pay_url || '',
  createdAt: row.created_at,
  paidAt: row.paid_at || null,
});

const withdrawalView = (row) => ({
  id: row.id,
  userId: row.user_id,
  userNick: row.user_nick || '',
  method: row.method,
  methodLabel: PAYOUT_METHODS[row.method]?.label || row.method,
  asset: row.asset,
  network: row.network,
  wallet: row.wallet,
  amountCents: Number(row.amount_cents) || 0,
  status: row.status,
  txHash: row.tx_hash || '',
  note: row.admin_note || '',
  createdAt: row.created_at,
  processedAt: row.processed_at || null,
});

const profileView = (row) => (row && row.wallet
  ? { method: row.method, wallet: row.wallet, updatedAt: row.updated_at }
  : { method: '', wallet: '', updatedAt: 0 });

/* ---------------------------------------------------------------- handler */

export async function handlePayments(request, rawEnv, { identity }) {
  const env = rawEnv;
  const url = new URL(request.url);
  const p = url.pathname;
  const method = request.method === 'HEAD' ? 'GET' : request.method;

  const match = (re) => re.exec(p);
  const is = (m, re) => m === method && re.test(p);

  const OVERVIEW = /^\/api\/payments\/overview$/;
  const PROFILE = /^\/api\/payments\/profile$/;
  const INVOICES = /^\/api\/payments\/invoices$/;
  const INVOICE = /^\/api\/payments\/invoices\/([a-z0-9]{8,24})$/;
  const BUY = /^\/api\/payments\/prompts\/([a-z0-9]{10})\/buy$/;
  const WITHDRAWALS = /^\/api\/payments\/withdrawals$/;
  const RESOLVE = /^\/api\/payments\/admin\/withdrawals\/([a-z0-9]{8,24})\/resolve$/;
  const WEBHOOK = /^\/api\/payments\/webhook\/crypto$/;

  if (![OVERVIEW, PROFILE, INVOICES, INVOICE, BUY, WITHDRAWALS, RESOLVE, WEBHOOK].some((re) => re.test(p))) return null;

  // A CORS preflight carries no session and no signature. Let it fall through to
  // the Worker's generic OPTIONS handler, which answers 204 with the CORS headers
  // the browser needs before it will send the real request.
  if (method === 'OPTIONS') return null;

  try {
    /* ------------------------------------------------------------ webhook */
    if (method === 'POST' && WEBHOOK.test(p)) {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) return failRes(413, 'payload too large');
      const token = String(env.PAYMENT_PROVIDER_SECRET || '').trim();
      if (!token) return failRes(503, 'payment provider is not configured');
      const signature = String(request.headers.get('crypto-pay-api-signature') || '').toLowerCase();
      if (!signature) return failRes(403, 'missing signature');
      const expected = await webhookSignature(token, raw);
      if (!hexEquals(expected, signature)) return failRes(403, 'invalid signature');
      let update;
      try { update = JSON.parse(raw); } catch { return failRes(400, 'invalid json'); }
      const providerInvoice = update?.payload;
      if (update?.update_type === 'invoice_paid' && providerInvoice && providerInvoice.status === 'paid') {
        const byProvider = await env.DB.prepare('SELECT * FROM payment_invoice WHERE provider_invoice_id = ?').bind(Number(providerInvoice.invoice_id)).first();
        const invoice = byProvider
          || (typeof providerInvoice.payload === 'string'
            ? await env.DB.prepare('SELECT * FROM payment_invoice WHERE id = ?').bind(providerInvoice.payload).first()
            : null);
        if (invoice) await settleInvoice(env, invoice);
      }
      return jsonRes({ ok: true });
    }

    /* ----------------------------------------------------------- identity */
    const who = await identity(request, env);
    if (!who) return failRes(401, 'Войдите в аккаунт CHEATLAB.');
    const userId = who.user.id;
    const banned = who.ban ? failRes(403, 'banned', { reason: who.ban.reason || '', until: who.ban.until_at }) : null;

    /* ----------------------------------------------------------- overview */
    if (method === 'GET' && OVERVIEW.test(p)) {
      await env.DB.prepare("UPDATE payment_invoice SET status = 'expired' WHERE user_id = ? AND status = 'active' AND created_at < ?")
        .bind(userId, now() - (INVOICE_TTL_SEC + 300) * 1000).run();
      const [totalsRow, spentRow, profileRow, invoicesRes, ledgerRes, withdrawalsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT COALESCE(SUM(amount_cents), 0) AS balance,
                  COALESCE(SUM(CASE WHEN kind = 'sale' THEN amount_cents ELSE 0 END), 0) AS earned,
                  COALESCE(SUM(CASE WHEN kind = 'withdrawal' THEN -amount_cents ELSE 0 END), 0) AS withdrawn
             FROM payment_ledger WHERE user_id = ?`,
        ).bind(userId).first(),
        env.DB.prepare('SELECT COALESCE(SUM(price_cents), 0) AS spent FROM prompt_purchase WHERE user_id = ?').bind(userId).first(),
        env.DB.prepare('SELECT * FROM payment_profile WHERE user_id = ?').bind(userId).first(),
        env.DB.prepare('SELECT * FROM payment_invoice WHERE user_id = ? ORDER BY created_at DESC LIMIT 25').bind(userId).all(),
        env.DB.prepare('SELECT * FROM payment_ledger WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 60').bind(userId).all(),
        env.DB.prepare('SELECT * FROM payment_withdrawal WHERE user_id = ? ORDER BY created_at DESC LIMIT 25').bind(userId).all(),
      ]);
      const pendingRow = await env.DB.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS pending FROM payment_withdrawal WHERE user_id = ? AND status = 'pending'").bind(userId).first();
      const overview = {
        ok: true,
        payments: {
          balanceCents: Math.trunc(Number(totalsRow?.balance) || 0),
          earnedCents: Math.trunc(Number(totalsRow?.earned) || 0),
          spentCents: Math.trunc(Number(spentRow?.spent) || 0),
          withdrawnCents: Math.trunc(Number(totalsRow?.withdrawn) || 0),
          pendingWithdrawalCents: Math.trunc(Number(pendingRow?.pending) || 0),
        },
        profile: profileView(profileRow),
        invoices: (invoicesRes.results || []).map(invoiceView),
        ledger: (ledgerRes.results || []).map((row) => ({
          id: row.id, kind: row.kind, amountCents: Number(row.amount_cents) || 0,
          invoiceId: row.invoice_id || null, promptId: row.prompt_id || null,
          withdrawalId: row.withdrawal_id || null, note: row.note || '', createdAt: row.created_at,
        })),
        withdrawals: (withdrawalsRes.results || []).map(withdrawalView),
        config: {
          feePercent: PAYMENT_FEE_PERCENT,
          asset: INVOICE_ASSET,
          minTopupCents: MIN_TOPUP_CENTS,
          maxTopupCents: MAX_TOPUP_CENTS,
          minWithdrawCents: MIN_WITHDRAW_CENTS,
          methods: Object.entries(PAYOUT_METHODS).map(([key, m]) => ({ key, label: m.label, asset: m.asset, network: m.network, placeholder: m.placeholder })),
        },
        isAdmin: adminOf(env, userId),
      };
      if (overview.isAdmin) {
        const [pending, recent] = await Promise.all([
          env.DB.prepare("SELECT w.*, u.nick AS user_nick FROM payment_withdrawal w LEFT JOIN user u ON u.id = w.user_id WHERE w.status = 'pending' ORDER BY w.created_at LIMIT 100").all(),
          env.DB.prepare('SELECT w.*, u.nick AS user_nick FROM payment_withdrawal w LEFT JOIN user u ON u.id = w.user_id ORDER BY w.created_at DESC LIMIT 60').all(),
        ]);
        overview.admin = {
          pendingWithdrawals: (pending.results || []).map(withdrawalView),
          withdrawals: (recent.results || []).map(withdrawalView),
          provider: await providerHealth(env),
        };
      }
      return jsonRes(overview);
    }

    if (banned) return banned;

    /* ------------------------------------------------------------ profile */
    if (method === 'PUT' && PROFILE.test(p)) {
      if (!(await env.STORE.throttle('pay-profile:' + userId, 'write', { cap: 30, windowMs: 60 * 60 * 1000 }))) return failRes(429, 'Слишком часто. Попробуйте позже.');
      const parsed = await readBodyJson(request, 8 * 1024);
      if (parsed.tooLarge) return failRes(413, 'payload too large');
      if (parsed.badJson) return failRes(400, 'invalid json');
      const payload = parsed.json || {};
      const methodKey = String(payload.method || '').trim();
      const wallet = String(payload.wallet || '').trim();
      const meta = PAYOUT_METHODS[methodKey];
      if (!meta) return failRes(400, 'Выберите сеть для вывода.');
      if (!wallet || wallet.length > 128 || !meta.re.test(wallet)) return failRes(400, 'Адрес кошелька не похож на корректный для выбранной сети.');
      const at = now();
      await env.DB.prepare(
        'INSERT INTO payment_profile (user_id, method, wallet, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET method = excluded.method, wallet = excluded.wallet, updated_at = excluded.updated_at',
      ).bind(userId, methodKey, wallet, at).run();
      return jsonRes({ ok: true, profile: { method: methodKey, wallet, updatedAt: at } });
    }

    /* ------------------------------------------------------------ top-up */
    if (method === 'POST' && INVOICES.test(p)) {
      if (!(await env.STORE.throttle('pay-invoice:' + userId, 'write', { cap: 20, windowMs: 10 * 60 * 1000 }))) return failRes(429, 'Слишком много счетов. Попробуйте позже.');
      const parsed = await readBodyJson(request, 8 * 1024);
      if (parsed.tooLarge) return failRes(413, 'payload too large');
      if (parsed.badJson) return failRes(400, 'invalid json');
      const amountCents = Number(parsed.json?.amountCents);
      if (!Number.isInteger(amountCents) || amountCents < MIN_TOPUP_CENTS || amountCents > MAX_TOPUP_CENTS) {
        return failRes(400, `Сумма пополнения должна быть от $${money(MIN_TOPUP_CENTS)} до $${money(MAX_TOPUP_CENTS)}.`);
      }
      const id = newId(14);
      const created = await createProviderInvoice(env, request, {
        id, amountCents, description: `CHEATLAB: пополнение баланса на $${money(amountCents)}`,
      });
      const at = now();
      await env.DB.prepare(
        "INSERT INTO payment_invoice (id, user_id, purpose, prompt_id, provider_invoice_id, asset, amount_cents, status, pay_url, hash, created_at) VALUES (?, ?, 'topup', NULL, ?, ?, ?, 'active', ?, ?, ?)",
      ).bind(id, userId, created.providerId, INVOICE_ASSET, amountCents, created.payUrl, created.hash, at).run();
      const row = await env.DB.prepare('SELECT * FROM payment_invoice WHERE id = ?').bind(id).first();
      return jsonRes({ ok: true, invoice: invoiceView(row) }, 201);
    }

    /* ----------------------------------------------------- invoice status */
    if (method === 'GET' && INVOICE.test(p)) {
      const id = match(INVOICE)[1];
      const row = await env.DB.prepare('SELECT * FROM payment_invoice WHERE id = ? AND user_id = ?').bind(id, userId).first();
      if (!row) return failRes(404, 'Счёт не найден.');
      const fresh = await refreshInvoice(env, row);
      return jsonRes({ ok: true, invoice: invoiceView(fresh) });
    }

    /* ------------------------------------------------------ buy a prompt */
    if (method === 'POST' && BUY.test(p)) {
      const promptId = match(BUY)[1];
      const prompt = await env.DB.prepare('SELECT id, author_id, title, price_cents, status FROM jailbreak_prompt WHERE id = ?').bind(promptId).first();
      if (!prompt || prompt.status !== 'published') return failRes(404, 'Промпт не найден.');
      const priceCents = Math.max(0, Math.trunc(Number(prompt.price_cents) || 0));
      if (priceCents <= 0) return failRes(400, 'Этот промпт бесплатный.');
      if (prompt.author_id === userId) return failRes(400, 'Это ваш собственный промпт.');
      const owned = await env.DB.prepare('SELECT 1 AS x FROM prompt_purchase WHERE prompt_id = ? AND user_id = ?').bind(promptId, userId).first();
      if (owned) return jsonRes({ ok: true, paid: true, already: true, promptId });

      if ((await balanceOf(env, userId)) >= priceCents) {
        if (!(await env.STORE.throttle('pay-buy:' + userId, 'write', { cap: 30, windowMs: 60 * 60 * 1000 }))) return failRes(429, 'Слишком часто. Попробуйте позже.');
        const at = now();
        const key = newId(12);
        // The debit only happens if the balance still covers the price, so two
        // concurrent purchases cannot push the balance below zero.
        const debit = await env.DB.prepare(
          `INSERT INTO payment_ledger (id, user_id, kind, amount_cents, prompt_id, note, created_at)
           SELECT ?, ?, 'purchase', ?, ?, ?, ?
            WHERE (SELECT COALESCE(SUM(amount_cents), 0) FROM payment_ledger WHERE user_id = ?) >= ?`,
        ).bind('buy_' + key, userId, -priceCents, promptId, 'Покупка промпта: ' + prompt.title, at, userId, priceCents).run();
        if (Number(debit.meta?.changes || 0) > 0) {
          const purchase = await env.DB.prepare(
            'INSERT OR IGNORE INTO prompt_purchase (prompt_id, user_id, price_cents, invoice_id, created_at) VALUES (?, ?, ?, ?, ?)',
          ).bind(promptId, userId, priceCents, '', at).run();
          if (Number(purchase.meta?.changes || 0) > 0) {
            const share = sellerShare(priceCents);
            if (prompt.author_id && share > 0) {
              await addLedger(env, {
                id: 'sale_' + key, userId: prompt.author_id, kind: 'sale', amountCents: share,
                promptId, note: 'Продажа промпта: ' + prompt.title, at,
              });
            }
            return jsonRes({ ok: true, paid: true, promptId });
          }
          // A parallel request bought the same prompt first: give the debit back.
          await addLedger(env, {
            id: 'refund_buy_' + key, userId, kind: 'refund', amountCents: priceCents,
            promptId, note: 'Возврат: промпт уже куплен', at,
          });
          return jsonRes({ ok: true, paid: true, already: true, promptId });
        }
        // Balance was not enough after all: fall through to an invoice.
      }

      if (!(await env.STORE.throttle('pay-invoice:' + userId, 'verification', { cap: 20, windowMs: 10 * 60 * 1000 }))) return failRes(429, 'Слишком много счетов. Попробуйте позже.');
      const id = newId(14);
      const created = await createProviderInvoice(env, request, {
        id, amountCents: priceCents, description: `CHEATLAB: покупка промпта «${str(prompt.title, 120)}»`,
      });
      const at = now();
      await env.DB.prepare(
        "INSERT INTO payment_invoice (id, user_id, purpose, prompt_id, provider_invoice_id, asset, amount_cents, status, pay_url, hash, created_at) VALUES (?, ?, 'prompt', ?, ?, ?, ?, 'active', ?, ?, ?)",
      ).bind(id, userId, promptId, created.providerId, INVOICE_ASSET, priceCents, created.payUrl, created.hash, at).run();
      const row = await env.DB.prepare('SELECT * FROM payment_invoice WHERE id = ?').bind(id).first();
      return jsonRes({ ok: true, paid: false, promptId, invoice: invoiceView(row) });
    }

    /* --------------------------------------------------------- withdrawals */
    if (method === 'POST' && WITHDRAWALS.test(p)) {
      if (!(await env.STORE.throttle('pay-withdraw:' + userId, 'write', { cap: 10, windowMs: 60 * 60 * 1000 }))) return failRes(429, 'Слишком часто. Попробуйте позже.');
      const parsed = await readBodyJson(request, 8 * 1024);
      if (parsed.tooLarge) return failRes(413, 'payload too large');
      if (parsed.badJson) return failRes(400, 'invalid json');
      const amountCents = Number(parsed.json?.amountCents);
      if (!Number.isInteger(amountCents) || amountCents < MIN_WITHDRAW_CENTS) {
        return failRes(400, `Минимальная сумма вывода — $${money(MIN_WITHDRAW_CENTS)}.`);
      }
      const profile = await env.DB.prepare('SELECT * FROM payment_profile WHERE user_id = ?').bind(userId).first();
      const meta = profile ? PAYOUT_METHODS[profile.method] : null;
      if (!profile?.wallet || !meta || !meta.re.test(profile.wallet)) {
        return failRes(400, 'Сначала укажите кошелёк для вывода средств.', { needWallet: true });
      }
      const at = now();
      const id = newId(14);
      await env.DB.prepare(
        "INSERT INTO payment_withdrawal (id, user_id, method, asset, network, wallet, amount_cents, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
      ).bind(id, userId, profile.method, meta.asset, meta.network, profile.wallet, amountCents, at).run();
      const debit = await env.DB.prepare(
        `INSERT INTO payment_ledger (id, user_id, kind, amount_cents, withdrawal_id, note, created_at)
         SELECT ?, ?, 'withdrawal', ?, ?, ?, ?
          WHERE (SELECT COALESCE(SUM(amount_cents), 0) FROM payment_ledger WHERE user_id = ?) >= ?`,
      ).bind('wd_' + id, userId, -amountCents, id, `Заявка на вывод (${meta.label})`, at, userId, amountCents).run();
      if (!(Number(debit.meta?.changes || 0) > 0)) {
        await env.DB.prepare('DELETE FROM payment_withdrawal WHERE id = ?').bind(id).run();
        return failRes(400, 'Недостаточно средств на балансе.');
      }
      const row = await env.DB.prepare('SELECT * FROM payment_withdrawal WHERE id = ?').bind(id).first();
      return jsonRes({ ok: true, withdrawal: withdrawalView(row) }, 201);
    }

    /* -------------------------------------------------- admin: resolve payout */
    if (method === 'POST' && RESOLVE.test(p)) {
      if (!adminOf(env, userId)) return failRes(403, 'not allowed');
      const id = match(RESOLVE)[1];
      const parsed = await readBodyJson(request, 8 * 1024);
      if (parsed.tooLarge) return failRes(413, 'payload too large');
      if (parsed.badJson) return failRes(400, 'invalid json');
      const action = String(parsed.json?.action || '');
      const withdrawal = await env.DB.prepare('SELECT * FROM payment_withdrawal WHERE id = ?').bind(id).first();
      if (!withdrawal) return failRes(404, 'Заявка не найдена.');
      if (withdrawal.status !== 'pending') return failRes(409, 'Заявка уже обработана.');
      const at = now();
      const note = str(parsed.json?.note, 400);
      if (action === 'paid') {
        const txHash = str(parsed.json?.txHash, 200);
        if (txHash.length < 6) return failRes(400, 'Укажите хеш транзакции выплаты.');
        await env.DB.prepare("UPDATE payment_withdrawal SET status = 'paid', tx_hash = ?, admin_note = ?, processed_at = ?, processed_by = ? WHERE id = ? AND status = 'pending'")
          .bind(txHash, note, at, userId, id).run();
      } else if (action === 'rejected') {
        await env.DB.prepare("UPDATE payment_withdrawal SET status = 'rejected', admin_note = ?, processed_at = ?, processed_by = ? WHERE id = ? AND status = 'pending'")
          .bind(note || 'Отклонено администратором', at, userId, id).run();
        await addLedger(env, {
          id: 'wdr_' + id, userId: withdrawal.user_id, kind: 'refund', amountCents: Number(withdrawal.amount_cents) || 0,
          withdrawalId: id, note: 'Возврат по отклонённой заявке на вывод', at,
        });
      } else {
        return failRes(400, 'action должен быть paid или rejected.');
      }
      const fresh = await env.DB.prepare('SELECT w.*, u.nick AS user_nick FROM payment_withdrawal w LEFT JOIN user u ON u.id = w.user_id WHERE w.id = ?').bind(id).first();
      return jsonRes({ ok: true, withdrawal: withdrawalView(fresh) });
    }

    return null;
  } catch (err) {
    if (err instanceof ProviderError) return failRes(err.status || 502, err.message);
    console.error('payments error', method, p, err?.stack || err);
    return failRes(500, 'server error');
  }
}
