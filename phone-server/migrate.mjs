import { DatabaseSync } from 'node:sqlite';
import { readdir, readFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '../worker/migrations');
const dataDir = resolve(here, 'data');
const dbPath = resolve(process.env.CHEATLAB_DB_PATH || `${dataDir}/cheatlab.sqlite3`);
await mkdir(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`CREATE TABLE IF NOT EXISTS phone_schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);`);
const files = (await readdir(migrationsDir)).filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/i.test(name)).sort();
if (!files.length) throw new Error(`No migration files found in ${migrationsDir}`);
let applied = 0;
for (const name of files) {
  if (db.prepare('SELECT 1 FROM phone_schema_migrations WHERE name = ?').get(name)) continue;
  const sql = await readFile(resolve(migrationsDir, name), 'utf8');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(sql);
    db.prepare('INSERT INTO phone_schema_migrations(name, applied_at) VALUES (?, ?)').run(name, Date.now());
    db.exec('COMMIT');
    applied += 1;
    process.stdout.write(`APPLIED ${name}\n`);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw new Error(`Migration ${name} failed: ${error.message}`, { cause: error });
  }
}
const total = db.prepare('SELECT COUNT(*) AS count FROM phone_schema_migrations').get().count;
db.close();
process.stdout.write(JSON.stringify({ ok: true, database: dbPath, applied, total }) + '\n');
