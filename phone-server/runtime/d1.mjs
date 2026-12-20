import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

class LocalStatement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async first(columnName) {
    const row = this.db.prepare(this.sql).get(...this.values);
    if (!row) return null;
    if (columnName) return row[columnName] ?? null;
    return { ...row };
  }

  async all() {
    const results = this.db.prepare(this.sql).all(...this.values).map((row) => ({ ...row }));
    return { success: true, results };
  }

  async run() {
    const result = this.db.prepare(this.sql).run(...this.values);
    return {
      success: true,
      meta: {
        changes: Number(result.changes),
        last_row_id: Number(result.lastInsertRowid || 0),
      },
    };
  }
}

/** D1-compatible subset backed by Node's built-in SQLite. */
export class LocalD1 {
  constructor(filename) {
    const path = resolve(filename);
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  }

  prepare(sql) {
    return new LocalStatement(this.db, sql);
  }

  exec(sql) {
    return this.db.exec(sql);
  }

  close() {
    this.db.close();
  }
}
