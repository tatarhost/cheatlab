import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(new URL('../..', import.meta.url).pathname);
const temp = await mkdtemp(join(tmpdir(), 'cheatlab-runtime-smoke-'));
const db = join(temp, 'cheatlab.sqlite3');
const env = {
  ...process.env,
  CHEATLAB_DB_PATH: db,
  CHEATLAB_DATA_DIR: join(temp, 'data'),
  CHEATLAB_CONFIG_DIR: join(temp, 'config'),
  HOST: '127.0.0.1',
  PORT: '0',
  ALLOW_ORIGIN: 'http://127.0.0.1',
};

let child;
try {
  const migration = spawn(process.execPath, ['phone-server/migrate.mjs'], { cwd: root, env, stdio: 'ignore' });
  const migrated = await new Promise((resolvePromise) => migration.on('exit', (code) => resolvePromise(code)));
  assert.equal(migrated, 0, 'database migrations must complete before server boot');

  child = spawn(process.execPath, ['phone-server/runtime/server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  let port = null;
  for (let i = 0; i < 100 && !port; i++) {
    const match = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(output);
    if (match) port = Number(match[1]);
    else {
      if (child.exitCode !== null) throw new Error('runtime exited during startup: ' + output);
      await delay(50);
    }
  }
  assert.ok(port, 'runtime should announce its ephemeral port');

  const site = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(site.status, 200);
  assert.match(await site.text(), /<meta\s+name="cheatlab-api"\s+content="">/);

  const api = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
  assert.equal(api.status, 200);
  const data = await api.json();
  assert.equal(data.user, null);
  console.log('Phone runtime HTTP smoke test: passed');
} finally {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([new Promise((resolvePromise) => child.once('exit', resolvePromise)), delay(2000)]);
  }
  await rm(temp, { recursive: true, force: true });
}
