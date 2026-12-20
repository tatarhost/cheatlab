import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const toBytes = (value) => {
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value == null) return Buffer.alloc(0);
  throw new TypeError('Unsupported KV value type');
};

const toArrayBuffer = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

/** Filesystem-backed subset of Cloudflare KV used by CHEATLAB. */
export class LocalKV {
  constructor(root) {
    this.root = resolve(root);
  }

  paths(key) {
    const encoded = Buffer.from(String(key), 'utf8').toString('base64url');
    return { data: join(this.root, encoded + '.bin'), meta: join(this.root, encoded + '.json') };
  }

  async put(key, value, options = {}) {
    const paths = this.paths(key);
    await mkdir(this.root, { recursive: true });
    const bytes = toBytes(value);
    const metadata = {
      key: String(key),
      kind: typeof value === 'string' ? 'text' : 'binary',
      expiresAt: options.expirationTtl ? Date.now() + Number(options.expirationTtl) * 1000 : 0,
      customMetadata: options.metadata || null,
    };
    await writeFile(paths.data, bytes);
    await writeFile(paths.meta, JSON.stringify(metadata), { mode: 0o600 });
  }

  async get(key, options) {
    const paths = this.paths(key);
    let metadata;
    try {
      metadata = JSON.parse(await readFile(paths.meta, 'utf8'));
    } catch {
      return null;
    }
    if (metadata.expiresAt && metadata.expiresAt <= Date.now()) {
      await this.delete(key);
      return null;
    }
    let bytes;
    try {
      bytes = await readFile(paths.data);
    } catch {
      return null;
    }
    const wantsText = options === 'text' || (options && typeof options === 'object' && options.type === 'text');
    const wantsArray = options === 'arrayBuffer' || (options && typeof options === 'object' && options.type === 'arrayBuffer');
    const range = options && typeof options === 'object' ? options.range : null;
    if (range) bytes = bytes.subarray(Number(range.offset) || 0, (Number(range.offset) || 0) + Math.max(0, Number(range.length) || 0));
    if (wantsText || (!wantsArray && metadata.kind === 'text' && !range)) return bytes.toString('utf8');
    return toArrayBuffer(bytes);
  }

  async delete(key) {
    const paths = this.paths(key);
    await Promise.all([rm(paths.data, { force: true }), rm(paths.meta, { force: true })]);
  }

  async list({ prefix = '', limit = 1000 } = {}) {
    let names = [];
    try { names = await readdir(this.root); } catch { return { keys: [], list_complete: true, cursor: null }; }
    const keys = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const meta = JSON.parse(await readFile(join(this.root, name), 'utf8'));
        if (meta.expiresAt && meta.expiresAt <= Date.now()) {
          const key = meta.key;
          await this.delete(key);
          continue;
        }
        if (typeof meta.key === 'string' && meta.key.startsWith(prefix)) {
          keys.push({ name: meta.key, metadata: meta.customMetadata || undefined });
        }
      } catch { /* ignore incomplete metadata entries */ }
    }
    keys.sort((a, b) => a.name.localeCompare(b.name));
    return { keys: keys.slice(0, Math.max(1, Number(limit) || 1000)), list_complete: true, cursor: null };
  }
}
