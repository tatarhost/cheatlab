import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalD1 } from '../runtime/d1.mjs';
import { LocalKV } from '../runtime/kv.mjs';

const root = await mkdtemp(join(tmpdir(), 'cheatlab-phone-'));
try {
  const db = new LocalD1(join(root, 'test.sqlite3'));
  db.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO sample(value) VALUES (?)');
  await insert.bind('hello').run();
  const row = await db.prepare('SELECT id, value FROM sample WHERE id = ?').bind(1).first();
  assert.deepEqual(row, { id: 1, value: 'hello' });
  const all = await db.prepare('SELECT value FROM sample').all();
  assert.equal(all.results.length, 1);
  assert.equal(all.results[0].value, 'hello');
  db.close();

  const kv = new LocalKV(join(root, 'kv'));
  await kv.put('text:key', 'hello');
  assert.equal(await kv.get('text:key'), 'hello');
  await kv.put('blob:key', new Uint8Array([1, 2, 3, 4]));
  const whole = new Uint8Array(await kv.get('blob:key', 'arrayBuffer'));
  assert.deepEqual([...whole], [1, 2, 3, 4]);
  const range = new Uint8Array(await kv.get('blob:key', { type: 'arrayBuffer', range: { offset: 1, length: 2 } }));
  assert.deepEqual([...range], [2, 3]);
  const listed = await kv.list({ prefix: 'blob:' });
  assert.deepEqual(listed.keys.map((x) => x.name), ['blob:key']);
  await kv.delete('blob:key');
  assert.equal(await kv.get('blob:key', 'arrayBuffer'), null);
  console.log('Phone runtime adapters: passed');
} finally {
  await rm(root, { recursive: true, force: true });
}
