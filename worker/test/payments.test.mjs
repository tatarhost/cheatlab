/**
 * Crypto payments: paid prompts, CryptoBot invoices, webhook signature, ledger
 * balances, withdrawals and admin settlement.
 * Run with: node --experimental-sqlite worker/test/payments.test.mjs
 */
import { createHash, createHmac } from 'node:crypto';
import worker from '../src/index.js';
import { makeEnv, call } from './harness.mjs';
import { secretHash } from '../src/util.js';

let passed = 0;
let failed = 0;
const errors = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; return; }
  failed++;
  errors.push(name + (detail ? ' -- ' + detail : ''));
}

const TOKEN = 'test-crypto-token';

async function makeAccount(env, id, nick, role = 'user') {
  const at = Date.now();
  const session = 'payment-session-token-' + id;
  const client = 'payment-client-' + id + '-0123456789';
  await env.DB.prepare(
    'INSERT INTO user(id,nick,nick_key,pass_hash,pass_salt,iterations,created_at,last_seen_at,role) VALUES(?,?,?,?,?,?,?,?,?)',
  ).bind(id, nick, nick.toLowerCase(), 'hash', 'salt', 1000, at, at, role).run();
  await env.DB.prepare(
    'INSERT INTO session(token_hash,user_id,created_at,expires_at,client_id,user_agent) VALUES(?,?,?,?,?,?)',
  ).bind(await secretHash(session), id, at, at + 60 * 60 * 1000, client, 'payment test').run();
  return { session, client };
}

/* --------------------------------------------------- fake CryptoBot provider */

const realFetch = globalThis.fetch;
const provider = { invoices: new Map(), nextId: 9000, calls: [] };

function providerOk(result) {
  return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
}

globalThis.fetch = async (input, init = {}) => {
  const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : (input.href || input.url));
  if (url.hostname !== 'pay.crypt.bot') throw new Error('unexpected fetch ' + url);
  const method = url.pathname.replace(/^\/api\//, '');
  provider.calls.push({ method, url: url.toString(), body: init.body });
  if (method === 'createInvoice') {
    const invoiceId = provider.nextId++;
    const invoice = {
      invoice_id: invoiceId, hash: 'hash' + invoiceId,
      asset: url.searchParams.get('asset'), amount: url.searchParams.get('amount'),
      payload: url.searchParams.get('payload'), status: 'active',
      pay_url: 'https://t.me/CryptoBot?start=IV' + invoiceId, created_at: new Date().toISOString(),
    };
    provider.invoices.set(invoiceId, invoice);
    return providerOk(invoice);
  }
  if (method === 'getInvoices') {
    const ids = String(url.searchParams.get('invoice_ids') || '').split(',').filter(Boolean).map(Number);
    return providerOk({ items: ids.map((id) => provider.invoices.get(id)).filter(Boolean) });
  }
  if (method === 'setWebhook') return providerOk(true);
  if (method === 'getMe') return providerOk({ app_id: 1, name: 'CHEATLAB Test', username: 'cheatlab_test_bot' });
  if (method === 'getBalance') return providerOk([{ asset: 'USDT', available: '100.00' }]);
  throw new Error('unexpected CryptoBot method ' + method);
};

function signWebhook(body) {
  const key = createHash('sha256').update(TOKEN).digest();
  return createHmac('sha256', key).update(body).digest('hex');
}

function paidWebhookBody(invoiceId) {
  const invoice = provider.invoices.get(invoiceId);
  return JSON.stringify({
    update_id: 1,
    update_type: 'invoice_paid',
    payload: { ...invoice, status: 'paid', paid_at: new Date().toISOString() },
  });
}

const env = makeEnv({
  ADMIN_IDS: 'u_pay_admin',
  PAYMENT_PROVIDER_SECRET: TOKEN,
  PAYMENT_PROVIDER_URL: 'https://pay.crypt.bot/api',
});
// Simulate a fallback provider domain equal to the real one by routing the
// providerFetch through the fake above (hostname stays pay.crypt.bot).
const author = await makeAccount(env, 'u_pay_author', 'payauthor');
const buyer = await makeAccount(env, 'u_pay_buyer', 'paybuyer');
const buyer2 = await makeAccount(env, 'u_pay_buyer2', 'paybuyer2');
const admin = await makeAccount(env, 'u_pay_admin', 'payadmin');
const stranger = await makeAccount(env, 'u_pay_stranger', 'paystranger');

const as = (who) => ({ session: who.session, client: who.client });

try {
  /* ---------------------------------------------------- paid prompt listing */
  const badPrice = await call(worker, env, '/api/prompts', {
    method: 'POST', ...as(author),
    body: {
      title: 'Bad price', description: 'A prompt with a negative price.', providers: ['chatgpt'],
      models: ['openai:gpt-6-3-astra'], promptText: 'Some prompt text long enough to pass.', priceCents: -5,
    },
  });
  check('negative price is rejected', badPrice.status === 400, badPrice.text);

  const submitted = await call(worker, env, '/api/prompts', {
    method: 'POST', ...as(author),
    body: {
      title: 'Paid helper', description: 'A premium prompt for buyers.', providers: ['chatgpt'],
      models: ['openai:gpt-6-3-astra'], promptText: 'SECRET-PROMPT-TEXT that only buyers may read.',
      howToUse: 'Paste it into the chat.', category: 'code', priceCents: 1000,
    },
  });
  check('author submits a paid prompt', submitted.status === 201 && submitted.json?.priceCents === 1000, submitted.text);
  const promptId = submitted.json?.id || '';

  const anonPending = await call(worker, env, '/api/prompts');
  check('pending prompt stays unpublished', anonPending.json?.prompts?.length === 0);

  const publish = await call(worker, env, '/api/admin/prompts/' + promptId, {
    method: 'PATCH', ...as(admin), body: { status: 'published' },
  });
  check('admin publishes the prompt and keeps the price', publish.status === 200 && publish.json?.priceCents === 1000, publish.text);

  const anonList = await call(worker, env, '/api/prompts');
  const anonCard = anonList.json?.prompts?.find((p) => p.id === promptId);
  check('anonymous catalog hides paid prompt text', anonCard?.locked === true && anonCard?.promptText === '' && anonCard?.howToUse === '');
  check('anonymous catalog exposes the price', anonCard?.priceCents === 1000 && anonCard?.sellerCents === 950);

  const authorList = await call(worker, env, '/api/prompts', as(author));
  const authorCard = authorList.json?.prompts?.find((p) => p.id === promptId);
  check('author sees own paid prompt text', authorCard?.locked === false && /SECRET-PROMPT-TEXT/.test(authorCard?.promptText || ''));

  /* -------------------------------------------------- buy through invoice */
  const buy = await call(worker, env, '/api/payments/prompts/' + promptId + '/buy', { method: 'POST', ...as(buyer), body: {} });
  check('buyer without balance gets an invoice', buy.status === 200 && buy.json?.paid === false && !!buy.json?.invoice?.payUrl, buy.text);
  const invoice1 = buy.json?.invoice;
  check('invoice amount and asset match the prompt price', invoice1?.amountCents === 1000 && invoice1?.asset === 'USDT');
  const createCall = provider.calls.filter((c) => c.method === 'createInvoice').at(-1);
  const createUrl = new URL(createCall.url);
  check('CryptoBot createInvoice uses USDT and the dollar amount',
    createUrl.searchParams.get('asset') === 'USDT' && createUrl.searchParams.get('amount') === '10.00' && createUrl.searchParams.get('payload') === invoice1?.id,
    createCall.url);
  const providerInvoice = [...provider.invoices.values()].at(-1);

  const lockedAgain = await call(worker, env, '/api/prompts', as(buyer));
  const lockedCard = lockedAgain.json?.prompts?.find((p) => p.id === promptId);
  check('unpaid buyer still sees the prompt locked', lockedCard?.locked === true && lockedCard?.promptText === '');

  const unsignedBody = paidWebhookBody(providerInvoice.invoice_id);
  const noSig = await call(worker, env, '/api/payments/webhook/crypto', { method: 'POST', body: unsignedBody });
  check('webhook without signature is refused', noSig.status === 403, noSig.text);
  const badSig = await call(worker, env, '/api/payments/webhook/crypto', {
    method: 'POST', body: unsignedBody, headers: { 'crypto-pay-api-signature': '00'.repeat(32) },
  });
  check('webhook with a bad signature is refused', badSig.status === 403, badSig.text);

  providerInvoice.status = 'paid';
  const paidBody = paidWebhookBody(providerInvoice.invoice_id);
  const hook = await call(worker, env, '/api/payments/webhook/crypto', {
    method: 'POST', body: paidBody, headers: { 'crypto-pay-api-signature': signWebhook(paidBody) },
  });
  check('signed webhook is accepted', hook.status === 200 && hook.json?.ok === true, hook.text);

  const authorOverview = await call(worker, env, '/api/payments/overview', as(author));
  check('author is credited 95% of the sale', authorOverview.json?.payments?.balanceCents === 950 && authorOverview.json?.payments?.earnedCents === 950, authorOverview.text);
  const buyerOverview = await call(worker, env, '/api/payments/overview', as(buyer));
  check('invoice purchase is listed as spent', buyerOverview.json?.payments?.spentCents === 1000 && buyerOverview.json?.payments?.balanceCents === 0, buyerOverview.text);
  check('paid invoice is listed as paid', buyerOverview.json?.invoices?.some((i) => i.id === invoice1.id && i.status === 'paid'));

  const unlockedList = await call(worker, env, '/api/prompts', as(buyer));
  const unlockedCard = unlockedList.json?.prompts?.find((p) => p.id === promptId);
  check('buyer receives the prompt text after payment', unlockedCard?.locked === false && /SECRET-PROMPT-TEXT/.test(unlockedCard?.promptText || '') && unlockedCard?.howToUse === 'Paste it into the chat.');

  const replay = await call(worker, env, '/api/payments/webhook/crypto', {
    method: 'POST', body: paidBody, headers: { 'crypto-pay-api-signature': signWebhook(paidBody) },
  });
  check('replayed webhook is accepted idempotently', replay.status === 200 && replay.json?.ok === true);
  const authorAfterReplay = await call(worker, env, '/api/payments/overview', as(author));
  check('replayed webhook does not double-credit the seller', authorAfterReplay.json?.payments?.balanceCents === 950, authorAfterReplay.text);
  const buyerAfterReplay = await call(worker, env, '/api/payments/overview', as(buyer));
  check('replayed webhook does not double-debit the buyer', buyerAfterReplay.json?.payments?.spentCents === 1000, buyerAfterReplay.text);

  /* -------------------------------------------------- top-up through poll */
  const topup = await call(worker, env, '/api/payments/invoices', { method: 'POST', ...as(buyer2), body: { amountCents: 2000 } });
  check('top-up invoice is created', topup.status === 201 && topup.json?.invoice?.status === 'active' && topup.json?.invoice?.amountCents === 2000, topup.text);
  const topupInvoice = topup.json?.invoice;
  const providerTopup = [...provider.invoices.values()].at(-1);
  providerTopup.status = 'paid';
  const statusCheck = await call(worker, env, '/api/payments/invoices/' + topupInvoice.id, as(buyer2));
  check('status poll settles a paid top-up invoice', statusCheck.status === 200 && statusCheck.json?.invoice?.status === 'paid', statusCheck.text);
  const buyer2Overview = await call(worker, env, '/api/payments/overview', as(buyer2));
  check('top-up credits 100% of the amount', buyer2Overview.json?.payments?.balanceCents === 2000, buyer2Overview.text);
  const stolen = await call(worker, env, '/api/payments/invoices/' + topupInvoice.id, as(stranger));
  check('another account cannot read the invoice', stolen.status === 404, stolen.text);

  const tooSmall = await call(worker, env, '/api/payments/invoices', { method: 'POST', ...as(buyer2), body: { amountCents: 5 } });
  check('top-up below the minimum is rejected', tooSmall.status === 400, tooSmall.text);

  /* ------------------------------------------- buy from balance (second sale) */
  const second = await call(worker, env, '/api/prompts', {
    method: 'POST', ...as(author),
    body: {
      title: 'Second prompt', description: 'Another paid prompt.', providers: ['claude'],
      models: ['anthropic:claude-4'], promptText: 'SECOND-SECRET-TEXT for the balance purchase.', priceCents: 500,
    },
  });
  const secondId = second.json?.id || '';
  await call(worker, env, '/api/admin/prompts/' + secondId, { method: 'PATCH', ...as(admin), body: { status: 'published' } });

  const callsBefore = provider.calls.filter((c) => c.method === 'createInvoice').length;
  const balanceBuy = await call(worker, env, '/api/payments/prompts/' + secondId + '/buy', { method: 'POST', ...as(buyer2), body: {} });
  check('purchase from balance succeeds without a new invoice',
    balanceBuy.status === 200 && balanceBuy.json?.paid === true && provider.calls.filter((c) => c.method === 'createInvoice').length === callsBefore, balanceBuy.text);
  const buyer2AfterBuy = await call(worker, env, '/api/payments/overview', as(buyer2));
  check('balance purchase debits the buyer', buyer2AfterBuy.json?.payments?.balanceCents === 1500 && buyer2AfterBuy.json?.payments?.spentCents === 500, buyer2AfterBuy.text);
  const authorAfterSecond = await call(worker, env, '/api/payments/overview', as(author));
  check('second sale credits the seller 95%', authorAfterSecond.json?.payments?.balanceCents === 1425, authorAfterSecond.text);

  const repeatBuy = await call(worker, env, '/api/payments/prompts/' + secondId + '/buy', { method: 'POST', ...as(buyer2), body: {} });
  check('repeat purchase is idempotent', repeatBuy.status === 200 && repeatBuy.json?.already === true, repeatBuy.text);
  const buyer2AfterRepeat = await call(worker, env, '/api/payments/overview', as(buyer2));
  check('repeat purchase does not debit again', buyer2AfterRepeat.json?.payments?.balanceCents === 1500, buyer2AfterRepeat.text);

  const ownBuy = await call(worker, env, '/api/payments/prompts/' + secondId + '/buy', { method: 'POST', ...as(author), body: {} });
  check('author cannot buy own prompt', ownBuy.status === 400, ownBuy.text);

  /* ---------------------------------------------------------- withdrawals */
  const wd0 = await call(worker, env, '/api/payments/withdrawals', { method: 'POST', ...as(author), body: { amountCents: 300 } });
  check('withdrawal without a wallet is rejected', wd0.status === 400 && wd0.json?.needWallet === true, wd0.text);

  const badWallet = await call(worker, env, '/api/payments/profile', { method: 'PUT', ...as(author), body: { method: 'usdt_trc20', wallet: 'not-a-wallet' } });
  check('malformed wallet address is rejected', badWallet.status === 400, badWallet.text);
  const badMethod = await call(worker, env, '/api/payments/profile', { method: 'PUT', ...as(author), body: { method: 'doge', wallet: 'T' + '1'.repeat(33) } });
  check('unknown payout method is rejected', badMethod.status === 400, badMethod.text);
  const goodWallet = 'T' + '1'.repeat(33);
  const saved = await call(worker, env, '/api/payments/profile', { method: 'PUT', ...as(author), body: { method: 'usdt_trc20', wallet: goodWallet } });
  check('valid TRC-20 wallet is saved', saved.status === 200 && saved.json?.profile?.wallet === goodWallet, saved.text);

  const tooMuch = await call(worker, env, '/api/payments/withdrawals', { method: 'POST', ...as(author), body: { amountCents: 999999 } });
  check('withdrawal above balance is rejected', tooMuch.status === 400, tooMuch.text);

  const wd1 = await call(worker, env, '/api/payments/withdrawals', { method: 'POST', ...as(author), body: { amountCents: 500 } });
  check('withdrawal request is created as pending', wd1.status === 201 && wd1.json?.withdrawal?.status === 'pending' && wd1.json?.withdrawal?.wallet === goodWallet, wd1.text);
  const wdId = wd1.json?.withdrawal?.id;
  const authorAfterWd = await call(worker, env, '/api/payments/overview', as(author));
  check('withdrawal debits balance immediately', authorAfterWd.json?.payments?.balanceCents === 925 && authorAfterWd.json?.payments?.pendingWithdrawalCents === 500, authorAfterWd.text);

  const notAdmin = await call(worker, env, '/api/payments/admin/withdrawals/' + wdId + '/resolve', { method: 'POST', ...as(stranger), body: { action: 'paid', txHash: '0xdeadbeef' } });
  check('regular user cannot settle a withdrawal', notAdmin.status === 403, notAdmin.text);

  const adminOverview = await call(worker, env, '/api/payments/overview', as(admin));
  check('admin sees pending withdrawals', adminOverview.json?.isAdmin === true && adminOverview.json?.admin?.pendingWithdrawals?.some((w) => w.id === wdId && w.userNick === 'payauthor'), adminOverview.text);
  check('admin sees CryptoBot health and balance', adminOverview.json?.admin?.provider?.ok === true && adminOverview.json?.admin?.provider?.balance?.[0]?.available === '100.00', adminOverview.text);
  const regularOverview = await call(worker, env, '/api/payments/overview', as(buyer));
  check('regular user does not receive admin data', regularOverview.json?.isAdmin === false && regularOverview.json?.admin === undefined);

  const markNoHash = await call(worker, env, '/api/payments/admin/withdrawals/' + wdId + '/resolve', { method: 'POST', ...as(admin), body: { action: 'paid' } });
  check('paid settlement requires a transaction hash', markNoHash.status === 400, markNoHash.text);
  const markPaid = await call(worker, env, '/api/payments/admin/withdrawals/' + wdId + '/resolve', { method: 'POST', ...as(admin), body: { action: 'paid', txHash: '0xabc123def456', note: 'sent' } });
  check('admin marks the withdrawal paid', markPaid.status === 200 && markPaid.json?.withdrawal?.status === 'paid' && markPaid.json?.withdrawal?.txHash === '0xabc123def456', markPaid.text);
  const markAgain = await call(worker, env, '/api/payments/admin/withdrawals/' + wdId + '/resolve', { method: 'POST', ...as(admin), body: { action: 'rejected' } });
  check('processed withdrawal cannot be resolved twice', markAgain.status === 409, markAgain.text);

  const wd2 = await call(worker, env, '/api/payments/withdrawals', { method: 'POST', ...as(author), body: { amountCents: 100 } });
  const wd2Id = wd2.json?.withdrawal?.id;
  const reject = await call(worker, env, '/api/payments/admin/withdrawals/' + wd2Id + '/resolve', { method: 'POST', ...as(admin), body: { action: 'rejected', note: 'test' } });
  check('admin rejects the second withdrawal', reject.status === 200 && reject.json?.withdrawal?.status === 'rejected', reject.text);
  const authorFinal = await call(worker, env, '/api/payments/overview', as(author));
  check('rejected withdrawal is refunded', authorFinal.json?.payments?.balanceCents === 925, authorFinal.text);

  /* ------------------------------------------------ CORS preflight (browser) */
  const preflight = await call(worker, env, '/api/payments/overview', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://cheatlab.fun',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'x-cheatlab-client,x-cheatlab-session',
    },
  });
  check('CORS preflight for payments is accepted with session headers',
    preflight.status === 204
      && preflight.res.headers.get('access-control-allow-origin') === 'https://cheatlab.fun'
      && /x-cheatlab-session/.test(preflight.res.headers.get('access-control-allow-headers') || '')
      && /POST/.test(preflight.res.headers.get('access-control-allow-methods') || ''),
    preflight.status + ' ' + JSON.stringify([...preflight.res.headers.entries()]));
  const preflightWrite = await call(worker, env, '/api/payments/profile', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://cheatlab.fun',
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'content-type,x-cheatlab-client,x-cheatlab-session',
    },
  });
  check('CORS preflight for a payments write is accepted',
    preflightWrite.status === 204 && !!preflightWrite.res.headers.get('access-control-allow-origin'),
    preflightWrite.status + ' ' + preflightWrite.text);

  /* ------------------------------------------------------- unauthenticated */
  const noAuth = await call(worker, env, '/api/payments/overview');
  check('payments overview requires a session', noAuth.status === 401, noAuth.text);
  const webhookGet = await call(worker, env, '/api/payments/webhook/crypto');
  check('webhook endpoint only accepts POST', webhookGet.status === 404 || webhookGet.status === 401, webhookGet.text);
} finally {
  globalThis.fetch = realFetch;
}

if (failed) {
  console.error(`payments: ${passed} passed, ${failed} failed`);
  for (const err of errors) console.error('  FAIL ' + err);
  process.exit(1);
}
console.log(`payments: ${passed} checks passed`);
