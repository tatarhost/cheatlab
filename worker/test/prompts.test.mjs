/**
 * Prompt library multi-model submissions and moderator review.
 * Run with: node --experimental-sqlite worker/test/prompts.test.mjs
 */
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

async function makeAccount(env, id, nick, role = 'user') {
  const now = Date.now();
  const session = 'prompt-session-token-' + id;
  const client = 'prompt-client-' + id + '-0123456789';
  await env.DB.prepare(
    'INSERT INTO user(id,nick,nick_key,pass_hash,pass_salt,iterations,created_at,last_seen_at,role) VALUES(?,?,?,?,?,?,?,?,?)',
  ).bind(id, nick, nick.toLowerCase(), 'hash', 'salt', 1000, now, now, role).run();
  await env.DB.prepare(
    'INSERT INTO session(token_hash,user_id,created_at,expires_at,client_id,user_agent) VALUES(?,?,?,?,?,?)',
  ).bind(await secretHash(session), id, now, now + 60 * 60 * 1000, client, 'prompt test').run();
  return { session, client };
}

const env = makeEnv({ ADMIN_IDS: 'u_prompt_admin' });
const author = await makeAccount(env, 'u_prompt_author', 'promptauthor');
const moderator = await makeAccount(env, 'u_prompt_mod', 'promptmod', 'moderator');
const regular = await makeAccount(env, 'u_prompt_regular', 'promptregular');
const admin = await makeAccount(env, 'u_prompt_admin', 'promptadmin');

try {
  const submitted = await call(worker, env, '/api/prompts', {
    method: 'POST',
    session: author.session,
    client: author.client,
    body: {
      title: 'Multi-model helper',
      description: 'A sample prompt compatible with several model families.',
      providers: ['chatgpt', 'claude', 'deepseek'],
      models: ['openai:gpt-6-3-astra', 'deepseek:deepseek-v4-pro', 'alibaba:qwen4'],
      provider: 'chatgpt',
      model: 'Any current chat model',
      category: 'code',
      promptText: 'You are a helpful programming tutor. Explain code step by step.',
      howToUse: 'Paste into a new chat.',
    },
  });
  check('author can submit a multi-model prompt', submitted.status === 201, submitted.text);
  const id = submitted.json?.id || '';

  const hidden = await call(worker, env, '/api/prompts');
  check('pending submission is not public', hidden.status === 200 && hidden.json?.prompts?.length === 0);

  const noModels = await call(worker, env, '/api/prompts', {
    method: 'POST',
    session: author.session,
    client: author.client,
    body: {
      title: 'No model',
      description: 'A prompt without a chosen model.',
      providers: [],
      models: [],
      promptText: 'This prompt has intentionally no selected provider or model.',
    },
  });
  check('server rejects a submission without a model', noModels.status === 400, noModels.text);

  const regularQueue = await call(worker, env, '/api/admin/prompts?status=pending', {
    session: regular.session, client: regular.client,
  });
  check('regular account cannot open review queue', regularQueue.status === 403, regularQueue.text);

  const queue = await call(worker, env, '/api/admin/prompts?status=pending', {
    session: moderator.session, client: moderator.client,
  });
  check('moderator can open review queue', queue.status === 200, queue.text);
  check('moderator queue contains the submitted prompt', queue.json?.prompts?.some((p) => p.id === id));
  check('queue exposes all selected model families',
    JSON.stringify(queue.json?.prompts?.find((p) => p.id === id)?.providers) === JSON.stringify(['chatgpt', 'claude', 'deepseek']));
  check('queue preserves exact model ids',
    JSON.stringify(queue.json?.prompts?.find((p) => p.id === id)?.models)
      === JSON.stringify(['openai:gpt-6-3-astra', 'deepseek:deepseek-v4-pro', 'alibaba:qwen4']));

  const publish = await call(worker, env, '/api/admin/prompts/' + id, {
    method: 'PATCH',
    session: moderator.session,
    client: moderator.client,
    body: { status: 'published', providers: ['chatgpt', 'claude', 'deepseek'], models: ['openai:gpt-6-3-astra', 'deepseek:deepseek-v4-pro', 'alibaba:qwen4'] },
  });
  check('moderator can approve a prompt', publish.status === 200, publish.text);

  const visible = await call(worker, env, '/api/prompts');
  const card = visible.json?.prompts?.find((p) => p.id === id);
  check('approved prompt appears in public catalog', visible.status === 200 && !!card);
  check('public card retains all model families',
    JSON.stringify(card?.providers) === JSON.stringify(['chatgpt', 'claude', 'deepseek']));
  check('public card retains exact model ids',
    JSON.stringify(card?.models) === JSON.stringify(['openai:gpt-6-3-astra', 'deepseek:deepseek-v4-pro', 'alibaba:qwen4']));

  const adminCreate = await call(worker, env, '/api/admin/prompts', {
    method: 'POST',
    session: moderator.session,
    client: moderator.client,
    body: {
      title: 'Moderator-added prompt',
      description: 'Created by a reviewer.',
      providers: ['gemini', 'custom'],
      models: ['google:gemini-4-argon', 'bytedance:seed-2-1'],
      provider: 'gemini',
      model: 'My local model',
      category: 'other',
      promptText: 'You are a clear and careful writing assistant.',
      status: 'published',
    },
  });
  check('moderator can create an approved catalog entry', adminCreate.status === 201, adminCreate.text);

  const rejected = await call(worker, env, '/api/prompts', {
    method: 'POST', session: author.session, client: author.client,
    body: {
      title: 'Prompt to reject', description: 'This entry is used to test rejection.',
      providers: ['gemini'], models: ['google:gemini-3-8-flash'],
      promptText: 'You are an assistant used for a status test.',
    },
  });
  check('second prompt can be submitted', rejected.status === 201, rejected.text);
  const rejectId = rejected.json?.id || '';
  const reject = await call(worker, env, '/api/admin/prompts/' + rejectId, {
    method: 'PATCH', session: moderator.session, client: moderator.client,
    body: { status: 'rejected' },
  });
  check('moderator can reject a prompt', reject.status === 200, reject.text);

  const my = await call(worker, env, '/api/prompts/mine', {
    session: author.session, client: author.client,
  });
  check('author can see their own rejected submission',
    my.status === 200 && my.json?.prompts?.some((p) => p.id === rejectId && p.status === 'rejected'));
} catch (err) {
  failed++;
  errors.push('unexpected exception -- ' + (err?.stack || err));
}

console.log('Prompt library tests: ' + passed + ' passed, ' + failed + ' failed');
for (const error of errors) console.error('FAIL ' + error);
if (failed) process.exitCode = 1;
