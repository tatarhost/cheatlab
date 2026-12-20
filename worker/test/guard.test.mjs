/**
 * Production entrypoint guard checks.
 * Run with: node --experimental-sqlite worker/test/guard.test.mjs
 */
import { makeEnv, request } from './harness.mjs';
import guard from '../src/guard.js';

let passed = 0;
const check = (name, condition) => {
  if (!condition) throw new Error('FAILED: ' + name);
  passed++;
};

const env = makeEnv();
const base = {
  method: 'POST',
  body: { nick: 'guarded', password: 'long-enough-test-password', email: 'guarded@example.test' },
};

const missing = await guard.fetch(request('/api/auth/register', base), env);
const missingBody = await missing.json();
check('registration without visual challenge is refused', missing.status === 403);
check('refusal does not reveal account state', missingBody.humanCheck === false);

const honeypot = await guard.fetch(request('/api/auth/login', {
  ...base,
  body: { ...base.body, hp: 'bot-filled-field' },
}), env);
check('filled honeypot is refused', honeypot.status === 403);

console.log(`${passed} passed, 0 failed`);
