import { viewFlasher } from './flasher.js?v=18';
const KEY_STORE = 'cheatlab.keys';
/**
 * Access keys for locked publications.
 *
 * Kept apart from the edit keys on purpose: the edit secret is a capability
 * that grants write access, while the access key is a shareable read password
 * that the author hands to readers. Mixing them in one blob would mean every
 * shared key also came with edit rights, so the export on "Мои загрузки" would
 * leak them together.
 */
const ACCESS_STORE = 'cheatlab.access';
const ID_STORE = 'cheatlab.client';

const TYPE_ICON = { script: 'code', app: 'box', paste: 'clip', image: 'image', video: 'video', file: 'file' };
const TYPE_LABEL = {
  script: 'Скрипт', app: 'Приложение', paste: 'Паста',
  image: 'Изображение', video: 'Видео', file: 'Файл',
};
const LANG_LABEL = {
  luau: 'Luau', lua: 'Lua', python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript',
  csharp: 'C#', cpp: 'C++', c: 'C', java: 'Java', kotlin: 'Kotlin', swift: 'Swift',
  bash: 'Bash', powershell: 'PowerShell', html: 'HTML', css: 'CSS', json: 'JSON',
  yaml: 'YAML', sql: 'SQL', glsl: 'GLSL', text: 'Текст',
};

const $view = document.getElementById('view');
const $toast = document.getElementById('toast');
let config = { types: ['script', 'app', 'paste', 'image', 'video', 'file'], languages: ['text'], limits: { maxFileBytes: 25 * 1024 * 1024 } };

// ---------------------------------------------------------------- utilities

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    // `value` is a property, not an attribute: the attribute only records the
    // *default* value, so anything that resets or retypes the field afterwards
    // would leave the field showing what it was created with. Setting the
    // property is also what lets a test read back what the form was given.
    else if (k === 'value') el.value = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'href') el.setAttribute('href', appPath(String(v)));
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, String(v));
  }
  for (const kid of kids.flat(4)) {
    if (kid === null || kid === undefined || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(name, cls = 'i') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

const bytes = (n) => {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
};

const when = (ts) => {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const ago = (ts) => {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  if (s < 2592000) return `${Math.floor(s / 86400)} дн назад`;
  return when(ts);
};

let toastTimer;
function toast(message, bad = false) {
  $toast.replaceChildren(icon(bad ? 'alert' : 'check', 'i i-sm'), h('span', { text: message }));
  $toast.classList.toggle('is-bad', bad);
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $toast.hidden = true; }, bad ? 6000 : 2600);
}

function loadKeys() {
  try { return JSON.parse(localStorage.getItem(KEY_STORE) || '{}'); } catch { return {}; }
}
function saveKeys(keys) {
  localStorage.setItem(KEY_STORE, JSON.stringify(keys));
}
function keyFor(id) { return loadKeys()[id] || null; }
function rememberKey(id, secret) {
  const keys = loadKeys();
  keys[id] = secret;
  saveKeys(keys);
}

/** Access keys, shaped exactly like the edit keys: { itemId: key }. */
function loadAccess() {
  try { return JSON.parse(localStorage.getItem(ACCESS_STORE) || '{}'); } catch { return {}; }
}
function saveAccess(map) {
  try { localStorage.setItem(ACCESS_STORE, JSON.stringify(map || {})); } catch { /* private mode */ }
}
function accessFor(id) { return loadAccess()[id] || null; }
function rememberAccess(id, key) {
  const map = loadAccess();
  map[id] = key;
  saveAccess(map);
}
function forgetAccess(id) {
  const map = loadAccess();
  if (map[id]) { delete map[id]; saveAccess(map); }
}

/**
 * A stable per-browser id, used for quota accounting and to bind sessions to
 * this browser.
 *
 * Generated once and kept in localStorage. If storage is unavailable - private
 * mode, blocked cookies - the id falls back to memory for this page load, which
 * is worse for the user's quota but far better than throwing: this runs at module
 * scope, so an exception here would take the whole page down before it rendered.
 * Sessions need the same id, so a fallback id also means not being signed in
 * across reloads, which is the correct trade.
 */
function clientId() {
    let id = null;
    try {
      id = localStorage.getItem(ID_STORE);
      if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
        id = makeClientId();
        localStorage.setItem(ID_STORE, id);
      }
    } catch {
      id = makeClientId();
    }
    return id;
  }

  function makeClientId() {
    const bytesRaw = crypto.getRandomValues(new Uint8Array(24));
    // 24 bytes base64url-encoded: 32 characters, matching the server's
    // /^[A-Za-z0-9_-]{16,64}$/ requirement for a client id.
    return btoa(String.fromCharCode(...bytesRaw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
const CLIENT = clientId();

/* ------------------------------------------------------------------ session */

/**
 * Signed-in account state.
 *
 * The token is a bearer credential, so it is kept in localStorage like the edit
 * keys already are. That is a deliberate trade: it survives a reload and works
 * offline, but any script that can run on this origin can read it. The server
 * limits the damage by binding each session to the client id that created it,
 * so a stolen token is useless from another browser, and there is no password or
 * recovery question stored client-side to go with it.
 */
const SESSION_STORE = 'cheatlab.session';

let session = readSession();
let account = null; // populated by /api/auth/me on boot

function readSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_STORE) || 'null');
    if (raw && typeof raw.token === 'string' && raw.token.length >= 20) return raw;
  } catch { /* corrupt or absent */ }
  return null;
}

function saveSession(next) {
  session = next && next.token ? next : null;
  try {
    if (session) localStorage.setItem(SESSION_STORE, JSON.stringify(session));
    else localStorage.removeItem(SESSION_STORE);
  } catch { /* private mode; the session simply will not persist */ }
  renderAccountChip();
}

const signedIn = () => Boolean(session);

/* -------------------------------------------------------------- proof of work */

/**
 * Solves the registration proof of work.
 *
 * The server wants a nonce where sha256(`${challenge}.${nonce}`) starts with
 * POW_BITS zero bits. This is a busy loop on purpose: it is the work the server
 * is charging for, and yielding every few thousand tries keeps the tab from
 * being declared unresponsive without meaningfully slowing it down.
 */
/**
 * Finds a nonce whose sha256(`${challenge}.${nonce}`) starts with `bits` zero
 * bits - the same definition the server checks, counted bit by bit.
 *
 * Kept deliberately readable: it is the piece of client code whose correctness
 * decides whether registration is possible at all, so it must match the server
 * exactly rather than approximately.
 */
async function solvePow(challenge, bits, onProgress) {
    const enc = new TextEncoder();
    let nonce = 0;
    for (;;) {
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', enc.encode(`${challenge}.${nonce}`)),
      );
      let zeros = 0;
      for (let i = 0; i < digest.length && digest[i] === 0; i++) zeros += 8;
      if (zeros < digest.length * 8 && digest[zeros >> 3]) {
        zeros += Math.clz32(digest[zeros >> 3]) - 24;
      }
      if (zeros >= bits) return String(nonce);
      nonce++;
      if (onProgress && nonce % 20000 === 0) {
        onProgress(nonce);
        // Yield so paint and input still work while the loop runs.
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

/**
 * API base URL.
 *
 * The site is static on GitHub Pages while the API is a Cloudflare Worker, so
 * requests need an absolute base. It is read from a meta tag so the same files
 * still work unchanged when both sit behind one origin.
 */
const API = ((document.querySelector('meta[name="cheatlab-api"]') || {}).content || '').replace(/\/+$/, '');

// The static host is not the API. When the meta tag is empty, relative requests
// leave the site, reach a host that has nothing at that path and come back as
// someone else's HTML error page. Detect that up front so the UI can say what
// is actually wrong instead of surfacing a confusing failed fetch.
const STATIC_HOSTS = /(\.|^)(github\.io|githubusercontent\.com|pages\.dev|netlify\.app|vercel\.app)$/i;
const API_UNSET = !API && STATIC_HOSTS.test(location.hostname);

/**
 * Media, file and raw URLs.
 *
 * `<img>`, `<video>` and "open in a new tab" cannot set request headers, so for
 * a locked item the access key travels as `?key=` instead - the only routes that
 * accept it. For an open item the query is omitted entirely, so a shared link
 * never carries someone else's key in its URL.
 */
const withKey = (url, key) => (key ? `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}` : url);
const fileUrl = (id, key) => withKey(`${API}/f/${id}`, key);
const rawFileUrl = (id, key) => withKey(`${API}/f/${id}/raw`, key);
const mediaUrl = (id, key) => withKey(`${API}/m/${id}`, key);
const textUrl = (id, key) => withKey(`${API}/r/${id}`, key);
const isImageFile = (f) => /^image\//.test(f.mime || '');
const isVideoFile = (f) => /^video\//.test(f.mime || '');
const isAudioFile = (f) => /^audio\//.test(f.mime || '');

/* ------------------------------------------------------------- downscaling */

const IMAGE_MAX_EDGE = 1920;  // px on the long edge
const IMAGE_LEAVE_ALONE = 1.5 * 1024 * 1024; // already-small files are not worth re-encoding

/**
 * Shrinks a picture in the browser before it is uploaded.
 *
 * A phone screenshot of a menu is routinely 4-8 MB of pixels, and a cheat
 * listing is mostly screenshots: uploaded as-is they cost the reader a mobile
 * data plan, fill the author's storage quota with images nobody sees at that
 * resolution, and make the gallery feel broken on a slow connection. The fix
 * belongs here rather than on the server because the bytes never have to cross
 * the network at all - the original is discarded before the upload starts.
 *
 * The rules are deliberately conservative, because this code is running on other
 * people's files:
 *
 *   - GIF and SVG are returned untouched. A GIF is animated - one frame of it
 *     would be a silent, wrong picture - and an SVG is a vector that is already
 *     small and that re-encoding through a raster canvas would only blur.
 *   - A picture that is already small enough is returned untouched, so quality
 *     is never spent to save bytes nobody needed saved.
 *   - WebP is preferred, and falls back to JPEG and then to PNG. WebP keeps text
 *     in a screenshot legible at a fraction of a PNG's size, which matters
 *     because screenshots of code are the point of most of these posts.
 *   - If re-encoding does not actually pay for itself - the "save 4 MB" numbers
 *     come from a lossy re-encode, and a 900 KB PNG that stays 880 KB is not
 *     worth a second of everyone's time - the original bytes are kept and only
 *     the dimensions change.
 *
 * Returns the file to upload plus what happened, so the queue can tell the
 * author their picture was changed instead of silently substituting something
 * else for it.
 */
async function downscaleImage(file) {
  const result = { file, changed: false, note: '' };
  if (!/^image\//.test(file.type)) return result;
  if (/gif|svg/i.test(file.type)) return result;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // A file whose type claims to be an image but that will not decode is not
    // this function's problem to solve - the upload will fail with a real
    // message, and failing here would only replace it with a vaguer one.
    return result;
  }

  const longEdge = Math.max(bitmap.width, bitmap.height);
  const needsResize = longEdge > IMAGE_MAX_EDGE;
  if (!needsResize && file.size <= IMAGE_LEAVE_ALONE) {
    bitmap.close?.();
    return result;
  }

  const scale = needsResize ? Math.min(1, IMAGE_MAX_EDGE / longEdge) : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  // A JPEG has no alpha channel, so a transparent PNG flattened onto it comes
  // out with a black background unless the canvas is filled first.
  const target = /png/.test(file.type) ? 'image/png' : 'image/jpeg';
  if (target === 'image/jpeg') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const quality = /png/.test(file.type) ? undefined : 0.9;
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, target, quality));
  if (!blob) return result;

  // WebP is smaller than both of the above for this kind of picture, so it is
  // tried as well - but only swapped in when it wins by enough to be worth the
  // tiny quality difference.
  if (target !== 'image/webp') {
    const webp = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
    if (webp && webp.size < blob.size * 0.8) blob = webp;
  }

  const ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }[blob.type] || 'bin';
  // The upload sends the name in a header and the server decides what a file is
  // from that name, so the extension has to follow the new type or the gallery
  // will refuse to render the picture it just received.
  const name = file.name.replace(/\.[^.]*$/, '') + `.${ext}`;
  const before = file.size;
  const scaled = new File([blob], name, { type: blob.type, lastModified: file.lastModified });
  const shrank = scaled.size < before * 0.98;
  const resized = needsResize;
  if (!shrank && !resized) return { file, changed: false, note: '' };
  result.file = scaled;
  result.changed = true;
  result.note = `${width}×${height}, ${bytes(blob.size)}`;
  return result;
}

/**
 * One API call. `key` sends an item's access key in `x-cheatlab-key`, which is
 * how a locked publication answers with its contents instead of a shell.
 */
async function api(path, { method = 'GET', body, secret, key, signal, noAuth, headers: extra } = {}) {
  const headers = { 'x-cheatlab-client': CLIENT };
  if (secret) headers['x-cheatlab-secret'] = secret;
  if (key) headers['x-cheatlab-key'] = key;
  Object.assign(headers, extra || {});
  // Sent on everything except the endpoints that establish or end a session, so
  // a stale token cannot make a fresh login look signed-in.
  if (session && !noAuth) headers['x-cheatlab-session'] = session.token;
    // A Blob or ArrayBuffer is a file upload: it carries its own content-type in
    // the blob's type, and JSON.stringify would turn the bytes into "[object
    // Blob]". Only a plain value is JSON, and only then does the helper set a
    // content-type, so an upload's declared type is what actually reaches the API.
    // `typeof` guards rather than plain `instanceof`, because this helper also
    // runs where the global is absent and a bare reference would throw before the
    // request is even made.
    const isBlob = (typeof Blob !== 'undefined' && body instanceof Blob)
      || (typeof ArrayBuffer !== 'undefined' && body instanceof ArrayBuffer);
  if (body !== undefined && !isBlob) headers['content-type'] = 'application/json';
  const res = await fetch(API + path, {
    method,
    cache: 'no-store',
    headers,
    body: body === undefined ? undefined : isBlob ? body : JSON.stringify(body),
    signal,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = null; }

  // The API lives on its own host. If it was never configured, the request goes
  // to the static site instead and comes back as an HTML error page, which would
  // otherwise surface as a bare "server unavailable".
  if (data === null) {
    const err = new Error(
      API
        ? `${API} ответил не JSON (${res.status}). Проверьте, что по этому адресу развёрнут Worker.`
        : 'Не задан адрес API. Впишите его в <meta name="cheatlab-api"> в index.html — например командой '
          + '`node scripts/set-api-url.mjs https://<ваш-worker>.workers.dev`, затем задеплойте сайт.',
    );
    err.status = res.status;
    err.misconfigured = true;
    throw err;
  }

  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.reasons = data.reasons;
    // The whole payload, so callers can react to a captcha challenge, a daily
    // limit or a hint without a second round trip.
    err.data = data;
    // A token the server no longer accepts (expired, revoked, or issued to a
    // different browser) is dropped here rather than on every call site.
    if (res.status === 401 && session && !noAuth) saveSession(null);
    throw err;
  }
  return data;
}

/**
 * Streaming Kaggle AI fetch. Unlike api(), this leaves the Response body
 * readable so the page can consume SSE chunks without buffering them.
 */
async function kaggleAiStream(path, init = {}) {
  const headers = { 'x-cheatlab-client': CLIENT, ...(init.headers || {}) };
  if (session) headers['x-cheatlab-session'] = session.token;
  const response = await fetch(API + path, { ...init, headers, cache: 'no-store' });
  if (response.status === 401 && session) saveSession(null);
  return response;
}

/* -------------------------------------------------------------- account API */

/**
 * One-use visual CAPTCHA: the server keeps the answer and sends only ring geometry.
 * The server measures challenge duration and receives only button-toggle counts;
 * no pointer paths or device fingerprints are collected.
 */
function askRingCaptcha(challenge) {
  return new Promise((resolve) => {
    const backdrop = h('div', { class: 'modal-backdrop ring-captcha-backdrop' });
    const selected = new Set();
    let interactions = 0;
    const grid = h('div', { class: 'ring-captcha-grid', role: 'group', 'aria-label': 'Кольца для проверки' });
    (challenge.rings || []).forEach((ring, index) => {
      const button = h('button', {
        class: 'ring-captcha-tile', type: 'button', 'aria-pressed': 'false',
        'aria-label': `Кольцо ${index + 1}`,
        onclick: () => {
          interactions++;
          if (selected.has(index)) selected.delete(index); else selected.add(index);
          button.classList.toggle('is-selected', selected.has(index));
          button.setAttribute('aria-pressed', selected.has(index) ? 'true' : 'false');
        },
      });
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 64 64');
      svg.setAttribute('aria-hidden', 'true');
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', '32'); circle.setAttribute('cy', '32'); circle.setAttribute('r', '23');
      circle.setAttribute('fill', 'none'); circle.setAttribute('stroke', 'currentColor');
      circle.setAttribute('stroke-width', '5'); circle.setAttribute('stroke-linecap', 'round');
      const circumference = 2 * Math.PI * 23;
      const gap = Math.max(0, Math.min(0.45, Number(ring.gap) || 0));
      if (gap > 0) {
        circle.setAttribute('stroke-dasharray', `${circumference * (1 - gap)} ${circumference * gap}`);
        circle.setAttribute('stroke-dashoffset', String(-circumference * (Number(ring.offset) || 0)));
      }
      svg.append(circle);
      button.append(svg);
      grid.append(button);
    });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const done = (value) => { backdrop.remove(); resolve(value); };
    const submit = h('button', {
      class: 'btn btn-primary', type: 'button',
      onclick: () => {
        if (!selected.size) { error.textContent = 'Выберите замкнутые кольца.'; return; }
        done({
          ct: challenge.token,
          ca: JSON.stringify([...selected].sort((x, y) => x - y)),
          k: interactions,
        });
      },
    }, 'Подтвердить');
    const cancel = h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => done(null) }, 'Отмена');
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) done(null); });
    backdrop.append(h('section', { class: 'panel auth-card ring-captcha-card' },
      h('h2', { text: 'Проверка безопасности' }),
      h('p', { class: 'page-sub', text: 'Выберите все полностью замкнутые кольца. Кольца с разрывом не выбирайте.' }),
      grid, error, h('div', { class: 'field-row' }, submit, cancel)
    ));
    document.body.append(backdrop);
  });
}

async function humanProof() {
  const data = await api('/api/hc/challenge', { noAuth: true });
  const answer = await askRingCaptcha(data.captcha);
  if (!answer) throw new Error('Проверка отменена.');
  return { hc: answer };
}

async function registerAccount({ nick, password, email }) {
  const proof = await humanProof();
  return api('/api/auth/register', { method: 'POST', noAuth: true, body: { nick, password, email, ...proof } });
}
async function loginAccount({ nick, password, email }) {
  const proof = await humanProof();
  return api('/api/auth/login', { method: 'POST', noAuth: true, body: { nick, password, email, ...proof } });
}
async function verifyAccountEmail(mode, challengeId, code) {
  return api(`/api/auth/${mode}/verify`, { method: 'POST', noAuth: true, body: { challengeId, code } });
}

async function logoutAccount() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // A failed logout still clears the local token: the user asked to be signed
    // out, and keeping a credential we could not revoke is the worse outcome.
  }
  saveSession(null);
  account = null;
  renderAccountChip();
}

/** Refreshes the cached account from the server. Cheap, and called on boot. */
async function refreshAccount() {
  if (!signedIn()) {
    account = null;
    // Still render: a first-time visitor has no session, and the rail has to
    // offer them the way in. Returning before this leaves it blank.
    renderAccountChip();
    return null;
  }
  try {
    const me = await api('/api/auth/me');
    account = me.user;
    if (!me.user) saveSession(null); // token rejected upstream
  } catch {
    account = null;
  }
  renderAccountChip();
  return account;
}

/* ------------------------------------------------------------------ captcha */

/**
 * Asks the anonymous user the challenge the server returned.
 *
 * Anonymous publishing is capped and captcha-gated, so this is the difference
 * between "publishing still works without an account" and "publishing is
 * broken". Resolves to `{ captchaToken, captchaAnswer }` or null if cancelled.
 *
 * The answer is computed by the person reading `q`; `token` is an opaque
 * handle, so nothing here can be replayed to pre-empt it.
 */
function askCaptcha(challenge) {
  return new Promise((resolve) => {
    const answer = h('input', {
      class: 'input captcha-answer', type: 'text', inputmode: 'numeric', autocomplete: 'off',
      placeholder: 'ответ', 'aria-label': 'Ответ на вопрос',
    });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const done = (value) => { backdrop.remove(); resolve(value); };
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Ответить');

    const form = h('form', {
      class: 'panel auth-card',
      onsubmit: (e) => {
        e.preventDefault();
        const value = answer.value.trim();
        if (!value) {
          error.textContent = 'Введите ответ.';
          answer.focus();
          return;
        }
        done({ captchaToken: challenge.token, captchaAnswer: value });
      },
    },
      h('h2', { text: 'Подтвердите публикацию' }),
      h('p', { class: 'page-sub', text: String(challenge.q ?? '') }),
      h('div', { class: 'field-row' }, answer, submit),
      error,
      h('button', {
        class: 'btn btn-ghost', type: 'button',
        onclick: () => { done(null); navigate('/auth?mode=register'); },
      }, 'Создать аккаунт вместо этого'),
    );

    const backdrop = h('div', {
      class: 'modal-backdrop',
      onclick: (e) => { if (e.target === backdrop) done(null); },
    }, form);

    document.body.appendChild(backdrop);
    answer.focus();
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
  });
}

/**
 * Runs `attempt` and, if the server answers with a captcha challenge, collects
 * an answer once and retries with it.
 *
 * Only one retry: a challenge is consumed by its first correct answer, so a
 * second failure means the answer was wrong and asking again would just be a
 * way to brute-force through the UI.
 */
async function withCaptcha(attempt) {
  try {
    return await attempt(null);
  } catch (err) {
    const challenge = err?.data?.captcha;
    if (err?.status !== 403 || !challenge?.token || !challenge?.q) throw err;
    const answer = await askCaptcha(challenge);
    if (!answer) throw new Error('Публикация отменена: не решена проверка.');
    return attempt(answer);
  }
}

/* ------------------------------------------------------------- account chip */

/**
 * The sign-in / account control in the rail.
 *
 * Rendered from scratch on every auth state change rather than toggling CSS, so
 * it cannot drift out of sync with the session it is meant to reflect.
 */
function renderAccountChip() {
  const slot = document.getElementById('accountSlot');
  if (!slot) return;
  const note = document.getElementById('railNote');

  if (account) {
    slot.replaceChildren(h('a', {
      class: 'rail-stat', href: `/u/${account.id}`,
      title: `@${account.nick}`,
    },
      avatarFor(account, 24),
      h('span', { text: account.nick }),
      account.admin ? h('span', { class: 'admin-badge admin-badge-sm', title: 'Администратор' }, icon('star', 'i i-sm')) : null,
      h('span', { class: 'spacer' }),
      h('span', { text: `${account.posts ?? 0}` }),
    ));
    if (note) {
      note.textContent = 'Ключ редактирования хранится в этом браузере. Аккаунт привязан к нему: вход с другого устройства потребует пароля.';
    }
    return;
  }

  slot.replaceChildren(h('a', { class: 'rail-stat', href: '/auth' },
    icon('user', 'i i-sm'),
    h('span', { text: signedIn() ? 'Профиль' : 'Войти · Регистрация' }),
  ));
  if (note) {
    note.textContent = signedIn()
      ? 'Сессия не подтверждена сервером.'
      : 'Анонимно доступна одна публикация в сутки. С аккаунтом — четыре, без проверки.';
  }
}

/* ---------------------------------------------------------------- auth view */

/** Label + the given input, matching the shape the editor already uses. */
function field(name, input) {
  return h('label', { class: 'field' },
    h('span', { class: 'label', text: name }),
    input,
  );
}

async function viewAuth(url) {
  const mode = url.searchParams.get('mode') === 'register' ? 'register' : 'login';
  const notice = h('p', { class: 'form-error', role: 'alert' });
  const status = h('p', { class: 'hint' });
  const nick = h('input', { class: 'input', name: 'nick', autocomplete: 'username', required: true,
    minlength: 3, maxlength: 24, spellcheck: false, autocapitalize: 'off', placeholder: '3–24 символа, латиница и цифры' });
  const password = h('input', { class: 'input', name: 'password', type: 'password', required: true,
    minlength: 10, autocomplete: mode === 'register' ? 'new-password' : 'current-password', placeholder: 'минимум 10 символов' });
  const email = h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email',
    required: mode === 'register', maxlength: 254, placeholder: 'name@example.com' });
  const code = h('input', { class: 'input', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code',
    maxlength: 6, pattern: '[0-9]{6}', placeholder: '6-значный код', required: true });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, mode === 'register' ? 'Создать аккаунт' : 'Войти');
  const form = h('form', { class: 'panel auth-card' });
  let pending = null;
  const render = () => {
    form.replaceChildren(...[
      h('h1', { text: pending ? 'Подтверждение почты' : (mode === 'register' ? 'Регистрация' : 'Вход') }),
      h('p', { class: 'page-sub', text: pending
        ? `Мы отправили код на ${pending.email}. Он действует 10 минут.`
        : (mode === 'register'
          ? 'Укажите почту: она обязательна и понадобится для подтверждения каждого входа.'
          : 'После пароля мы отправим одноразовый код на вашу привязанную почту.') }),
      ...(pending ? [field('Код из письма', code)] : [
        field('Ник', nick), field('Пароль', password),
        ...(mode === 'register' ? [field('Электронная почта', email)] : [field('Почта для старого аккаунта', email)]),
      ]),
      notice, status,
      h('div', { class: 'field-row' }, submit,
        pending ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { pending = null; code.value = ''; notice.textContent = ''; status.textContent = ''; submit.textContent = mode === 'register' ? 'Создать аккаунт' : 'Войти'; render(); } }, 'Назад')
        : h('a', { class: 'btn btn-ghost', href: mode === 'register' ? '/auth' : '/auth?mode=register' }, mode === 'register' ? 'Уже есть аккаунт — войти' : 'Нет аккаунта — создать')),
      signedIn() ? h('button', { class: 'btn btn-ghost', type: 'button',
        onclick: async () => { await logoutAccount(); toast('Вышли'); navigate('/'); } }, 'Выйти из текущего аккаунта') : null
    ].filter(Boolean));
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    notice.textContent = ''; status.textContent = '';
    submit.disabled = true;
    try {
      if (pending) {
        const res = await verifyAccountEmail(mode, pending.challengeId, code.value.trim());
        if (!res.token) throw new Error('Сервер не выдал сессию после подтверждения.');
        saveSession({ token: res.token });
        await refreshAccount();
        toast(mode === 'register' ? 'Почта подтверждена, аккаунт создан' : 'Вход подтверждён');
        navigate(account ? `/u/${account.id}` : '/');
        return;
      }
      const body = { nick: nick.value.trim(), password: password.value, email: email.value.trim() };
      if (!body.nick || !body.password || (mode === 'register' && !body.email)) throw new Error('Заполните обязательные поля.');
      let res;
      status.textContent = 'Откройте визуальную проверку и выберите замкнутые кольца.';
      submit.textContent = 'Проверка…';
      if (mode === 'register') res = await registerAccount(body);
      else res = await loginAccount(body);
      if (!res.verificationRequired || !res.challengeId) throw new Error('Сервер не создал проверку почты.');
      pending = res;
      submit.textContent = 'Подтвердить код';
      code.value = '';
      render();
      code.focus();
    } catch (err) {
      notice.textContent = err.message;
    } finally {
      submit.disabled = false;
      if (!pending) submit.textContent = mode === 'register' ? 'Создать аккаунт' : 'Войти';
    }
  });
  render();
  $view.replaceChildren(form);
}


const APPEARANCE_DB = 'cheatlab-appearance-v1';
function appearanceStore() {
  return new Promise((resolve,reject) => {
    const req=indexedDB.open(APPEARANCE_DB,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('assets'))req.result.createObjectStore('assets');};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
async function saveAppearanceAsset(key,value) {
  const db=await appearanceStore();
  await new Promise((resolve,reject)=>{const tx=db.transaction('assets','readwrite');tx.objectStore('assets').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
  db.close();
}
async function readAppearanceAsset(key) {
  const db=await appearanceStore();
  const value=await new Promise((resolve,reject)=>{const tx=db.transaction('assets','readonly');const req=tx.objectStore('assets').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  db.close();return value;
}
async function removeAppearanceAsset(key) {
  const db=await appearanceStore();
  await new Promise((resolve,reject)=>{const tx=db.transaction('assets','readwrite');tx.objectStore('assets').delete(key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
  db.close();
}
async function applyCustomAppearance() {
  let style=document.getElementById('cheatlab-custom-appearance');
  if(!style){style=document.createElement('style');style.id='cheatlab-custom-appearance';document.head.append(style);}
  const bg=await readAppearanceAsset('background').catch(()=>null);
  const font=await readAppearanceAsset('font').catch(()=>null);
  const fontSize=localStorage.getItem('cheatlab.textSize')||'100';
  const weight=localStorage.getItem('cheatlab.textWeight')||'500';
  const spacing=localStorage.getItem('cheatlab.textSpacing')||'0';
  const color=localStorage.getItem('cheatlab.textColor')||'#f3f3f3';
  const dim=localStorage.getItem('cheatlab.bgDim')||'78';
  let fontUrl='';
  if(font?.data){if(window.__cheatlabFontUrl)URL.revokeObjectURL(window.__cheatlabFontUrl);window.__cheatlabFontUrl=URL.createObjectURL(new Blob([font.data],{type:font.type||'font/woff2'}));fontUrl=window.__cheatlabFontUrl;}
  const image=bg?.data?String(bg.data).replace(/["\\\\]/g,'\\\\async function viewSettings() {'):'';
  style.textContent=(fontUrl?'@font-face{font-family:CheatLabCustom;src:url("'+fontUrl+'");font-display:swap;}':'')+
    ':root{--custom-text-color:'+color+';--custom-text-scale:'+fontSize+'%;--custom-text-weight:'+weight+';--custom-text-spacing:'+spacing+'px}'+
    'body{color:var(--custom-text-color)!important;font-size:var(--custom-text-scale)!important;font-weight:var(--custom-text-weight)!important;letter-spacing:var(--custom-text-spacing)!important}'+
    (fontUrl?'body,button,input,textarea,select{font-family:CheatLabCustom,Inter,Arial,sans-serif!important;}':'')+
    (image?'body{background-image:linear-gradient(rgba(0,0,0,'+(Number(dim)/100)+'),rgba(0,0,0,'+(Number(dim)/100)+')),url("'+image+'")!important;background-size:cover!important;background-position:center!important;background-attachment:fixed!important;background-repeat:no-repeat!important;}':'');
}

async function viewSettings() {
  const info = signedIn() ? await api('/api/auth/settings') : null;
  const emailText = info ? h('p', { class: 'hint', text: info.emailVerified ? `Подтверждённая почта: ${info.email}` : 'Почта пока не подтверждена.' }) : null;
  const twoFactor = info ? h('div', { class: 'row', style: 'display:flex;align-items:center;gap:12px;margin:14px 0' },
    icon('shield', 'i i-lg'),
    h('div', {},
      h('strong', { text: info.twoFactorEnabled ? 'Двухфакторная защита включена' : 'Двухфакторная защита не настроена' }),
      h('p', { class: 'hint', text: info.twoFactorEnabled
        ? 'При каждом входе CHEATLAB запрашивает одноразовый код из письма. Обязательную проверку отключить нельзя.'
        : 'Подтвердите почту ниже — после этого код будет требоваться при каждом входе.' })
    )
  ) : null;
  const email = h('input', { class: 'input', type: 'email', name: 'email', required: true, maxlength: 254, autocomplete: 'email', placeholder: 'Новая почта' });
  const code = h('input', { class: 'input', type: 'text', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, pattern: '[0-9]{6}', placeholder: '6-значный код' });
  const status = h('p', { class: 'hint', role: 'status' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Отправить код на почту');
  const form = info ? h('form', { class: 'panel auth-card', style: 'max-width:560px;display:grid;gap:14px' },
    h('h2', { text: info.emailVerified ? 'Изменить почту' : 'Добавить почту' }), email, code, error, status, submit
  ) : null;
  let pending = null;
  code.hidden = true;
  if (form) form.addEventListener('submit', async (event) => {
    event.preventDefault(); error.textContent = ''; status.textContent = ''; submit.disabled = true;
    try {
      if (!pending) {
        const result = await api('/api/auth/email/request', { method: 'POST', body: { email: email.value.trim() } });
        if (!result.challengeId) throw new Error('Сервер не создал проверку почты.');
        pending = result; email.disabled = true; code.hidden = false; code.required = true;
        submit.textContent = 'Подтвердить почту';
        status.textContent = `Код отправлен на ${result.email}. Он действует 10 минут.`;
        code.focus();
      } else {
        const result = await api('/api/auth/email/verify', { method: 'POST', body: { challengeId: pending.challengeId, code: code.value.trim() } });
        if (!result.emailVerified) throw new Error('Почта не подтверждена.');
        await refreshAccount(); toast('Почта подтверждена. Двухфакторная защита активна.'); navigate('/settings');
      }
    } catch (err) {
      error.textContent = err.message || 'Не удалось выполнить запрос.';
    } finally { submit.disabled = false; }
  });
  const head = h('div', { class: 'page-head' }, h('div', {},
    h('h1', { text: 'Настройки сайта' }),
    h('p', { class: 'page-sub', text: 'Интерфейс, анимация и поведение CHEATLAB на этом устройстве.' })
  ));
  const prefs = h('section', { class: 'panel site-preferences' },
    h('h2', { text: 'Внешний вид' }),
    h('div', { class: 'visual-style-picker' },
      h('div', { class: 'visual-style-heading' },
        h('strong', { text: 'Стиль интерфейса' }),
        h('small', { text: 'Выбери классический вид или стеклянные панели с анимацией слияния.' })
      ),
      h('div', { class: 'visual-style-options' },
        h('button', { type: 'button', class: 'visual-style-choice', 'data-visual-style-choice': 'classic' }, 'Классика'),
        h('button', { type: 'button', class: 'visual-style-choice', 'data-visual-style-choice': 'liquid' }, 'Жидкое стекло')
      )
    ),
    h('label', { class: 'setting-row' }, h('span', {}, h('strong', { text: 'Тёмная тема' }), h('small', { text: 'Монохромный чёрный интерфейс' })), h('input', { type: 'checkbox', checked: true, disabled: true, 'aria-label': 'Тёмная тема включена' })),
    h('label', { class: 'setting-row' }, h('span', {}, h('strong', { text: 'Интерактивная сетка' }), h('small', { text: 'Постоянная тонкая сетка на фоне сайта' })), h('input', { type: 'checkbox', id: 'gridSetting', checked: localStorage.getItem('cheatlab.grid') !== 'off' })),
    h('label', { class: 'setting-row' }, h('span', {}, h('strong', { text: 'Реакция на курсор' }), h('small', { text: 'Подсветка квадратов вокруг указателя' })), h('input', { type: 'checkbox', id: 'cursorSetting', checked: localStorage.getItem('cheatlab.cursor') !== 'off' })),
    h('div', { class: 'setting-range' }, h('label', { for: 'gridSizeSetting' }, h('strong', { text: 'Размер ячеек' }), h('small', { text: 'От мелкой сетки до крупных квадратов' })), h('input', { type: 'range', id: 'gridSizeSetting', min: '16', max: '64', step: '4', value: localStorage.getItem('cheatlab.gridSize') || '32' }), h('output', { id: 'gridSizeValue', text: (localStorage.getItem('cheatlab.gridSize') || '32') + ' px' })),
    h('div', { class: 'setting-range' }, h('label', { for: 'gridOpacitySetting' }, h('strong', { text: 'Контраст сетки' }), h('small', { text: 'Яркость линий и подсветки' })), h('input', { type: 'range', id: 'gridOpacitySetting', min: '3', max: '24', step: '1', value: localStorage.getItem('cheatlab.gridOpacity') || '8' }), h('output', { id: 'gridOpacityValue', text: (localStorage.getItem('cheatlab.gridOpacity') || '8') + '%' })),
    h('label', { class: 'setting-row' }, h('span', {}, h('strong', { text: 'Покадровая анимация' }), h('small', { text: 'Ступенчатые появления и переходы элементов' })), h('input', { type: 'checkbox', id: 'motionSetting', checked: localStorage.getItem('cheatlab.motion') !== 'off' })),
    h('label', { class: 'setting-row' }, h('span', {}, h('strong', { text: 'Компактные карточки' }), h('small', { text: 'Уменьшенные отступы в списках' })), h('input', { type: 'checkbox', id: 'compactSetting', checked: localStorage.getItem('cheatlab.compact') === 'on' })),
    h('h2', { text: 'Свои материалы и типографика' }),
    h('div', { class: 'appearance-upload' }, h('label', { for: 'customBackgroundFile' }, h('strong', { text: 'Свой фон сайта' }), h('small', { text: 'Загрузить JPG, PNG или WebP. Файл останется только в этом браузере.' })), h('input', { id: 'customBackgroundFile', type: 'file', accept: 'image/png,image/jpeg,image/webp' }), h('button', { type: 'button', class: 'btn btn-ghost', id: 'removeCustomBackground' }, 'Убрать свой фон')),
    h('div', { class: 'appearance-upload' }, h('label', { for: 'customFontFile' }, h('strong', { text: 'Свой шрифт' }), h('small', { text: 'Загрузить WOFF2, WOFF, TTF или OTF' })), h('input', { id: 'customFontFile', type: 'file', accept: '.woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf' }), h('button', { type: 'button', class: 'btn btn-ghost', id: 'removeCustomFont' }, 'Вернуть исходный шрифт')),
    h('div', { class: 'setting-range' }, h('label', { for: 'textSizeSetting' }, h('strong', { text: 'Размер текста' }), h('small', { text: 'Масштаб всего интерфейса' })), h('input', { id: 'textSizeSetting', type: 'range', min: '85', max: '125', step: '1', value: localStorage.getItem('cheatlab.textSize') || '100' }), h('output', { id: 'textSizeValue', text: (localStorage.getItem('cheatlab.textSize') || '100') + '%' })),
    h('div', { class: 'setting-range' }, h('label', { for: 'textWeightSetting' }, h('strong', { text: 'Насыщенность текста' }), h('small', { text: 'От тонкого до жирного начертания' })), h('input', { id: 'textWeightSetting', type: 'range', min: '300', max: '800', step: '100', value: localStorage.getItem('cheatlab.textWeight') || '500' }), h('output', { id: 'textWeightValue', text: localStorage.getItem('cheatlab.textWeight') || '500' })),
    h('div', { class: 'setting-range' }, h('label', { for: 'textSpacingSetting' }, h('strong', { text: 'Межбуквенный интервал' }), h('small', { text: 'Настройка расстояния между буквами' })), h('input', { id: 'textSpacingSetting', type: 'range', min: '-1', max: '3', step: '0.25', value: localStorage.getItem('cheatlab.textSpacing') || '0' }), h('output', { id: 'textSpacingValue', text: (localStorage.getItem('cheatlab.textSpacing') || '0') + ' px' })),
    h('div', { class: 'appearance-upload' }, h('label', { for: 'textColorSetting' }, h('strong', { text: 'Цвет текста' }), h('small', { text: 'Свой цвет шрифта интерфейса' })), h('input', { id: 'textColorSetting', type: 'color', value: localStorage.getItem('cheatlab.textColor') || '#f3f3f3' })),
    h('div', { class: 'setting-range' }, h('label', { for: 'bgDimSetting' }, h('strong', { text: 'Затемнение своего фона' }), h('small', { text: 'Сохраняет читаемость текста поверх изображения' })), h('input', { id: 'bgDimSetting', type: 'range', min: '0', max: '95', step: '5', value: localStorage.getItem('cheatlab.bgDim') || '78' }), h('output', { id: 'bgDimValue', text: (localStorage.getItem('cheatlab.bgDim') || '78') + '%' })),
    h('p', { class: 'hint', text: 'Загруженные фон и шрифт хранятся локально в IndexedDB этого браузера. Они не отправляются на сервер.' })
  );
  const accountPanel = info ? h('section', { class: 'panel account-settings' }, h('h2', { text: 'Безопасность аккаунта' }), emailText, twoFactor, form) : h('p', { class: 'hint', text: 'Войди в аккаунт, чтобы открыть настройки почты и безопасности.' });
  $view.replaceChildren(head, prefs, accountPanel);
  applyVisualStyle(document.documentElement.dataset.visualStyle === 'liquid' ? 'liquid' : 'classic', { persist: false });
  $view.querySelectorAll('[data-visual-style-choice]').forEach((button) => {
    button.addEventListener('click', () => applyVisualStyle(button.dataset.visualStyleChoice));
  });
  [['gridSetting','cheatlab.grid'],['motionSetting','cheatlab.motion'],['cursorSetting','cheatlab.cursor'],['compactSetting','cheatlab.compact']].forEach(([id,key]) => {
    const control = $view.querySelector('#'+id); if (!control) return;
    control.addEventListener('change', () => { localStorage.setItem(key, control.checked ? 'on' : 'off'); window.dispatchEvent(new CustomEvent('cheatlab:settings-change')); document.documentElement.classList.toggle('compact-ui', localStorage.getItem('cheatlab.compact') === 'on'); });
  });
  [['gridSizeSetting','cheatlab.gridSize','gridSizeValue',' px'],['gridOpacitySetting','cheatlab.gridOpacity','gridOpacityValue','%']].forEach(([id,key,out,suffix]) => {
    const control=$view.querySelector('#'+id),value=$view.querySelector('#'+out); if(!control)return;
    control.addEventListener('input',()=>{localStorage.setItem(key,control.value);if(value)value.textContent=control.value+suffix;window.dispatchEvent(new CustomEvent('cheatlab:settings-change'));});
  });
  document.documentElement.classList.toggle('compact-ui',localStorage.getItem('cheatlab.compact')==='on');
  const bindRange=(id,key,out,suffix)=>{const el=$view.querySelector('#'+id),o=$view.querySelector('#'+out);if(!el)return;el.addEventListener('input',()=>{localStorage.setItem(key,el.value);if(o)o.textContent=el.value+suffix;applyCustomAppearance();});};
  bindRange('textSizeSetting','cheatlab.textSize','textSizeValue','%');
  bindRange('textWeightSetting','cheatlab.textWeight','textWeightValue','');
  bindRange('textSpacingSetting','cheatlab.textSpacing','textSpacingValue',' px');
  bindRange('bgDimSetting','cheatlab.bgDim','bgDimValue','%');
  const colorInput=$view.querySelector('#textColorSetting');
  if(colorInput)colorInput.addEventListener('input',()=>{localStorage.setItem('cheatlab.textColor',colorInput.value);applyCustomAppearance();});
  const bgInput=$view.querySelector('#customBackgroundFile');
  if(bgInput)bgInput.addEventListener('change',async()=>{const file=bgInput.files?.[0];if(!file)return;if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>8*1024*1024){toast('Выбери PNG, JPG или WebP до 8 МБ');bgInput.value='';return;}const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});await saveAppearanceAsset('background',{data,type:file.type,name:file.name});await applyCustomAppearance();toast('Свой фон применён');});
  const fontInput=$view.querySelector('#customFontFile');
  if(fontInput)fontInput.addEventListener('change',async()=>{const file=fontInput.files?.[0];if(!file)return;if(!/\.(woff2?|ttf|otf)$/i.test(file.name)||file.size>5*1024*1024){toast('Шрифт должен быть WOFF, WOFF2, TTF или OTF до 5 МБ');fontInput.value='';return;}await saveAppearanceAsset('font',{data:await file.arrayBuffer(),type:file.type||'font/woff2',name:file.name});await applyCustomAppearance();toast('Свой шрифт применён');});
  $view.querySelector('#removeCustomBackground')?.addEventListener('click',async()=>{await removeAppearanceAsset('background');await applyCustomAppearance();toast('Свой фон удалён');});
  $view.querySelector('#removeCustomFont')?.addEventListener('click',async()=>{await removeAppearanceAsset('font');await applyCustomAppearance();toast('Исходный шрифт восстановлен');});
  applyCustomAppearance().catch(()=>toast('Не удалось загрузить сохранённое оформление'));
}

function uploadFile(itemId, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API}/api/items/${itemId}/files`);
    xhr.setRequestHeader('x-cheatlab-client', CLIENT);
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    });
    xhr.addEventListener('load', () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* keep empty */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(Object.assign(new Error(data.error || `HTTP ${xhr.status}`), { reasons: data.reasons }));
    });
    xhr.addEventListener('error', () => reject(new Error('сеть недоступна')));
    xhr.addEventListener('abort', () => reject(new Error('загрузка отменена')));
    xhr.send(file);
  });
}

// ---------------------------------------------------------------- base path

/**
 * On GitHub Pages the site is served from a subpath, e.g.
 * https://user.github.io/cheatlab/, so "/" is not the app root. index.html
 * carries a <base href> for that prefix, which makes every relative asset
 * resolve from the right place no matter how deep the current URL is. App
 * routes are pushed with history.pushState as absolute paths, so they need the
 * same prefix applied by hand.
 *
 * Everything below keeps treating routes as root-relative ("/scripts") and only
 * translates at the two edges: navigating in, and reading the current route.
 */
const BASE = new URL('.', document.baseURI).pathname.replace(/\/+$/, '');

/**
 * The API's own paths. They are never app routes, so they must not pick up the
 * base prefix when the API is mounted on the same origin at the domain root.
 */
const API_PREFIXES = ['/api', '/f', '/m', '/r'];

function isApiPath(pathname) {
  return API_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

/** Root-relative route ("/scripts") -> absolute, base-prefixed path. */
function appPath(href) {
  if (!BASE || !href || !href.startsWith('/') || href.startsWith('//')) return href;
  if (isApiPath(href)) return href;
  if (href === BASE || href.startsWith(BASE + '/')) return href;
  return BASE + href;
}

/** Absolute, already-resolved pathname -> does it belong to the app? */
function isAppLink(pathname) {
  if (isApiPath(pathname)) return false;
  if (!BASE) return true;
  return pathname === BASE || pathname.startsWith(BASE + '/');
}

function stripBase(pathname) {
  if (!BASE || !pathname.startsWith(BASE)) return pathname;
  return pathname.slice(BASE.length) || '/';
}

// ---------------------------------------------------------------- chrome

function markNav() {
  const path = stripBase(location.pathname).replace(/\/+$/, '') || '/';
  for (const link of document.querySelectorAll('.nav-link')) {
    // Resolve the literal href against the document base. Do not depend on
    // link.href being populated by a browser/polyfill before the first render.
    const rawHref = link.getAttribute('href');
    if (!rawHref) continue;
    let href;
    try { href = stripBase(new URL(rawHref, document.baseURI).pathname); }
    catch { continue; }
    const on = href === '/' ? path === '/' : path.startsWith(href);
    if (on) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

// Keep search and publishing controls in the main header on every screen size.
// Moving the header to document.body on phones caused it to appear near the footer.
const mobileSearchBar = document.querySelector('.topbar');
if (mobileSearchBar) mobileSearchBar.classList.remove('mobile-fixed-search');
const searchInput = document.getElementById('searchInput');
document.getElementById('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = searchInput.value.trim();
  navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/');
});
searchInput.addEventListener('input', () => {
  if (searchInput.value === '' && stripBase(location.pathname) === '/search') navigate('/');
});

document.addEventListener('click', (event) => {
  // Resolve the actual anchor from the composed click target. Using a.href
  // also handles links relative to the GitHub Pages base path.
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const anchor = target?.closest('a[href]');
  if (!anchor || event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (anchor.hasAttribute('download')) return;
  if (anchor.target && anchor.target.toLowerCase() !== '_self') return;

  let destination;
  try { destination = new URL(anchor.href, document.baseURI); } catch { return; }
  if (destination.origin !== location.origin || !isAppLink(destination.pathname)) return;
  // Standalone HTML pages (for example /ail.html) must load as real documents,
  // not be swallowed by the single-page app router as an unknown app route.
  if (/\.html?$/i.test(destination.pathname)) return;

  event.preventDefault();
  navigate(destination.pathname + destination.search + destination.hash);
});

function navigate(href) {
  const target = appPath(String(href || '/'));
  if (chatCall && !String(href || '').startsWith('/chat')) chatCallEnd(true);
  try {
    history.pushState({}, '', target);
  } catch {
    location.assign(target);
    return;
  }
  void route();
}

window.addEventListener('popstate', route);

async function copy(text, label = 'Скопировано') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    const ta = h('textarea', { class: 'input', style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); toast(label); } catch { toast('не удалось скопировать', true); }
    ta.remove();
  }
}

// ---------------------------------------------------------------- shared bits

/* ---------------------------------------------------------------- social bits */

/** Small "N" counter with an icon, hidden at zero to keep rows quiet. */
function counter(iconName, value, cls = '') {
  if (!value) return null;
  return h('span', { class: cls }, icon(iconName, 'i i-sm'), String(value));
}

/**
 * Profile avatar: the author's own image when they set one, otherwise their
 * first letter. `onerror` falls back to the letter because a hotlinked logo can
 * 404 or block the request at any time and an empty circle would look broken.
 */
function avatarFor(user, size) {
  const letter = h('span', { class: 'avatar-letter', text: (user.nick || '?').slice(0, 1).toUpperCase() });
  const box = h('span', {
    class: 'avatar',
    style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px`,
  }, letter);
  // An uploaded avatar is served by our own API rather than hotlinked from
  // somewhere else, so it cannot be blocked or go away: the account's own bytes,
  // on the same host as the profile. It wins over the `logo` URL field, which
  // stays available for people pointing at an image they already host.
  const src = user.avatar ? API + user.avatar : user.logo;
  if (!src) return box;
  // The letter stays underneath and simply gets covered, so a failed load needs
  // no DOM change at all: a hotlinked logo can 404 or be blocked at any time.
  box.prepend(h('img', {
    class: 'avatar-img', src, alt: '', loading: 'lazy', decoding: 'async',
  }));
  return box;
}

/**
 * Like toggle.
 *
 * Requires an account on the server, so anonymous visitors get a link to the
 * auth page instead of a button that would only 401. State is written locally
 * from the response rather than refetching the item: the server returns the
 * authoritative count, and a round trip per tap is not worth it.
 */
function likeButton(item, state) {
  let liked = Boolean(state?.liked);
  let count = Number(item.likes) || 0;

  const label = h('span', { class: 'like-count' });
  const render = () => {
    btn.classList.toggle('is-on', liked);
    btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
    label.textContent = String(count);
  };

  const btn = h('button', {
    class: 'btn btn-sm btn-like',
    type: 'button',
    onclick: async () => {
      if (!signedIn()) { navigate('/auth'); return; }
      btn.disabled = true;
      try {
        const res = await api(`/api/items/${item.id}/like`, { method: liked ? 'DELETE' : 'POST' });
        liked = Boolean(res.liked);
        count = Number(res.likes) || 0;
        render();
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    },
  }, icon('heart', 'i i-sm'), label);

  render();
  return btn;
}

/** Marks a row whose contents are behind a key. */
const lockChip = (item) => (item.locked
  ? h('span', { class: 'chip chip-lock', title: item.keyHint ? `Ключ: ${item.keyHint}` : 'Под ключом' },
      icon('lock', 'i i-sm'), item.keyHint || 'под ключом')
  : null);

function typeRow(item) {
  const meta = h('div', { class: 'row-meta' },
    h('span', {}, icon('user', 'i i-sm'), item.author),
    counter('eye', item.hits),
    counter('heart', item.likes),
    item.language !== 'text' ? h('span', { text: LANG_LABEL[item.language] || item.language }) : null,
    item.files.length
      ? h('span', {}, icon('download', 'i i-sm'), `${item.files.length} / ${bytes(item.fileSize)}`)
      : null,
    h('span', { text: ago(item.createdAt) }),
  );

  const tags = item.tags.length
    ? h('div', { class: 'tags', style: 'margin-top:8px' },
        item.tags.map((t) => h('a', { class: 'tag', href: `/search?tag=${encodeURIComponent(t)}`, text: `#${t}` })))
    : null;

  // A locked item the reader cannot open gets no thumbnail and no file line: the
  // image route answers 403 without the key, and the list itself is withheld by
  // the server, so there is nothing to point at.
  const key = item.locked ? accessFor(item.id) : null;
  const visible = !item.locked || item.unlocked !== false;
  const thumb = visible
    ? item.files.find((f) => isImageFile(f) && f.size)
    : null;

  return h('a', { class: 'row', href: `/i/${item.id}` },
    thumb
      ? h('span', { class: 'row-thumb' }, h('img', { src: mediaUrl(thumb.id, key), alt: '', loading: 'lazy', decoding: 'async' }))
      : h('span', { class: 'row-mark' }, icon(TYPE_ICON[item.type] || 'clip', 'i i-sm')),
    h('span', {},
      h('span', { class: 'row-title', text: item.title }),
      meta,
      tags,
      item.game ? h('span', { class: 'row-game' }, gameChip(item.game)) : null,
    ),
    h('span', { class: 'row-right' },
      lockChip(item),
      item.visibility === 'unlisted' ? icon('link', 'i i-sm') : null,
      h('span', { text: when(item.createdAt) }),
    ),
  );
}

/**
 * The game chip: a cover, the game's name, its studio, and a link to the rest of
 * what has been written about it.
 *
 * It is not an <a> around the cover for one reason - an image inside a link with
 * text beside it is announced twice by a screen reader, and the whole chip is
 * already clickable. The name alone is the link.
 *
 * The cover is only drawn when the server accepted it. A cover that failed the
 * worker's https-and-image-extension check comes back as an empty string, and
 * rendering that as `<img src="">` would re-request the page itself as an image,
 * so the fallback letter tile is not cosmetic.
 */
const gameChip = (game) => h('span', { class: 'chip chip-game' },
  game.cover
    ? h('img', { class: 'chip-cover', src: game.cover, alt: '', loading: 'lazy', decoding: 'async' })
    : h('span', { class: 'chip-cover chip-cover-empty' }, icon('game', 'i i-sm')),
  h('span', { class: 'chip-text' },
    h('a', { class: 'chip-game-name', href: gamePageHref(game), text: game.name || 'игра' }),
    game.author ? h('span', { class: 'chip-game-author', text: game.author }) : null,
  ),
);

/**
 * Where a chip points.
 *
 * The id goes in the path and nothing else does: the name and the cover are
 * re-read from the post on the destination, so a link cannot be edited into a
 * chip that claims to be a different game. A chip with no usable id - which is
 * the one case the server can hand back, if a cover or name was rejected - links
 * nowhere and says so, rather than to a page that would silently list everything.
 */
function gamePageHref(game) {
  return /^\d{1,20}$/.test(game.id || '') ? `/games/${game.id}` : null;
}

function emptyState(title, text, actionHref, actionLabel) {
  return h('div', { class: 'empty' },
    h('h2', { text: title }),
    h('p', { text }),
    actionHref ? h('a', { class: 'btn btn-primary', href: actionHref }, icon('plus'), actionLabel) : null,
  );
}

function sortTabs(current, base) {
  const sep = base.includes('?') ? '&' : '?';
  const mk = (key, label, iconName) => h('a', {
    class: 'btn btn-sm' + (current === key ? '' : ' btn-ghost'),
    href: `${base}${sep}sort=${key}`,
  }, icon(iconName, 'i i-sm'), label);
  return h('div', { class: 'actions' }, mk('new', 'Новые', 'plus'), mk('hot', 'Популярные', 'sort'));
}

// A game's own page, reachable from the chip on any post about it. The id is
// numeric and bounded, which keeps it out of the shape of anything else the
// router matches.
const GAME_PAGE = /^\/games\/(\d{1,20})$/;

// ---------------------------------------------------------------- views

const FEED_TYPE = {
  '/scripts': 'script',
  '/apps': 'app',
  '/pastes': 'paste',
  '/images': 'image',
  '/videos': 'video',
  '/files': 'file',
};

const FEED_TITLE = {
  script: 'Скрипты', app: 'Приложения', paste: 'Пасты',
  image: 'Изображения', video: 'Видео', file: 'Файлы',
};

const FEED_BLURB = {
  script: 'Luau, Lua, Python и всё, что запускают через эксплойты и локальные редакторы.',
  app: 'Файлы и сборки: apk, dll, so, архивы. Каждый файл хранится с SHA-256.',
  paste: 'Короткие тексты, конфиги, команды. Ссылка ведёт на чистый текст без интерфейса.',
  image: 'Картинки и скриншоты с превью прямо в ленте.',
  video: 'Клипы с перемоткой: видео отдаётся диапазонами, поэтому не нужно ждать загрузку целиком.',
  file: 'Любые другие файлы: архивы, документы, сборки. Скачивание идёт напрямую из хранилища.',
};

const FEED_PATH = {
  script: '/scripts',
  app: '/apps',
  paste: '/pastes',
  image: '/images',
  video: '/videos',
  file: '/files',
};

let newYearClockInterval = null;

function newYearWidget() {
  const widget = h('section', { class: 'new-year-widget', 'aria-label': 'Обратный отсчёт до Нового года' },
    h('div', { class: 'new-year-widget-top' },
      h('span', { class: 'new-year-eyebrow', text: 'CHEATLAB · ПРАЗДНИЧНЫЙ ОТСЧЁТ' }),
      h('span', { class: 'new-year-sparkle', 'aria-hidden': 'true', text: '✦ ✧ ✦' }),
    ),
    h('h2', { class: 'new-year-title', id: 'newYearTitle', text: 'До Нового года осталось' }),
    h('div', { class: 'new-year-digits', id: 'newYearDigits', role: 'timer', 'aria-live': 'off' },
      ...[['days','дней'],['hours','часов'],['minutes','минут'],['seconds','секунд']].map(([key,label]) =>
        h('div', { class: 'new-year-unit' },
          h('strong', { id: 'newYear-' + key, text: key === 'days' ? '00' : '00' }),
          h('span', { text: label }),
        ),
      ),
    ),
    h('p', { class: 'new-year-caption', id: 'newYearCaption', text: 'Время до полуночи по местному времени' }),
  );
  const update = () => {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
    const nextDay = new Date(now.getFullYear(), 0, 2, 0, 0, 0);
    const celebrating = now >= yearStart && now < nextDay;
    document.documentElement.dataset.newYearCelebration = celebrating ? 'true' : 'false';
    const title = widget.querySelector('#newYearTitle');
    const digits = widget.querySelector('#newYearDigits');
    const caption = widget.querySelector('#newYearCaption');
    if (celebrating) {
      title.textContent = 'С Новым годом!';
      digits.hidden = true;
      caption.textContent = 'Пусть новый год принесёт много радости, удачи и крутых открытий! 🎉';
      widget.classList.add('is-celebrating');
      return;
    }
    widget.classList.remove('is-celebrating');
    digits.hidden = false;
    title.textContent = 'До Нового года осталось';
    caption.textContent = 'До 1 января ' + (now.getFullYear() + 1) + ' · по местному времени';
    const target = new Date(now.getFullYear() + 1, 0, 1, 0, 0, 0);
    let left = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
    const values = {
      days: Math.floor(left / 86400),
      hours: Math.floor((left % 86400) / 3600),
      minutes: Math.floor((left % 3600) / 60),
      seconds: left % 60,
    };
    Object.entries(values).forEach(([key,value]) => {
      const node = widget.querySelector('#newYear-' + key);
      if (node) node.textContent = key === 'days' ? String(value) : String(value).padStart(2, '0');
    });
  };
  update();
  newYearClockInterval = window.setInterval(update, 1000);
  return widget;
}

async function viewFeed(path, url) {
  const type = FEED_TYPE[path] || '';
  const q = url.searchParams.get('q') || '';
  const tag = url.searchParams.get('tag') || '';
  // A game's page arrives here as `/search?game=<id>`, so the filter is read in
  // one place with the others rather than being rebuilt by the caller. Reading it
  // from the url is also what keeps a hand-typed `/search?game=…` link working
  // even though nothing in the site links to that form.
  const game = url.searchParams.get('game') || '';
  const sort = url.searchParams.get('sort') === 'hot' ? 'hot' : 'new';
  const filtered = q || tag || game;
  const title = FEED_TITLE[type] || 'Публикации';
  const blurb = FEED_BLURB[type] || 'Всё, что опубликовали пользователи.';

  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', { text: q ? `Поиск: ${q}` : tag ? `#${tag}` : title }),
        h('p', { class: 'page-sub', text: q || tag ? 'Совпадения по названию, тегу и содержимому.' : blurb }),
      ),
      h('div', { class: 'spacer' }),
      sortTabs(sort, filtered
        ? (tag ? `/search?tag=${encodeURIComponent(tag)}` : q ? `/search?q=${encodeURIComponent(q)}` : `/games/${game}`)
        : (type ? FEED_PATH[type] : '/')),
    ),
  );

  if (path === '/' && !q && !tag && !game) $view.append(newYearWidget());

  const params = new URLSearchParams();
  if (type) params.set('type', type);
  if (q) params.set('q', q);
  if (tag) params.set('tag', tag);
  if (game) params.set('game', game);
  params.set('sort', sort);
  params.set('limit', '40');

  const { items, total } = await api(`/api/items?${params}`);
  if (q.trim().length >= 2 && path === '/search') {
    try {
      const found = await api(`/api/users?q=${encodeURIComponent(q.trim().replace(/^@/, ''))}`);
      const people = (found.users || []).filter(u => u.id !== account?.id);
      const peopleSection = h('section', { class: 'global-search-people' },
        h('h2', { text: 'Люди' }),
        people.length ? h('div', { class: 'global-search-people-list' }, ...people.map(u => h('a', { class: 'global-search-person', href: `/u/${u.id}` },
          h('span', { class: 'global-search-avatar', text: String(u.nick || u.id).slice(0,1).toUpperCase() }),
          h('span', {}, h('strong', { text: `@${u.nick || u.id}` }), h('small', { text: u.bio || 'Профиль пользователя' })),
          h('span', { class: 'spacer' }), icon('arrow-up-right','i i-sm'),
        ))) : h('p', { class: 'hint', text: 'Люди не найдены.' }),
      );
      $view.append(peopleSection);
    } catch (err) { console.warn('[search] user search failed', err); }
  }
  const list = h('div', { class: 'list' });
  if (!items.length) {
    if (q.trim().length >= 2 && path === '/search') { $view.append(h('p', { class: 'hint', text: 'Публикации не найдены.' })); return; }
    $view.append(emptyState(
      filtered ? 'Ничего не нашлось' : 'Пока пусто',
        filtered ? 'Попробуй другой запрос или сними фильтр.' : 'Опубликуй первым — регистрация не обязательна.',
      '/new', 'Опубликовать',
    ));
    return;
  }
  // A game's page is headed by the game, taken from a post about it rather than
  // from the url, so a shared link cannot rename the game it points at. The id is
  // matched strictly on purpose: if the server ever stopped filtering, the
  // heading would go missing rather than name the wrong game.
  if (game) {
    const named = items.find((it) => it.game?.id === game)?.game;
    if (named) $view.firstChild?.firstChild?.replaceChildren(gameHeading(named));
  }
  for (const item of items) list.append(typeRow(item));
  $view.append(list, h('p', { class: 'hint', style: 'margin-top:16px', text: `${total} всего` }));
}

/** The `<h1>` of a game's page: its chip, at heading size. */
function gameHeading(game) {
  return h('span', { class: 'page-title-row' }, gameChip(game));
}

/**
 * A game's page: the chip, and every post written about it.
 *
 * It reuses the feed and points the API at `?game=`, so there is one list to keep
 * working rather than a second implementation to keep in step. The chip is
 * resolved through the same lookup the publish form uses, which is what makes
 * this work for a game that nobody has posted about yet - the page still has a
 * name and a cover instead of a bare id.
 */
async function viewGame(id) {
  $view.replaceChildren(h('p', { class: 'hint', text: 'Загрузка...' }));
  let game = null;
  try {
    const found = await api(`/api/games/roblox/${id}`);
    game = { id: found.gameId, name: found.gameName, author: found.gameAuthor, cover: found.gameCover };
  } catch {
    // A game Roblox will not name is still worth a page: the posts exist and are
    // filterable by id alone, so the list below is not conditional on the lookup.
  }
  const url = new URL(location.href);
  url.search = `?game=${encodeURIComponent(id)}`;
  url.pathname = '/search';
  await viewFeed('/search', url);
  // The lookup wins over whatever the feed derived, because it is the only source
  // that can name a game with no posts yet. It runs last, so on the common path -
  // a game with posts - the two agree and this changes nothing.
  if (game) $view.firstChild?.firstChild?.replaceChildren(gameHeading(game));
}

/**
 * The image carousel.
 *
 * One slide at a time, with arrows, dots and a counter. It is built here rather
 * than with a scroll-snap container because the two behave differently in a way
 * that matters for screenshots: a snapped scroll shows a sliver of the next
 * picture, which invites the reader to keep swiping and lose their place, while
 * a carousel shows exactly one image and says how many there are.
 *
 * Three ways to move, because the device is unknown and a gesture-only control
 * is unusable with a keyboard:
 *   - the arrows and dots, which are real buttons and work everywhere;
 *   - left/right arrow keys while the carousel has focus;
 *   - a horizontal swipe, which is what a phone reader will try first.
 *
 * Pictures are fetched as the reader reaches them: the current one and the two on
 * either side, three in total however many the post has. A post with twenty
 * screenshots costs three downloads until the reader asks for the rest, and an
 * arrow press still lands on a picture that is already there rather than on a
 * spinner.
 */
function imageCarousel(files, key) {
  // The images are kept in a list of their own rather than dug back out of the
  // slides with firstChild. A slide is a <figure> with an image and a caption in
  // it, and any edit to that structure - a wrapper, a text node, a comment -
  // would then silently point the lazy loader at the wrong element, which shows
  // up as a picture that never loads rather than as an error.
  const imgs = files.map((f) => h('img', { class: 'media-img', alt: f.name, loading: 'lazy', decoding: 'async' }));
  const slides = files.map((f, i) => h('figure', { class: 'media-item' },
    imgs[i],
    h('figcaption', {},
      // The name opens the picture itself, which is what a reader who just saw
      // the file name click on. It carries the key only for a locked post, so
      // the shared link never spreads someone else's key any further than the
      // download button next to it already does.
      h('a', { class: 'media-name', href: mediaUrl(f.id, key), target: '_blank', rel: 'noopener', text: f.name }),
      h('span', { class: 'spacer' }),
      h('a', { class: 'btn btn-sm btn-ghost', href: fileUrl(f.id, key) }, icon('download', 'i i-sm'), 'Скачать'),
    ),
  ));
  let index = 0;
  let loaded = new Set();

  const counter = h('span', { class: 'carousel-count' });
  const dots = h('div', { class: 'carousel-dots' });
  const stage = h('div', { class: 'carousel-stage' }, slides);

  const load = (i) => {
    if (loaded.has(i)) return;
    loaded.add(i);
    imgs[i].src = mediaUrl(files[i].id, key);
  };

  const show = (next) => {
    index = (next + files.length) % files.length;
    // Load the neighbours so an arrow press lands on a picture that is already
    // there instead of a spinner.
    load(index);
    load((index + 1) % files.length);
    load((index - 1 + files.length) % files.length);
    stage.style.setProperty('--carousel-index', String(index));
    for (const [i, dot] of [...dots.children].entries()) {
      dot.setAttribute('aria-current', i === index ? 'true' : 'false');
    }
    counter.textContent = `${index + 1} / ${files.length}`;
    prev.disabled = prev.hidden = files.length < 2;
    next.disabled = next.hidden = files.length < 2;
  };

  const prev = h('button', {
    class: 'carousel-nav carousel-prev', type: 'button', 'aria-label': 'Предыдущее фото',
    onclick: () => show(index - 1),
  }, icon('back', 'i i-sm'));
  const next = h('button', {
    class: 'carousel-nav carousel-next', type: 'button', 'aria-label': 'Следующее фото',
    onclick: () => show(index + 1),
  }, icon('next', 'i i-sm'));

  files.forEach((f, i) => {
    const dot = h('button', {
      class: 'carousel-dot', type: 'button', 'aria-label': `Фото ${i + 1}`,
      onclick: () => show(i),
    });
    dots.append(dot);
  });

  // Keyboard: only while the carousel itself holds focus, so the arrows on the
  // feed and in the comment box keep working while the reader is typing.
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(index - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(index + 1); }
  };

  // Swipe. A pointer that moves mostly sideways and much further than it moves
  // vertically is a swipe; anything else is a scroll or a tap and is left alone,
  // which is what keeps a long picture from being flip-flopped by a reader just
  // trying to scroll past it.
  let start = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    start = { x: e.clientX, y: e.clientY };
  });
  stage.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) show(index + (dx < 0 ? 1 : -1));
  });
  stage.addEventListener('pointercancel', () => { start = null; });

  const root = h('div', {
    class: 'carousel', tabindex: '0', role: 'group', 'aria-roledescription': 'карусель',
    onkeydown: onKey,
  },
    h('div', { class: 'carousel-head' }, h('span', { class: 'pill pill-mute' }, icon('image', 'i i-sm'), 'Фото'), h('span', { class: 'spacer' }), counter),
    h('div', { class: 'carousel-box' }, stage, prev, next),
    files.length > 2 ? dots : null,
  );
  show(0);
  return root;
}

async function viewItem(id) {
  const stored = accessFor(id);
  const { item, liked, isFollowing } = await api(`/api/items/${id}`, { key: stored || undefined });
  const secret = keyFor(id);
  // The key travels in the header for XHR-shaped calls and in the query string
  // for <img>/<video>/"open in new tab", which cannot set headers. A wrong key
  // stored from an earlier typo must not be retried silently on every render,
  // so a 403 here drops it and the reader gets the lock screen again.
  const key = item.unlocked ? stored : null;
  // `locked` describes the publication; `unlocked` describes this particular
  // request. Only the combination means the contents are still being withheld,
  // and it is what decides between the lock screen and the real thing - testing
  // `item.locked` alone would keep showing the form to a reader who already
  // typed the right key.
  const gated = item.locked && item.unlocked === false;

  /**
   * Media previews. Rendered below the code so a script is read before the
   * screenshots that illustrate it - a reader who opened a listing wants the
   * script, and the pictures are the second question, not the first.
   *
   * Pictures become a carousel once there is more than one: a cheat post with
   * six screenshots otherwise becomes a scroll the length of a phone screen, and
   * the last one - usually the one with the answer - is the picture nobody sees.
   * Video and audio are left as their own blocks, because a carousel that
   * swaps a playing clip out from under it is worse than a long page.
   *
   * A locked item never reaches this branch - the server sends no file list at
   * all until a key matches - so nothing here has to guess whether a media URL
   * is going to answer 403.
   */
  const mediaFiles = item.files.filter((f) => isImageFile(f) || isVideoFile(f) || isAudioFile(f));
  const caption = (f, src) => h('figcaption', {},
    h('a', { href: src, target: '_blank', rel: 'noopener', text: f.name }),
    h('span', { class: 'spacer' }),
    h('a', { class: 'btn btn-sm btn-ghost', href: fileUrl(f.id, key) }, icon('download', 'i i-sm'), 'Скачать'),
  );
  const pictures = mediaFiles.filter(isImageFile);
  const clips = mediaFiles.filter((f) => !isImageFile(f));
  // One picture needs no carousel - it is already a single slide, and the
  // arrows and dots would be decoration around something the reader can see.
  const single = pictures.length === 1 ? pictures : [];
  const gallery = pictures.length > 1 ? imageCarousel(pictures, key) : null;
  const media = mediaFiles.length
    ? h('div', { class: 'media' },
        gallery,
        ...single.map((f) => {
          const src = mediaUrl(f.id, key);
          return h('figure', { class: 'media-item' },
            h('img', { class: 'media-img', src, alt: f.name, loading: 'lazy', decoding: 'async' }),
            caption(f, src),
          );
        }),
        ...clips.map((f) => {
          const src = mediaUrl(f.id, key);
          return isVideoFile(f)
            ? h('figure', { class: 'media-item' },
                h('video', { class: 'media-video', src, controls: true, preload: 'metadata', playsinline: true }),
                caption(f, src),
              )
            : h('figure', { class: 'media-item' },
                h('audio', { class: 'media-audio', src, controls: true, preload: 'metadata' }),
                caption(f, src),
              );
        }),
      )
    : null;

  const files = item.files.length
    ? h('table', { class: 'files' },
        h('thead', {}, h('tr', {},
          h('th', { text: 'Файл' }),
          h('th', { text: 'SHA-256' }),
          h('th', { class: 'num', text: 'Размер' }),
          h('th', { class: 'act', text: '' }),
        )),
        h('tbody', {}, item.files.map((f) => h('tr', {},
          h('td', { class: 'name', text: f.name }),
          h('td', { class: 'name', style: 'color:var(--mute)', text: f.sha256 || '' }),
          h('td', { class: 'num', text: bytes(f.size) }),
          h('td', { class: 'act' },
            h('a', { class: 'btn btn-sm', href: fileUrl(f.id, key) }, icon('download', 'i i-sm'), 'Скачать'),
            ' ',
            h('a', { class: 'btn btn-sm btn-ghost', href: rawFileUrl(f.id, key), target: '_blank', rel: 'noopener' }, icon('eye', 'i i-sm'), 'Открыть'),
          ),
        ))),
      )
    : null;

  const body = item.body
    ? h('div', { style: 'margin-top:26px' },
        h('div', { class: 'code-bar' },
          h('span', {}, icon('term', 'i i-sm'), LANG_LABEL[item.language] || item.language),
          h('span', { class: 'spacer' }),
          h('span', { text: `${item.body.split('\n').length} строк` }),
          h('button', { class: 'btn btn-sm btn-ghost', onclick: () => copy(item.body, 'Код скопирован') }, icon('copy', 'i i-sm'), 'Копировать'),
          h('a', { class: 'btn btn-sm btn-ghost', href: textUrl(item.id, key), target: '_blank', rel: 'noopener' }, icon('link', 'i i-sm'), 'Сырой'),
        ),
        h('pre', { class: 'code' }, h('code', { text: item.body })),
      )
    : null;

  /**
   * Lock screen.
   *
   * The title, tags and counters are already public, so the reader knows what
   * they are about to open before typing anything. The key is checked against
   * the dedicated unlock route first: a wrong guess then costs one keyed hash
   * instead of a full page load, and the stored copy is only written on a
   * confirmed match.
   */
  const lockScreen = () => {
    const input = h('input', {
      class: 'input', type: 'password', name: 'key', maxlength: config.limits?.accessKeyMax || 64,
      placeholder: 'ключ доступа', autocomplete: 'off', spellcheck: false,
    });
    const notice = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('key', 'i i-sm'), 'Открыть');

    const form = h('form', {
      class: 'panel lock-panel',
      onsubmit: async (e) => {
        e.preventDefault();
        const value = input.value.trim();
        if (!value) { notice.textContent = 'Введи ключ.'; return; }
        submit.disabled = true;
        notice.textContent = '';
        try {
          await api(`/api/items/${item.id}/unlock`, { method: 'POST', body: { key: value } });
          rememberAccess(item.id, value);
          toast('Публикация открыта');
          route();
        } catch (err) {
          notice.textContent = err.status === 429 ? err.message : 'Неверный ключ.';
          submit.disabled = false;
          input.select();
        }
      },
    },
      h('div', { class: 'lock-head' },
        icon('lock'),
        h('div', {},
          h('h2', { text: 'Публикация под ключом' }),
          h('p', { class: 'hint', text: item.keyHint
            ? `Подсказка от автора: ${item.keyHint}`
            : 'Автор не оставил подсказку. Ключ выдаётся вместе со ссылкой.' }),
        ),
      ),
      h('div', { class: 'field-row', style: 'margin-top:16px' }, input, submit),
      notice,
    );

    return h('div', { class: 'lock-screen' },
      h('div', { class: 'lock-fade', 'aria-hidden': 'true' }),
      form,
    );
  };

  const owner = item.owner;
  const mine = Boolean(account && owner && account.id === owner.id);
  const followBtn = h('button', {
    class: 'btn btn-sm', type: 'button', disabled: mine,
    onclick: async () => {
      followBtn.disabled = true;
      try {
        const res = await api(`/api/users/${owner.id}/follow`, { method: isFollowing ? 'DELETE' : 'POST' });
        followBtn.textContent = res.following ? 'Отписаться' : 'Подписаться';
        followBtn.classList.toggle('btn-primary', res.following);
      } catch (err) { toast(err.message, true); }
      finally { followBtn.disabled = mine; }
    },
  }, isFollowing ? 'Отписаться' : 'Подписаться');

  // A div, not a link: the follow button is interactive and nesting a button
  // inside an anchor is invalid HTML, so only the name and the avatar are the
  // link target.
  const author = owner
    ? h('div', { class: 'author-row' },
        h('a', { class: 'author-link', href: `/u/${owner.id}` },
          avatarFor(owner, 40),
          h('span', {},
            h('span', { class: 'author-nick' },
              h('span', { text: owner.nick }),
              // The editorial mark sits next to the name, not in the sidebar:
              // the reason someone is popular is who they are, and it should be
              // visible where the post is read.
              owner.popular
                ? h('span', {
                    class: 'popular-badge', title: 'Популярный автор',
                    'aria-label': 'популярный автор',
                  }, icon('star', 'i i-sm'), ' популярный')
                : null,
            ),
            h('span', { class: 'author-sub', text: 'автор публикации' }),
          ),
        ),
        h('span', { class: 'spacer' }),
        signedIn() && !mine ? followBtn : null,
      )
    : h('span', { text: item.authorLabel || item.author });

  const sidebar = h('div', {},
    h('div', { class: 'panel' },
      h('div', { class: 'panel-title', text: 'Сведения' }),
      h('dl', { class: 'kv' },
        h('dt', { text: 'Тип' }), h('dd', { text: TYPE_LABEL[item.type] }),
        item.game ? h('dt', { text: 'Игра' }) : null,
        item.game ? h('dd', {}, gameChip(item.game)) : null,
        item.keySystem ? h('dt', { text: 'Ключевая система' }) : null,
        item.keySystem ? h('dd', { text: item.keySystem }) : null,
        h('dt', { text: 'Автор' }), h('dd', { text: item.authorLabel || item.author }),
        h('dt', { text: 'Создано' }), h('dd', { text: when(item.createdAt) }),
        h('dt', { text: 'Просмотры' }), h('dd', { text: String(item.hits) }),
        h('dt', { text: 'Лайки' }), h('dd', { text: String(item.likes ?? 0) }),
        h('dt', { text: 'Видимость' }), h('dd', { text: item.visibility === 'unlisted' ? 'по ссылке' : 'в ленте' }),
        item.locked ? h('dt', { text: 'Доступ' }) : null,
        item.locked ? h('dd', {}, lockChip(item)) : null,
        h('dt', { text: 'ID' }), h('dd', { text: item.id }),
      ),
    ),
    h('div', { class: 'panel' },
      h('div', { class: 'panel-title', text: 'Действия' }),
      h('div', { class: 'actions' },
        likeButton(item, { liked }),
        h('button', { class: 'btn btn-sm', onclick: () => copy(location.href, 'Ссылка скопирована') }, icon('link', 'i i-sm'), 'Ссылка'),
        item.body ? h('button', { class: 'btn btn-sm', onclick: () => copy(item.body, 'Код скопирован') }, icon('copy', 'i i-sm'), 'Код') : null,
        // Only the author can rotate a key, and only the author can drop one, so
        // this button is behind the same edit secret as "Изменить" and "Удалить".
        secret ? h('button', {
          class: 'btn btn-sm',
          onclick: async () => {
            // The plaintext was only ever shown once, at publish time, so the
            // only options left are replacing it or dropping the lock.
            const answer = prompt('Новый ключ доступа (пусто — снять защиту):');
            if (answer === null) return;
            try {
              await api(`/api/items/${item.id}`, { method: 'PATCH', secret, body: { accessKey: answer } });
              // Store the new key rather than dropping the old one, or the author
              // would lock themselves out of a post they just published. An empty
              // answer removes the lock, so there is nothing left to remember.
              if (answer) rememberAccess(item.id, answer);
              else forgetAccess(item.id);
              toast(answer ? 'Ключ обновлён' : 'Защита снята');
              route();
            } catch (err) { toast(err.message, true); }
          },
        }, icon('key', 'i i-sm'), secret && item.locked ? 'Сменить ключ' : 'Защитить ключом') : null,
        secret ? h('a', { class: 'btn btn-sm', href: `/edit/${item.id}` }, icon('edit', 'i i-sm'), 'Изменить') : null,
        secret ? h('button', {
          class: 'btn btn-sm btn-danger',
          onclick: async () => {
            if (!confirm(`Удалить «${item.title}» и её файлы? Действие необратимо.`)) return;
            try {
              await api(`/api/items/${item.id}`, { method: 'DELETE', secret });
              const keys = loadKeys();
              delete keys[item.id];
              saveKeys(keys);
              forgetAccess(item.id);
              toast('Удалено');
              navigate('/me');
            } catch (err) { toast(err.message, true); }
          },
        }, icon('trash', 'i i-sm'), 'Удалить') : null,
        // Available to the author too: reporting your own post is how you ask
        // for it to be taken down without deleting it, and a moderator acting on
        // a report leaves the trail that makes the queue auditable.
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: () => fileReport('item', item.id, `публикацию «${item.title}»`),
        }, icon('alert', 'i i-sm'), 'Пожаловаться'),
      ),
      secret ? null : h('p', { class: 'hint', style: 'margin-top:12px', text: 'Публикация создана в другом браузере — ключ редактирования здесь недоступен.' }),
    ),
    item.tags.length ? h('div', { class: 'panel' },
      h('div', { class: 'panel-title', text: 'Теги' }),
      h('div', { class: 'tags' }, item.tags.map((t) => h('a', { class: 'tag', href: `/search?tag=${encodeURIComponent(t)}`, text: `#${t}` }))),
    ) : null,
  );

  $view.replaceChildren(
    h('div', { style: 'margin-bottom:18px' },
      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => history.length > 1 ? history.back() : navigate('/') }, icon('back', 'i i-sm'), 'Назад'),
    ),
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'pill pill-mute' }, icon(TYPE_ICON[item.type], 'i i-sm'), TYPE_LABEL[item.type]),
        item.locked ? lockChip(item) : null,
        h('h1', { style: 'margin:8px 0 0', text: item.title }),
        author,
        // The code comes before the attachments. A post is filed under a type
        // because of what it contains, and the body is the thing itself - the
        // screenshots exist to illustrate it. It also means a long code block
        // starts right under the title instead of below a full-screen picture a
        // reader has to scroll past to reach anything.
        gated ? lockScreen() : body,
        gated ? null : media,
        gated ? null : files,
        gated ? null : commentsPanel(item),
      ),
      sidebar,
    ),
  );
}

/**
 * Comments. The API has had them for a while, but nothing rendered them, which
 * left the report dialog's "комментарий" target with no ID to point at.
 *
 * Rendering it here rather than behind a tab keeps the reading position: a
 * comment is part of the post, and a reader who has to go somewhere else to see
 * that anyone replied has already lost the thread.
 */
function commentsPanel(item) {
  const panel = h('section', { class: 'panel' });
  const list = h('div', { class: 'comment-list' });
  const count = h('span', { class: 'pill pill-mute' });

  const load = async () => {
    try {
      const { comments } = await api(`/api/items/${item.id}/comments`);
      count.textContent = String(comments.length);
      list.replaceChildren(...(comments.length
        ? comments.map((c) => h('div', { class: 'comment' },
            h('a', { class: 'comment-head', href: c.userId ? `/u/${c.userId}` : null },
              // avatarFor falls back to the letter tile, so a comment from a
              // deleted account still renders as something rather than a gap.
              avatarFor({ nick: c.nick, avatar: c.avatar }, 28),
              h('span', { class: 'comment-nick', text: c.nick }),
              c.popular
                ? h('span', { class: 'popular-badge popular-badge-sm', title: 'Популярный автор' }, icon('star', 'i i-sm'))
                : null,
              h('span', { class: 'hint', text: ago(c.createdAt) }),
            ),
            h('p', { class: 'comment-body', text: c.body }),
            h('div', { class: 'field-row' },
              // Report, not delete: a reader cannot remove someone else's words,
              // and a complaint is the only lever they have.
              h('button', {
                class: 'btn btn-sm btn-ghost',
                onclick: () => fileReport('comment', c.id, `комментарий к «${item.title}»`),
              }, icon('alert', 'i i-sm'), 'Пожаловаться'),
              c.canDelete ? h('button', {
                class: 'btn btn-sm btn-ghost',
                onclick: async () => {
                  try {
                    await api(`/api/comments/${c.id}`, { method: 'DELETE' });
                    toast('Комментарий удалён');
                    await load();
                  } catch (err) { toast(err.message, true); }
                },
              }, icon('trash', 'i i-sm'), 'Удалить') : null,
            ),
          ))
        : [h('p', { class: 'empty', text: 'Комментариев пока нет.' })]));
    } catch (err) {
      list.replaceChildren(h('p', { class: 'empty', text: err.message }));
    }
  };

  const form = (() => {
    const textArea = h('textarea', { class: 'textarea textarea-short', rows: 3, maxlength: 2000, placeholder: 'По существу публикации.' });
    const sendBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Отправить');
    const notice = h('p', { class: 'form-error', role: 'alert' });
    if (!signedIn()) {
      return h('p', { class: 'hint' },
        'Чтобы комментировать, ',
        h('a', { href: '/auth', text: 'войдите' }),
        '.',
      );
    }
    return h('form', {
      class: 'field',
      onsubmit: async (e) => {
        e.preventDefault();
        const text = textArea.value.trim();
        if (!text) return;
        sendBtn.disabled = true;
        notice.textContent = '';
        try {
          await api(`/api/items/${item.id}/comments`, { method: 'POST', body: { body: text } });
          textArea.value = '';
          toast('Комментарий отправлен');
          await load();
        } catch (err) {
          // A ban surfaces here as well as on the publish page: the account can
          // still read, and the reason belongs where the action was refused.
          notice.textContent = err.message;
        } finally { sendBtn.disabled = false; }
      },
    },
      h('span', { class: 'label' }, 'Ваш комментарий'),
      textArea,
      h('div', { class: 'field-row' },
        sendBtn,
        h('span', { class: 'hint', text: 'Комментарий можно удалить только вам.' }),
      ),
      notice,
    );
  })();

  panel.append(
    // The heading is added here rather than with the panel above, because the
    // count next to it only exists once the comments have loaded.
    h('div', { class: 'field-row' },
      h('div', { class: 'panel-title', style: 'margin:0' }, icon('hash', 'i i-sm'), ' Комментарии'),
      h('span', { class: 'spacer' }),
      count,
    ),
    form,
    list,
  );
  load();
  return panel;
}

function editorForm(initial) {
  // Editing passes the full item, so `initial.files` exists there; a new
  // publication passes just `{ type }` and has no files yet. Normalise once so
  // neither the existing-file list nor the upload cap can hit `.length` on an
  // undefined array.
  const existing = initial.files || [];
  const state = {
    type: initial.type || 'script',
    language: initial.language || (initial.type === 'script' ? 'luau' : 'text'),
    title: initial.title || '',
    tags: (initial.tags || []).join(', '),
    body: initial.body || '',
    visibility: initial.visibility || 'public',
    game: initial.game || null,
    keySystem: initial.keySystem || '',
    // Editing an already-locked item: the existing key is a hash on the server
    // and cannot be read back, so the field starts empty and only what the
    // author types here is sent. An empty box leaves the current key alone
    // unless the "remove lock" checkbox is ticked.
    wasLocked: Boolean(initial.locked),
    removeLock: false,
  };

  const bodyInput = h('textarea', {
    class: 'textarea', id: 'f-body', spellcheck: 'false', autocomplete: 'off',
    placeholder: state.type === 'app' ? 'Описание, инструкция, список функций' : 'Вставь код или текст',
    oninput: (e) => { state.body = e.target.value; },
  });
  bodyInput.value = state.body;

  const titleInput = h('input', { class: 'input', id: 'f-title', maxlength: config.limits.titleMax || 120, value: state.title, oninput: (e) => { state.title = e.target.value; } });
  const tagsInput = h('input', { class: 'input', id: 'f-tags', value: state.tags, placeholder: 'aimbot, executor, roblox', oninput: (e) => { state.tags = e.target.value; } });
  const langSel = h('select', { class: 'select', id: 'f-lang', onchange: (e) => { state.language = e.target.value; } },
    config.languages.map((l) => h('option', { value: l, selected: l === state.language, text: LANG_LABEL[l] || l })));
  const langField = h('label', { class: 'field' }, h('span', { class: 'label', text: 'Язык' }), langSel);
  const unlisted = h('input', { type: 'checkbox', onchange: (e) => { state.visibility = e.target.checked ? 'unlisted' : 'public'; } });
  if (state.visibility === 'unlisted') unlisted.checked = true;

  /**
   * Access-key fields.
   *
   * The key box is blank by design even when the item is already locked: the
   * server only ever stores a hash, so there is nothing to prefill and
   * pretending otherwise would be a lie. Typing a key replaces the current one,
   * and the checkbox is the only way to remove a lock that the author no longer
   * has the key to.
   */
  const keyMax = config.limits?.accessKeyMax || 64;
  const hintMax = config.limits?.keyHintMax || 80;
  const accessKeyInput = h('input', {
    class: 'input', id: 'f-key', type: 'text', maxlength: keyMax, autocomplete: 'off', spellcheck: false,
    placeholder: state.wasLocked ? 'оставь пустым, чтобы не менять' : 'необязательно',
  });
  const keyHintInput = h('input', {
    class: 'input', id: 'f-key-hint', maxlength: hintMax, value: initial.keyHint || '',
    placeholder: 'например: для своих',
  });
  const removeLock = h('input', {
    type: 'checkbox', disabled: !state.wasLocked,
    onchange: (e) => {
      state.removeLock = e.target.checked;
      accessKeyInput.disabled = e.target.checked;
      if (e.target.checked) accessKeyInput.value = '';
    },
  });
  if (state.wasLocked) {
    keyHintInput.disabled = false;
  }
  const keyRow = h('label', { class: 'toggle' }, removeLock, h('span', { text: 'Снять защиту ключом' }));
  const keyHintField = h('label', { class: 'field' },
    h('span', { class: 'label', text: 'Подсказка к ключу' }), keyHintInput,
    h('span', { class: 'hint', text: 'видна всем, кто откроет публикацию, сама публикация — нет' }),
  );

  const keyPanel = h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('key', 'i i-sm'), 'Доступ по ключу'),
    h('div', { style: 'display:flex; flex-direction:column; gap:14px' },
      h('label', { class: 'field' },
        h('span', { class: 'label', text: 'Ключ' }),
        accessKeyInput,
        h('span', { class: 'hint', text: state.wasLocked
          ? 'текущий ключ сохранить нельзя — сервер хранит только хеш. Введи новый, чтобы заменить.'
          : 'показывается один раз при публикации и больше не восстанавливается' }),
      ),
      keyHintField,
      state.wasLocked ? keyRow : null,
    ),
  );

  /**
   * The game and the key system.
   *
   * Both are one free-text box each, and both exist because "which game is this
   * for" and "what has to be running for it to work" are the first two questions
   * a reader asks about any post. Typed in prose they get missed; as fields they
   * get filled in.
   *
   * The game id is resolved to a name, a studio and a cover by the API, so the
   * author types one number instead of transcribing three fields - and cannot
   * accidentally point a chip at a different game than the one they meant by
   * typing the wrong name. Every field stays editable afterwards, because the
   * lookup can be wrong (a private place, a game that has since been renamed) and
   * an author who cannot correct it has no way to publish at all.
   */
  const gameIdInput = h('input', {
    class: 'input', id: 'f-game-id', inputmode: 'numeric', autocomplete: 'off', spellcheck: false,
    placeholder: '1818 или 909090', value: state.game?.id || '',
  });
  const gameNameInput = h('input', { class: 'input', id: 'f-game-name', value: state.game?.name || '', placeholder: 'название' });
  const gameAuthorInput = h('input', { class: 'input', id: 'f-game-author', value: state.game?.author || '', placeholder: 'студия или автор' });
  const gameCoverInput = h('input', {
    class: 'input', id: 'f-game-cover', value: state.game?.cover || '',
    placeholder: 'https://ссылка на обложку', spellcheck: false, autocomplete: 'off',
  });
  const gamePreview = h('div', { class: 'game-preview' });
  const gameStatus = h('p', { class: 'hint' });
  const lookup = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      const id = gameIdInput.value.trim();
      if (!/^\d{1,20}$/.test(id)) { gameStatus.textContent = 'Нужен числовой id игры.'; gameIdInput.focus(); return; }
      lookup.disabled = true;
      gameStatus.textContent = 'Ищу игру…';
      try {
        const found = await api(`/api/games/roblox/${id}`);
        state.game = { id: found.gameId, name: found.gameName, author: found.gameAuthor, cover: found.gameCover };
        gameIdInput.value = found.gameId;
        gameNameInput.value = found.gameName;
        gameAuthorInput.value = found.gameAuthor;
        gameCoverInput.value = found.gameCover;
        drawPreview();
        gameStatus.textContent = found.cached ? 'Найдено (из кэша).' : 'Найдено.';
      } catch (err) {
        gameStatus.textContent = `${err.message}. Заполни поля вручную или оставь игру пустой.`;
        gamePreview.replaceChildren();
        state.game = null;
      } finally {
        lookup.disabled = false;
      }
    },
  }, icon('search', 'i i-sm'), 'Найти');

  function drawPreview() {
    if (!state.game?.name) { gamePreview.replaceChildren(); return; }
    gamePreview.replaceChildren(gameChip(state.game));
  }
  drawPreview();

  // Editing a name or a studio by hand has to be reflected in what gets sent,
  // and clearing the name has to clear the chip - otherwise the author fixes a
  // typo in the visible field and publishes the old text anyway.
  //
  // The four fields are read together rather than patched one at a time, so hand
  // typing can *start* a chip and not only correct one. That case is not
  // hypothetical: the lookup fails for a private place, and an author who then
  // types the name by hand must still get a chip instead of a form that quietly
  // publishes nothing at all. An id and a name are what a chip needs; the studio
  // and the cover are display detail and may stay empty.
  const readGameFields = () => {
    const id = gameIdInput.value.trim();
    const name = gameNameInput.value.trim();
    const author = gameAuthorInput.value.trim();
    const cover = gameCoverInput.value.trim();
    state.game = id && name ? { id, name, author, cover } : null;
    drawPreview();
  };
  for (const input of [gameIdInput, gameNameInput, gameAuthorInput, gameCoverInput]) {
    input.addEventListener('input', readGameFields);
  }

  const gamePanel = h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('game', 'i i-sm'), 'Игра'),
    h('div', { style: 'display:flex; flex-direction:column; gap:14px' },
      h('label', { class: 'field' },
        h('span', { class: 'label', text: 'ID игры' }),
        h('div', { class: 'field-row' }, gameIdInput, lookup),
        h('span', { class: 'hint', text: 'id плейса или universe из ссылки roblox.com/games' }),
      ),
      h('label', { class: 'field' },
        h('span', { class: 'label', text: 'Название' }), gameNameInput),
      h('label', { class: 'field' },
        h('span', { class: 'label', text: 'Студия / автор' }), gameAuthorInput),
      h('label', { class: 'field' },
        h('span', { class: 'label', text: 'Обложка' }), gameCoverInput,
        h('span', { class: 'hint', text: 'подставится сама после «Найти»; можно заменить или стереть' })),
      gamePreview,
      gameStatus,
    ),
  );

  const keySystemInput = h('input', {
    class: 'input', id: 'f-key-system', list: 'key-systems', maxlength: 40,
    value: state.keySystem, placeholder: 'необязательно',
    oninput: (e) => { state.keySystem = e.target.value.trim(); },
  });
  const keySystemList = h('datalist', { id: 'key-systems' },
    // Suggestions only. The field accepts anything, because the executors in use
    // change faster than this file will and a closed list would quietly refuse
    // to name the one a reader actually needs.
    ['Luasense', 'Synapse', 'Fluxus', 'Moon Sec', 'Codex', 'Delta', 'Arceus', 'Solara', 'Wave', 'Selenis']
      .map((name) => h('option', { value: name })));
  const keySystemPanel = h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('box', 'i i-sm'), 'Ключевая система'),
    h('label', { class: 'field' },
      keySystemInput,
      keySystemList,
      h('span', { class: 'hint', text: 'что должно быть запущено, чтобы скрипт работал' }),
    ),
  );

  /**
   * Keeps the type tab, the body placeholder and the language hint in step.
   * Media types carry no code, so the language selector becomes meaningless.
   */
  const MEDIA_TYPES = new Set(['image', 'video', 'file']);
  function setType(next) {
    state.type = next;
    for (const b of typeBar.children) {
      b.setAttribute('aria-selected', b.dataset.type === next);
    }
    const media = MEDIA_TYPES.has(next);
    if (langField) langField.hidden = media;
    bodyInput.placeholder = next === 'app'
      ? 'Описание, инструкция, список функций'
      : media
        ? 'Подпись к публикации (необязательно)'
        : 'Вставь код или текст';
  }

  const typeBar = h('div', { class: 'tabs' }, config.types.map((t) => h('button', {
    class: 'tab', type: 'button', role: 'tab', dataset: { type: t }, 'aria-selected': t === state.type,
    onclick: () => {
      if (t === 'paste' && state.language !== 'text') { state.language = 'text'; langSel.value = 'text'; }
      if (t === 'script' && state.language === 'text') { state.language = 'luau'; langSel.value = 'luau'; }
      setType(t);
    },
  }, icon(TYPE_ICON[t], 'i i-sm'), TYPE_LABEL[t])));

  const queue = h('div', { class: 'queue' });
  const pending = [];
  const fileInput = h('input', { type: 'file', multiple: true, onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; } });
  const drop = h('label', { class: 'drop' }, icon('upload'), h('span', { text: 'Перетащи файлы сюда или нажми, чтобы выбрать' }), fileInput);

  /**
   * Adds files to the queue, shrinking pictures on the way in.
   *
   * The size check happens after the downscale, not before, which reverses the
   * obvious order and is the whole point: a 12 MB phone screenshot is over the
   * limit as the camera wrote it and comfortably under it once it is 1920px
   * wide. Rejecting first would throw away exactly the files most worth
   * keeping. A 12 MB video has no such second chance and is refused as it is.
   */
  async function addFiles(list) {
    const rows = [];
    for (const original of list) {
      if (pending.length + existing.length + rows.length >= (config.limits.maxFilesPerItem || 60)) {
        toast('Лимит файлов на публикацию исчерпан', true);
        break;
      }
      const bar = h('span', { class: 'bar' }, h('span', { style: 'width:0%' }));
      const size = h('span', { text: bytes(original.size) });
      const row = h('div', { class: 'queue-row' },
        h('span', { text: original.name }),
        h('span', { class: 'spacer' }),
        size,
        bar,
      );
      queue.append(row);
      rows.push({ original, row, bar, size });
    }

    // dropping a picture or a clip should not also require picking the right tab
    if (!MEDIA_TYPES.has(state.type)) {
      const first = list.find((f) => /^image\//.test(f.type) || /^video\//.test(f.type));
      if (first) setType(/^image\//.test(first.type) ? 'image' : 'video');
    }

    // One file at a time: decoding a dozen 8 MB screenshots into bitmaps at once
    // is how a phone browser runs out of memory on the very photos the author
    // is trying to save space on.
    for (const entry of rows) {
      entry.row.classList.add('is-working');
      let file = entry.original;
      try {
        const shrunk = await downscaleImage(file);
        file = shrunk.file;
        if (shrunk.changed) {
          entry.row.firstChild.textContent = file.name;
          entry.size.textContent = `${bytes(entry.original.size)} → ${bytes(file.size)}`;
          entry.row.title = `уменьшено в браузере: ${shrunk.note}`;
        }
      } catch {
        // A picture that will not decode is still allowed through as itself, so
        // the upload can reject it with a message about the file rather than the
        // author seeing a silent gap in their queue.
      }
      entry.row.classList.remove('is-working');
      if (file.size > config.limits.maxFileBytes) {
        entry.row.replaceChildren(h('span', { text: entry.original.name }));
        entry.row.append(h('span', { class: 'spacer' }), h('span', { class: 'err', text: `больше ${bytes(config.limits.maxFileBytes)}` }));
        toast(`${entry.original.name}: больше лимита ${bytes(config.limits.maxFileBytes)}`, true);
        entry.row.remove();
        continue;
      }
      file._ui = { bar: entry.bar.firstChild, row: entry.row };
      pending.push(file);
    }
  }

  for (const drag of ['dragenter', 'dragover']) {
    document.addEventListener(drag, (e) => { e.preventDefault(); drop.classList.add('is-over'); });
  }
  for (const drag of ['dragleave', 'drop']) {
    document.addEventListener(drag, (e) => { e.preventDefault(); if (e.type === 'drop' || e.target === drop) drop.classList.remove('is-over'); });
  }
  document.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length && document.body.contains(drop)) { e.preventDefault(); addFiles([...e.dataTransfer.files]); }
  });

  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('check', 'i i-sm'), initial.id ? 'Сохранить' : 'Опубликовать');
  const form = h('form', { class: 'split', onsubmit: onSubmit },
    h('div', { style: 'display:flex; flex-direction:column; gap:20px' },
      typeBar,
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Название' }), titleInput),
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Теги' }), tagsInput, h('span', { class: 'hint', text: 'до 8 штук, через запятую' })),
      h('div', { class: 'field' },
        h('span', { class: 'label', text: 'Содержимое' }),
        h('div', { style: 'display:flex; gap:8px' },
          h('button', {
            class: 'btn btn-sm btn-ghost', type: 'button',
            onclick: async () => {
              try {
                const text = await navigator.clipboard.readText();
                bodyInput.value = `${bodyInput.value}${bodyInput.value ? '\n' : ''}${text}`;
                state.body = bodyInput.value;
              } catch { toast('буфер обмена недоступен', true); }
            },
          }, icon('copy', 'i i-sm'), 'Вставить'),
        ),
        bodyInput,
      ),
      h('div', { class: 'field' },
        h('span', { class: 'label', text: 'Файлы' }),
        drop,
        queue,
        existing.length
          ? h('div', { class: 'panel' },
              h('div', { class: 'panel-title', text: 'Уже загружено' }),
              existing.map((f) => h('div', { class: 'queue-row' },
                h('a', { href: fileUrl(f.id, initial.id ? accessFor(initial.id) : null), text: f.name }),
                h('span', { class: 'spacer' }),
                h('span', { text: bytes(f.size) }),
              )),
            )
          : null,
      ),
    ),
    h('div', {},
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title', text: 'Публикация' }),
        h('div', { style: 'display:flex; flex-direction:column; gap:14px' },
          langField,
          h('label', { class: 'toggle' }, unlisted, h('span', { text: 'Не показывать в ленте' })),
          h('div', { class: 'actions' }, submit),
          initial.id ? h('a', { class: 'btn btn-sm btn-ghost', href: `/i/${initial.id}` }, 'Отмена') : null,
        ),
      ),
      keyPanel,
      gamePanel,
      keySystemPanel,
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title', text: 'Как это работает' }),
        h('p', { class: 'hint', text: 'При публикации сервер выдаёт ключ редактирования — он остаётся в этом браузере. Секрет нужен, чтобы изменить или удалить запись. Анонимно — одна публикация в сутки с проверкой, с аккаунтом — двенадцать и без проверки.' }),
      ),
    ),
  );

  async function onSubmit(e) {
    e.preventDefault();
    if (!state.title.trim()) { toast('Нужно название', true); titleInput.focus(); return; }
    submit.disabled = true;
    submit.replaceChildren(icon('upload', 'i i-sm spin'), 'Публикация');

    const accessKey = accessKeyInput.value.trim();
    const payload = {
      type: state.type,
      title: state.title.trim(),
      language: state.language,
      tags: state.tags.split(/[,\s]+/).filter(Boolean),
      body: state.body,
      visibility: state.visibility,
    };
    // The game and the key system are sent only when they are filled in, and the
    // four game fields travel together. Sending gameName without gameId would
    // be dropped by the server anyway - a name with no id is a chip that points
    // nowhere - and sending them separately would let the author change the
    // visible name and keep the id of a different game.
    if (state.game?.id && state.game?.name) {
      payload.gameId = state.game.id;
      payload.gameName = state.game.name;
      payload.gameAuthor = state.game.author || '';
      payload.gameCover = state.game.cover || '';
    }
    if (state.keySystem) payload.keySystem = state.keySystem;
    // On create, an empty string is the same as no key. On edit it means "keep
    // the current one", so the field is only sent when the author actually
    // typed something or ticked "remove the lock".
    if (accessKey || state.removeLock) {
      payload.accessKey = state.removeLock ? '' : accessKey;
      payload.keyHint = keyHintInput.value.trim();
    } else if (keyHintInput.value.trim() && !initial.id) {
      payload.keyHint = keyHintInput.value.trim();
    }

    try {
      let id = initial.id;
      if (id) {
        await api(`/api/items/${id}`, { method: 'PATCH', body: payload, secret: keyFor(id) });
        if (state.removeLock) forgetAccess(id);
        else if (accessKey) rememberAccess(id, accessKey);
        toast(state.removeLock ? 'Сохранено, защита снята' : 'Сохранено');
      } else {
        // Anonymous publishing is captcha-gated, so a 403 here is expected for
        // signed-out users rather than a failure: ask the question and retry.
        // Signed-in users are exempt and never see the dialog.
        const res = await withCaptcha((answer) => api('/api/items', {
          method: 'POST', body: answer ? { ...payload, ...answer } : payload,
        }));
        id = res.item.id;
        rememberKey(id, res.secret);
        toast(res.registered
          ? `Опубликовано от имени ${account ? account.nick : 'аккаунта'}. Ключ: ${res.secret}`
          : `Опубликовано. Ключ: ${res.secret}`);
        // The access key comes back exactly once, from the create response, and
        // never again - so this is the last chance to keep a working local copy
        // for the author's own browser.
        if (res.accessKey) rememberAccess(id, res.accessKey);
      }

      let failed = 0;
      for (const f of pending) {
        try {
          f._ui.bar.style.width = '100%';
          await uploadFile(id, f, (p) => { f._ui.bar.style.width = `${Math.round(p * 100)}%`; });
          f._ui.row.replaceChildren(h('span', { text: f.name }), h('span', { class: 'spacer' }), h('span', { text: 'загружен' }));
        } catch (err) {
          failed++;
          f._ui.row.replaceChildren(h('span', { text: f.name }), h('span', { class: 'spacer' }), h('span', { text: err.message }));
        }
      }
      if (failed) toast(`${failed} файл(ов) не загрузились`, true);
      if (pending.length) toast(`Файлов загружено: ${pending.length - failed}`);
      navigate(`/i/${id}`);
    } catch (err) {
      const why = err.reasons ? `${err.message} (${err.reasons.map((r) => r.reason).join('; ')})` : err.message;
      toast(why, true);
      submit.disabled = false;
      submit.replaceChildren(icon('check', 'i i-sm'), initial.id ? 'Сохранить' : 'Опубликовать');
    }
  }

  return form;
}

async function viewNew(url) {
  let creatorDraft = null;
  try {
    if (url.searchParams.get('creator') === '1') {
      creatorDraft = JSON.parse(localStorage.getItem('cheatlab.creatorDraft') || 'null');
      localStorage.removeItem('cheatlab.creatorDraft');
    }
  } catch { creatorDraft = null; }
  const type = creatorDraft?.type || url.searchParams.get('type') || 'script';
  $view.replaceChildren(
      h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: creatorDraft ? 'Публикация проекта' : 'Новая публикация' }), h('p', {
        class: 'page-sub',
        text: signedIn()
          ? 'Публикуете от имени аккаунта. Ключ редактирования выдаст сервер.'
          : 'Анонимно доступна одна публикация в сутки и потребуется проверка. Ключ выдаст сервер.',
      }))),
    editorForm(creatorDraft ? { ...creatorDraft, type } : { type }),
  );
}

async function viewEdit(id) {
  if (!keyFor(id)) {
    $view.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', { text: 'Нужен ключ' })),
      h('div', { class: 'notice' }, icon('lock'), h('span', { text: 'Эта публикация создана в другом браузере. Импортируй ключи на странице «Мои загрузки», чтобы вернуть доступ.' })),
      h('p', { style: 'margin-top:20px' }, h('a', { class: 'btn', href: `/i/${id}` }, icon('back', 'i i-sm'), 'К публикации'), ' ', h('a', { class: 'btn btn-ghost', href: '/me' }, 'Мои загрузки')),
    );
    return;
  }
  // The stored access key is sent along, otherwise the editor would load a bare
  // shell for a locked publication and show every field empty.
  const res = await api(`/api/items/${id}`, { key: accessFor(id) || undefined });
  const item = res.item;
  if (item.locked && !item.unlocked) {
    $view.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', { text: 'Публикация под ключом' })),
      h('div', { class: 'notice' }, icon('lock'), h('span', { text: 'Сначала открой публикацию ключом, потом возвращайся к редактированию.' })),
      h('p', { style: 'margin-top:20px' }, h('a', { class: 'btn', href: `/i/${id}` }, icon('key', 'i i-sm'), 'Ввести ключ')),
    );
    return;
  }
  $view.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: 'Редактирование' }), h('p', { class: 'page-sub', text: item.title }))),
    editorForm(item),
  );
}

async function viewMe() {
  const { author, items, files } = await api('/api/me');
  const keys = loadKeys();
  const access = loadAccess();
  const itemById = new Map(items.map((it) => [it.id, it]));
  const mine = items.map((item) => {
    const owned = Boolean(keys[item.id]);
    return h('div', { class: 'row' },
      h('span', { class: 'row-mark' }, icon(item.locked ? 'lock' : TYPE_ICON[item.type] || 'clip', 'i i-sm')),
      h('span', {},
        h('a', { class: 'row-title', href: `/i/${item.id}`, text: item.title }),
        h('div', { class: 'row-meta' },
          h('span', {}, icon('hash', 'i i-sm'), item.id),
          h('span', { text: when(item.createdAt) }),
          h('span', {}, icon('eye', 'i i-sm'), String(item.hits)),
          counter('heart', item.likes),
          item.files.length ? h('span', {}, icon('download', 'i i-sm'), String(item.files.length)) : null,
          item.locked ? h('span', { text: access[item.id] ? 'ключ есть' : 'ключ утерян' }) : null,
          owned ? null : h('span', { text: 'только чтение' }),
        ),
      ),
      h('span', { class: 'row-right' },
        owned ? h('a', { class: 'btn btn-sm btn-ghost', href: `/edit/${item.id}` }, icon('edit', 'i i-sm')) : null,
      ),
    );
  });

  const exportBox = h('textarea', { class: 'textarea', style: 'min-height:120px', placeholder: JSON.stringify({ 'abc12345': 'ключ' }, null, 2), spellcheck: 'false' });
  // Access keys are exportable too, and as a separate blob: handing a reader an
  // edit key would hand them write access to the publication.
  const accessBox = h('textarea', { class: 'textarea', style: 'min-height:120px', placeholder: JSON.stringify({ 'abc12345': 'ключ доступа' }, null, 2), spellcheck: 'false' });
  /**
   * Validates a pasted blob before it is merged into a store.
   *
   * Every entry is checked here rather than trusted, because a bad paste would
   * otherwise sit in localStorage forever as a value no view can use, and the
   * import is the one path where data arrives from outside the app.
   */
  const parseKeys = (box) => {
    const incoming = JSON.parse(box.value || '{}');
    if (typeof incoming !== 'object' || incoming === null || Array.isArray(incoming)) {
      throw new Error('ожидался объект { id: ключ }');
    }
    const entries = Object.entries(incoming);
    for (const [k, v] of entries) {
      if (!/^[A-Za-z0-9]{4,16}$/.test(k) || typeof v !== 'string' || !v) {
        throw new Error(`плохая запись: ${k}`);
      }
    }
    return incoming;
  };
  const lockedCount = items.filter((it) => it.locked).length;
  const lostKeys = items.filter((it) => it.locked && !access[it.id]).length;

  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', { text: 'Мои загрузки' }),
        h('p', { class: 'page-sub', text: `Устройство ${author} · ${items.length} публикаций · ${files.length} файлов` }),
      ),
      h('div', { class: 'spacer' }),
      h('a', { class: 'btn', href: '/new' }, icon('plus', 'i i-sm'), 'Опубликовать'),
    ),
    h('div', { class: 'split' },
      h('div', {}, mine.length ? h('div', { class: 'list' }, mine) : emptyState('Публикаций нет', 'Всё, что ты опубликуешь с этого устройства, появится здесь.', '/new', 'Опубликовать')),
      h('div', {},
        h('div', { class: 'panel' },
          h('div', { class: 'panel-title', text: 'Ключи редактирования' }),
          h('p', { class: 'hint', text: `Хранятся в localStorage этого браузера: ${Object.keys(keys).length} шт. При очистке данных сайта доступ к правке теряется, поэтому сохрани копию.` }),
          h('div', { class: 'actions', style: 'margin-top:12px' },
            h('button', { class: 'btn btn-sm', onclick: () => copy(JSON.stringify(keys, null, 2), 'Ключи скопированы') }, icon('download', 'i i-sm'), 'Экспорт'),
            h('button', {
              class: 'btn btn-sm',
              onclick: () => {
                try {
                  saveKeys({ ...loadKeys(), ...parseKeys(exportBox) });
                  toast('Ключи импортированы');
                  route();
                } catch (err) {
                  toast(err instanceof SyntaxError ? 'Это не JSON' : err.message, true);
                }
              },
            }, icon('upload', 'i i-sm'), 'Импорт'),
          ),
          exportBox,
        ),
        lockedCount
          ? h('div', { class: 'panel' },
              h('div', { class: 'panel-title' }, icon('key', 'i i-sm'), 'Ключи доступа'),
              h('p', { class: 'hint', text: `Под ключом ${lockedCount} публикаций, в браузере ${Object.keys(access).length} ключей.${lostKeys ? ` Потеряно: ${lostKeys} — их нельзя восстановить, только задать новые при редактировании.` : ''}` }),
              h('div', { class: 'actions', style: 'margin-top:12px' },
                h('button', { class: 'btn btn-sm', onclick: () => copy(JSON.stringify(access, null, 2), 'Ключи доступа скопированы') }, icon('download', 'i i-sm'), 'Экспорт'),
                h('button', {
                  class: 'btn btn-sm',
                  onclick: () => {
                    try {
                      const incoming = parseKeys(accessBox);
                      // Only accept keys for items this browser actually owns:
                      // a paste of someone else's dump should not quietly
                      // unlock a stranger's publication on this device. For a
                      // publication that isn't yours there is the unlock form
                      // on its own page.
                      const mine2 = {};
                      for (const [k, v] of Object.entries(incoming)) {
                        const it = itemById.get(k);
                        if (it && keys[k]) mine2[k] = v;
                      }
                      if (!Object.keys(mine2).length) { toast('Нет своих публикаций среди этих id', true); return; }
                      saveAccess({ ...loadAccess(), ...mine2 });
                      toast(`Импортировано ключей: ${Object.keys(mine2).length}`);
                      route();
                    } catch (err) {
                      toast(err instanceof SyntaxError ? 'Это не JSON' : err.message, true);
                    }
                  },
                }, icon('upload', 'i i-sm'), 'Импорт'),
              ),
              accessBox,
            )
          : null,
        h('div', { class: 'panel' },
          h('div', { class: 'panel-title', text: 'Мои файлы' }),
          files.length
            ? h('div', {}, files.map((f) => {
                const it = items.find((x) => x.files.some((y) => y.id === f.id));
                return h('div', { class: 'queue-row' },
                  h('a', { href: fileUrl(f.id, it ? access[it.id] : null), text: f.name, style: 'overflow:hidden;text-overflow:ellipsis' }),
                  h('span', { class: 'spacer' }),
                  h('span', { text: bytes(f.size) }),
                );
              }))
            : h('p', { class: 'hint', text: 'Файлов пока нет.' }),
        ),
      ),
    ),
  );
}

async function viewProfile(id) {
  const data = await api(`/api/users/${encodeURIComponent(id)}`);
  const u = data.user;
  const isMe = Boolean(account && account.id === u.id);
  const notice = h('p', { class: 'form-error', role: 'alert' });

  const bio = h('input', {
    class: 'input', name: 'bio', maxlength: 280,
    value: u.bio || '', placeholder: 'Пара слов о себе',
  });
  const logo = h('input', {
    class: 'input', name: 'logo', maxlength: 280, spellcheck: false, autocapitalize: 'off',
    value: u.logo || '', placeholder: 'https://.../avatar.png',
  });
  const accent = h('input', {
    class: 'input', name: 'accent', maxlength: 7, spellcheck: false,
    value: u.accent || '', placeholder: '#7c5cff',
    oninput: (e) => { e.target.style.borderColor = /^#[0-9a-f]{6}$/i.test(e.target.value) ? e.target.value : ''; },
  });
  const bg = h('input', {
    class: 'input', name: 'bg', maxlength: 120, spellcheck: false,
    value: u.bg || '', placeholder: 'linear-gradient(120deg, #17141f, #0b0b0b)',
  });
  const followBtn = h('button', {
    class: 'btn', type: 'button', disabled: isMe,
    onclick: async () => {
      followBtn.disabled = true;
      try {
        const res = await api(`/api/users/${u.id}/follow`, { method: data.isFollowing ? 'DELETE' : 'POST' });
        data.isFollowing = res.following;
        followBtn.textContent = res.following ? 'Отписаться' : 'Подписаться';
        followBtn.classList.toggle('btn-primary', res.following);
        const n = document.getElementById('followCount');
        if (n) n.textContent = String(u.followers + (res.following ? 1 : -1));
      } catch (err) {
        notice.textContent = err.message;
        followBtn.disabled = false;
      }
    },
  }, data.isFollowing ? 'Отписаться' : 'Подписаться');
  if (data.isFollowing) followBtn.classList.add('btn-primary');

  const stat = (label, value) => h('div', { class: 'stat-box' },
    h('span', { class: 'stat-value', text: String(value) }),
    h('span', { class: 'stat-label', text: label }),
  );

  const followersLink = h('a', {
    class: 'stat-box', href: `/u/${u.id}/followers`,
  },
    h('span', { class: 'stat-value', id: 'followCount', text: String(u.followers) }),
    h('span', { class: 'stat-label', text: 'подписчиков' }),
  );

  // A profile's own accent and background, applied to the card wrapper only -
  // never to <html>, where it would repaint the whole site for one user. The
  // values were already sanitised server-side (https URL, #hex, plain CSS), so
  // the strings are safe to hand to the style attribute as-is.
  let themeStyle = null;
  if (u.accent) themeStyle = `border-color:${u.accent}`;
  if (u.bg) themeStyle = themeStyle ? `${themeStyle};background:${u.bg}` : `background:${u.bg}`;

  const nickLine = h('h1', {},
    u.nick,
    u.admin ? h('span', { class: 'admin-badge', title: 'Администратор' }, icon('star', 'i i-sm'), 'админ') : null,
    // The popular mark is the operator's own editorial call, not a claim the
    // account makes about itself, so it is a separate badge from "admin".
    u.popular ? h('span', { class: 'popular-badge', title: 'Популярный автор' }, icon('star', 'i i-sm'), 'популярный') : null,
  );

  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        nickLine,
        h('p', { class: 'page-sub', text: `@${u.nick} · с ${new Date(u.createdAt).toLocaleDateString('ru')}` }),
      ),
      h('div', { class: 'field-row' },
        signedIn() && !isMe ? followBtn : null,
        isMe ? h('button', {
          class: 'btn btn-ghost', type: 'button',
          onclick: async () => { await logoutAccount(); toast('Вышли'); navigate('/'); },
        }, 'Выйти') : null,
        signedIn() && !isMe ? h('a', { class: 'btn btn-ghost', href: '/auth' }, 'Сменить аккаунт') : null,
        // The entry point to the moderation console. Gated in the UI because the
        // role is already known here, and enforced again on every admin route -
        // a hidden link is a courtesy, not a permission.
        account?.admin || account?.role === 'moderator'
          ? h('a', { class: 'btn btn-ghost', href: '/admin' }, icon('shield', 'i i-sm'), 'Модерация')
          : null,
        !isMe ? h('button', {
          class: 'btn btn-ghost', type: 'button',
          onclick: () => fileReport('user', u.id, `аккаунт @${u.nick}`),
        }, icon('alert', 'i i-sm'), 'Пожаловаться') : null,
      ),
    ),
      h('div', { class: 'panel profile-card', style: themeStyle },
        h('div', { class: 'profile-head' },
          avatarFor(u, 64),
          h('div', { class: 'stats-row' },
            stat('публикаций', u.posts),
            followersLink,
            stat('подписок', u.following),
          ),
        ),
      ),
    u.bio && !isMe ? h('p', { class: 'page-sub', text: u.bio }) : null,
    isMe ? avatarEditor(u, notice) : null,
    isMe ? h('form', {
      class: 'card',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/auth/me', {
            method: 'PATCH',
            body: {
              bio: bio.value.trim(),
              logo: logo.value.trim(),
              accent: accent.value.trim(),
              bg: bg.value.trim(),
            },
          });
          account = res.user;
          toast('Профиль обновлён');
          navigate(`/u/${u.id}`);
        } catch (err) { notice.textContent = err.message; }
      },
    },
      h('h2', { text: 'О себе' }),
      bio,
      h('div', { class: 'design-row' },
        h('label', { class: 'field' },
          h('span', { class: 'label' }, icon('image', 'i i-sm'), 'Логотип'),
          logo,
          h('span', { class: 'hint', text: 'ссылка на https-картинку' }),
        ),
        h('label', { class: 'field' },
          h('span', { class: 'label' }, icon('palette', 'i i-sm'), 'Акцент'),
          accent,
          h('span', { class: 'hint', text: 'цвет вида #7c5cff' }),
        ),
        h('label', { class: 'field' },
          h('span', { class: 'label' }, icon('palette', 'i i-sm'), 'Фон'),
          bg,
          h('span', { class: 'hint', text: 'цвет или градиент CSS' }),
        ),
      ),
      h('p', { class: 'hint', text: 'Логотип, акцент и фон показываются в твоём профиле. Неверное значение молча игнорируется сервером.' }),
      notice,
      h('div', { class: 'field-row' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Сохранить')),
    ) : null,
    notice,
    h('div', { class: 'panel' },
      h('div', { class: 'panel-title', text: 'Публикации' }),
      data.items.length
        ? h('div', { class: 'rows' }, data.items.map((it) => typeRow(it)))
        : h('p', { class: 'hint', text: 'Пока ничего не опубликовано.' }),
    ),
  );
}

/* ----------------------------------------------------------------- reports -- *
 * Filing one needs no account. The person who wants a post taken down often
 * has no reason to register first, and requiring registration to complain is
 * the surest way to get no complaints at all. What the reporter gets back is a
 * receipt id, which is also the thing to quote when following up.
 */

const REPORT_REASONS = [
  ['copyright', 'Авторские права'],
  ['illegal', 'Незаконный контент'],
  ['porn', 'Порнография'],
  ['violence', 'Насилие'],
  ['harassment', 'Оскорбления'],
  ['impersonation', 'Выдача себя за другого'],
  ['abuse', 'Оскорбление или домогательство'],
  ['spam', 'Спам'],
  ['other', 'Другое'],
];
const REASON_LABEL = Object.fromEntries(REPORT_REASONS);

function reportDialog(targetType, targetId, what) {
  return new Promise((resolve) => {
    const details = h('textarea', {
      class: 'textarea', rows: 4, maxlength: 1000,
      placeholder: 'Что именно не так? Ссылка, автор, дата — всё, что поможет разобраться.',
    });
    const reasonSelect = h('select', { class: 'select' },
      REPORT_REASONS.map(([value, label]) => h('option', { value, text: label })),
    );
    const error = h('p', { class: 'form-error', role: 'alert' });
    const done = (value) => { backdrop.remove(); resolve(value); };
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Отправить');

    const form = h('form', {
      class: 'panel auth-card',
      onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        error.textContent = '';
        try {
          const res = await api('/api/reports', {
            method: 'POST',
            body: { targetType, targetId, reason: reasonSelect.value, details: details.value.trim() },
          });
          done(res);
        } catch (err) {
          error.textContent = err.message || 'не удалось отправить';
          submit.disabled = false;
        }
      },
    },
      h('h2', { text: 'Пожаловаться' }),
      h('p', { class: 'page-sub', text: `На ${what}. Аккаунт не нужен.` }),
      h('label', { class: 'field' },
        h('span', { class: 'label' }, 'Причина'),
        reasonSelect,
      ),
      h('label', { class: 'field' },
        h('span', { class: 'label' }, 'Подробности'),
        details,
      ),
      error,
      h('div', { class: 'field-row' },
        submit,
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => done(null) }, 'Отмена'),
      ),
    );

    const backdrop = h('div', {
      class: 'modal-backdrop',
      onclick: (e) => { if (e.target === backdrop) done(null); },
    }, form);

    document.body.appendChild(backdrop);
    details.focus();
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
  });
}

/** Files a report and reports the outcome, including the receipt id. */
async function fileReport(targetType, targetId, what) {
  const res = await reportDialog(targetType, targetId, what);
  if (!res) return;
  toast(`Жалоба принята, номер ${res.id}. Мы разберём её и сообщим о решении.`, true);
}

/* ---------------------------------------------------------------- avatars -- *
 * Uploaded from the user's own device, so the image is shrunk in the browser
 * before it is sent. The server accepts 512 KiB and only four image types, and
 * re-encoding a 4 MB phone photo to a 256px square PNG is both the difference
 * between fitting that limit and not, and the reason the stored bytes are a
 * thumbnail rather than the original. The account's `logo` URL field stays
 * available for people who would rather point at an image they already host.
 */

const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const AVATAR_MAX_BYTES = 512 * 1024;
const AVATAR_EDGE = 256;

/**
 * Draws the image into a canvas at most AVATAR_EDGE on its longest side and
 * re-encodes it. A canvas of zero width throws in several browsers, which is
 * what happens for a malformed or still-loading image, so the size is read off
 * the element and the natural size is trusted only once it is non-zero.
 */
function resizeAvatar(file) {
  return new Promise((resolve, reject) => {
    if (!AVATAR_TYPES.includes(file.type)) {
      reject(new Error('Нужен PNG, JPEG, WebP или GIF'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const long = Math.max(img.naturalWidth, img.naturalHeight);
      // A small GIF is kept as-is: re-encoding an animation through a canvas
      // flattens it to its first frame, which is a worse outcome than a
      // slightly larger file.
      if (!long || (file.type === 'image/gif' && file.size <= AVATAR_MAX_BYTES)) {
        resolve(file);
        return;
      }
      const scale = Math.min(1, AVATAR_EDGE / long);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(file); return; }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) { resolve(file); return; }
        // WebP is the smallest of the three at this size, but it is not decodable
        // everywhere, so a JPEG fallback is used when the browser cannot make one.
        const out = blob.type === 'image/webp' ? blob : null;
        if (out && out.size <= AVATAR_MAX_BYTES) { resolve(out); return; }
        canvas.toBlob((jpeg) => resolve(jpeg && jpeg.size <= AVATAR_MAX_BYTES ? jpeg : file), 'image/jpeg', 0.86);
      }, 'image/webp');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Файл не читается как изображение'));
    };
    img.src = url;
  });
}

/** The avatar picker, shown only on your own profile. */
function avatarEditor(u, notice) {
  const file = h('input', { class: 'input', type: 'file', accept: AVATAR_TYPES.join(',') });
  const preview = h('div', { class: 'avatar-picker' });

  const paint = () => {
    preview.replaceChildren(avatarFor(u, 72),
      h('div', { class: 'field-row' },
        h('button', {
          class: 'btn btn-primary', type: 'button',
          onclick: async (e) => {
            const btn = e.currentTarget;
            if (!file.files || !file.files[0]) { notice.textContent = 'Выберите файл'; return; }
            btn.disabled = true;
            notice.textContent = '';
            try {
              const shrunk = await resizeAvatar(file.files[0]);
              if (shrunk.size > AVATAR_MAX_BYTES) {
                throw new Error(`Файл ${bytes(shrunk.size)} — больше лимита ${bytes(AVATAR_MAX_BYTES)}`);
              }
              const res = await api('/api/auth/avatar', { method: 'POST', body: shrunk });
              account = res.user;
              toast('Аватар обновлён');
              navigate(`/u/${u.id}`);
            } catch (err) {
              notice.textContent = err.message || 'не удалось загрузить';
              btn.disabled = false;
            }
          },
        }, 'Загрузить'),
        u.avatar ? h('button', {
          class: 'btn btn-ghost', type: 'button',
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const res = await api('/api/auth/avatar', { method: 'DELETE' });
              account = res.user;
              toast('Аватар удалён');
              navigate(`/u/${u.id}`);
            } catch (err) {
              notice.textContent = err.message;
              e.currentTarget.disabled = false;
            }
          },
        }, 'Убрать') : null,
      ),
    );
  };
  paint();

  return h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('user', 'i i-sm'), ' Аватар'),
    h('div', { class: 'design-row' },
      preview,
      h('label', { class: 'field' },
        h('span', { class: 'label' }, 'Файл'),
        file,
        h('span', { class: 'hint', text: `PNG, JPEG, WebP или GIF, до ${bytes(AVATAR_MAX_BYTES)}. Большие фото уменьшаются в браузере.` }),
      ),
    ),
  );
}

/* ------------------------------------------------------------------ legal --
 * Three documents and a report form. The text is deliberately plain: a rule
 * nobody reads because it was written for a lawyer is not a rule, and the one
 * obligation that is not negotiable is that a complaint reaches a person who
 * can act on it and that the person who filed it can be told what happened.
 */

const UPDATED = '15 сентября 2026';

function legalPage(title, intro, sections) {
  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', { text: title }),
        h('p', { class: 'page-sub', text: `Редакция от ${UPDATED}.` }),
      ),
    ),
    h('div', { class: 'panel legal' },
      h('p', { class: 'page-sub', text: intro }),
      sections.map(([head, ...paras]) => h('section', {},
        h('h2', { text: head }),
        paras.map((p) => h('p', { text: p })),
      )),
      h('p', { class: 'hint', text: 'Документы не отменяют закон. Если право требует от нас что-то, чего здесь нет, напишите, и мы это исправим.' }),
    ),
    h('p', { style: 'margin-top:18px' },
      h('a', { class: 'btn btn-ghost', href: '/report' }, icon('flag', 'i i-sm'), 'Пожаловаться на контент'),
    ),
  );
}

function viewRules() {
  legalPage('Правила площадки', 'Публикуя здесь, вы соглашаетесь с этими правилами. Площадка — анонимная: у аккаунта нет юридического лица, а у вас нет обязанностей перед третьими лицами, кроме тех, что вы добровольно взяли на себя, загрузив чужой материал.', [
    ['Что запрещено', 'Контент, нарушающий закон, материалы, права на которые у вас нет, чужие персональные данные, публикации, выдающие себя за других людей, угрозы и травлю.'],
    ['Что будет сделано', 'За нарушения аккаунт получает бан на срок от часа до бесконечности, публикация снимается, а ник блокируется. Решение модератора можно обжаловать, написав на почту, указанную в разделе «Контакты».'],
    ['Кто отвечает за контент', 'Автор. Площадка не предварительно проверяет публикации и не может гарантировать законность любого файла, но жалобы разбирает и принимает меры.'],
    ['Блокировки', 'Бан действует на аккаунт, а не на браузер: новый вход не снимает его. Срок виден при первой попытке публикации.'],
  ]);
}

function viewTerms() {
  legalPage('Условия использования', 'Сервис предоставляется как есть, без гарантий. Ниже — что именно это означает на практике.', [
    ['Что вы получаете', 'Публикацию файлов и текстов по ссылке, аккаунт с ключом редактирования, возможность закрыть публикацию ключом доступа и подписаться на других.'],
    ['Обязательства сервиса', 'Хранить опубликованное, пока оно не снято по вашей просьбе или по жалобе; отвечать на жалобы; не требовать оплаты за базовые функции.'],
    ['Обязательства автора', 'Не публиковать то, что запрещено правилами; отвечать на жалобы о своих материалах; не выдавать себя за другого человека.'],
    ['Ответственность', 'Сервис не отвечает за содержимое публикаций и за убытки, возникшие из-за них. Прямая ответственность сервиса ограничена суммой, фактически уплаченной за использование, то есть, при текущих тарифах, нулём.'],
    ['Прекращение', 'Аккаунт можно удалить, написав с него. Публикации удалённого аккаунта остаются, если под ними нет активной жалобы, иначе они снимаются.'],
  ]);
}

function viewPrivacy() {
  legalPage('Приватность', 'Сервис не продаёт данные и не строит на них рекламу. Ниже — что хранится и зачем.', [
    ['Что хранится', 'Для аккаунта: ник, описание, аватар, тема профиля, счётчики подписок и публикаций. Для посетителя без аккаунта: идентификатор устройства, дата первого визита и счётчик публикаций, к которым он обращался.'],
    ['Пароли', 'Пароль не хранится. Вместо него лежит PBKDF2-хеш с солью, из него нельзя восстановить пароль, только проверить его.'],
    ['Ключи', 'Ключ доступа к закрытой публикации хранится только у вас, в вашем браузере. Сервер хранит его хеш и короткую подсказку.'],
    ['Аватары', 'Файл аватара хранится на сервере и виден всем, кто открыл ваш профиль. Удаление аккаунта удаляет аватар.'],
    ['Кто читает жалобы', 'Жалобы видят администраторы и модераторы. В жалобе нет вашего аккаунта, если вы отправили её без входа, но есть идентификатор устройства, по которому её можно отличить от повторной.'],
    ['Срок хранения', 'Публикации и аккаунты хранятся, пока их не удалили. Аккаунты, не заходившие более года, удаляются вместе с публикациями.'],
  ]);
}

/** The report form, as a page. Filing one needs no account. */
async function viewReport() {
  const targetId = new URL(location.href).searchParams.get('id') || '';
  const notice = h('p', { class: 'form-error', role: 'alert' });
  const target = h('input', {
    class: 'input', maxlength: 40, value: targetId,
    placeholder: 'ID публикации или аккаунта', spellcheck: false, autocomplete: 'off',
  });
  const kind = h('select', { class: 'select' },
    [['item', 'Публикация'], ['user', 'Аккаунт'], ['comment', 'Комментарий']]
      .map(([v, l]) => h('option', { value: v, text: l })),
  );
  const reason = h('select', { class: 'select' },
    REPORT_REASONS.map(([v, l]) => h('option', { value: v, text: l })),
  );
  const details = h('textarea', { class: 'textarea', rows: 5, maxlength: 1000, placeholder: 'Что именно не так и где это видно.' });

  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', {}, icon('flag', 'i i-sm'), ' Пожаловаться'),
        h('p', { class: 'page-sub', text: 'Аккаунт не нужен. Ответ придёт по номеру обращения.' }),
      ),
    ),
    h('form', {
      class: 'panel legal',
      onsubmit: async (e) => {
        e.preventDefault();
        const id = (target.value || '').trim();
        if (!id) { notice.textContent = 'Укажите ID публикации или аккаунта.'; return; }
        try {
          const res = await api('/api/reports', {
            method: 'POST',
            body: { targetType: kind.value, targetId: id, reason: reason.value, details: (details.value || '').trim() },
          });
          notice.textContent = '';
          $view.replaceChildren(
            h('div', { class: 'page-head' }, h('h1', { text: 'Жалоба принята' })),
            h('div', { class: 'panel legal' },
              h('p', { text: `Номер обращения: ${res.id}. Сохраните его — по нему можно уточнить, чем закончилось разбирательство.` }),
              h('p', { class: 'page-sub', text: 'Мы разбираем жалобы в порядке поступления. Если речь о чужих персональных данных или о нелегальном контенте, разбираем быстрее.' }),
            ),
            h('p', { style: 'margin-top:18px' }, h('a', { class: 'btn btn-ghost', href: '/' }, 'На главную')),
          );
        } catch (err) { notice.textContent = err.message; }
      },
    },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Что именно'), kind),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'ID'), target),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Причина'), reason),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Подробности'), details),
      notice,
      h('div', { class: 'field-row' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Отправить')),
      h('p', { class: 'hint', text: 'Ложные жалобы приводят к бану аккаунта. Не используйте форму для спама или разбирательств с людьми.' }),
    ),
  );
}

async function viewFollowers(id) {
  const data = await api(`/api/users/${encodeURIComponent(id)}/followers`);
  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('h1', { text: 'Подписчики' }),
      h('a', { class: 'btn btn-ghost', href: `/u/${id}` }, 'К профилю'),
    ),
    data.users.length
      ? h('div', { class: 'panel' }, h('div', { class: 'rows' },
        data.users.map((u) => h('a', { class: 'row', href: `/u/${u.id}` },
          icon('user', 'i i-sm'),
          h('span', { text: u.nick }),
          h('span', { class: 'spacer' }),
          h('span', { class: 'hint', text: `${u.posts ?? 0} публикаций` }),
        ))))
      : h('p', { class: 'hint', text: 'Пока никто не подписан.' }),
  );
}

async function viewStats() {
  const [s, p] = await Promise.all([api('/api/stats'), api('/api/plugins')]);
  const line = (label, value) => [h('dt', { text: label }), h('dd', { text: String(value) })];
  $view.replaceChildren(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: 'Состояние' }), h('p', { class: 'page-sub', text: 'Счётчики хранилища и загруженные серверные плагины.' }))),
    h('div', { class: 'split' },
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title' }, icon('user', 'i i-sm'), ' Люди'),
        // People, not storage. A visitor counter that only counts publishers
        // understates the site by an order of magnitude, so the client that
        // every page load sends is counted here.
        h('dl', { class: 'kv' },
          ...line('Аккаунтов', s.users ?? 0),
          ...line('Устройств', s.clients ?? 0),
          ...line('Открытых жалоб', s.openReports ?? 0),
          ...line('Действующих банов', s.activeBans ?? 0),
        ),
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title', text: 'Хранилище' }),
        h('dl', { class: 'kv' },
          ...line('Публикаций', s.items),
          ...line('Скриптов', s.scripts),
          ...line('Паст', s.pastes),
          ...line('Приложений', s.apps),
          ...line('Файлов', s.files),
          ...line('Скачиваний', s.downloads ?? 0),
          ...line('Объём', bytes(s.bytes)),
        ),
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-title', text: 'Серверные плагины' }),
        p.loaded.length
          ? h('div', {}, p.loaded.map((pl) => h('div', { class: 'queue-row' },
              h('span', {}, icon('box', 'i i-sm'), pl.name),
              h('span', { class: 'spacer' }),
              h('span', { text: pl.hooks.join(', ') }),
            )))
          : h('p', { class: 'hint', text: 'Плагины не загружены.' }),
        p.failed.length
          ? h('div', { class: 'notice', style: 'margin-top:12px' }, icon('alert'), h('span', { text: p.failed.map((f) => `${f.file}: ${f.error}`).join('; ') }))
          : null,
      ),
    ),
  );
}

/* ------------------------------------------------------------------ chat -- */

/**
 * The socket, keyed by conversation.
 *
 * One connection per open room rather than one for the whole site: a channel and
 * a direct message have different readers, so a single multiplexed stream would
 * have to filter by conversation anyway. It also means a room that is busy does
 * not delay the one you are typing in.
 *
 * The ticket is spent on the first handshake, so a socket that drops and has to
 * be replaced needs a fresh one. That is why `connect` is called again rather
 * than reusing anything.
 */
const chatSockets = new Map();
const chatReconnectAttempts = new Map();
const chatConnectPending = new Set();
const chatTicketRetryAt = new Map();
let chatRoom = null;
let chatMessages = [];
let chatOlder = null;
let chatBacklog = true;
// The log and the field are held here rather than looked up by id on every use:
// both are rebuilt on each render, and the app already treats a small set of
// static nodes (the view, the toast, the search box) this way.
let chatLog = null;
let chatField = null;
/**
 * The file waiting to go out with the next message, or null.
 *
 * Held here rather than in the composer because a render rebuilds the composer
 * and would otherwise drop the picked file every time anything else re-painted.
 */
let chatPicks = [];

/**
 * The half-typed message, kept here rather than read back off the field.
 *
 * The composer is rebuilt on every render, and a render happens for reasons that
 * have nothing to do with the writer: somebody else's message arrives, a read
 * marker lands, a slow history page fills in. Reading the draft off the DOM would
 * mean losing whatever was typed every time one of those happened, so the field
 * is drawn from this and writes to it.
 */
let chatDraft = '';

/**
 * How many messages have arrived while the reader was scrolled up, and the first
 * of them.
 *
 * The count is for the button that takes them back down; the id is for the line
 * drawn through the log, because "you have missed something" is only useful if
 * the something has an edge you can see.
 */
let chatMissed = 0;
let chatUnreadFrom = null;
let chatPollTimer = null;
let chatPollBusy = false;
let chatPollRoomId = null;

/** Resets both when a different conversation is opened. */
function chatClearMissed() {
  chatMissed = 0;
  chatUnreadFrom = null;
}

const dayKey = (ms) => {
  const d = new Date(ms || 0);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** "Сегодня" beats a date the reader has to work out themselves. */
function dayLabel(ms) {
  const then = new Date(ms || 0);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400000);
  if (dayKey(then.getTime()) === dayKey(today.getTime())) return 'Сегодня';
  if (dayKey(then.getTime()) === dayKey(yesterday.getTime())) return 'Вчера';
  return then.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * True when `b` is another message from the same person, close enough in time and
 * same day, that repeating their name above it would only be noise.
 */
const sameRun = (a, b) => !!a && !!b && a.userId === b.userId
  && dayKey(a.createdAt) === dayKey(b.createdAt)
  && (b.createdAt || 0) - (a.createdAt || 0) < 5 * 60 * 1000;

/** Drops the socket for a room and clears its reconnect timer. */
function chatClose(convId) {
  const open = chatSockets.get(convId);
  if (open?.timer) clearTimeout(open.timer);
  if (open?.ws) {
    try { open.ws.close(); } catch { /* already closing */ }
  }
  chatSockets.delete(convId);
}


let chatNotificationsEnabled = 'Notification' in window && Notification.permission === 'granted';
function chatEnableNotifications() {
  if (!('Notification' in window)) { toast('Уведомления не поддерживаются этим браузером', true); return; }
  if (Notification.permission === 'granted') { chatNotificationsEnabled = true; toast('Уведомления включены'); return; }
  if (Notification.permission === 'denied') { toast('Разреши уведомления для сайта в настройках браузера', true); return; }
  Notification.requestPermission().then(permission => {
    chatNotificationsEnabled = permission === 'granted';
    toast(chatNotificationsEnabled ? 'Уведомления включены' : 'Разрешение не выдано', !chatNotificationsEnabled);
  });
}
function chatNotify(title, body, tag, onClick) {
  if (!chatNotificationsEnabled || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag, icon: '/assets/logo.png', renotify: false });
    n.onclick = () => { window.focus(); onClick?.(); n.close(); };
  } catch (err) { console.warn('[chat] notification failed', err); }
}
function chatCallInviteMode(body) {
  // Match the marker even if a version/client added surrounding text or whitespace.
  const match = /CHEATLAB_CALL\s*:\s*(audio|video)/i.exec(String(body || ''));
  return match ? match[1].toLowerCase() : null;
}
function chatNotifyMessage(message) {
  const sender = message.nick || message.user?.nick || 'Новое сообщение';
  const mode = chatCallInviteMode(message.body);
  const body = mode ? (mode === 'video' ? 'Приглашение в видеозвонок' : 'Приглашение в аудиозвонок') : String(message.body || 'Вложение').slice(0, 120);
  chatNotify(mode ? 'Входящий звонок' : sender, mode ? `${sender}: ${body}. Откройте чат, чтобы присоединиться.` : body, `chat-message-${message.id}`, () => {});
}
function chatToggleDrawer() {
  document.querySelector('.messenger-drawer')?.remove();
  api('/api/chats').then(data => {
    const drawer = h('aside', { class: 'messenger-drawer', role: 'dialog', 'aria-label': 'Список переписок' },
      h('div', { class: 'messenger-drawer-head' }, h('strong', { text: 'Сообщения' }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Закрыть', onclick: () => drawer.remove() }, icon('x','i'))),
      h('a', { class: 'messenger-drawer-new', href: '/chat' }, icon('square-pen','i i-sm'), ' Новое сообщение'),
      ...(data.chats || []).map(item => h('a', { class: 'messenger-drawer-row', href: `/chat/${item.id}` },
        h('span', { class: 'messenger-drawer-name', text: item.title || 'Личный чат' }),
        item.unread ? h('span', { class: 'chat-badge', text: String(item.unread) }) : null,
      )),
    );
    drawer.addEventListener('click', e => { if (e.target === drawer) drawer.remove(); });
    document.body.append(drawer);
  }).catch(err => toast(err.message || 'Не удалось загрузить переписки', true));
}

/**
 * Opens the live connection for a room.
 *
 * The ticket exists because a browser cannot attach the session header to a
 * WebSocket handshake. It is exchanged over an ordinary authenticated POST, used
 * once, and expires in a minute - so a ticket that leaks in a log is worthless
 * almost immediately, unlike a session token in a query string.
 */
async function chatConnect(convId) {
  const existing = chatSockets.get(convId);
  if (existing?.ws && [WebSocket.CONNECTING, WebSocket.OPEN].includes(existing.ws.readyState)) return;
  if (chatConnectPending.has(convId) || Date.now() < (chatTicketRetryAt.get(convId) || 0)) return;
  chatConnectPending.add(convId);
  chatClose(convId);
  let grant;
  try {
    grant = await api(`/api/chats/${convId}/ticket`, { method: 'POST' });
  } catch (err) {
    // Do not fail silently: a ticket/API error used to leave the UI saying
    // "reconnecting" forever while polling retried the request every second.
    console.warn('[chat] WebSocket ticket request failed', err);
    const attempts = Math.min((chatReconnectAttempts.get(convId) || 0) + 1, 6);
    const delay = Math.min(1500 * (2 ** (attempts - 1)), 30000);
    chatReconnectAttempts.set(convId, attempts);
    chatTicketRetryAt.set(convId, Date.now() + delay);
    if (chatRoom?.id === convId) { chatRoom.live = false; chatRender('keep'); }
    setTimeout(() => {
      if (chatRoom?.id === convId) chatConnect(convId);
    }, delay);
    chatConnectPending.delete(convId);
    return;
  }
  chatConnectPending.delete(convId);
  chatTicketRetryAt.delete(convId);
  if (!grant || typeof grant.ticket !== 'string' || !grant.ticket ||
      typeof grant.url !== 'string' || !grant.url.trim() ||
      chatRoom?.id !== convId) {
    console.warn('[chat] WebSocket ticket response is incomplete', {
      hasGrant: !!grant, hasTicket: !!grant?.ticket,
      hasUrl: typeof grant?.url === 'string' && !!grant.url.trim(),
    });
    return;
  }

  // The API lives on another origin from the page, so the socket has to be built
  // from the API's origin rather than the page's - and http has to become ws,
  // which is why the path comes from the server instead of being assembled here.
  const base = (API || '').replace(/^http/, 'ws') || location.origin.replace(/^http/, 'ws');
  const query = new URLSearchParams({ id: convId, t: grant.ticketId, ticket: grant.ticket });
  let ws;
  try {
    const socketUrl = new URL(grant.url, API || location.origin);
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    for (const [key, value] of query) socketUrl.searchParams.set(key, value);
    ws = new WebSocket(socketUrl.toString());
  } catch (err) {
    console.warn('[chat] WebSocket URL failed', err);
    if (chatRoom?.id === convId) { chatRoom.live = false; chatRender('keep'); }
    return;
  }
  const entry = { ws, timer: null, handshakeTimer: null, attempts: chatReconnectAttempts.get(convId) || 0 };
  chatSockets.set(convId, entry);
  // A WebSocket can remain CONNECTING forever on some failed handshakes.
  // Force a close so the normal bounded reconnect path can run.
  entry.handshakeTimer = setTimeout(() => {
    if (ws.readyState === WebSocket.CONNECTING) {
      console.warn('[chat] WebSocket handshake timed out');
      try { ws.close(); } catch { /* already closed */ }
    }
  }, 12000);

  ws.onmessage = (ev) => {
    let frame;
    try {
      frame = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (!frame || typeof frame !== 'object' || chatRoom?.id !== convId) return;
    // "stale" means something was stored while this room had no subscribers, so
    // the socket cannot say what - history is re-read once rather than guessed at.
    if (frame.t === 'stale') { chatOpen(convId); return; }
    if (frame.t === 'call') { chatCallSignal(frame); return; }
    if (frame.t !== 'msg' || !frame.m) return;
    if (frame.m.userId !== account?.id) chatNotifyMessage(frame.m);
    chatAdd(frame.m);
  };

  ws.onopen = () => {
    if (entry.handshakeTimer) clearTimeout(entry.handshakeTimer);
    entry.handshakeTimer = null;
    entry.open = true;
    entry.attempts = 0;
    chatReconnectAttempts.delete(convId);
    if (chatRoom?.id !== convId) return;
    chatRoom.live = true;
    // A socket that had to be re-opened missed everything said while it was
    // down - the room does not replay it - so history is read again once here.
    // The first connection needs no re-read: chatOpen just fetched it.
    if (chatRoom.connects++ > 0) chatOpen(convId, { keepSocket: true });
  };

  ws.onclose = (event) => {
    if (entry.handshakeTimer) clearTimeout(entry.handshakeTimer);
    entry.handshakeTimer = null;
    if (chatSockets.get(convId) !== entry) return;
    console.warn('[chat] WebSocket closed', { code: event.code, reason: event.reason, clean: event.wasClean });
    chatSockets.delete(convId);
    entry.open = false;
    if (chatRoom?.id === convId) chatRoom.live = false;
    // Only reconnect while the room is still on screen: a background tab must
    // not keep a socket open, and neither must a room the user has left.
    if (chatRoom?.id !== convId) return;
    const attempts = Math.min((entry.attempts || 0) + 1, 6);
    const delay = Math.min(1500 * (2 ** (attempts - 1)), 30000);
    entry.timer = setTimeout(() => {
      if (chatRoom?.id === convId) chatConnect(convId);
    }, delay);
    entry.attempts = attempts;
    chatReconnectAttempts.set(convId, attempts);
    if (chatRoom?.id === convId) { chatRoom.live = false; chatRender('keep'); }
  };
  ws.onerror = (event) => { console.warn('[chat] WebSocket transport error', event); };
}

/**
 * HTTP fallback for messages missed while the WebSocket is reconnecting.
 * The cursor means this asks for only new rows, not the full conversation.
 */
function chatStopPolling() {
  if (chatPollTimer) clearTimeout(chatPollTimer);
  chatPollTimer = null;
  chatPollRoomId = null;
}
async function chatPollOnce(convId) {
  if (chatPollBusy || chatRoom?.id !== convId) return;
  chatPollBusy = true;
  try {
    const last = chatMessages[chatMessages.length - 1];
    const params = new URLSearchParams({
      after: String(last?.createdAt || 0),
      afterId: String(last?.id || ''),
      limit: '60',
    });
    const data = await api(`/api/chats/${convId}?${params.toString()}`);
    if (chatRoom?.id !== convId) return;
    const oldChat = JSON.stringify(chatRoom.chat);
    if (data.chat) chatRoom.chat = data.chat;
    for (const message of data.messages || []) {
      if (!chatMessages.some((item) => item.id === message.id)) {
        if (message.userId !== account?.id) chatNotifyMessage(message);
        chatAdd(message, convId);
      }
    }
    if (data.chat && oldChat !== JSON.stringify(data.chat) && !(data.messages || []).length) {
      chatRender('keep');
    }
    const socket = chatSockets.get(convId)?.ws;
    if (!socket || socket.readyState === WebSocket.CLOSED) chatConnect(convId);
  } catch (err) {
    // Keep the heartbeat alive after a transient network or API error.
    console.warn('[chat] sync poll failed', err);
  } finally {
    chatPollBusy = false;
  }
}
function chatStartPolling(convId) {
  if (chatPollRoomId === convId && chatPollTimer) return;
  chatStopPolling();
  chatPollRoomId = convId;
  const tick = async () => {
    if (chatRoom?.id !== convId || !document.querySelector('.chat-log')) {
      chatStopPolling();
      return;
    }
    if (document.visibilityState === 'visible') await chatPollOnce(convId);
    if (chatRoom?.id === convId && document.querySelector('.chat-log')) {
      chatPollTimer = setTimeout(tick, 1000);
    } else {
      chatStopPolling();
    }
  };
  chatPollTimer = setTimeout(tick, 1000);
}

// A laptop that was asleep comes back with its socket already dead and no error
// worth reporting, so the room is re-opened when the tab becomes visible again or
// the network returns. Both are cheap: one ticket, and only if nothing is open.
addEventListener('online', () => { if (chatRoom?.id && !chatSockets.has(chatRoom.id)) chatConnect(chatRoom.id); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (chatRoom?.id && !chatSockets.has(chatRoom.id)) chatConnect(chatRoom.id);
});

/**
 * Reads one page of history and draws the room.
 *
 * `keepSocket` re-reads history without touching the connection, which is what a
 * reconnect needs: the socket is already open, and minting another ticket would
 * throw away the one that just worked.
 */
async function chatOpen(convId, { keepSocket = false } = {}) {
  if (!convId) return;
  if (chatRoom?.id && chatRoom.id !== convId && chatCall) chatCallEnd(true);
  if (!keepSocket) {
    chatStopPolling();
    chatClose(chatRoom?.id);
    chatRoom = { id: convId, connects: 0, live: false };
    chatMessages = [];
    chatBacklog = true;
    // A draft belongs to the conversation it was written in. Carrying it into the
    // next room would post one person's unfinished thought to somebody else.
    chatDraft = '';
    chatPicks = [];
  }
  chatLog = null;

  let data;
  try {
    data = await api(`/api/chats/${convId}?limit=60`);
  } catch (err) {
    $view.replaceChildren(h('div', { class: 'notice' }, icon('alert'), h('span', { text: err.message || 'чат недоступен' })));
    return;
  }
  if (chatRoom?.id !== convId) return;

  chatRoom.chat = data.chat;
  // History arrives newest first and is drawn bottom-up, so it is reversed once
  // here instead of the client sorting on every render.
  chatMessages = (data.messages || []).slice().reverse();
  chatBacklog = !!data.hasMore;
  chatClearMissed();
  // The paging cursor is the oldest message on screen, and it is what the next
  // "earlier" request walks back from.
  chatOlder = chatMessages[0]?.id || null;

  chatRender();
  chatMarkRead(convId);
  if (!keepSocket) chatConnect(convId);
  chatStartPolling(convId);
}

/** Clears the unread badge the moment a room is actually read. */
async function chatMarkRead(convId) {
  try {
    await api(`/api/chats/${convId}/read`, { method: 'POST' });
    const row = document.querySelector(`[data-chat="${convId}"]`);
    row?.classList.remove('is-unread');
    row?.querySelector('.chat-badge')?.remove();
  } catch { /* the badge is cosmetic; it is corrected on the next list load */ }
}

/** Pulls the previous page of history, for the button above the log. */
async function chatOlderPage() {
  if (!chatBacklog || !chatOlder || !chatRoom) return;
  try {
    const data = await api(`/api/chats/${chatRoom.id}?limit=40&before=${encodeURIComponent(chatOlder)}`);
    const page = (data.messages || []).slice().reverse();
    if (!page.length) { chatBacklog = false; chatRender(); return; }
    chatOlder = page[0].id;
    chatMessages = page.concat(chatMessages);
    chatRender();
  } catch {
    chatBacklog = false;
    chatRender();
  }
}

/**
 * Adds one message to the open room and repaints.
 *
 * The same row arrives from two directions - the answer to the sender's own post
 * and the frame the Durable Object fans out - so every row is checked by id
 * before it is added. Without that, sending a message paints it twice.
 *
 * `convId` is the room the row belongs to, and it is not assumed to be the open
 * one. A post takes a round trip, and the reader may well have opened a different
 * conversation in the time it took; painting their message into that one would
 * show a person words they never wrote in a room they never spoke in.
 */
function chatAdd(msg, convId = chatRoom?.id) {
  if (!msg || !msg.id || !convId) return;
  if (!chatRoom || chatRoom.id !== convId) return;
  if (chatMessages.some((x) => x.id === msg.id)) return;
  chatMessages.push(msg);
  chatMessages.sort((a, b) => a.createdAt - b.createdAt);
  // New rows land at the bottom, so the view stays where it is: a reader who has
  // scrolled up into history is not yanked back down by someone talking.
  const atBottom = !chatLog
    || chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 60;
  // Read up the screen: remember where the unread part starts so the log can mark
  // it, and how much of it there is so the reader can be told without scrolling.
  // The reader's own messages do not count - they were not told anything.
  if (!atBottom && msg.userId !== account?.id) {
    chatMissed += 1;
    if (!chatUnreadFrom) chatUnreadFrom = msg.id;
  }
  chatRender('keep');
  if (atBottom && chatLog) chatLog.scrollTop = chatLog.scrollHeight;
}

/**
 * Sends one message, and the file that goes with it if there is one.
 *
 * The two are separate requests because the message has to exist before a file
 * can hang off it. That means a file on its own is a message with no words, and
 * an upload that fails has left an empty row behind - so the row is taken back
 * down here rather than left in the room as a bubble with nothing in it. The
 * retraction only touches a message this send created, and only while it is
 * still empty.
 */
async function chatSend(text, files = []) {
  const convId = chatRoom?.id;
  const body = String(text || '').slice(0, 2000);
  const attachments = (Array.isArray(files) ? files : files ? [files] : []).slice(0, 4);
  if (!convId || (!body.trim() && !attachments.length)) return false;
  let saved;
  try {
    saved = await api(`/api/chats/${convId}/messages`, {
      method: 'POST',
      // `attach` is what tells the server an empty body is deliberate and a file
      // is coming, rather than a mistake worth refusing.
      body: { body, attach: attachments.length > 0 },
    });
    // Painted from the answer, not waited for on the socket. The fan-out is best
    // effort by design - the Durable Object can be asleep, upgrading or restarting
    // - and the message is already stored either way. Painting only on the frame
    // would let a dropped push swallow a message the server accepted, and the
    // sender would watch their words vanish from their own room.
    //
    // `chatAdd` ignores a row for a room that is no longer open, and a message the
    // sender left the room while it was in flight belongs to that old room.
    if (saved?.message) {
      chatAdd(saved.message, convId);
      if (body.includes('💩')) {
        try {
          const sound = new Audio('/perdezh-pikselia-1794288084894-9e6nx-volume-1794288126954-4mbgi-volume.mp3');
          sound.volume = 1;
          sound.play().catch(() => {});
        } catch { /* sound is optional; never block sending */ }
      }
    }
  } catch (err) {
    toast(err.message || 'не отправлено', true);
    return false;
  }

  if (!attachments.length || !saved?.message) return true;
  let uploaded = 0;
  for (const file of attachments) {
    try {
      const up = await api(`/api/chats/${convId}/messages/${saved.message.id}/files`, {
        method: 'POST', body: file, headers: { 'x-filename': encodeURIComponent(file.name) },
      });
      chatAttachFile(saved.message.id, up.file, convId);
      uploaded++;
    } catch (err) {
      toast(`${file.name}: ${err.message || 'файл не загрузился'}`, true);
      if (!body.trim() && uploaded === 0) await chatRetract(saved.message.id, convId);
      return !!body.trim() || uploaded > 0;
    }
  }
  return true;
}

/** Hangs an uploaded file on a message that is already drawn. */
function chatAttachFile(messageId, file, convId = chatRoom?.id) {
  if (!chatRoom) return;
  chatMessages = chatMessages.map((m) => (
    m.id === messageId ? { ...m, files: [...(m.files || []), file] } : m
  ));
  chatRender('keep');
}

/**
 * Takes down a message this tab just sent, for a send that did not finish.
 *
 * The room is named rather than read from the open tab, for the same reason as
 * above: an upload can fail after the reader has moved on, and a retraction sent
 * to whatever room happens to be open would delete the wrong thing or nothing.
 */
async function chatRetract(messageId, convId = chatRoom?.id) {
  if (!convId) return;
  try {
    await api(`/api/chats/${convId}/messages/${messageId}`, { method: 'DELETE' });
    if (!chatRoom) return;
    chatMessages = chatMessages.filter((m) => m.id !== messageId);
    chatRender('keep');
  } catch { /* the empty row stays; history is authoritative and it is visible */ }
}

/** One message line. The body is a text node, never markup. */
function chatBubble(m, grouped = false) {
  const mine = account && m.userId === account.id;
  const callMode = chatCallInviteMode(m.body) || 'audio';
  const callInvite = !m.deleted && !!chatCallInviteMode(m.body);
  const callExpired = callInvite && m.createdAt && Date.now() - Number(m.createdAt) > 2 * 60 * 60 * 1000;
  const when_ = m.createdAt ? ago(m.createdAt) : '';
  // A run of messages from one person names them once. Repeating the name above
  // every line of a paragraph they are typing turns the log into a list of forms.
  const stamp = m.createdAt
    ? h('time', { class: 'chat-time', text: when_, title: new Date(m.createdAt).toLocaleString('ru-RU') })
    : null;
  return h('div', { class: `chat-msg${mine ? ' is-mine' : ''}${grouped ? ' is-grouped' : ''}` },
    h('div', { class: 'chat-msg-head' },
      grouped ? null : h('span', { class: 'chat-nick', text: m.nick || '—' }),
      stamp,
      // The author can always retract; a moderator can too. The flag comes from
      // the server, and the server re-checks it - a hidden button is not the
      // control, it is only the affordance.
      (mine || chatRoom?.chat?.rights?.canManage) && !m.deleted
        ? h('button', {
          class: 'chat-del', type: 'button', title: 'Удалить', 'aria-label': 'Удалить сообщение',
          onClick: async () => {
            try {
              await api(`/api/chats/${chatRoom.id}/messages/${m.id}`, { method: 'DELETE' });
              chatMessages = chatMessages.map((x) => (x.id === m.id ? { ...x, deleted: true, body: '' } : x));
              chatRender();
            } catch (err) { toast(err.message || 'не удалено', true); }
          },
        }, icon('trash', 'i i-sm'))
        : null,
    ),
    m.deleted
      ? h('p', { class: 'chat-body is-deleted', text: 'сообщение удалено' })
      : callInvite
        ? h('div', { class: 'chat-call-invite-message' },
            h('div', { class: 'chat-call-invite-title' },
              icon(callMode === 'video' ? 'video' : 'phone', 'i i-sm'),
              callMode === 'video' ? 'Видеозвонок' : 'Аудиозвонок'),
            h('p', { class: 'chat-body', text: mine ? 'Вы отправили приглашение в звонок.' : 'Вас пригласили в звонок. Можно присоединиться прямо из переписки.' }),
            callExpired
              ? h('span', { class: 'chat-call-invite-expired', text: 'Приглашение устарело' })
              : mine
                ? h('span', { class: 'chat-call-invite-expired', text: 'Приглашение сохранено в истории чата' })
                : h('button', { class: 'btn btn-primary chat-call-join', type: 'button', onClick: async () => {
                    if (chatCall) { toast('Сначала завершите текущий звонок', true); return; }
                    chatCall = { convId: chatRoom?.id, mode: callMode, initiator: false, initiatorId: m.userId, incoming: true, active: false, accepting: false, peers: new Map(), remoteStreams: new Map(), pendingIce: new Map(), status: 'Подключение к звонку…' };
                    chatCallRender();
                    await chatCallAccept();
                  } }, icon('phone-call', 'i i-sm'), ' Присоединиться'),
          )
        : h('p', { class: 'chat-body', text: m.body || '' }),
    m.game ? h('a', { class: 'chat-game', href: `/games/${m.game.id}` },
      m.game.cover ? h('img', { class: 'chat-game-cover', src: m.game.cover, alt: '', loading: 'lazy' }) : null,
      h('span', { text: m.game.name || `Игра ${m.game.id}` }),
    ) : null,
    (m.files || []).length ? h('div', { class: 'chat-files' },
      ...m.files.map((f) => /^image\//i.test(f.mime || '')
        ? h('a', { class: 'chat-image-file', href: f.url, target: '_blank', rel: 'noopener' }, h('img', { src: f.url, alt: f.name, loading: 'lazy' }), h('span', { text: f.name }))
        : h('a', { class: 'chat-file', href: f.url, target: '_blank', rel: 'noopener' }, icon('file', 'i i-sm'), h('span', { text: `${f.name} · ${bytes(f.size)}` }))),
    ) : null,
  );
}

/**
 * The message bubbles, plus the lines a reader needs to navigate them: a date
 * whenever the day turns over, and a marker at the first message they missed.
 *
 * These are drawn here rather than inside the log so the ordering rules stay in
 * one place. Grouping is decided by `sameRun`, which looks at the message before
 * the one being drawn - so a re-render or an older page arriving keeps the same
 * answer without any state to carry.
 */
function chatRows() {
  const out = [];
  let prev = null;
  let prevDay = null;
  for (const m of chatMessages) {
    const day = dayKey(m.createdAt);
    if (day !== prevDay) {
      out.push(h('div', { class: 'chat-day', text: dayLabel(m.createdAt) }));
      prevDay = day;
      prev = null;
    }
    if (m.id === chatUnreadFrom) {
      out.push(h('div', { class: 'chat-new' }, h('span', { text: 'Непрочитанные' })));
    }
    out.push(chatBubble(m, sameRun(prev, m)));
    prev = m;
  }
  return out;
}

/**
 * Posts whatever is in the composer and clears it.
 *
 * Enter and the send button both land here, so the two can never disagree about
 * what counts as a send. `roomId` is checked after the round trip because the
 * reader is allowed to leave mid-send, and restoring a draft into a conversation
 * they are no longer reading would be worse than losing it.
 */
async function sendComposer(roomId) {
  // The field is read rather than the draft, because it is the one thing the
  // browser has actually been given: autofill and paste can fill it without an
  // input event ever firing, and the words that end up posted should be the words
  // in the box the reader is looking at.
  const text = chatField ? chatField.value : chatDraft;
  const file = chatPicks.slice();
  // Cleared straight away so a slow send does not feel stuck, and put back if the
  // words really did not go anywhere. The file goes back with them: it is the
  // same send that failed.
  //
  // The state is what gets restored, not the field. This node is about to be
  // thrown away by the render below, so writing to it would restore nothing.
  chatDraft = '';
  chatPicks = [];
  chatRender('keep');
  if (!(await chatSend(text, file)) && chatRoom?.id === roomId) {
    chatDraft = text;
    chatPicks = file;
    chatRender('keep');
    chatField?.focus?.();
  }
}

/**
 * Grows the composer with its content, up to a point.
 *
 * An unbounded textarea pushes the send button off the screen on a long message,
 * which is the moment the reader most needs to see it.
 */
function chatAutoGrow(el) {
  if (!el || !el.style) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight || 0, 160)}px`;
}


/* WebRTC calls use the authenticated room socket only for signalling. Media is
   peer-to-peer; no camera or microphone is opened until the user starts/accepts. */
let chatCall = null;
function chatCallSend(to, kind, data = {}) {
  const ws = chatSockets.get(chatRoom?.id)?.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) { toast('Связь с чатом ещё подключается', true); return false; }
  ws.send(JSON.stringify({ t: 'call', to: to || undefined, k: kind, data }));
  return true;
}
function chatCallRender() {
  document.querySelector('.chat-call-layer')?.remove();
  const c = chatCall;
  if (!c) return;
  const media = h('div', { class: 'chat-call-media' });
  if (c.localStream) {
    const local = h('video', { autoplay: true, muted: true, playsinline: true });
    local.srcObject = c.localStream;
    media.append(local);
  }
  for (const [id, stream] of c.remoteStreams || []) {
    const video = h('video', { autoplay: true, playsinline: true, controls: false, title: 'Участник звонка' });
    video.srcObject = stream;
    media.append(video);
  }
  const controls = [];
  if (c.incoming) {
    controls.push(h('button', { class: 'btn btn-primary', type: 'button', disabled: !!c.accepting, onclick: chatCallAccept }, c.accepting ? 'Подключение…' : 'Принять'));
    controls.push(h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { const id = c.initiatorId; if (id) chatCallSend(id, 'reject'); chatCallEnd(false); } }, 'Отклонить'));
  } else {
    if (c.active) controls.push(h('button', { class: 'btn btn-ghost', type: 'button', onclick: chatCallShare }, icon('monitor-up','i i-sm'), ' Экран'));
    controls.push(h('button', { class: 'btn btn-danger', type: 'button', onclick: () => chatCallEnd(true) }, icon('phone-off','i i-sm'), ' Завершить'));
  }
  const layer = h('section', { class: 'chat-call-layer', role: 'dialog', 'aria-label': 'Звонок' },
    h('div', { class: 'chat-call-head' },
      h('strong', { text: c.incoming ? 'Входящий звонок' : c.mode === 'video' ? 'Видеозвонок' : 'Аудиозвонок' }),
      h('span', { class: 'chat-call-state', text: c.status || 'Подключение…' }),
    ),
    media,
    h('div', { class: 'chat-call-controls' }, ...controls),
    h('p', { class: 'chat-call-note', text: 'Камера и микрофон используются только во время звонка. Передача медиа идёт напрямую между участниками; демонстрация экрана доступна в поддерживаемых браузерах.' }),
  );
  document.body.append(layer);
}
async function chatCallMedia(mode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Браузер не поддерживает доступ к камере и микрофону');
  return navigator.mediaDevices.getUserMedia({ audio: true, video: mode === 'video' ? { facingMode: 'user' } : false });
}

async function chatCallIceServers(convId) {
  const fallback = [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
  ];
  try {
    const result = await api(`/api/chats/${encodeURIComponent(convId)}/ice`);
    if (Array.isArray(result.iceServers) && result.iceServers.length) {
      return result.iceServers;
    }
  } catch (err) {
    console.warn('[call] TURN config unavailable; trying STUN only', err);
  }
  return fallback;
}

async function chatCallCreateOffer(peerId) {
  const c = chatCall;
  if (!c || !peerId || peerId === account?.id || c.peers.has(peerId)) return;
  const pc = await chatCallPeer(peerId);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  chatCallSend(peerId, 'offer', { sdp: pc.localDescription.sdp });
}
async function chatCallStart(mode) {
  if (!chatRoom?.id || chatRoom.chat?.kind === 'channel') return;
  if (chatCall) { toast('Сначала завершите текущий звонок', true); return; }
  const convId = chatRoom.id;
  let stream;
  try {
    const iceServers = await chatCallIceServers(convId);
    stream = await chatCallMedia(mode);
    if (chatRoom?.id !== convId) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    // Save the invitation before live signalling so a participant who opens
    // this room a little later can still join the active call.
    const invitationSaved = await chatSend(`[[CHEATLAB_CALL:${mode}]]`);
    if (!invitationSaved) throw new Error('Не удалось отправить приглашение в чат');
    chatCall = {
      convId, mode, initiator: true, incoming: false, active: false,
      iceServers, localStream: stream, peers: new Map(), remoteStreams: new Map(), pendingIce: new Map(),
      status: 'Приглашение отправлено · ожидаем участников…',
    };
    chatCallRender();
    await chatCallSendReady('', 'invite', { mode });
  } catch (err) {
    for (const track of stream?.getTracks() || []) track.stop();
    if (chatCall?.convId === convId) await chatCallEnd(false);
    toast(err.message || 'Не удалось начать звонок', true);
  }
}
async function chatCallSendReady(to, kind, data = {}, timeout = 8000) {
  const id = chatRoom?.id;
  const deadline = Date.now() + timeout;
  while (id && chatRoom?.id === id && Date.now() < deadline) {
    const ws = chatSockets.get(id)?.ws;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ t: 'call', to: to || undefined, k: kind, data }));
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  throw new Error('Нет соединения с чатом. Обновите переписку и попробуйте ещё раз.');
}
async function chatCallAccept() {
  const c = chatCall;
  if (!c?.incoming || c.accepting) return;
  c.accepting = true; c.status = 'Подготавливаем защищённое соединение…'; chatCallRender();
  try {
    c.iceServers = await chatCallIceServers(c.convId);
    c.localStream = await chatCallMedia(c.mode);
    await chatCallSendReady(c.initiatorId, 'accept');
    c.incoming = false; c.active = true; c.status = 'Согласуем соединение…';
    chatCallRender();
  } catch (err) {
    for (const track of c.localStream?.getTracks() || []) track.stop();
    c.localStream = null; c.accepting = false; c.status = 'Не удалось принять звонок'; chatCallRender();
    toast(err.message || 'Не удалось подключить камеру/микрофон', true);
  }
}
async function chatCallPeer(peerId) {
  const c = chatCall;
  if (!c || c.peers.has(peerId)) return c?.peers.get(peerId);
  const pc = new RTCPeerConnection({
    iceServers: c.iceServers?.length ? c.iceServers : [
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
    ],
  });
  const stream = new MediaStream();
  c.remoteStreams.set(peerId, stream);
  const localTracks = c.localStream?.getTracks() || [];
  for (const track of localTracks) pc.addTrack(track, c.localStream);
  if (!localTracks.some(track => track.kind === 'video')) pc.addTransceiver('video', { direction: 'sendrecv' });
  pc.ontrack = (event) => {
    const target = c.remoteStreams.get(peerId);
    if (target && !target.getTracks().some(t => t.id === event.track.id)) target.addTrack(event.track);
    chatCallRender();
  };
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const candidate = event.candidate.toJSON ? event.candidate.toJSON() : {
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
        usernameFragment: event.candidate.usernameFragment,
      };
      chatCallSend(peerId, 'ice', candidate);
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') c.status = 'Звонок подключён';
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') c.status = 'Проблема соединения';
    chatCallRender();
  };
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'checking') c.status = 'Проверяем сетевой маршрут…';
    if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') c.status = 'Звонок подключён';
    if (pc.iceConnectionState === 'disconnected') c.status = 'Связь прервалась · пытаемся восстановить…';
    if (pc.iceConnectionState === 'failed') {
      const hasTurn = (c.iceServers || []).some((server) =>
        (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) => /^(turn|turns):/i.test(String(url))));
      c.status = hasTurn ? 'Не удалось установить сетевое соединение' : 'Сети не соединились · требуется TURN';
    }
    chatCallRender();
  };
  pc.onicecandidateerror = (event) => console.warn('[call] ICE candidate error', {
    code: event.errorCode, text: event.errorText, url: event.url,
  });
  c.peers.set(peerId, pc);
  return pc;
}
async function chatCallSignal(frame) {
  const from = frame.from, c = chatCall;
  if (!from || from === account?.id) return;
  if (frame.k === 'invite') {
    if (c) { chatCallSend(from, 'reject'); return; }
    chatNotify('Входящий звонок', frame.data?.mode === 'video' ? 'Видеозвонок' : 'Аудиозвонок', 'chat-incoming-call', () => chatCallRender());
    if (navigator.vibrate) navigator.vibrate([180, 90, 180]);
    chatCall = { convId: chatRoom?.id, mode: frame.data?.mode === 'video' ? 'video' : 'audio', initiator: false, initiatorId: from, incoming: true, active: false, peers: new Map(), remoteStreams: new Map(), pendingIce: new Map(), status: 'Вас приглашают в звонок' };
    chatCallRender(); return;
  }
  if (!c || c.convId !== chatRoom?.id) return;
  if (frame.k === 'accept' && c.initiator) {
    c.active = true; c.status = 'Участник подключается…';
    try {
      // The caller offers to the newcomer. The newcomer also receives the list
      // of already-connected peers and creates the remaining mesh links, so a
      // group call is genuinely shared rather than a host-only star.
      const existingPeers = [...c.peers.keys()].filter((id) => id !== from);
      const pc = await chatCallPeer(from);
      chatCallSend(from, 'peers', { peerIds: existingPeers });
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      chatCallSend(from, 'offer', { sdp: pc.localDescription.sdp });
      c.status = 'Подключаем участников…';
      chatCallRender();
    } catch (err) { toast(err.message || 'Не удалось создать соединение', true); }
    return;
  }
  if (frame.k === 'peers' && !c.initiator) {
    const peerIds = Array.isArray(frame.data?.peerIds) ? frame.data.peerIds.slice(0, 20) : [];
    try {
      for (const peerId of peerIds) {
        if (peerId === account?.id || peerId === c.initiatorId || c.peers.has(peerId)) continue;
        await chatCallCreateOffer(peerId);
      }
    } catch (err) {
      console.warn('[call] group mesh negotiation failed', err);
      toast(err.message || 'Не удалось подключить участника группы', true);
    }
    return;
  }
  if (frame.k === 'reject') { c.status = 'Кто-то отклонил вызов'; chatCallRender(); return; }
  if (frame.k === 'end-call') {
    chatCallEnd(false);
    return;
  }
  if (frame.k === 'end') {
    const pc = c.peers.get(from); pc?.close(); c.peers.delete(from); c.remoteStreams.delete(from);
    c.pendingIce.delete(from);
    if (!c.peers.size && !c.initiator) chatCallEnd(false);
    else { c.status = 'Участник вышел'; chatCallRender(); }
    return;
  }
  try {
    if (frame.k === 'offer') {
      const pc = await chatCallPeer(from);
      await pc.setRemoteDescription({ type: 'offer', sdp: frame.data.sdp });
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      chatCallSend(from, 'answer', { sdp: pc.localDescription.sdp });
      for (const candidate of c.pendingIce.get(from) || []) await pc.addIceCandidate(candidate);
      c.pendingIce.delete(from); c.active = true; c.status = 'Звонок подключается…'; chatCallRender();
    } else if (frame.k === 'answer') {
      const pc = c.peers.get(from); if (!pc) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: frame.data.sdp });
      for (const candidate of c.pendingIce.get(from) || []) await pc.addIceCandidate(candidate);
      c.pendingIce.delete(from); c.status = 'Звонок подключён'; chatCallRender();
    } else if (frame.k === 'ice') {
      const candidate = {
        candidate: frame.data.candidate,
        sdpMid: frame.data.sdpMid,
        sdpMLineIndex: frame.data.sdpMLineIndex,
        usernameFragment: frame.data.usernameFragment,
      };
      const pc = c.peers.get(from);
      if (pc?.remoteDescription) await pc.addIceCandidate(candidate);
      else { const queue = c.pendingIce.get(from) || []; queue.push(candidate); c.pendingIce.set(from, queue); }
    }
  } catch (err) { console.warn('call signalling failed', err); }
}
async function chatCallShare() {
  const c = chatCall;
  if (!c?.active) return;
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('Демонстрация экрана не поддерживается этим браузером', true); return; }
  try {
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const track = screen.getVideoTracks()[0]; if (!track) return;
    const senders = [...c.peers.values()].map(pc => pc.getSenders().find(s => s.track?.kind === 'video') || pc.getTransceivers().find(t => t.receiver?.track?.kind === 'video')?.sender);
    for (let i = 0; i < c.peers.size; i++) {
      const sender = senders[i];
      if (sender) await sender.replaceTrack(track);
    }
    c.screenStream = screen; c.status = 'Вы демонстрируете экран'; chatCallRender();
    track.onended = async () => {
      const camera = c.localStream?.getVideoTracks?.()[0] || null;
      for (const pc of c.peers.values()) {
        const sender = pc.getSenders().find(s => s.track?.kind === 'video') || pc.getTransceivers().find(t => t.receiver?.track?.kind === 'video')?.sender;
        if (sender) await sender.replaceTrack(camera);
      }
      c.screenStream = null; c.status = 'Демонстрация завершена'; chatCallRender();
    };
  } catch (err) { if (err.name !== 'NotAllowedError') toast(err.message || 'Не удалось включить трансляцию', true); }
}
async function chatCallEnd(notify = true) {
  const c = chatCall; if (!c) return;
  if (notify) {
    // Ending the host's call closes the meeting for everyone. A regular
    // participant leaving only removes that participant's mesh links.
    chatCallSend('', c.initiator ? 'end-call' : 'end');
  }
  for (const pc of c.peers.values()) pc.close();
  for (const track of c.localStream?.getTracks() || []) track.stop();
  for (const track of c.screenStream?.getTracks() || []) track.stop();
  chatCall = null; document.querySelector('.chat-call-layer')?.remove();
}

/**
 * Draws the open room.

 * The whole log is replaced rather than patched. That is affordable because the
 * page is capped at a few hundred rows and it removes a whole class of bug where
 * a re-render leaves a node that was deleted, or duplicates a row that is still
 * in the list. The scroll position is restored afterwards, so a re-render while
 * reading history does not throw the reader back to the newest message.
 */
function chatRender(scroll = 'bottom') {
  if (!chatRoom?.chat) return;
  const chat = chatRoom.chat;

  // Remembered before the nodes are rebuilt: after the swap the old log is gone,
  // so its geometry has to be taken first.
  const prev = chatLog;
  const prevTop = prev ? prev.scrollTop : 0;
  const prevHeight = prev ? prev.scrollHeight : 0;
  const keepTop = scroll === 'keep' && prev;

  const list = h('div', { class: 'chat-msgs' },
    chatBacklog
      ? h('button', { class: 'chat-more', type: 'button', onClick: chatOlderPage }, 'Показать ранние')
      : null,
    ...chatRows(),
  );

  chatField = h('textarea', {
    id: 'chat-input', class: 'chat-input chat-field', rows: '1', autocomplete: 'off',
    placeholder: chat.rights?.canPost ? 'Сообщение…' : 'Только чтение',
    disabled: !chat.rights?.canPost, maxlength: '2000',
    value: chatDraft,
    oninput: (e) => { chatDraft = e.target.value; chatAutoGrow(e.target); },
    // Enter sends because a one-line box is what a conversation mostly is;
    // Shift+Enter is the way out for the times it is not. Without this the
    // textarea would swallow the send entirely.
    onkeydown: (e) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      e.preventDefault();
      sendComposer(chat.id);
    },
  });
  // A picture on its own is a message with no words, so the picker sits next to
  // the field rather than behind a menu. The file input is invisible and the
  // label is the button, which is what a keyboard and a screen reader get for
  // free - a bare icon would be an unlabelled control.
  const picker = chat.rights?.canPost
    ? h('label', { class: 'chat-attach' },
      icon('file', 'i i-sm'),
      h('span', { class: 'sr-only', text: 'Прикрепить файл' }),
      h('input', {
        type: 'file', class: 'sr-only', tabindex: '-1', multiple: true,
        accept: 'image/*,video/*,audio/*,.pdf,.txt,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx',
        onchange: async (e) => {
          const picked = [...(e.target?.files || [])].slice(0, 4 - chatPicks.length);
          e.target.value = '';
          if (!picked.length) return;
          const prepared = await Promise.all(picked.map(async (file) => (await downscaleImage(file)).file));
          if (chatRoom?.id !== chat.id) return;
          chatPicks = [...chatPicks, ...prepared].slice(0, 4);
          chatRender('keep');
        },
      }),
    )
    : null;
  const composer = h('form', {
    class: 'chat-composer',
    onSubmit: (e) => { e.preventDefault(); sendComposer(chat.id); },
  },
    chatPicks.length ? h('div', { class: 'chat-pending-list' }, ...chatPicks.map((file, index) => h('div', { class: 'chat-pending' },
      icon('file', 'i i-sm'), h('span', { text: `${file.name} · ${bytes(file.size)}` }),
      h('button', { class: 'chat-remove-file', type: 'button', title: 'Убрать файл', 'aria-label': `Убрать ${file.name}`,
        onclick: () => { chatPicks = chatPicks.filter((_, i) => i !== index); chatRender('keep'); } }, icon('x', 'i i-sm')),
    ))) : null,
    h('div', { class: 'chat-compose-row' }, picker, chatField),
    h('button', { class: 'btn btn-sm chat-send', type: 'submit', disabled: !chat.rights?.canPost }, icon('send', 'i i-sm'), ' Отправить'),
  );

  // A public channel can be read without joining it, and a reader who cannot post
  // gets the join button instead of a disabled composer with no explanation.
  const join = !chat.rights?.canPost && chat.discoverable && !chat.role
    ? h('button', {
      class: 'btn btn-sm', type: 'button',
      onClick: async (e) => {
        e.target.disabled = true;
        try {
          await api(`/api/chats/${chat.id}/members`, { method: 'POST', body: { userId: account.id } });
          await chatOpen(chat.id, { keepSocket: true });
        } catch (err) { toast(err.message || 'не удалось вступить', true); }
      },
    }, 'Вступить')
    : null;

  chatLog = h('div', { class: 'chat-log', id: 'chat-log' }, list);

  const kindLabel = chat.kind === 'channel' ? 'Канал' : chat.kind === 'group' ? 'Группа' : 'Личный чат';
  // The reader cannot tell a dropped socket from a quiet room, and the two ask
  // for opposite behaviour: one wants a reconnect, the other nothing at all.
  const live = h('span', { class: `chat-live${chatRoom.live ? ' is-on' : ''}` },
    h('i', { class: 'dot' }),
    h('span', { text: chatRoom.live ? 'в сети' : 'переподключение' }),
  );

  $view.replaceChildren(
    h('div', { class: 'page-head chat-top' },
      h('div', { class: 'chat-title' },
        h('h1', { text: chat.title || 'Чат' }),
        h('p', { class: 'page-sub' },
          h('span', { text: `${kindLabel} · участников: ${chat.members ?? '—'}` }),
          live,
        ),
      ),
      h('div', { class: 'chat-head-actions' },
        h('button', { class: 'icon-btn messenger-menu-btn', type: 'button', title: 'Переписки', 'aria-label': 'Открыть список переписок', onclick: chatToggleDrawer }, icon('menu','i')),
        h('button', { class: 'icon-btn', type: 'button', title: 'Включить уведомления', 'aria-label': 'Включить уведомления', onclick: chatEnableNotifications }, icon('bell','i')),
        chat.kind !== 'channel' && chat.rights?.canPost ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Аудиозвонок', onclick: () => chatCallStart('audio') }, icon('phone', 'i i-sm'), ' Позвонить') : null,
        chat.kind !== 'channel' && chat.rights?.canPost ? h('button', { class: 'btn btn-sm', type: 'button', title: 'Видеозвонок', onclick: () => chatCallStart('video') }, icon('video', 'i i-sm'), ' Видео') : null,
        h('a', { class: 'btn btn-sm btn-ghost', href: '/chat' }, 'К списку'),
      ),
    ),
    h('div', { class: 'chat-wrap' },
      // Floated over the log rather than below it: the point is to be reachable
      // from wherever the reader has scrolled to, and a bar pinned to the bottom
      // of the screen would be exactly where they are not looking.
      chatMissed
        ? h('button', {
          class: 'chat-jump', type: 'button',
          onClick: () => {
            chatClearMissed();
            chatRender('bottom');
            chatField?.focus?.();
          },
        }, chatMissed === 1 ? '1 новое' : `${chatMissed} новых`)
        : null,
      chatLog,
      join ? h('div', { class: 'chat-join' }, join) : composer,
    ),
  );

  // Set after the nodes are in the document: until then there is no height to
  // scroll to, and "bottom" would land in the middle of the first page.
  if (keepTop) {
    // An older page was prepended, so the message that was on screen has to stay
    // on screen - which means shifting down by however much was added above.
    chatLog.scrollTop = prevTop + (chatLog.scrollHeight - prevHeight);
  } else if (scroll === 'top') {
    chatLog.scrollTop = 0;
  } else {
    chatLog.scrollTop = chatLog.scrollHeight;
  }
}

/** Sidebar of rooms plus the ways to start a new one. */

function chatListView(data, banner) {
  const rows = (data.chats || []).map((c) => h('a', {
    class: `chat-row${c.unread ? ' is-unread' : ''}`, href: `/chat/${c.id}`, dataset: { chat: c.id },
  },
    h('span', { class: 'chat-row-main' },
      h('span', { class: 'chat-row-title', text: c.title || 'Личный чат' }),
      h('span', { class: 'chat-row-sub', text: c.lastAt ? ago(c.lastAt) : 'Пока нет сообщений' }),
    ),
    c.unread ? h('span', { class: 'chat-badge', text: String(c.unread) }) : null,
  ));
  const friendSearch = h('input', { class: 'chat-input', placeholder: 'Ник или ID пользователя', maxlength: '40', autocomplete: 'off' });
  const friendHits = h('div', { class: 'chat-hits' });
  async function findPeople(query, target) {
    const q = String(query || '').trim().replace(/^@/, '');
    if (!q) { target.replaceChildren(); return; }
    try {
      const result = await api(`/api/users?q=${encodeURIComponent(q)}`);
      const people = (result.users || []).filter(u => u.id !== account?.id);
      target.replaceChildren(...(people.length ? people : [null]).map(u => u ? h('div', { class: 'chat-person-hit' },
        h('span', { class: 'chat-person-name', text: `@${u.nick || u.id}` }),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: async () => {
          try {
            await api(`/api/users/${encodeURIComponent(u.id)}/follow`, { method: 'POST' });
            toast('Подписка добавлена. Чтобы открыть личный чат, вы должны быть подписаны друг на друга.');
            try { const dm = await api(`/api/chats/dm/${encodeURIComponent(u.id)}`, { method: 'POST' }); navigate(`/chat/${dm.chat.id}`); }
            catch (err) { if (!/follow|friend|mutual|подпис/i.test(err.message || '')) toast(err.message || 'Подписка добавлена'); }
          } catch (err) { toast(err.message || 'Не удалось добавить', true); }
        } }, icon('user-plus','i i-sm'), ' Добавить'),
      ) : h('p', { class: 'chat-help', text: 'Пользователи не найдены.' })));
    } catch (err) { toast(err.message || 'Не удалось найти пользователя', true); }
  }
  const friendForm = h('form', { class: 'chat-start-card', onsubmit: (e) => { e.preventDefault(); findPeople(friendSearch.value, friendHits); } },
    h('h2', {}, icon('user-plus','i i-sm'), 'Добавить друга'),
    h('p', { text: 'Найди пользователя и подпишись на него. Личный чат откроется, когда вы подпишетесь друг на друга.' }),
    friendSearch,
    h('div', { class: 'chat-start-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Найти пользователя')),
    friendHits,
  );

  const dmField = h('input', { class: 'chat-input', placeholder: 'Имя или @id для личного чата', maxlength: '40', autocomplete: 'off' });
  const dmHits = h('div', { class: 'chat-hits' });
  const dmForm = h('form', { class: 'chat-start-card', onsubmit: async (e) => {
    e.preventDefault();
    const q = dmField.value.trim().replace(/^@/, '');
    if (!q) return;
    try {
      const result = await api(`/api/users?q=${encodeURIComponent(q)}`);
      const people = (result.users || []).filter(u => u.id !== account?.id);
      if (people.length === 1) {
        try { const opened = await api(`/api/chats/dm/${encodeURIComponent(people[0].id)}`, { method: 'POST' }); navigate(`/chat/${opened.chat.id}`); }
        catch (err) { toast(err.message || 'Чтобы начать переписку, подпишитесь друг на друга', true); }
        return;
      }
      dmHits.replaceChildren(...(people.length ? people.map(u => h('button', { class: 'chat-chip', type: 'button', onclick: async () => {
        try { const opened = await api(`/api/chats/dm/${encodeURIComponent(u.id)}`, { method: 'POST' }); navigate(`/chat/${opened.chat.id}`); }
        catch (err) { toast(err.message || 'Чтобы начать переписку, подпишитесь друг на друга', true); }
      } }, String(u.nick || u.id))) : [h('span', { class: 'chat-help', text: 'Пользователи не найдены.' })]));
    } catch (err) { toast(err.message || 'Не удалось найти пользователя', true); }
  } },
    h('h2', {}, icon('message-circle','i i-sm'), 'Открыть личный чат'),
    h('p', { text: 'Найди человека по нику или ID. Если чат не открывается, сначала добавьте друг друга в друзья.' }),
    dmField,
    h('div', { class: 'chat-start-actions' }, h('button', { class: 'btn btn-ghost', type: 'submit' }, 'Найти и написать')),
    dmHits,
  );
  const groupTitle = h('input', { class: 'chat-input', placeholder: 'Например, Команда', maxlength: '80', required: true });
  const groupSearch = h('input', { class: 'chat-input', placeholder: 'Найти участников по нику или ID', maxlength: '40' });
  const groupHits = h('div', { class: 'chat-hits' });
  const selected = [];
  const selectedBox = h('div', { class: 'chat-selected' });
  const drawSelected = () => selectedBox.replaceChildren(...selected.map((u, i) => h('span', { class: 'chat-selected-chip' },
    `@${u.nick || u.id}`, h('button', { type: 'button', title: 'Убрать', onclick: () => { selected.splice(i, 1); drawSelected(); } }, '×'),
  )));
  const groupFind = h('form', { class: 'chat-start-actions', onsubmit: (e) => {
    e.preventDefault(); const q = groupSearch.value.trim().replace(/^@/, ''); if (!q) return;
    api(`/api/users?q=${encodeURIComponent(q)}`).then(result => {
      const people = (result.users || []).filter(u => u.id !== account?.id && !selected.some(s => s.id === u.id));
      groupHits.replaceChildren(...(people.length ? people.map(u => h('button', { class: 'chat-chip', type: 'button', onclick: () => {
        if (selected.length >= 39) return toast('В группе может быть до 40 участников');
        selected.push(u); drawSelected(); groupHits.replaceChildren();
      } }, icon('plus','i i-sm'), ` @${u.nick || u.id}`)) : [h('span', { class: 'chat-help', text: 'Никого не нашли.' })]));
    }).catch(err => toast(err.message || 'Не удалось найти', true));
  } }, groupSearch, h('button', { class: 'btn btn-sm btn-ghost', type: 'submit' }, 'Найти'));
  const groupForm = h('form', { class: 'chat-start-card', onsubmit: async (e) => {
    e.preventDefault(); if (!groupTitle.value.trim()) return;
    try {
      const made = await api('/api/chats', { method: 'POST', body: { kind: 'group', title: groupTitle.value.trim(), members: selected.map(u => u.id) } });
      navigate(`/chat/${made.chat.id}`);
    } catch (err) { toast(err.message || 'Не удалось создать группу', true); }
  } },
    h('h2', {}, icon('users','i i-sm'), 'Создать группу'),
    h('p', { text: 'Задай название, найди участников и создай закрытый групповой чат.' }),
    groupTitle, groupFind, groupHits, selectedBox,
    h('div', { class: 'chat-start-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('users','i i-sm'), ' Создать группу')),
  );
  const channels = h('details', { class: 'chat-discover' },
    h('summary', { text: 'Публичные каналы и создание канала' }),
    h('div', { class: 'chat-discover-list' }, ...(data.channels || []).map(c => h('a', { class: 'chat-chip', href: `/chat/${c.id}` }, `# ${c.title}`))),
    h('form', { class: 'chat-create', onsubmit: async (e) => {
      e.preventDefault(); const field = e.currentTarget.querySelector('input'); if (!field.value.trim()) return;
      try { const made = await api('/api/chats', { method: 'POST', body: { kind: 'channel', title: field.value.trim() } }); navigate(`/chat/${made.chat.id}`); }
      catch (err) { toast(err.message || 'Не удалось создать канал', true); }
    } }, h('input', { class: 'chat-input', placeholder: 'Название нового канала', maxlength: '80' }), h('button', { class: 'btn btn-sm', type: 'submit' }, 'Создать канал')),
  );
  const chatPageNodes = [
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: 'Чаты' }), h('p', { class: 'page-sub', text: 'Личные переписки, группы и каналы.' }))),
    banner,
    h('div', { class: 'chat-start' }, friendForm, dmForm, groupForm),
    channels,
    h('h2', { class: 'chat-section-title', text: 'Ваши переписки' }),
    rows.length ? h('div', { class: 'chat-list' }, ...rows) : h('p', { class: 'hint', text: 'Пока нет чатов. Добавь друга или создай группу выше.' }),
  ];
  $view.replaceChildren(...chatPageNodes.filter(node => node instanceof Node));
}
async function viewChat(url) {
  // A signed-out reader is offered the sign-in page rather than an error, since
  // a chat needs an account for the same reason posting does.
  if (!account) {
    $view.replaceChildren(
      h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: 'Чат' }))),
      h('p', { class: 'hint', text: 'Войдите, чтобы читать и писать в чатах.' }),
      h('a', { class: 'btn', href: '/auth' }, 'Войти'),
    );
    return;
  }

  // The room id is taken from the base-stripped path, never from the raw URL.
  // Every other view here works on the path `route()` already cleaned: on a
  // static host the site lives under a subdirectory, so the raw pathname is
  // `/cheatlab/chat/<id>` and slicing a fixed `/chat/` prefix off it yields
  // `e.../<id>` - a request for a room that does not exist, and an empty view.
  const convId = stripBase(url.pathname).slice('/chat/'.length).replace(/\/$/, '');
  if (convId) { await chatOpen(convId); return; }

  // The room list and the public channel list are fetched together: the second is
  // what lets somebody find a room to join, and a sidebar that only lists what you
  // are already in is a dead end for a first visit.
  const [mine, publicRooms] = await Promise.all([
    api('/api/chats').catch(() => ({ chats: [] })),
    api('/api/chats/channels').catch(() => ({ channels: [] })),
  ]);
  chatListView({ chats: mine.chats || [], channels: publicRooms.channels || [] }, null);
}


/* -------------------------------------------------------------- CheatLab Mail */
function safeMailHtml(raw, plainText = false) {
  const parser = new DOMParser();
  const doc = parser.parseFromString('', 'text/html');
  if (plainText) doc.body.textContent = String(raw || '');
  else {
    const parsed = parser.parseFromString(String(raw || ''), 'text/html');
    doc.body.replaceWith(parsed.body);
    doc.head.replaceWith(parsed.head);
  }
  // Email clients commonly keep layout CSS in the document head; the isolated
  // reader returns body markup only, so move those styles into the sanitized body.
  for (const style of [...doc.head.querySelectorAll('style')]) doc.body.prepend(style);
  const allowed = new Set(['A','B','BLOCKQUOTE','BR','CAPTION','CODE','DIV','EM','H1','H2','H3','H4','HR','I','LI','OL','P','PRE','S','SMALL','SPAN','STRONG','STYLE','SUB','SUP','TABLE','TBODY','TD','TH','THEAD','TR','U','UL']);
  const clean = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE) { child.remove(); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      if (!allowed.has(child.tagName)) {
        if (['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','FORM','INPUT','BUTTON','VIDEO','AUDIO','SVG','MATH','IMG','PICTURE','SOURCE'].includes(child.tagName)) child.remove();
        else { child.replaceWith(...child.childNodes); }
        continue;
      }
      if (child.tagName === 'STYLE') child.textContent = child.textContent.replace(/url\s*\([^)]*\)/gi, 'none').replace(/@import[^;]+;?/gi, '');
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim();
        if (name.startsWith('on') || name === 'srcset' || !['href','alt','title','width','height','colspan','rowspan','target','style'].includes(name)) {
          child.removeAttribute(attr.name); continue;
        }
        if (name === 'href' && !/^(https:\/\/|mailto:)/i.test(value)) child.removeAttribute(attr.name);
        if (name === 'style') { const safeStyle = value.replace(/url\s*\([^)]*\)/gi, 'none').replace(/@import[^;]+;?/gi, ''); if (safeStyle) child.setAttribute('style', safeStyle); else child.removeAttribute('style'); }
        if (child.tagName === 'A') {
          child.setAttribute('target', '_blank');
          child.setAttribute('rel', 'noopener noreferrer');
        }
      }
      clean(child);
    }
  };
  clean(doc.body);
  // Remote images and tracking pixels are intentionally not loaded in email.
  // Keep plain URLs as text; links inside the message remain clickable.
  return doc.body.innerHTML;
}

async function viewMail(url) {
  if (!account) {
    $view.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', {}, icon('mail'), ' Email')),
      h('p', { class: 'page-sub', text: 'Войдите в CheatLab, чтобы открыть почту.' }),
      h('a', { class: 'btn btn-primary', href: '/auth' }, 'Войти'),
    );
    return;
  }
  const shell = h('div', { class: 'mail-shell' });
  const side = h('aside', { class: 'mail-side' });
  const main = h('section', { class: 'mail-main' });
  shell.append(side, main);
  $view.replaceChildren(
    h('div', { class: 'page-head mail-heading' },
      h('div', {}, h('h1', {}, icon('mail'), ' CheatLab Mail'),
        h('p', { class: 'page-sub', text: 'Почта, уведомления и коды подтверждения.' })),
      h('span', { class: 'mail-limit', text: '0 / 5 адресов' })),
    shell,
  );
  let boxes = [];
  let activeBox = null;
  let folder = 'inbox';
  let query = '';
  let currentMessage = null;
  const refresh = async () => {
    const data = await api('/api/mail/boxes');
    boxes = data.mailboxes || [];
    const limit = document.querySelector('.mail-limit');
    if (limit) limit.textContent = boxes.length + ' / 5 адресов';
    renderSide();
  };
  function renderSide() {
    side.replaceChildren(
      h('div', { class: 'mail-side-title' }, 'ПОЧТОВЫЕ АДРЕСА'),
      ...boxes.map(box => h('button', {
        class: 'mail-address' + (activeBox?.id === box.id ? ' is-active' : ''),
        type: 'button', onclick: () => { activeBox = box; currentMessage = null; paintMessages(); renderSide(); },
      }, icon('mail','i i-sm'), h('span', {}, box.address,
        h('small', { text: box.status === 'active' ? 'Подключён' : 'Ожидает первого письма' })))),
      h('button', { class: 'btn btn-ghost mail-add', type: 'button', disabled: boxes.length >= 5,
        onclick: createBox }, icon('plus','i i-sm'), 'Создать адрес'),
      h('div', { class: 'mail-side-rule' }),
      ...[['inbox','inbox','Входящие'],['sent','send','Отправленные'],['starred','star','Избранное']].map(([key,ic,label]) =>
        h('button', { class: 'mail-folder' + (folder === key ? ' is-active' : ''), type: 'button',
          onclick: () => { folder = key; currentMessage = null; paintMessages(); renderSide(); } }, icon(ic,'i i-sm'), label)),
    );
  }
  async function createBox() {
    const local = h('input', { class: 'input', placeholder: 'например, inbox или codes', maxlength: 32, autocomplete: 'off' });
    const error = h('p', { class: 'form-error' });
    main.replaceChildren(h('div', { class: 'panel mail-create' },
      h('h2', { text: 'Новый почтовый адрес' }),
      h('p', { class: 'hint', text: 'До пяти адресов на аккаунт.' }),
      h('div', { class: 'mail-address-input' }, local, h('span', { text: '@cheatlab.fun' }),
      ), error,
      h('div', { class: 'field-row' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
          try {
            const res = await api('/api/mail/boxes', { method: 'POST', body: { localPart: local.value } });
            activeBox = res.mailbox; toast('Адрес создан');
            await refresh(); await paintMessages();
          } catch (e) { error.textContent = e.message; }
        } }, 'Создать'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: paintMessages }, 'Отмена'))));
    local.focus();
  }
  async function updateMessage(msg, patch) {
    await api('/api/mail/messages/' + encodeURIComponent(msg.id), { method: 'PATCH', body: patch });
    Object.assign(msg, patch);
  }
  async function paintMessages() {
    currentMessage = null;
    if (!activeBox) {
      main.replaceChildren(h('div', { class: 'mail-empty' }, icon('mail','i i-lg'),
        h('h2', { text: 'Твоя почта' }),
        h('p', { text: boxes.length ? 'Выбери адрес слева.' : 'Создай первый адрес @cheatlab.fun.' }),
        boxes.length ? null : h('button', { class: 'btn btn-primary', type: 'button', onclick: createBox }, icon('plus','i i-sm'), 'Создать адрес')));
      return;
    }
    let data;
    try { data = await api('/api/mail/messages?mailbox=' + encodeURIComponent(activeBox.id) + '&folder=' + folder); }
    catch (e) {
      const detail = h('p', { class: 'hint', text: e.message || 'Сервер временно недоступен. Попробуйте ещё раз.' });
      const retry = h('button', { class: 'btn btn-ghost', type: 'button', onclick: paintMessages }, 'Повторить');
      main.replaceChildren(
        h('div', { class: 'notice mail-load-error' },
          icon('alert','i i-sm'),
          h('div', {}, h('strong', { text: 'Не удалось загрузить письма' }), detail, retry)),
      );
      return;
    }
    const messages = data.messages || [];
    const visible = messages.filter(msg => [msg.fromAddress,msg.toAddress,msg.subject,msg.textBody].join(' ').toLowerCase().includes(query.toLowerCase()));
    const search = h('input', { class: 'input mail-search', type: 'search', placeholder: 'Поиск по письмам…', value: query,
      oninput: e => { query = e.target.value; paintList(messages.filter(msg => [msg.fromAddress,msg.toAddress,msg.subject,msg.textBody].join(' ').toLowerCase().includes(query.toLowerCase())), messages); } });
    const toolbar = h('div', { class: 'mail-toolbar' },
      h('div', {}, h('h2', { text: folder === 'inbox' ? 'Входящие' : folder === 'sent' ? 'Отправленные' : 'Избранное' }),
        h('p', { class: 'hint', text: activeBox.address })),
      h('div', { class: 'mail-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', title: 'Обновить', onclick: paintMessages }, icon('refresh-cw','i i-sm')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: compose }, icon('edit','i i-sm'), 'Написать')));
    const status = activeBox.status === 'active'
      ? h('div', { class: 'mail-server-ok' }, icon('check','i i-sm'), 'Адрес активен')
      : h('div', { class: 'mail-server-pending' }, icon('info','i i-sm'),
          'Адрес ожидает подтверждения. Он станет активным после успешной отправки или получения письма.');
    main.replaceChildren(toolbar, status, search, h('div', { class: 'mail-list', dataset: { mailList: '1' } }));
    paintList(visible, messages);
    function paintList(filtered, all) {
      const list = main.querySelector('[data-mail-list]');
      if (!list) return;
      if (!filtered.length) {
        list.replaceChildren(h('div', { class: 'mail-empty mail-empty-small' }, icon('inbox','i i-lg'),
          h('h2', { text: query ? 'Ничего не найдено' : 'Пока нет писем' }),
          h('p', { text: query ? 'Попробуй изменить запрос.' : 'Когда письмо придёт, оно появится здесь.' })));
        return;
      }
      list.replaceChildren(...filtered.map(msg => h('div', { class: 'mail-row' + (!msg.isRead && msg.direction === 'inbox' ? ' is-unread' : '') },
        h('button', { class: 'mail-row-open', type: 'button', onclick: () => openMessage(msg) },
          h('span', { class: 'mail-row-from', text: folder === 'sent' ? ('Кому: ' + msg.toAddress) : (msg.fromAddress || 'Отправитель') }),
          h('span', { class: 'mail-row-subject', text: (msg.subject || '(без темы)') + ' — ' + (msg.textBody || '').replace(/\s+/g,' ').slice(0,100) }),
          h('span', { class: 'mail-row-date', text: new Date(msg.createdAt).toLocaleString('ru') })),
        h('button', { class: 'mail-star' + (msg.isStarred ? ' is-starred' : ''), type: 'button', title: msg.isStarred ? 'Убрать из избранного' : 'В избранное',
          onclick: async () => { try { await updateMessage(msg, { isStarred: !msg.isStarred }); paintList(all.filter(m => [m.fromAddress,m.toAddress,m.subject,m.textBody].join(' ').toLowerCase().includes(query.toLowerCase())).filter(m => folder !== 'starred' || m.isStarred), all); } catch(e) { toast(e.message,true); } } }, icon('star','i i-sm')))));
    }
  }
  async function openMessage(msg) {
    currentMessage = msg;
    if (msg.direction === 'inbox' && !msg.isRead) {
      try { await updateMessage(msg, { isRead: true }); } catch (e) { toast('Не удалось отметить письмо прочитанным', true); }
    }
    const htmlText = msg.htmlBody ? new DOMParser().parseFromString(msg.htmlBody, 'text/html').body.textContent : '';
    const searchableCodeText = [msg.subject, msg.textBody, htmlText].filter(Boolean).join('\n');
    const codeMatch = searchableCodeText.match(/(?:код|code|verification|verify|login|otp|one[- ]time)[^\d]{0,60}(\d{4,8})|\b(\d{6})\b/i);
    const verificationCode = codeMatch ? (codeMatch[1] || codeMatch[2]) : '';
    const content = h('iframe', {
      class: 'mail-html-frame', title: 'Содержимое письма',
      sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox',
      srcdoc: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\';"><style>body{font:14px Arial,sans-serif;color:#202124;line-height:1.55;margin:18px;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse}a{color:#1769aa}pre{white-space:pre-wrap}</style></head><body>' +
        safeMailHtml(msg.htmlBody || msg.textBody || 'Текст письма отсутствует.', !msg.htmlBody) +
        '</body></html>'
    });
    content.addEventListener('load', () => {
      try {
        content.contentDocument.addEventListener('click', event => {
          const link = event.target.closest('a[href]');
          if (!link) return;
          event.preventDefault();
          window.open(link.href, '_blank', 'noopener,noreferrer');
        });
      } catch (error) { /* The browser may deny access to a sandboxed document. */ }
    });
    main.replaceChildren(
      h('div', { class: 'mail-toolbar' },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: paintMessages }, icon('arrow-left','i i-sm'), ' Назад'),
        h('div', { class: 'mail-actions' },
          h('button', { class: 'btn btn-ghost', type: 'button', title: msg.isStarred ? 'Убрать из избранного' : 'В избранное',
            onclick: async () => { try { await updateMessage(msg,{isStarred:!msg.isStarred}); openMessage(msg); } catch(e){toast(e.message,true);} } }, icon('star','i i-sm')),
          msg.direction === 'inbox' ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => compose(msg) }, icon('reply','i i-sm'), 'Ответить') : null)),
      h('article', { class: 'panel mail-message' },
        h('h2', { text: msg.subject || '(без темы)' }),
        h('div', { class: 'mail-meta' },
          h('p', { text: 'От: ' + (msg.fromAddress || '—') }),
          h('p', { text: 'Кому: ' + (msg.toAddress || activeBox.address) }),
          h('p', { text: new Date(msg.createdAt).toLocaleString('ru', { dateStyle:'full', timeStyle:'short' }) })),
        verificationCode ? h('div', { class: 'mail-code-card' },
          h('span', { class: 'label', text: 'КОД ПОДТВЕРЖДЕНИЯ' }),
          h('strong', { class: 'mail-code-value', text: verificationCode }),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => copy(verificationCode, 'Код скопирован') }, icon('copy','i i-sm'), 'Скопировать код')) : null,
        msg.attachments?.length ? h('div', { class: 'mail-saved-attachments' },
          h('strong', { text: 'Вложения (' + msg.attachments.length + ')' }),
          ...msg.attachments.map(file => h('div', { class: 'mail-saved-attachment' },
            icon(file.contentType?.startsWith('image/') ? 'image' : 'file','i i-sm'),
            h('span', { text: file.filename + ' · ' + bytes(file.size) })))) : null,
        content),
    );
  }
  async function compose(replyTo = null) {
    const recipient = replyTo ? (replyTo.fromAddress || '') : '';
    const to = h('input', { class: 'input', type: 'email', placeholder: 'Получатель', value: recipient, required: true });
    const subject = h('input', { class: 'input', placeholder: 'Тема', value: replyTo ? (/^Re:/i.test(replyTo.subject || '') ? replyTo.subject : 'Re: ' + (replyTo.subject || '')) : '' });
    const text = h('textarea', { class: 'textarea', rows: 10, placeholder: 'Напишите письмо…', required: true });
    const picker = h('input', { type: 'file', multiple: true, accept: 'image/*,.pdf,.txt,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.json,.js,.html,.css' });
    const attachmentList = h('div', { class: 'mail-attachment-list' });
    const projectSelect = h('select', { class: 'input' }, h('option', { value: '', text: 'Выберите опубликованный проект…' }));
    const projectStatus = h('span', { class: 'hint', text: '' });
    const error = h('p', { class: 'form-error' });
    let selectedFiles = [];
    const previewUrls = new Set();
    const clearPreviewUrls = () => {
      for (const url of previewUrls) URL.revokeObjectURL(url);
      previewUrls.clear();
    };
    const renderFiles = () => {
      clearPreviewUrls();
      attachmentList.replaceChildren(...selectedFiles.map((file, i) => {
        let preview = icon('file','i i-sm');
        if (file.type.startsWith('image/')) {
          const url = URL.createObjectURL(file);
          previewUrls.add(url);
          preview = h('img', { src: url, alt: '', class: 'mail-attachment-thumb' });
        }
        return h('div', { class: 'mail-attachment-chip' },
          preview,
          h('span', { text: file.name + ' · ' + bytes(file.size) }),
          h('button', { type: 'button', class: 'mail-attachment-remove', title: 'Убрать файл', onclick: () => {
            selectedFiles.splice(i,1); renderFiles();
          } }, '×'));
      }));
    };
    picker.addEventListener('change', () => {
      const incoming = [...(picker.files || [])];
      const combined = [...selectedFiles, ...incoming];
      if (combined.length > 5) { error.textContent = 'Можно прикрепить не более 5 файлов.'; return; }
      if (combined.some(f => f.size > 3 * 1024 * 1024) || combined.reduce((n,f) => n + f.size,0) > 5 * 1024 * 1024) {
        error.textContent = 'Лимит вложений: до 3 МБ на файл и 5 МБ суммарно.'; return;
      }
      selectedFiles = combined; error.textContent = ''; renderFiles(); picker.value = '';
    });
    const loadProjects = async () => {
      projectStatus.textContent = 'Загружаю твои проекты…';
      try {
        const data = await api('/api/me');
        const items = data.items || [];
        projectSelect.replaceChildren(h('option', { value: '', text: 'Выберите опубликованный проект…' }),
          ...items.map(item => h('option', { value: item.id, text: item.title + ' · ' + item.type })));
        projectStatus.textContent = items.length ? 'Выбери проект и нажми «Вставить ссылку».' : 'Опубликованных проектов пока нет.';
      } catch (e) { projectStatus.textContent = 'Не удалось загрузить проекты: ' + e.message; }
    };
    const insertProject = () => {
      const item = projectSelect.options[projectSelect.selectedIndex];
      if (!projectSelect.value) { projectStatus.textContent = 'Сначала выбери проект.'; return; }
      const link = location.origin + '/i/' + encodeURIComponent(projectSelect.value);
      text.value += '\n\nМой проект CheatLab: ' + item.textContent + '\n' + link + '\n';
      projectStatus.textContent = 'Ссылка на проект добавлена в письмо.';
      text.focus();
    };
    const toBase64 = async file => {
      const buffer = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < buffer.length; i += chunk) binary += String.fromCharCode(...buffer.subarray(i, i + chunk));
      return btoa(binary);
    };
    main.replaceChildren(
      h('div', { class: 'mail-toolbar' }, h('h2', { text: replyTo ? 'Ответить' : 'Новое письмо' }),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { clearPreviewUrls(); paintMessages(); } }, 'Отмена')),
      h('form', { class: 'panel mail-compose', onsubmit: async e => {
        e.preventDefault();
        const submit = e.submitter;
        if (submit) submit.disabled = true;
        error.textContent = '';
        try {
          const attachments = await Promise.all(selectedFiles.map(async file => ({
            filename: file.name.replace(/[\/\r\n\0]/g, '_').slice(0,180),
            contentType: file.type || 'application/octet-stream',
            content: await toBase64(file),
          })));
          await api('/api/mail/send', { method: 'POST', body: {
            mailboxId: activeBox.id, to: to.value, subject: subject.value,
            textBody: text.value, attachments,
          } });
          toast('Письмо принято почтовым провайдером'); clearPreviewUrls(); folder = 'sent'; query = ''; await paintMessages();
        } catch (err) { error.textContent = err.message; if (submit) submit.disabled = false; }
      } },
      field('Кому', to), field('Тема', subject), field('Сообщение', text),
      h('div', { class: 'mail-compose-tools' },
        h('label', { class: 'btn btn-ghost mail-file-button' }, icon('paperclip','i i-sm'), 'Прикрепить фото или файл', picker),
        h('div', { class: 'mail-project-share' }, h('strong', { text: 'Поделиться проектом' }),
          projectSelect, h('button', { class: 'btn btn-ghost', type: 'button', onclick: insertProject }, icon('share-2','i i-sm'), 'Вставить ссылку'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: loadProjects }, icon('refresh-cw','i i-sm'), 'Загрузить проекты'),
          projectStatus)),
      attachmentList, error,
      h('div', { class: 'mail-compose-footer' },
        h('span', { class: 'hint', text: 'До 5 вложений · 5 МБ суммарно' }),
        h('button', { class: 'btn btn-primary', type: 'submit' }, icon('send','i i-sm'), 'Отправить'))));
    await loadProjects();
    to.focus();
  }
  try {
    await refresh();
  } catch (err) {
    const detail = h('p', { class: 'hint', text: err.message || 'Сервер временно недоступен. Проверьте подключение и попробуйте снова.' });
    const retry = h('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => {
      retry.disabled = true;
      try {
        await refresh();
        activeBox = boxes[0] || null;
        renderSide();
        await paintMessages();
      } catch (nextError) {
        detail.textContent = nextError.message || 'Сервер временно недоступен. Попробуйте снова.';
      } finally {
        retry.disabled = false;
      }
    } }, 'Повторить');
    main.replaceChildren(h('div', { class: 'notice mail-load-error' },
      icon('alert','i i-sm'),
      h('div', {}, h('strong', { text: 'Не удалось загрузить почтовые адреса' }), detail, retry)));
    return;
  }
  activeBox = boxes[0] || null;
  renderSide();
  await paintMessages();
}

/* ----------------------------------------------------------------- admin --

 * The console is one page with four queues rather than a nested set of admin
 * screens: a moderator's whole job is "look at the open reports, look at the
 * newest posts, act", and every extra level of navigation is a level between
 * reading a complaint and answering it.
 *
 * Nothing here is a permission. The role is read from /api/admin/overview, and
 * every action is re-checked server-side, so a stale page or a hand-typed URL
 * gets the same answer as a hidden button.
 */

const ADMIN_TABS = [
  ['reports', 'flag', 'Жалобы'],
  ['items', 'doc', 'Публикации'],
  ['users', 'user', 'Аккаунты'],
  ['nicks', 'ban', 'Ники'],
];

const BAN_PRESETS = [
  [1, 'час'], [24, 'сутки'], [72, '3 дня'], [168, 'неделя'], [720, 'месяц'],
];

function adminAction(label, cls, run) {
  const btn = h('button', { class: `btn btn-sm ${cls || 'btn-ghost'}`, type: 'button' }, label);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await run();
    } catch (err) {
      toast(err.message || 'не получилось', true);
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

async function viewAdmin(tab = 'reports') {
  if (!signedIn()) { navigate('/auth'); return; }

  let overview;
  try {
    overview = await api('/api/admin/overview');
  } catch (err) {
    $view.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', { text: 'Модерация' })),
      h('div', { class: 'notice' }, icon('ban', 'i i-sm'), h('span', { text: err.message })),
      h('p', { class: 'hint', style: 'margin-top:16px', text: 'Страница доступна администраторам и модераторам.' }),
    );
    return;
  }

  const isAdmin = overview.role === 'admin';
  const open = overview.reports?.length || 0;
  const body = h('div', {});

  const tabs = h('div', { class: 'tabs', role: 'tablist' }, ADMIN_TABS.map(([key, ic, label]) => h('button', {
    class: 'tab', type: 'button', role: 'tab', 'aria-selected': key === tab,
    onclick: () => { navigate(`/admin/${key}`); },
  }, icon(ic, 'i i-sm'), label, key === 'reports' && open ? h('span', { class: 'pill', text: String(open) }) : null)));

  const paint = async () => {
    if (tab === 'reports') await paintReports(body, isAdmin, paint);
    else if (tab === 'items') await paintItems(body, paint);
    else if (tab === 'users') await paintUsers(body, isAdmin, paint);
    else await paintNicks(body, isAdmin, paint);
  };

  $view.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', {}, icon('shield', 'i i-sm'), ' Модерация'),
        h('p', {
          class: 'page-sub',
          text: isAdmin
            ? 'Полный доступ: роли, блок ников, снятие банов и баны без ограничения по сроку.'
            : 'Модератор: удаление публикаций, бан до 7 дней, жалобы и отметка популярного автора.',
        }),
      ),
    ),
    tabs,
    body,
  );
  await paint();
}

/** The report queue. A resolved report stays in the log, which is the point. */
async function paintReports(body, isAdmin, refresh) {
  const { reports } = await api('/api/admin/reports');
  if (!reports.length) {
    body.replaceChildren(h('div', { class: 'panel' }, h('p', { class: 'empty', text: 'Жалоб нет.' })));
    return;
  }
  const TARGET = { item: 'публикацию', user: 'аккаунт', comment: 'комментарий' };
  const resolve = (report, status) => adminAction(
    status === 'resolved' ? 'Снять' : 'Отклонить',
    status === 'resolved' ? 'btn-primary' : 'btn-ghost',
    async () => {
      // The Worker reports what it actually removed, and the wording follows it:
      // a complaint about an account is closed here but the account is dealt
      // with separately, and telling the operator it was "taken down" when
      // nothing was would be the kind of small lie that erodes trust in a queue.
      const res = await api(`/api/admin/reports/${report.id}`, { method: 'POST', body: { status } });
      if (status === 'dismissed') toast('Жалоба отклонена');
      else if (res && res.removed) toast('Публикация снята по жалобе');
      else toast('Жалоба закрыта. Аккаунт разберите в разделе «Аккаунты»');
      await refresh();
    },
  );
  body.replaceChildren(h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('flag', 'i i-sm'), ` Жалобы (${reports.length})`),
    h('div', { class: 'rows' }, reports.map((r) => h('div', { class: 'queue-row' },
      h('div', {},
        h('div', {},
          h('strong', { text: REASON_LABEL[r.reason] || r.reason }),
          h('span', { class: 'hint', text: ` · на ${TARGET[r.targetType] || r.targetType} ` }),
          r.targetType === 'item' ? h('a', { href: `/i/${r.targetId}`, text: r.targetId }) : null,
        ),
        r.details ? h('p', { class: 'page-sub', text: r.details }) : null,
         h('p', { class: 'hint', text: `${ago(r.createdAt)}${r.byUserId ? '' : ' · без аккаунта'}` }),
      ),
      h('span', { class: 'spacer' }),
      h('span', { class: 'pill pill-mute', text: r.status }),
      r.status === 'open' ? resolve(r, 'dismissed') : null,
      // Only content can be taken down from here. An account is not deleted
      // because of a complaint, so a user target gets no takedown button - the
      // account queue is where a ban is set, with a term and a reason.
      r.status === 'open' && (r.targetType === 'item' || r.targetType === 'comment') ? resolve(r, 'resolved') : null,
    ))),
  ));
}

/** Newest posts across every author, which is where spam shows up first. */
async function paintItems(body, refresh) {
  const { items } = await api('/api/admin/items?limit=50');
  if (!items.length) {
    body.replaceChildren(h('div', { class: 'panel' }, h('p', { class: 'empty', text: 'Публикаций нет.' })));
    return;
  }
  body.replaceChildren(h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('doc', 'i i-sm'), ' Последние публикации'),
    h('div', { class: 'rows' }, items.map((it) => h('div', { class: 'queue-row' },
      h('a', { href: `/i/${it.id}` }, h('strong', { text: it.title })),
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint', text: `${it.authorLabel || it.author} · ${ago(it.createdAt)}` }),
      adminAction('Снять', 'btn-ghost', async () => {
        if (!confirm(`Снять публикацию «${it.title}»? Действие необратимо.`)) return;
        await api(`/api/admin/items/${it.id}`, { method: 'DELETE' });
        toast('Публикация снята');
        await refresh();
      }),
    ))),
  ));
}

/** Account search, ban, popular mark and - for an admin only - the role. */
async function paintUsers(body, isAdmin, refresh) {
  const search = h('input', {
    class: 'input', type: 'search', placeholder: 'ник или ID аккаунта',
    autocomplete: 'off', spellcheck: false,
  });
  const results = h('div', { class: 'rows' });

  const run = async () => {
    // `value` is read defensively: an input with nothing typed in is an empty
    // string in a browser, but the moderation console must not be the one view
    // that breaks on a null there.
    const { users } = await api(`/api/admin/users?q=${encodeURIComponent((search.value || '').trim())}`);
    results.replaceChildren(...(users.length
      ? users.map((u) => h('div', { class: 'queue-row' },
        avatarFor(u, 32),
        h('div', {},
          h('div', {},
            h('a', { href: `/u/${u.id}` }, h('strong', { text: u.nick })),
            u.admin ? h('span', { class: 'admin-badge admin-badge-sm', title: 'Администратор' }, icon('star', 'i i-sm')) : null,
            u.popular ? h('span', { class: 'popular-badge popular-badge-sm', title: 'Популярный автор' }, icon('star', 'i i-sm')) : null,
            u.role === 'moderator' ? h('span', { class: 'pill', text: 'модератор' }) : null,
            u.banned ? h('span', { class: 'pill pill-danger', text: 'забанен' }) : null,
          ),
          h('p', { class: 'hint', text: `${u.id} · ${u.posts ?? 0} публикаций · ${u.followers ?? 0} подписчиков` }),
        ),
        h('span', { class: 'spacer' }),
        adminAction('Популярный', 'btn-ghost', async () => {
          await api(`/api/admin/users/${u.id}/popular`, { method: 'POST', body: { popular: !u.popular } });
          await refresh();
        }),
        banButton(u, isAdmin, refresh),
        isAdmin ? adminAction(u.role === 'moderator' ? 'Снять модератора' : 'Сделать модератором', 'btn-ghost', async () => {
          await api(`/api/admin/users/${u.id}/role`, {
            method: 'POST', body: { role: u.role === 'moderator' ? 'user' : 'moderator' },
          });
          toast('Роль обновлена');
          await refresh();
        }) : null,
      ))
      : [h('p', { class: 'empty', text: 'Никого не нашлось.' })]));
  };
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });

  body.replaceChildren(h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('user', 'i i-sm'), ' Поиск аккаунта'),
    h('div', { class: 'field-row' }, search, h('button', { class: 'btn btn-primary', type: 'button', onclick: run }, 'Найти')),
    results,
  ));
  await run();
}

/** A ban form as a prompt, because the presets are the point and free text is not. */
function banButton(u, isAdmin, refresh) {
  return adminAction('Забанить', 'btn-ghost', async () => {
    const presets = isAdmin
      ? [...BAN_PRESETS, [24 * 365, 'год'], [0, 'до снятия']]
      : BAN_PRESETS;
    const choice = prompt(`Срок бана для @${u.nick}:\n${presets.map(([v, l], i) => `${i + 1} — ${l}`).join('\n')}\n\nНомер срока, либо часы числом.`);
    if (choice === null) return;
    const pick = Number(choice.trim());
    const found = presets.find(([v]) => v === pick);
    const hours = found ? found[0] : Number.isFinite(pick) ? pick : 24;
    const reason = prompt('Причина (видна автору при попытке публикации):', 'нарушение правил') || '';
    await api(`/api/admin/users/${u.id}/ban`, { method: 'POST', body: { hours, reason } });
    toast(`@${u.nick} забанен`);
    await refresh();
  });
}

/** The blocked-nick list. Admin only: a moderator cannot act on it. */
async function paintNicks(body, isAdmin, refresh) {
  if (!isAdmin) {
    body.replaceChildren(h('div', { class: 'panel' },
      h('p', { class: 'empty', text: 'Блок ников доступен только администратору.' })));
    return;
  }
  const nick = h('input', { class: 'input', placeholder: 'ник', maxlength: 24, autocomplete: 'off', spellcheck: false });
  const reason = h('input', { class: 'input', placeholder: 'причина', maxlength: 200 });
  const { blocked } = await api('/api/admin/nicks');

  body.replaceChildren(h('div', { class: 'panel' },
    h('div', { class: 'panel-title' }, icon('ban', 'i i-sm'), ' Заблокированные ники'),
    h('div', { class: 'field-row' },
      nick, reason,
      h('button', {
        class: 'btn btn-primary', type: 'button',
        onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            await api('/api/admin/nicks', { method: 'POST', body: { nick: nick.value.trim(), reason: reason.value.trim() } });
            toast('Ник заблокирован');
            await refresh();
          } catch (err) {
            toast(err.message, true);
            e.currentTarget.disabled = false;
          }
        },
      }, 'Заблокировать'),
    ),
    blocked.length
      ? h('div', { class: 'rows' }, blocked.map((b) => h('div', { class: 'queue-row' },
          h('div', {},
            h('strong', { text: b.nick }),
            h('p', { class: 'hint', text: b.reason || 'без причины' }),
          ),
          h('span', { class: 'spacer' }),
          adminAction('Разблокировать', 'btn-ghost', async () => {
            await api(`/api/admin/nicks/${encodeURIComponent(b.nick_key)}`, { method: 'DELETE' });
            toast('Ник разблокирован');
            await refresh();
          }),
        )))
      : h('p', { class: 'empty', text: 'Список пуст.' }),
  ));
}

function notFound() {
  $view.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', { text: 'Страница не найдена' })),
    h('p', {}, h('a', { class: 'btn', href: '/' }, icon('back', 'i i-sm'), 'На главную')),
  );
}

// ---------------------------------------------------------------- app key

const APP_KEY_SECRET = 'bb02463e752b83a89bab11f14064d60625efef46914cbe9749a6db93485a4a0d';

/** RFC 4648 base32, lowercase, no padding — must match the app's verifier. */
function appKeyB32(bytes) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += A[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out.toLowerCase();
}

/** HMAC-SHA256 key for «фикс картинок»: clab1-<payload>-<mac>, signed in-browser. */
async function makeAppKey(nick) {
  const enc = new TextEncoder();
  const payload = enc.encode(`v1|${nick}|${Math.floor(Date.now() / 1000)}`);
  const secret = Uint8Array.from(APP_KEY_SECRET.match(/.{2}/g).map((b) => parseInt(b, 16)));
  const k = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, payload)).slice(0, 12);
  return `clab1-${appKeyB32(payload)}-${appKeyB32(mac)}`;
}

/**
 * The key page: two families on one screen.
 *
 *   clab2-… — a server-signed link that signs the browser into the site
 *             account (quick login via /key?k=…, no password).
 *   clab1-… — the desktop app's gate key, signed here in the browser and
 *             verified offline by «фикс картинок» (one key, three launches).
 */

/* --------------------------------------------------------------- mail -- */

async function viewKey(url) {
  // A quick-login link arrives as ?k=clab2-…. The key is a credential, so it
  // is taken out of the address bar before anything else renders — history,
  // restored URLs and a copied link must not keep carrying it after the visit.
  const incoming = (url && url.searchParams.get('k')) || '';
  if (incoming) history.replaceState({}, '', url.pathname + url.hash);

  const err = h('p', { class: 'form-error', role: 'alert' });
  const keyField = h('input', {
    class: 'input', readonly: true, spellcheck: false, autocomplete: 'off',
    'aria-label': 'Ключ приложения', style: 'font-family:var(--mono);font-size:14px',
  });
  const signedIn = !!(account && account.nick);
  const nickField = h('input', {
    class: 'input', maxlength: 32, spellcheck: false, autocomplete: 'off',
    value: signedIn ? account.nick : `guest${Math.floor(1000 + Math.random() * 9000)}`,
    placeholder: 'ник для ключа', ...(signedIn ? { readonly: true } : {}),
  });

  const issue = async () => {
    err.textContent = '';
    const nick = nickField.value.trim().replace(/\s+/g, '_').replace(/[|]/g, '-');
    if (nick.length < 3) {
      err.textContent = 'В нике должно быть минимум 3 символа';
      return;
    }
    nickField.value = nick;
    try {
      keyField.value = await makeAppKey(nick);
    } catch {
      err.textContent = 'Браузер не разрешил подписать ключ — обновите страницу';
    }
  };

  /* ---------------------------------------------------------- site login key */

  const loginErr = h('p', { class: 'form-error', role: 'alert' });
  const loginKeyField = h('input', {
    class: 'input', readonly: true, spellcheck: false, autocomplete: 'off',
    'aria-label': 'Ключ входа', placeholder: 'clab2-…',
    style: 'font-family:var(--mono);font-size:14px',
  });
  const loginLinkField = h('input', {
    class: 'input', readonly: true, spellcheck: false, autocomplete: 'off',
    'aria-label': 'Ссылка для входа', placeholder: 'ссылка появится после выпуска ключа',
    style: 'font-family:var(--mono);font-size:13px',
  });
  const loginHint = h('span', { class: 'hint', text: 'Ключ действует 90 дней. Не передавайте ссылку: с неё войдут в ваш аккаунт.' });

  const issueLoginKey = async () => {
    loginErr.textContent = '';
    try {
      const res = await api('/api/auth/key', { method: 'POST' });
      loginKeyField.value = res.key;
      loginLinkField.value = location.origin + appPath('/key') + '?k=' + res.key;
      return res.key;
    } catch (error) {
      loginErr.textContent = error.message;
      return null;
    }
  };

  /* ------------------------------------------------------------ key check */

  const checkField = h('input', {
    class: 'input', spellcheck: false, autocomplete: 'off',
    placeholder: 'clab2-…', 'aria-label': 'Ключ для проверки',
    style: 'font-family:var(--mono);font-size:14px',
  });
  const checkResult = h('p', { class: 'hint', role: 'status' });
  const checkBtn = h('button', { class: 'btn btn-ghost', type: 'button' }, icon('check', 'i i-sm'), 'Проверить');
  checkBtn.addEventListener('click', async () => {
    checkResult.textContent = 'Проверяю…';
    checkBtn.disabled = true;
    try {
      const res = await api('/api/auth/keylogin', {
        method: 'POST', noAuth: true, body: { key: checkField.value.trim(), verify: true },
      });
      checkResult.textContent = `Ключ подтверждён: @${res.nick} — аккаунт зарегистрирован.`;
    } catch (error) {
      checkResult.textContent = error.message;
    } finally {
      checkBtn.disabled = false;
    }
  });

  /* ------------------------------------------------ incoming quick-login key */

  const incomingPanel = incoming ? h('div', { class: 'panel' },
    h('h2', { style: 'margin:0 0 10px;font-size:14px' }, icon('key', 'i i-sm'), ' Быстрый вход'),
    h('p', { class: 'hint', id: 'incomingStatus', text: 'Проверяю ключ…' }),
  ) : null;

  const blocks = [
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', { text: 'Ключи CheatLab' }),
        h('p', { class: 'page-sub', text: 'Ключ входа — быстрый вход на сайт по ссылке. Ключ приложения — три захода в «фикс картинок».' }),
      ),
    ),
    incomingPanel,
    h('div', { class: 'panel' },
      h('h2', { style: 'margin:0 0 10px;font-size:14px' }, icon('key', 'i i-sm'), ' Ключ входа на сайт'),
      signedIn
        ? h('p', { style: 'margin-top:0' },
          'Подписанный ключ вашего аккаунта: откройте ссылку в любом браузере — и вход '
          + 'выполнится без пароля. Ключ подписан сервером, проверяется офлайн и действует 90 дней.')
        : h('p', { style: 'margin-top:0' },
          'Ключ входа привязан к аккаунту, поэтому сначала нужен вход: ',
          h('a', { href: '/auth' }, 'войдите'),
          ' или ',
          h('a', { href: '/auth?mode=register' }, 'создайте аккаунт'),
          '.'),
      h('div', { class: 'field' },
        h('span', { class: 'label' }, icon('key', 'i i-sm'), 'Ключ'),
        loginKeyField,
        loginHint,
      ),
      h('div', { class: 'field' },
        h('span', { class: 'label' }, icon('link', 'i i-sm'), 'Ссылка для быстрого входа'),
        loginLinkField,
        h('span', { class: 'hint', text: 'Откройте её — сайт войдёт в аккаунт автоматически. Работает и на телефоне.' }),
      ),
      loginErr,
      signedIn
        ? h('div', { class: 'btn-row', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:4px' },
          h('button', { class: 'btn btn-primary', type: 'button', onclick: issueLoginKey },
            icon('refresh', 'i i-sm'), 'Выпустить ключ'),
          h('button', {
            class: 'btn btn-ghost', type: 'button',
            onclick: () => copy(loginKeyField.value, 'Ключ входа скопирован'),
          }, icon('copy', 'i i-sm'), 'Копировать ключ'),
          h('button', {
            class: 'btn btn-ghost', type: 'button',
            onclick: () => copy(loginLinkField.value, 'Ссылка скопирована'),
          }, icon('link', 'i i-sm'), 'Копировать ссылку'),
        )
        : h('div', { class: 'btn-row', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:4px' },
          h('a', { class: 'btn btn-primary', href: '/auth' }, icon('user', 'i i-sm'), 'Войти'),
          h('a', { class: 'btn btn-ghost', href: '/auth?mode=register' }, 'Нет аккаунта — создать'),
        ),
      h('hr', { style: 'border:none;border-top:1px solid var(--line,#232326);margin:16px 0 12px' }),
      h('div', { class: 'field' },
        h('span', { class: 'label' }, icon('shield', 'i i-sm'), 'Проверка ключа'),
        checkField,
        h('span', { class: 'hint', text: 'Вставьте ключ clab2-… — сайт подтвердит подпись и скажет, зарегистрирован ли аккаунт, без выполнения входа.' }),
      ),
      h('div', { class: 'btn-row', style: 'margin-top:4px' }, checkBtn),
      checkResult,
    ),
    h('div', { class: 'panel' },
      h('h2', { style: 'margin:0 0 10px;font-size:14px' }, icon('lock', 'i i-sm'), ' Ключ для приложения'),
      h('p', { style: 'margin-top:0' },
        'Ключ подписывается прямо здесь и проверяется офлайн. Вставьте его в приложении один раз — дальше оно само считает заходы. '
        + 'Когда заходы закончатся, получите на этой странице новый ключ и активируйте его.'),
      h('div', { class: 'field' },
        h('span', { class: 'label' }, icon('key', 'i i-sm'), 'Ключ'),
        keyField,
        h('span', { class: 'hint', text: 'clab1-… — не передавайте ключ другим, он привязан к нику' }),
      ),
      err,
      h('div', { class: 'btn-row', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:4px' },
        h('button', {
          class: 'btn btn-primary', type: 'button',
          onclick: () => copy(keyField.value, 'Ключ скопирован'),
        }, icon('copy', 'i i-sm'), 'Копировать ключ'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => issue() },
          icon('refresh', 'i i-sm'), 'Новый ключ'),
      ),
    ),
    h('div', { class: 'panel' },
      h('h2', { style: 'margin:0 0 10px;font-size:14px', text: 'Как активировать' }),
      h('ol', { style: 'margin:0;padding-left:20px;line-height:1.7' },
        h('li', {}, 'Запустите «фикс картинок от CheatLab» на Windows — потребуются права администратора.'),
        h('li', {}, 'На экране входа вставьте ключ и нажмите «Войти».'),
        h('li', {}, 'Примите условия использования — приложение запомнит выбор.'),
        h('li', {}, 'Проверьте IP и нажмите «Применить фикс», затем полностью перезапустите Roblox.'),
      ),
      h('div', { class: 'field', style: 'margin-top:14px;max-width:340px' },
        h('span', { class: 'label', text: 'Ник в ключе' }),
        nickField,
      ),
    ),
    h('div', { class: 'panel' },
      h('h2', { style: 'margin:0 0 10px;font-size:14px', text: 'Что делает приложение' }),
      h('p', { style: 'margin:0' },
        'Правит файл hosts локально: направляет tr.rbxcdn.com на рабочий IP из публичного DNS 9.9.9.9. '
        + 'Ключи и заходы хранятся только на вашем компьютере, никакие данные не отправляются. '
        + 'Откат в один клик — строка из hosts удаляется, бэкап сохраняется.'),
    ),
  ].filter(Boolean);
  $view.replaceChildren(...blocks);

  await issue();

  // The arriving key decides the top panel: a real key signs this browser in
  // and says who it became; a bad one explains itself and changes nothing.
  if (incoming) {
    const status = () => document.getElementById('incomingStatus');
    try {
      let res;
      try {
        res = await api('/api/auth/keylogin', { method: 'POST', noAuth: true, body: { key: incoming } });
      } catch (firstError) {
        if (!/укажите почту/i.test(firstError.message)) throw firstError;
        const legacyEmail = window.prompt('Для защиты старого аккаунта укажите почту:');
        if (!legacyEmail) throw firstError;
        res = await api('/api/auth/keylogin', { method: 'POST', noAuth: true, body: { key: incoming, email: legacyEmail.trim() } });
      }
      if (res.verificationRequired) {
        const code = window.prompt('Код отправлен на ' + res.email + '. Введите 6 цифр:');
        if (!code) throw new Error('Подтверждение входа отменено.');
        res = await api('/api/auth/login/verify', { method: 'POST', noAuth: true, body: { challengeId: res.challengeId, code: code.trim() } });
      }
      saveSession({ token: res.token });
      await refreshAccount();
      if (status()) {
        status().textContent = 'Вход подтверждён: @' + res.user.nick + '. Теперь можно закрыть ссылку.';
        status().style.color = 'var(--ok,#3fb950)';
      }
      toast('Вход по ключу подтверждён');
    } catch (error) {
      if (status()) {
        status().textContent = `Ссылка-ключ не подошла: ${error.message}`;
        status().style.color = 'var(--danger)';
      }
    }
  }
}

// ---------------------------------------------------------------- CHEATLAB Radio

const RADIO_STATIONS = [
  {
    id: 'radiomedved', name: 'radiomedved', subtitle: 'Радио Медведь', genre: 'Авторское радио',
    description: 'Онлайн-трансляция radiomedved.',
    logo: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTr9oRXOEvnpRkjAJs03zBON1xLWhJDolPoQt5iG3A2nQ&s=10',
    stream: 'https://air.radiomedved.ru/rm320_main', site: 'https://radiomedved.ru/',
    color: '#d69b49', kind: 'audio'
  },
  {
    id: 'record', name: 'Radio Record', subtitle: 'Радио Рекорд', genre: 'Танцевальная музыка',
    description: 'Электронная музыка, танцевальные хиты и клубные миксы.',
    logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Radio_Record_Logo_2026.svg',
    stream: 'https://hls-01-radiorecord.hostingradio.ru/record-msk/playlist.m3u8', site: 'https://www.radiorecord.ru/',
    color: '#e6e6e6', kind: 'hls'
  },
  {
    id: 'europa-plus', name: 'Европа Плюс', subtitle: 'Europa Plus', genre: 'Поп · Хиты',
    description: 'Современные российские и зарубежные хиты.',
    logo: 'https://radiopotok.ru/f/station/512/1576.png',
    stream: 'https://hls-01-regions.emgsound.ru/11_msk/96/playlist.m3u8', site: 'https://europaplus.ru/',
    color: '#e94b5d', kind: 'hls'
  },
  {
    id: 'dfm', name: 'DFM', subtitle: 'Dance Radio', genre: 'Dance · EDM',
    description: 'Энергичная танцевальная музыка и электронные новинки.',
    logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Логотип_радио_DFM_с_2025_года.png',
    stream: 'https://dfm.hostingradio.ru/dfm96.aacp', site: 'https://dfm.ru/',
    color: '#f1c84b', kind: 'audio'
  },
  {
    id: 'avtoradio', name: 'Авторадио', subtitle: 'Авторадио · Москва', genre: 'Поп · Для дороги',
    description: 'Популярные песни, программы и музыка для поездок.',
    logo: 'https://www.radio.informexpress.ru/netcat_files/540/282/logo_avtoradio_0.png',
    stream: 'https://srv21.gpmradio.ru:8443/stream/air/aac/64/100', site: 'https://avtoradio.ru/',
    color: '#e24f55', kind: 'audio'
  },
  {
    id: 'nashe-radio', name: 'Наше Радио', subtitle: 'НАШЕ · Русский рок', genre: 'Русский рок',
    description: 'Русский рок, известные группы и новые песни.',
    logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/НАШЕ_РАДИО.jpg',
    stream: 'https://nashe1.hostingradio.ru/nashe-256', site: 'https://nashe.ru/',
    color: '#edbd43', kind: 'audio'
  },
  {
    id: 'russkoe-radio', name: 'Русское Радио', subtitle: 'Золотой граммофон', genre: 'Русская поп-музыка',
    description: 'Популярная музыка на русском языке.',
    logo: 'https://bestradio.fm/uploads/posts/2020-03/1583096676_russkoe-radio-russia-min.jpg',
    stream: 'https://rusradio.hostingradio.ru/rusradio96.aacp', site: 'https://rusradio.ru/',
    color: '#4568d9', kind: 'audio'
  },
  {
    id: 'retro-fm', name: 'Ретро FM', subtitle: 'Музыка проверенная временем', genre: 'Ретро · 70s–00s',
    description: 'Любимые хиты прошлых десятилетий.',
    logo: 'https://images.seeklogo.com/logo-png/48/1/retro-fm-russia-logo-png_seeklogo-486855.png',
    stream: 'https://retro.hostingradio.ru:8043/retro256.mp3', site: 'https://retrofm.ru/',
    color: '#ed5ca8', kind: 'audio'
  },
  {
    id: 'comedy-radio', name: 'Comedy Radio', subtitle: 'Юмор и музыка', genre: 'Развлекательное',
    description: 'Музыка, юмор и развлекательные программы.',
    logo: 'https://radiopotok.ru/f/station/512/526.png',
    stream: 'https://srv21.gpmradio.ru:8443/stream/air/aac/64/102', site: 'https://comedy-radio.ru/',
    color: '#ef4545', kind: 'audio'
  },
  {
    id: 'maximum', name: 'MAXIMUM', subtitle: 'Maximum Rock Radio', genre: 'Рок · Альтернатива',
    description: 'Рок-хиты, альтернативная музыка и новые релизы.',
    logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/New2020autumn-rmaximum.png',
    stream: 'https://maximum.hostingradio.ru/maximum96.aacp', site: 'https://maximum.ru/',
    color: '#e2c348', kind: 'audio'
  },
  {
    id: 'monte-carlo', name: 'Radio Monte Carlo', subtitle: 'Музыка вне времени', genre: 'Lounge · Pop',
    description: 'Зарубежные хиты, лёгкая музыка и lounge-настроение.',
    logo: 'https://radiomixer.net/images/2022/01/14/4SpJXzwc8VyEUhr1XTKlSH9wIB599buW9QQAqEar.png',
    stream: 'https://montecarlo.hostingradio.ru/montecarlo96.aacp', site: 'https://montecarlo.ru/',
    color: '#bd3b79', kind: 'audio'
  }
];

let activeRadioAudio = null;
let activeRadioHls = null;
let radioHlsLoader = null;

function stopActiveRadio() {
  if (activeRadioHls) {
    try { activeRadioHls.destroy(); } catch {}
    activeRadioHls = null;
  }
  if (activeRadioAudio) {
    try {
      activeRadioAudio.pause();
      activeRadioAudio.removeAttribute('src');
      activeRadioAudio.load();
    } catch {}
    activeRadioAudio = null;
  }
}

function loadRadioHls() {
  if (window.Hls) return Promise.resolve(true);
  if (!radioHlsLoader) {
    radioHlsLoader = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
      script.async = true;
      script.onload = () => resolve(!!window.Hls);
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }
  return radioHlsLoader;
}

async function prepareRadioStream(audio, station, statusNode) {
  if (!station.stream.endsWith('.m3u8')) {
    audio.src = station.stream;
    return;
  }
  if (audio.canPlayType('application/vnd.apple.mpegurl')) {
    audio.src = station.stream;
    return;
  }
  const loaded = await loadRadioHls();
  if (activeRadioAudio !== audio) return;
  if (loaded && window.Hls && window.Hls.isSupported()) {
    activeRadioHls = new window.Hls({ enableWorker: true, lowLatencyMode: true });
    activeRadioHls.loadSource(station.stream);
    activeRadioHls.attachMedia(audio);
    activeRadioHls.on(window.Hls.Events.ERROR, (_event, data) => {
      if (data && data.fatal) {
        statusNode.textContent = 'Не удалось получить поток. Попробуйте позже.';
        try { activeRadioHls.destroy(); } catch {}
        activeRadioHls = null;
      }
    });
  } else {
    audio.src = station.stream;
    statusNode.textContent = 'HLS-поток может требовать браузер с поддержкой HLS.';
  }
}

function viewRadio() {
  stopActiveRadio();
  let selectedId = '';
  const page = h('section', { class: 'radio-hub' });
  const heading = h('div', { class: 'radio-section-heading' },
    h('div', {}, h('div', { class: 'radio-section-eyebrow', text: 'РАДИОСТАНЦИИ' }), h('h2', { text: 'Выбери свой звук' })),
    h('span', { class: 'radio-section-count', text: '01 / 11' }),
  );
  const grid = h('div', { class: 'radio-station-grid' });
  const selectedName = h('strong', { class: 'radio-selected-name', text: 'Станция не выбрана' });
  const selectedHint = h('span', { class: 'radio-selected-hint', text: 'Нажми на карточку радиостанции выше' });
  const continueButton = h('button', { class: 'radio-continue btn btn-primary', type: 'button', disabled: true },
    h('span', { text: 'Перейти к плееру' }), icon('arrow-right'),
  );
  const selection = h('div', { class: 'radio-selection-bar' },
    h('div', { class: 'radio-selection-copy' }, h('span', { class: 'radio-selection-label', text: 'ТВОЙ ВЫБОР' }), selectedName, selectedHint),
    continueButton,
  );

  for (const station of RADIO_STATIONS) {
    const image = h('img', {
      src: station.logo, alt: 'Логотип ' + station.name, loading: 'lazy',
      onerror: function () {
        this.hidden = true;
        if (this.parentElement) this.parentElement.classList.add('is-fallback');
      },
    });
    const card = h('button', {
      class: 'radio-station-card',
      type: 'button',
      'aria-pressed': 'false',
      'data-station': station.id,
      style: '--station-accent:' + station.color,
    },
      h('span', { class: 'radio-card-topline' }, h('span', { class: 'radio-card-index', text: String(RADIO_STATIONS.indexOf(station) + 1).padStart(2, '0') }), h('span', { class: 'radio-card-radio', text: 'RADIO' })),
      h('span', { class: 'radio-card-logo' }, image, h('span', { class: 'radio-logo-fallback', text: station.name })),
      h('span', { class: 'radio-card-name', text: station.name }),
      h('span', { class: 'radio-card-genre', text: station.genre }),
      h('span', { class: 'radio-card-bottom' }, h('span', { class: 'radio-card-dot' }), h('span', { text: 'Выбрать станцию' }), icon('arrow-up-right')),
    );
    card.addEventListener('click', () => {
      selectedId = station.id;
      grid.querySelectorAll('.radio-station-card').forEach((node) => {
        const active = node.dataset.station === selectedId;
        node.classList.toggle('is-selected', active);
        node.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      selectedName.textContent = station.name;
      selectedHint.textContent = station.genre + ' · готова к запуску';
      continueButton.disabled = false;
    });
    grid.append(card);
  }

  continueButton.addEventListener('click', () => {
    if (selectedId) navigate('/radio/' + selectedId);
  });
  page.append(heading, grid, selection,
    h('p', { class: 'radio-hub-footnote', text: 'Трансляции передаются источниками радиостанций. Доступность отдельных потоков может зависеть от региона и сети.' })
  );
  $view.replaceChildren(page);
}

function viewRadioPlayer(stationId) {
  const station = RADIO_STATIONS.find((item) => item.id === stationId);
  if (!station) {
    viewRadio();
    return;
  }
  stopActiveRadio();
  const audio = h('audio', {
    class: 'radio-audio-engine',
    preload: 'none',
    'aria-label': 'Прямой эфир ' + station.name,
  });
  // Use the original direct Radio Medved source exactly as supplied.
  // Assign ordinary audio streams before the click so play() is invoked
  // synchronously from the user's gesture (some browsers reject awaited play()).
  if (station.id === 'radiomedved') {
    audio.src = 'https://air.radiomedved.ru/rm320_main';
  } else if (station.kind !== 'hls') {
    audio.src = station.stream;
  }
  activeRadioAudio = audio;
  const status = h('span', { class: 'radio-player-status-text', text: 'ГОТОВ К ВОСПРОИЗВЕДЕНИЮ' });
  const liveBadge = h('div', { class: 'radio-live-badge' }, h('span', { class: 'radio-live-dot' }), 'ПРЯМОЙ ЭФИР');
  const playGlyph = h('span', { class: 'radio-play-glyph', text: '▶', 'aria-hidden': 'true' });
  const playLabel = h('span', { class: 'radio-play-label', text: 'Слушать эфир' });
  const playButton = h('button', {
    class: station.id === 'radiomedved'
      ? 'radio-play-button radio-play-button-medved'
      : 'radio-play-button',
    type: 'button',
    'aria-label': 'Начать воспроизведение',
  }, playGlyph, playLabel);
  const medvedFallback = h('div', { class: 'radio-fallback', hidden: true },
    h('p', { class: 'radio-fallback-copy', text: 'Прямой поток не открылся в этом браузере. Радио продолжает работать — попробуй запасной веб-плеер.' }),
    h('div', { class: 'radio-fallback-actions' },
      h('a', {
        class: 'radio-fallback-link radio-fallback-link-official',
        href: 'https://radiomedved.ru/',
        target: '_blank',
        rel: 'noopener noreferrer',
      }, 'Официальный сайт и эфир', h('span', { text: '↗', 'aria-hidden': 'true' })),
      h('a', {
        class: 'radio-fallback-link',
        href: 'https://www.radioguide.fm/internet-radio-russia/radio-medved',
        target: '_blank',
        rel: 'noopener noreferrer',
      }, 'Запасной веб-плеер', h('span', { text: '↗', 'aria-hidden': 'true' })),
    ),
  );
  const volume = h('input', { class: 'radio-volume-range', type: 'range', min: '0', max: '1', step: '0.01', value: '0.8', 'aria-label': 'Громкость' });
  audio.volume = 0.8;

  const visualizer = h('div', { class: 'radio-visualizer', 'aria-hidden': 'true' },
    ...Array.from({ length: 36 }, (_, index) => h('span', { style: '--bar:' + (index % 7 + 1) }))
  );
  const artworkImage = h('img', {
    src: station.logo, alt: 'Логотип ' + station.name, loading: 'eager',
    onerror: function () {
      this.hidden = true;
      if (this.parentElement) this.parentElement.classList.add('is-fallback');
    },
  });
  const art = h('div', { class: 'radio-player-art', style: '--station-accent:' + station.color },
    h('div', { class: 'radio-player-art-glow' }),
    h('div', { class: 'radio-player-art-image' }, artworkImage, h('span', { class: 'radio-logo-fallback', text: station.name })),
    h('span', { class: 'radio-player-art-caption', text: 'CHEATLAB RADIO' }),
  );
  const controls = h('div', { class: 'radio-player-controls' },
    playButton,
    h('div', { class: 'radio-control-meta' },
      h('div', { class: 'radio-control-status' }, status),
      visualizer,
    ),
  );
  const player = h('section', { class: 'radio-player-screen', style: '--station-accent:' + station.color },
    h('a', { class: 'radio-back-link', href: '/radio' }, icon('arrow-left'), ' Все радиостанции'),
    h('div', { class: 'radio-player-layout' },
      art,
      h('div', { class: 'radio-player-content' },
        h('div', { class: 'radio-player-overline' }, liveBadge, h('span', { class: 'radio-player-index', text: 'CHEATLAB / ' + station.id.toUpperCase() })),
        h('h1', { text: station.name }),
        h('p', { class: 'radio-player-subtitle', text: station.description }),
        h('div', { class: 'radio-player-chip' }, h('span', { class: 'radio-player-chip-dot' }), station.genre),
        controls,
        ...(station.id === 'radiomedved' ? [medvedFallback] : []),
        h('div', { class: 'radio-volume-row' },
          icon('volume-2'),
          h('span', { class: 'radio-volume-label', text: 'ГРОМКОСТЬ' }),
          volume,
        ),
        h('p', { class: 'radio-player-help', text: 'Нажми «Слушать эфир». Первый запуск может занять несколько секунд.' }),
        h('div', { class: 'radio-player-links' },
          h('a', { href: station.site, target: '_blank', rel: 'noopener noreferrer' }, 'Сайт станции', icon('external-link')),
          h('a', { href: station.stream, target: '_blank', rel: 'noopener noreferrer' }, 'Открыть поток', icon('arrow-up-right')),
        ),
      ),
    ),
    h('div', { class: 'radio-player-footer' }, h('span', {}, h('span', { class: 'radio-footer-dot' }), ' CHEATLAB RADIO'), h('span', { text: 'ОНЛАЙН · ПРЯМОЙ ПОТОК' })),
    audio,
  );
  audio.addEventListener('playing', () => {
    status.textContent = 'СЕЙЧАС В ЭФИРЕ';
    playButton.replaceChildren(h('span', { class: 'radio-play-glyph', text: 'Ⅱ', 'aria-hidden': 'true' }), h('span', { class: 'radio-play-label', text: 'Пауза' }));
    playButton.setAttribute('aria-label', 'Приостановить воспроизведение');
    player.classList.add('is-playing');
    medvedFallback.hidden = true;
  });
  audio.addEventListener('pause', () => {
    status.textContent = 'ВОСПРОИЗВЕДЕНИЕ ПРИОСТАНОВЛЕНО';
    playButton.replaceChildren(h('span', { class: 'radio-play-glyph', text: '▶', 'aria-hidden': 'true' }), h('span', { class: 'radio-play-label', text: 'Продолжить эфир' }));
    playButton.setAttribute('aria-label', 'Продолжить воспроизведение');
    player.classList.remove('is-playing');
  });
  audio.addEventListener('waiting', () => {
    status.textContent = 'ПОДКЛЮЧЕНИЕ К ЭФИРУ…';
    player.classList.add('is-buffering');
  });
  audio.addEventListener('canplay', () => player.classList.remove('is-buffering'));
  audio.addEventListener('error', () => {
    status.textContent = station.id === 'radiomedved'
      ? 'ПРЯМОЙ ПОТОК НЕ ОТВЕТИЛ · ЕСТЬ ЗАПАСНОЙ ПЛЕЕР'
      : 'ПОТОК НЕДОСТУПЕН · ПОПРОБУЙ ПОЗЖЕ';
    player.classList.remove('is-playing', 'is-buffering');
    if (station.id === 'radiomedved') {
      medvedFallback.hidden = false;
      playButton.replaceChildren(h('span', { class: 'radio-play-glyph', text: '↻', 'aria-hidden': 'true' }), h('span', { class: 'radio-play-label', text: 'Повторить запуск' }));
      playButton.setAttribute('aria-label', 'Повторить запуск');
    }
  });
  function startAudioPlayback() {
    status.textContent = 'ПОДКЛЮЧЕНИЕ К ЭФИРУ…';
    player.classList.add('is-buffering');
    // Do not await play() for ordinary audio URLs: calling it directly inside
    // the click handler preserves browser user activation.
    const playback = audio.play();
    if (playback && typeof playback.catch === 'function') {
      playback.catch(() => {
        status.textContent = station.id === 'radiomedved'
          ? 'ПРЯМОЙ ПОТОК НЕ ОТВЕТИЛ · ЕСТЬ ЗАПАСНОЙ ПЛЕЕР'
          : 'НЕ УДАЛОСЬ ЗАПУСТИТЬ · ОТКРОЙ ПОТОК ОТДЕЛЬНО';
        player.classList.remove('is-buffering', 'is-playing');
        if (station.id === 'radiomedved') {
          medvedFallback.hidden = false;
          playButton.replaceChildren(h('span', { class: 'radio-play-glyph', text: '↻', 'aria-hidden': 'true' }), h('span', { class: 'radio-play-label', text: 'Повторить запуск' }));
          playButton.setAttribute('aria-label', 'Повторить запуск');
        }
      });
    }
  }

  playButton.addEventListener('click', () => {
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (station.kind === 'hls' && !audio.src && !activeRadioHls) {
      status.textContent = 'ПОДГОТОВКА HLS-ПОТОКА…';
      prepareRadioStream(audio, station, status)
        .then(() => {
          if (activeRadioAudio === audio && !audio.src && !activeRadioHls) {
            throw new Error('Не удалось подготовить HLS-поток.');
          }
          if (activeRadioAudio === audio) startAudioPlayback();
        })
        .catch(() => {
          status.textContent = 'НЕ УДАЛОСЬ ПОДКЛЮЧИТЬ HLS · ОТКРОЙ ПОТОК ОТДЕЛЬНО';
          player.classList.remove('is-buffering', 'is-playing');
        });
      return;
    }
    if (station.id === 'radiomedved' && audio.error) {
      // Retry the supplied AAC stream from a clean media element state.
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio.src = 'https://air.radiomedved.ru/rm320_main';
      status.textContent = 'ПОВТОРНОЕ ПОДКЛЮЧЕНИЕ К RADIO MEDVED…';
      medvedFallback.hidden = true;
    }
    if (!audio.src && !activeRadioHls) audio.src = station.stream;
    startAudioPlayback();
  });
  volume.addEventListener('input', () => { audio.volume = Number(volume.value); });
  $view.replaceChildren(player);
}

// ---------------------------------------------------------------- CHEATLAB Wi-Fi tools

function viewWifi() {
  let controller = null;
  const page = h('section', { class: 'wifi-page' });
  const hero = h('div', { class: 'wifi-page-heading' },
    h('div', { class: 'wifi-eyebrow', text: 'CHEATLAB / NETWORK TOOLS' }),
    h('h1', { text: 'Интернет и Wi-Fi' }),
    h('p', { class: 'wifi-page-lead', text: 'Проверь скорость соединения прямо в браузере, а для анализа радиоэфира и обратимых настроек адаптера скачай Windows-инструмент.' }),
  );

  const downloadMetric = h('div', { class: 'wifi-metric-value', text: '—' });
  const uploadMetric = h('div', { class: 'wifi-metric-value', text: '—' });
  const pingMetric = h('div', { class: 'wifi-metric-value', text: '—' });
  const status = h('p', { class: 'wifi-test-status', text: 'Готово к проверке' });
  const testButton = h('button', { class: 'btn btn-primary wifi-test-button', type: 'button', text: 'Запустить тест' });
  const metric = (label, value, unit) => h('div', { class: 'wifi-metric' },
    h('span', { class: 'wifi-metric-label', text: label }),
    value,
    h('span', { class: 'wifi-metric-unit', text: unit }),
  );
  const speedPanel = h('section', { class: 'wifi-speed-panel' },
    h('div', { class: 'wifi-panel-heading' },
      h('div', {}, h('div', { class: 'wifi-section-kicker', text: '01 / SPEED TEST' }), h('h2', { text: 'Скорость интернета' })),
      h('span', { class: 'wifi-live-label', text: 'CLOUDFLARE EDGE' }),
    ),
    h('div', { class: 'wifi-metrics' },
      metric('DOWNLOAD', downloadMetric, 'Мбит/с'),
      metric('UPLOAD', uploadMetric, 'Мбит/с'),
      metric('PING', pingMetric, 'мс'),
    ),
    h('div', { class: 'wifi-test-actions' }, testButton, status),
    h('p', { class: 'wifi-test-note', text: 'Один тест передаёт примерно 10 МБ временных данных через Cloudflare. Личные файлы и содержимое устройства не отправляются. Итог зависит от Wi-Fi, роутера и загруженности сети.' }),
    h('p', { class: 'wifi-test-error', hidden: true }),
  );

  const appPanel = h('section', { class: 'wifi-app-panel' },
    h('div', { class: 'wifi-app-copy' },
      h('div', { class: 'wifi-section-kicker', text: '02 / WINDOWS UTILITY' }),
      h('h2', { text: 'CHEATLAB Wi-Fi Studio' }),
      h('p', { text: 'Отдельное приложение для Windows: сканирование ближайших сетей, подсчёт занятых каналов 2,4 и 5/6 ГГц, рекомендации, чтение параметров Wi-Fi-адаптера и сравнение изменений до их применения.' }),
      h('div', { class: 'wifi-app-points' },
        h('span', {}, 'Сканер Wi-Fi каналов'),
        h('span', {}, 'Настройки адаптера'),
        h('span', {}, 'Предпросмотр до/после'),
        h('span', {}, 'Резервная копия и откат'),
      ),
      h('a', {
        class: 'btn btn-primary wifi-download-button',
        href: 'https://github.com/tatarhost/cheatlab/actions/workflows/wifi-studio-exe.yml',
        target: '_blank',
        rel: 'noopener noreferrer',
      }, 'Открыть сборку Windows', icon('download')),
    ),
    h('div', { class: 'wifi-app-mark', 'aria-hidden': 'true' },
      h('div', { class: 'wifi-mark-ring' }),
      h('div', { class: 'wifi-mark-core' }, icon('wifi')),
      h('span', { class: 'wifi-mark-caption', text: 'WI-FI / 01' }),
    ),
  );

  const routerNote = h('p', { class: 'wifi-router-note', text: 'Ограничение: сканер показывает, какие каналы заняты вокруг компьютера. Сам канал точки доступа настраивается в роутере — универсального способа менять его из Windows нет. Программа не входит в роутер и не меняет его настройки автоматически.' });
  page.append(hero, speedPanel, appPanel, routerNote);
  $view.replaceChildren(page);

  const errorNode = speedPanel.querySelector('.wifi-test-error');
  const setStatus = (value) => { status.textContent = value; };
  const speed = (bytes, milliseconds) => bytes * 8 / (milliseconds / 1000) / 1_000_000;

  async function measureDownload(bytes, signal) {
    const started = performance.now();
    const response = await fetch('https://speed.cloudflare.com/__down?bytes=' + bytes + '&nonce=' + crypto.randomUUID(), {
      cache: 'no-store', mode: 'cors', signal,
    });
    if (!response.ok) throw new Error('Сервер теста ответил ' + response.status);
    const data = await response.arrayBuffer();
    return { value: speed(data.byteLength, performance.now() - started), bytes: data.byteLength };
  }

  async function runBrowserSpeedTest(signal) {
    const latencySamples = [];
    for (let i = 0; i < 3; i++) {
      setStatus('Проверка задержки · ' + (i + 1) + '/3');
      const started = performance.now();
      const response = await fetch('https://speed.cloudflare.com/__down?bytes=16384&nonce=' + crypto.randomUUID(), {
        cache: 'no-store', mode: 'cors', signal,
      });
      if (!response.ok) throw new Error('Сервер теста ответил ' + response.status);
      await response.arrayBuffer();
      latencySamples.push(performance.now() - started);
    }
    latencySamples.sort((a, b) => a - b);
    pingMetric.textContent = latencySamples[1].toFixed(0);

    setStatus('Измеряем загрузку…');
    const down = await measureDownload(8_000_000, signal);
    downloadMetric.textContent = down.value.toFixed(1);

    setStatus('Измеряем отправку…');
    const payload = new Uint8Array(1_500_000);
    for (let offset = 0; offset < payload.length; offset += 65_536) {
      crypto.getRandomValues(payload.subarray(offset, Math.min(offset + 65_536, payload.length)));
    }
    const started = performance.now();
    const response = await fetch('https://speed.cloudflare.com/__up?nonce=' + crypto.randomUUID(), {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      signal,
      headers: { 'Content-Type': 'application/octet-stream' },
      body: payload,
    });
    if (!response.ok) throw new Error('Сервер теста ответил ' + response.status);
    await response.arrayBuffer();
    uploadMetric.textContent = speed(payload.byteLength, performance.now() - started).toFixed(1);
  }

  testButton.addEventListener('click', async () => {
    if (controller) {
      controller.abort();
      return;
    }
    controller = new AbortController();
    errorNode.hidden = true;
    testButton.textContent = 'Остановить тест';
    testButton.disabled = false;
    downloadMetric.textContent = '…';
    uploadMetric.textContent = '…';
    pingMetric.textContent = '…';
    try {
      await runBrowserSpeedTest(controller.signal);
      setStatus('Проверка завершена');
    } catch (error) {
      if (error && error.name === 'AbortError') {
        setStatus('Тест остановлен');
      } else {
        setStatus('Не удалось завершить тест');
        errorNode.textContent = (error && error.message ? error.message : 'Ошибка соединения') + ' · Можно открыть официальный тест Cloudflare.';
        errorNode.hidden = false;
      }
    } finally {
      controller = null;
      testButton.textContent = 'Запустить тест';
    }
  });
}

// ---------------------------------------------------------------- app downloads

async function viewDownloads() {
  const card = h('section', { class: 'download-page' },
    h('div', { class: 'download-hero' },
      h('div', { class: 'download-kicker', text: 'CHEATLAB · ANDROID · UPDATE CHANNEL' }),
      h('div', { class: 'download-app-icon' }, h('img', { src: currentTheme() === 'aero' ? 'https://raw.githubusercontent.com/tatarhost/cheatlab/main/190e4da86a7db43fe5ef27266e539296c78ad000968d946257e82f9e57bc6781.gif' : 'assets/logo.png', alt: 'CHEATLAB' })),
      h('h1', { text: 'CHEATLAB для Android' }),
      h('p', { class: 'download-lead', text: 'Здесь отображается последняя опубликованная версия приложения. Страница проверяет GitHub Releases и показывает доступный APK.' }),
      h('div', { class: 'download-meta' },
        h('span', { id: 'downloadVersion', text: 'Проверяем версию…' }),
        h('span', { text: 'Android · APK' }),
      ),
      h('div', { class: 'download-actions' },
        h('a', { class: 'btn btn-primary download-main-btn', href: 'https://github.com/tatarhost/cheatlab/releases', target: '_blank', rel: 'noopener noreferrer' }, icon('download'), ' Скачать APK'),
        h('button', { class: 'btn btn-ghost download-check-btn', id: 'downloadCheck', type: 'button' }, icon('refresh-cw'), ' Проверить обновления'),
      ),
      h('p', { class: 'download-status', id: 'downloadStatus', role: 'status', 'aria-live': 'polite', text: 'Подключаемся к GitHub…' }),
    ),
    h('div', { class: 'download-release', id: 'downloadRelease', hidden: true },
      h('strong', { text: 'Что нового' }),
      h('p', { id: 'downloadNotes', text: 'Описание версии появится здесь.' }),
    ),
    h('div', { class: 'download-details' },
      h('article', { class: 'download-detail' }, icon('shield'), h('div', {},
        h('strong', { text: 'Официальный файл' }),
        h('p', { text: 'Загрузка доступна только из опубликованного релиза репозитория CHEATLAB.' }),
      )),
      h('article', { class: 'download-detail' }, icon('refresh-cw'), h('div', {},
        h('strong', { text: 'Проверка версий' }),
        h('p', { text: 'Кнопка проверки заново запрашивает последнюю версию GitHub без использования кэша.' }),
      )),
      h('article', { class: 'download-detail' }, icon('phone'), h('div', {},
        h('strong', { text: 'Установка и обновление' }),
        h('p', { text: 'Android попросит подтвердить установку APK. Установка поверх старой версии возможна, если совпадают пакет приложения и подпись разработчика.' }),
      )),
    ),
    h('div', { class: 'download-footer' },
      h('a', { href: 'https://github.com/tatarhost/cheatlab/releases', target: '_blank', rel: 'noopener noreferrer' }, 'Все версии и история изменений'),
      h('span', { text: 'CHEATLAB · канал обновлений' }),
    ),
  );
  $view.replaceChildren(card);

  const versionNode = card.querySelector('#downloadVersion');
  const statusNode = card.querySelector('#downloadStatus');
  const button = card.querySelector('.download-main-btn');
  const checkButton = card.querySelector('#downloadCheck');
  const releaseBox = card.querySelector('#downloadRelease');
  const notesNode = card.querySelector('#downloadNotes');

  async function checkLatestRelease() {
    checkButton.disabled = true;
    checkButton.textContent = 'Проверяем…';
    statusNode.textContent = 'Получаем последнюю версию с GitHub…';
    try {
      const response = await fetch('https://api.github.com/repos/tatarhost/cheatlab/releases?per_page=10', {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(response.status === 404 ? 'Релизы пока не опубликованы.' : 'GitHub ответил ошибкой ' + response.status + '.');
      const releases = await response.json();
      const release = Array.isArray(releases) ? releases.find((item) => !item.draft && !item.prerelease) : null;
      if (!release) {
        versionNode.textContent = 'Нет опубликованной версии';
        statusNode.textContent = 'В GitHub пока нет опубликованного стабильного релиза с приложением.';
        button.href = 'https://github.com/tatarhost/cheatlab/releases';
        button.textContent = 'Открыть релизы GitHub';
        return;
      }
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const asset = assets.find((item) => /\.apk$/i.test(item.name) && !item.name.toLowerCase().includes('unaligned'));
      versionNode.textContent = release.tag_name || release.name || 'Последняя версия';
      notesNode.textContent = (release.body || 'Для этой версии описание изменений не добавлено.').slice(0, 1800);
      releaseBox.hidden = false;
      if (asset && asset.browser_download_url) {
        button.href = asset.browser_download_url;
        button.removeAttribute('aria-disabled');
        button.textContent = 'Скачать ' + asset.name;
        statusNode.textContent = 'Найдена новая опубликованная версия · ' + (asset.size ? (asset.size / 1048576).toFixed(1) + ' МБ' : 'APK');
      } else {
        button.href = release.html_url || 'https://github.com/tatarhost/cheatlab/releases';
        button.textContent = 'Открыть релиз';
        statusNode.textContent = 'Версия найдена, но APK-файл не прикреплён к релизу.';
      }
    } catch (error) {
      versionNode.textContent = 'Не удалось проверить';
      statusNode.textContent = (error && error.message ? error.message : 'Ошибка соединения') + ' Проверь интернет или открой страницу релизов GitHub.';
      button.href = 'https://github.com/tatarhost/cheatlab/releases';
      button.textContent = 'Открыть релизы GitHub';
    } finally {
      checkButton.disabled = false;
      checkButton.innerHTML = '<svg class="i"><use href="#i-refresh-cw"/></svg> Проверить обновления';
    }
  }

  checkButton.addEventListener('click', checkLatestRelease);
  await checkLatestRelease();
}

// AIL AI stays inside the CHEATLAB single-page shell. The embedded document
// supplies its existing chat/API UI without navigating the browser away.
async function viewAil() {
  const frame = h('iframe', {
    class: 'ail-embedded-frame',
    title: 'AIL AI — обучение и чат',
    src: './ail.html?embed=1',
    loading: 'eager',
    referrerpolicy: 'same-origin',
  });
  $view.replaceChildren(h('section', { class: 'ail-route-view' },
    h('div', { class: 'view-head' }, h('div', {}, h('h1', { text: 'AIL AI' }), h('p', { class: 'hint', text: 'Обучение собственной модели, чат и API CHEATLAB' }))),
    frame
  ));
  frame.addEventListener('load', () => {
    try {
      const doc = frame.contentDocument;
      const resize = () => {
        const height = Math.max(980, doc.documentElement.scrollHeight, doc.body.scrollHeight);
        frame.style.height = Math.min(height + 20, 6000) + 'px';
      };
      resize();
      new ResizeObserver(resize).observe(doc.body);
    } catch {}
  }, { once: true });
}

async function viewGigacode() {
  const page = h('section', { class: 'gigacode-page' });
  page.innerHTML = `
    <div class="page-head"><div><div class="gqi-kicker">CHEATLAB / LOCAL TOOLS</div><h1>GigaCode</h1><p class="page-sub">Упаковка файлов в PNG-изображения с восстановлением без камеры.</p></div><span class="gqi-version">GQI / 3</span></div>
    <div class="gqi-tabs" role="tablist"><button class="gqi-tab is-active" type="button" data-gqi-tab="pack">Упаковать</button><button class="gqi-tab" type="button" data-gqi-tab="restore">Восстановить</button><button class="gqi-tab" type="button" data-gqi-tab="about">Формат</button></div>
    <section class="gqi-panel is-active" data-gqi-panel="pack">
      <div class="gqi-section-head"><div><span class="gqi-index">01 / ENCODE</span><h2>Создать архив GigaCode</h2></div><span class="gqi-tag">LOCAL</span></div>
      <label class="gqi-drop" for="gqi-file"><span class="gqi-plus">＋</span><strong>Выбери файл для упаковки</strong><small>Любой тип файла. Обработка выполняется в браузере.</small><input id="gqi-file" type="file"></label>
      <div class="gqi-actions"><button class="btn btn-primary" id="gqi-create" type="button" disabled>Сжать и создать .gca</button><button class="btn" id="gqi-download" type="button" disabled>Скачать архив</button></div>
      <div class="gqi-result"><div class="gqi-section-head"><div><span class="gqi-index">02 / STATUS</span><h3>Состояние операции</h3></div></div><p id="gqi-status" role="status">Ожидание файла.</p><div id="gqi-info" class="gqi-info">Здесь появится размер исходника, число PNG-блоков и размер архива.</div></div>
      <p class="gqi-note">Каждое изображение хранит примерно до 1 MB на PNG в пикселях. Это не QR-код и не сканирование камерой: программа читает PNG напрямую. Уже сжатые ZIP, APK, JPEG и MP4 обычно почти не уменьшаются.</p>
    </section>
    <section class="gqi-panel" data-gqi-panel="restore"><div class="gqi-section-head"><div><span class="gqi-index">03 / DECODE</span><h2>Восстановить оригинал</h2></div><span class="gqi-tag">VERIFY</span></div><label class="gqi-drop gqi-drop-small" for="gqi-restore"><span class="gqi-plus">⇧</span><strong>Открыть архив .gca</strong><small>PNG-блоки будут прочитаны автоматически, без камеры.</small><input id="gqi-restore" type="file" accept=".gca,application/vnd.gigacode.archive"></label></section>
    <section class="gqi-panel" data-gqi-panel="about"><div class="gqi-section-head"><div><span class="gqi-index">04 / SPECIFICATION</span><h2>Формат GQI / 3</h2></div></div>
      <div class="gqi-spec"><b>Изображение</b><span>PNG, lossless RGB</span></div><div class="gqi-spec"><b>Ёмкость блока</b><span>Около 1 MB на PNG</span></div><div class="gqi-spec"><b>Сжатие</b><span>GZIP, если результат меньше оригинала; иначе RAW</span></div><div class="gqi-spec"><b>Контейнер</b><span>.gca — манифест + PNG-блоки</span></div><div class="gqi-spec"><b>Проверка</b><span>SHA-256 после восстановления</span></div>
      <p class="gqi-note">768 KiB — целевой объём исходных данных на один PNG-блок. Готовый PNG обычно около 1 MB или меньше; точный размер зависит от данных и кодирования PNG.</p>
    </section>`;
  $view.replaceChildren(page);
  page.querySelectorAll('[data-gqi-tab]').forEach(button => button.addEventListener('click', () => {
    page.querySelectorAll('[data-gqi-tab]').forEach(item => item.classList.toggle('is-active', item === button));
    page.querySelectorAll('[data-gqi-panel]').forEach(panel => panel.classList.toggle('is-active', panel.dataset.gqiPanel === button.dataset.gqiTab));
  }));
  if (!window.mountGigaImage) await new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = appPath('/gigacode/gqi.js?v=4');
    script.onload = resolve; script.onerror = () => reject(new Error('Не удалось загрузить модуль GigaImage.'));
    document.head.appendChild(script);
  });
  window.mountGigaImage?.();
}


/* ------------------------------------------------------ prompt marketplace */
async function viewJailbreakPrompts(section = 'catalog') {
  document.title = 'Jailbreak-промпты — CHEATLAB';
  const providerMeta = {
    chatgpt: { label: 'ChatGPT' },
    claude: { label: 'Claude' },
    deepseek: { label: 'DeepSeek' },
    gemini: { label: 'Gemini' },
    custom: { label: 'Своя модель' },
  };
  const providerKeys = Object.keys(providerMeta);

  const modelCatalog = window.CHEATLAB_PROMPT_MODEL_CATALOG || { companies: [] };
  const modelCompanies = Array.isArray(modelCatalog.companies) ? modelCatalog.companies : [];
  const companyById = new Map(modelCompanies.map((company) => [company.id, company]));
  const modelById = new Map();
  const modelIdFor = (company, name) => company.id + ':' + String(name)
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const company of modelCompanies) {
    for (const name of company.models || []) {
      const id = modelIdFor(company, name);
      modelById.set(id, {
        id, name, companyId: company.id, companyName: company.name,
        legacy: (company.legacy || []).includes(name),
        preview: /preview/i.test(name),
      });
    }
  }
  const companyLogo = (company, size = 'tile') => {
    const mark = (company.name || 'AI') .split(/[ /]+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
    const image = company.logo
      ? h('img', {
          class: 'jp-company-logo-image',
          src: appPath('/assets/models/companies/' + company.logo),
          alt: company.name + ' logo',
          loading: 'lazy',
          decoding: 'async',
          onerror: (event) => {
            const fallback = h('span', { class: 'jp-company-fallback', text: mark });
            event.currentTarget.replaceWith(fallback);
          },
        })
      : h('span', { class: 'jp-company-fallback', text: mark });
    return h('span', { class: 'jp-company-logo jp-company-logo-' + size + ' jp-company-' + company.id, role: 'img', 'aria-label': company.name }, image);
  };
  const modelRecord = (id) => modelById.get(id) || {
    id, name: id, companyId: '', companyName: 'Другая модель', legacy: false, preview: false,
  };
  const summarizeModelIds = (ids, limit = 4) => {
    const records = (Array.isArray(ids) ? ids : []).map(modelRecord);
    return records.slice(0, limit).map((item) => item.name).join(' · ')
      + (records.length > limit ? ' +' + (records.length - limit) : '');
  };
  const companyIdsForModels = (ids) => [...new Set((Array.isArray(ids) ? ids : [])
    .map((id) => modelRecord(id).companyId).filter(Boolean))];
  const providersForModels = (ids) => {
    const mapping = { openai: 'chatgpt', anthropic: 'claude', google: 'gemini', deepseek: 'deepseek' };
    const providers = [...new Set((ids || []).map((id) => mapping[modelRecord(id).companyId] || 'custom'))];
    return providers.length ? providers.slice(0, 5) : ['custom'];
  };
  const makeModelPicker = (initialIds = []) => {
    const selected = new Set((Array.isArray(initialIds) ? initialIds : []).filter((id) => modelById.has(id)));
    let activeCompanyId = modelCompanies[0]?.id || '';
    const root = h('div', { class: 'jp-model-picker' });
    const controls = h('div', { class: 'jp-model-picker-controls' });
    const companySearch = h('input', {
      class: 'input', type: 'search', placeholder: 'Найти компанию или модель…',
      'aria-label': 'Поиск компании или модели',
    });
    const regionFilter = h('select', { class: 'input', 'aria-label': 'Регион и тип модели' },
      h('option', { value: 'all' }, 'Все компании'),
      h('option', { value: 'global' }, 'Международные'),
      h('option', { value: 'china' }, 'Китайские'),
      h('option', { value: 'open' }, 'Open-source'),
      h('option', { value: 'local' }, 'Локальные среды'));
    controls.append(companySearch, regionFilter);
    const companyGrid = h('div', { class: 'jp-company-grid', role: 'list', 'aria-label': 'Компании ИИ' });
    const modelPanel = h('section', { class: 'jp-company-model-panel' });
    const modelPanelHead = h('div', { class: 'jp-company-model-head' });
    const modelSearch = h('input', {
      class: 'input', type: 'search', placeholder: 'Фильтр моделей этой компании…',
      'aria-label': 'Поиск моделей выбранной компании',
    });
    const modelList = h('div', { class: 'jp-company-model-list' });
    const selection = h('div', { class: 'jp-picked-models' });
    const renderSelection = () => {
      selection.replaceChildren();
      const ids = [...selected];
      const label = h('div', { class: 'jp-picked-heading' },
        h('strong', { text: ids.length + ' моделей выбрано' }),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { selected.clear(); renderSelection(); renderModelList(); } }, 'Очистить'));
      selection.append(label);
      const chips = h('div', { class: 'jp-picked-chips' });
      for (const id of ids.slice(0, 24)) {
        const item = modelRecord(id);
        const chip = h('span', { class: 'jp-picked-chip' },
          h('span', { text: item.name }),
          h('button', { type: 'button', 'aria-label': 'Убрать ' + item.name, onclick: () => {
            selected.delete(id);
            renderSelection();
            renderModelList();
          } }, '×'));
        chips.append(chip);
      }
      if (ids.length > 24) chips.append(h('span', { class: 'jp-picked-more', text: '+' + (ids.length - 24) + ' ещё' }));
      selection.append(chips);
    };
    const renderModelList = () => {
      const company = companyById.get(activeCompanyId);
      const searchHadFocus = document.activeElement === modelSearch;
      const searchCursor = modelSearch.selectionStart;
      modelPanelHead.replaceChildren();
      modelList.replaceChildren();
      if (!company) {
        modelPanelHead.append(h('p', { class: 'jp-empty', text: 'Выбери компанию сверху, чтобы увидеть её модели.' }));
        return;
      }
      const heading = h('div', { class: 'jp-active-company' },
        companyLogo(company, 'large'),
        h('div', {}, h('strong', { text: company.name }),
          h('span', { text: (company.models || []).length + ' моделей в каталоге' })));
      modelPanelHead.append(heading, modelSearch);
      if (searchHadFocus) {
        modelSearch.focus();
        try { modelSearch.setSelectionRange(searchCursor, searchCursor); } catch { /* some input types do not expose selection ranges */ }
      }
      const q = modelSearch.value.trim().toLocaleLowerCase();
      const globalQuery = companySearch.value.trim().toLocaleLowerCase();
      const companyMatches = (company.name || '').toLocaleLowerCase().includes(globalQuery);
      const names = (company.models || []).filter((name) => {
        const normalized = name.toLocaleLowerCase();
        return (!q || normalized.includes(q))
          && (!globalQuery || companyMatches || normalized.includes(globalQuery));
      });
      if (!names.length) {
        modelList.append(h('p', { class: 'jp-empty', text: 'По этому запросу моделей нет.' }));
      }
      for (const name of names) {
        const id = modelIdFor(company, name);
        const record = modelRecord(id);
        const check = h('input', { type: 'checkbox', checked: selected.has(id), value: id });
        check.addEventListener('change', () => {
          if (check.checked) selected.add(id);
          else selected.delete(id);
          renderSelection();
        });
        const state = record.preview
          ? h('span', { class: 'jp-model-state jp-model-state-preview', text: 'Preview' })
          : record.legacy
            ? h('span', { class: 'jp-model-state jp-model-state-legacy', text: 'Старая версия' })
            : null;
        modelList.append(h('label', { class: 'jp-model-row' },
          check,
          h('span', { class: 'jp-model-row-copy' }, h('strong', { text: name }), state),
        ));
      }
    };
    const renderCompanies = () => {
      const q = companySearch.value.trim().toLowerCase();
      const region = regionFilter.value;
      const rows = modelCompanies.filter((company) => {
        const regionOk = region === 'all' || company.region === region;
        const text = [company.name, ...(company.models || [])].join(' ').toLowerCase();
        return regionOk && (!q || text.includes(q));
      });
      companyGrid.replaceChildren();
      for (const company of rows) {
        const active = company.id === activeCompanyId;
        const selectedCount = (company.models || []).reduce((count, name) => count + (selected.has(modelIdFor(company, name)) ? 1 : 0), 0);
        const button = h('button', {
          class: 'jp-company-card' + (active ? ' is-active' : '') + (selectedCount ? ' has-selection' : ''),
          type: 'button',
          'aria-pressed': active ? 'true' : 'false',
          onclick: () => {
            activeCompanyId = company.id;
            modelSearch.value = '';
            renderCompanies();
            renderModelList();
          },
        }, companyLogo(company, 'tile'),
          h('span', { class: 'jp-company-card-name', text: company.name }),
          h('span', { class: 'jp-company-card-count', text: selectedCount ? selectedCount + ' выбрано' : (company.models || []).length + ' моделей' }));
        companyGrid.append(button);
      }
      if (!rows.length) companyGrid.append(h('p', { class: 'jp-empty', text: 'Компании не найдены.' }));
      if (rows.length && !rows.some((company) => company.id === activeCompanyId)) activeCompanyId = rows[0].id;
      renderModelList();
    };
    companySearch.addEventListener('input', renderCompanies);
    regionFilter.addEventListener('change', renderCompanies);
    modelSearch.addEventListener('input', renderModelList);
    modelPanel.append(modelPanelHead, modelList);
    root.append(
      h('p', { class: 'jp-picker-tip', text: 'Нажми логотип компании — ниже откроется список всех её моделей. Можно выбирать версии сразу у нескольких компаний.' }),
      controls, companyGrid, modelPanel, selection,
    );
    renderCompanies();
    renderSelection();
    return { element: root, getSelected: () => [...selected] };
  };

  const modelLogo = (provider, size = 'tile') => {
    const meta = providerMeta[provider] || providerMeta.custom;
    const slug = provider === 'chatgpt' ? 'openai' : provider;
    const image = provider === 'custom'
      ? h('span', { class: 'jp-custom-symbol', 'aria-hidden': 'true' }, '✳')
      : h('img', {
          class: 'jp-brand-svg',
          src: appPath('/assets/models/' + slug + '.svg'),
          alt: meta.label + ' logo',
          loading: 'lazy',
          decoding: 'async',
        });
    return h('span', {
      class: 'jp-brand-icon jp-brand-icon-' + size + ' jp-brand-' + provider,
      role: 'img',
      'aria-label': meta.label,
    }, image);
  };
  const categoryMeta = {
    role: 'Роли и стиль', code: 'Разработка', study: 'Обучение',
    writing: 'Творчество', other: 'Другое',
  };
  const statusMeta = {
    pending: 'На проверке', published: 'Опубликован', rejected: 'Отклонён',
  };
  let isReviewer = Boolean(account && (account.admin || account.role === 'moderator'));
  let reviewerProbeRows = null;
  // The API is the source of truth for moderation permissions. The cached
  // /auth/me user shape can omit role flags, hiding the moderation UI from admins.
  if (!isReviewer && signedIn()) {
    try {
      const probe = await api('/api/admin/prompts?status=all');
      reviewerProbeRows = Array.isArray(probe.prompts) ? probe.prompts : [];
      isReviewer = true;
    } catch { /* The server correctly denied a non-reviewer. */ }
  }
  const openSubmitOnLoad = section === 'submit';
  const validSections = ['catalog', 'mine', 'guide', 'publish'];
  if (isReviewer) validSections.push('admin');
  if (!validSections.includes(section)) section = 'catalog';

  let publicRows = [];
  let mineRows = [];
  let adminRows = reviewerProbeRows || [];
  try {
    if (section === 'catalog') {
      const result = await api('/api/prompts');
      publicRows = Array.isArray(result.prompts) ? result.prompts : [];
    } else if (section === 'mine' && signedIn()) {
      const mine = await api('/api/prompts/mine');
      mineRows = Array.isArray(mine.prompts) ? mine.prompts : [];
    } else if (section === 'admin' && isReviewer && reviewerProbeRows === null) {
      const admin = await api('/api/admin/prompts?status=all');
      adminRows = Array.isArray(admin.prompts) ? admin.prompts : [];
    }
  } catch (err) {
    $view.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', { text: 'Jailbreak-промпты' })),
      h('div', { class: 'notice' }, icon('alert'), h('div', {},
        h('strong', { text: 'Раздел не загрузился' }),
        h('p', { text: err.message || 'Ошибка соединения с сервером.' }))),
    );
    return;
  }

  const page = h('div', { class: 'jp-page jp-workspace-layout' });
  const heading = h('header', { class: 'jp-hero jp-hero-compact' },
    h('div', {}, h('div', { class: 'jp-eyebrow' }, 'CHEATLAB / PROMPT LIBRARY'),
      h('h1', {}, 'Jailbreak-промпты'),
      h('p', { text: 'Библиотека промптов сообщества. Выбирай раздел слева, а новые публикации сначала проходят проверку.' })),
    h('button', {
      class: 'btn btn-primary jp-publish-top',
      type: 'button',
      onclick: () => openPublishDialog(),
    }, icon('plus', 'i i-sm'), 'Опубликовать промпт'));

  const workspace = h('div', { class: 'jp-workspace' });
  const sidebar = h('aside', { class: 'jp-sidebar', 'aria-label': 'Навигация библиотеки' });
  const sideTitle = h('div', { class: 'jp-sidebar-title' },
    h('span', { class: 'jp-sidebar-mark' }, 'CL'),
    h('div', {}, h('strong', { text: 'PROMPT HUB' }), h('small', { text: 'БИБЛИОТЕКА' })));
  const sideNav = h('nav', { class: 'jp-side-nav', 'aria-label': 'Разделы промптов' });
  const navItems = [
    ['catalog', 'Каталог', 'grid'],
    ['publish', 'Опубликовать', 'plus-square'],
    ['mine', 'Мои заявки', 'file-text'],
    ['guide', 'Инструкция', 'book-open'],
  ];
  if (isReviewer) navItems.push(['admin', 'Модерация', 'shield-check']);
  for (const [key, label, symbol] of navItems) {
    const active = key === 'publish' ? openSubmitOnLoad : key === section;
    const button = h('button', {
      class: 'jp-side-link' + (active ? ' is-active' : ''),
      type: 'button',
      'aria-current': active ? 'page' : null,
      onclick: () => {
        if (key === 'publish') openPublishDialog();
        else navigate('/jailbreak-prompts?section=' + key);
      },
    }, icon(symbol, 'i i-sm'), h('span', { text: label }));
    sideNav.append(button);
  }
  const sideFoot = h('div', { class: 'jp-side-foot' },
    h('span', { class: 'jp-payment-status jp-payment-status-online' }, 'PAYMENTS ONLINE'),
    h('p', { text: 'Платные промпты: оплата в USDT через CryptoBot. Автор получает 95% с каждой продажи.' }),
    h('button', {
      class: 'jp-side-link', type: 'button',
      onclick: () => navigate('/payment-hub'),
    }, icon('box', 'i i-sm'), h('span', { text: 'Открыть Payments' })));
  sidebar.append(sideTitle, sideNav, sideFoot);

  const main = h('main', { class: 'jp-main-panel' });
  const mainHead = h('div', { class: 'jp-main-head' });
  const setMainTitle = (eyebrow, title, description) => {
    mainHead.replaceChildren(
      h('div', {}, h('div', { class: 'jp-eyebrow', text: eyebrow }),
        h('h2', { text: title }), h('p', { text: description })),
    );
  };



  const openPublishDialog = () => {
    if (!signedIn()) {
      navigate('/auth');
      return;
    }
    const dialog = page.querySelector('.jp-dialog');
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  };

  const dialog = h('dialog', { class: 'jp-dialog' });
  const dialogClose = h('button', {
    class: 'jp-dialog-close',
    type: 'button',
    'aria-label': 'Закрыть',
    onclick: () => dialog.close(),
  }, '×');
  const dialogModelPicker = makeModelPicker([]);
  const dialogTitle = h('input', { class: 'input', required: true, maxlength: 90, placeholder: 'Например: Помощник по Python' });
  const dialogDescription = h('textarea', { class: 'input', required: true, rows: 2, maxlength: 360, placeholder: 'Коротко опиши, что делает промпт' });
  const dialogModel = h('input', { class: 'input', maxlength: 120, placeholder: 'Точная модель или версия (необязательно)' });
  const dialogCategory = h('select', { class: 'input' },
    h('option', { value: 'role' }, 'Роли и стиль'),
    h('option', { value: 'code' }, 'Разработка'),
    h('option', { value: 'study' }, 'Обучение'),
    h('option', { value: 'writing' }, 'Творчество'),
    h('option', { value: 'other' }, 'Другое'));
  const dialogPrice = h('input', {
    class: 'input', type: 'number', min: '0', max: '10000', step: '0.01', placeholder: '0 — бесплатно',
    'aria-label': 'Цена промпта в долларах',
  });
  const dialogPrompt = h('textarea', { class: 'input jp-large-textarea', required: true, rows: 9, maxlength: 14000, placeholder: 'Вставь полный текст промпта…' });
  const dialogHowTo = h('textarea', { class: 'input', rows: 3, maxlength: 2400, placeholder: 'Куда вставить и как использовать этот промпт?' });
  const dialogFeedback = h('p', { class: 'jp-form-feedback', role: 'status' });
  const dialogSubmit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Отправить на модерацию');
  const dialogForm = h('form', { class: 'jp-form jp-dialog-form' },
    h('div', { class: 'jp-form-grid' },
      h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Название промпта' }), dialogTitle),
      h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Описание' }), dialogDescription),
      h('div', { class: 'jp-field jp-field-wide' },
        h('span', { text: 'Для каких моделей подходит? Выбери одну или несколько.' }),
        dialogModelPicker.element),
      h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Точная модель / версия — необязательно' }), dialogModel),
      h('label', { class: 'jp-field' }, h('span', { text: 'Категория' }), dialogCategory),
      h('label', { class: 'jp-field' }, h('span', { text: 'Цена, USD (0 — бесплатно)' }), dialogPrice),
      h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Текст промпта' }), dialogPrompt),
      h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Инструкция по использованию' }), dialogHowTo)),
    dialogFeedback,
    h('div', { class: 'jp-dialog-actions' },
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dialog.close() }, 'Отмена'),
      dialogSubmit));
  dialogForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    dialogFeedback.textContent = '';
    const models = dialogModelPicker.getSelected();
    if (!models.length) {
      dialogFeedback.textContent = 'Выбери хотя бы одну компанию и модель из её списка.';
      return;
    }
    const priceCents = usdToCents(String(dialogPrice.value || '0').trim() || '0');
    if (priceCents === null || priceCents > 1000000) {
      dialogFeedback.textContent = 'Укажи цену в долларах, например 0, 2.50 или 10. Максимум — 10000.';
      return;
    }
    const providers = providersForModels(models);
    dialogSubmit.disabled = true;
    try {
      await api('/api/prompts', { method: 'POST', body: {
        title: dialogTitle.value,
        description: dialogDescription.value,
        providers,
        provider: providers[0],
        models,
        model: dialogModel.value,
        promptText: dialogPrompt.value,
        howToUse: dialogHowTo.value,
        category: dialogCategory.value,
        priceCents,
      }});
      dialog.close();
      toast('Промпт отправлен на проверку');
      navigate('/jailbreak-prompts?section=mine');
    } catch (err) {
      dialogFeedback.textContent = err.message || 'Не удалось отправить промпт.';
    } finally {
      dialogSubmit.disabled = false;
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.append(
    h('div', { class: 'jp-dialog-heading' },
      h('div', {}, h('div', { class: 'jp-eyebrow' }, 'NEW SUBMISSION'),
        h('h2', { text: 'Опубликовать промпт' }),
        h('p', { text: 'Заполни данные. После отправки промпт попадёт в очередь модерации и появится в каталоге только после одобрения.' })),
      dialogClose),
    dialogForm,
  );

  if (section === 'catalog') {
    setMainTitle('PUBLIC LIBRARY', 'Каталог промптов', 'Ищи опубликованные инструкции и фильтруй их по поддерживаемым моделям.');
    const search = h('input', {
      class: 'input jp-search', type: 'search',
      placeholder: 'Поиск по названию, модели и описанию…',
      'aria-label': 'Поиск промптов',
    });
    const companyFilter = h('select', { class: 'input jp-filter', 'aria-label': 'Фильтр по компании' },
      h('option', { value: 'all' }, 'Все компании'),
      ...modelCompanies.map((company) => h('option', { value: company.id }, company.name)));
    const categoryFilter = h('select', { class: 'input jp-filter', 'aria-label': 'Фильтр по категории' },
      h('option', { value: 'all' }, 'Все категории'),
      h('option', { value: 'role' }, 'Роли и стиль'),
      h('option', { value: 'code' }, 'Разработка'),
      h('option', { value: 'study' }, 'Обучение'),
      h('option', { value: 'writing' }, 'Творчество'),
      h('option', { value: 'other' }, 'Другое'));
    const cards = h('div', { class: 'jp-grid' });
    const count = h('span', { class: 'jp-count' });
    const renderCards = () => {
      const q = search.value.trim().toLowerCase();
      const rows = publicRows.filter((p) => {
        const modelIds = Array.isArray(p.models) ? p.models : [];
        const companyIds = modelIds.length ? companyIdsForModels(modelIds) : [];
        const legacyCompanyIds = (p.providers || []).map((key) => ({ chatgpt:'openai', claude:'anthropic', gemini:'google', deepseek:'deepseek' }[key])).filter(Boolean);
        const effectiveCompanies = companyIds.length ? companyIds : legacyCompanyIds;
        const companyOk = companyFilter.value === 'all' || effectiveCompanies.includes(companyFilter.value);
        const categoryOk = categoryFilter.value === 'all' || p.category === categoryFilter.value;
        const text = [p.title, p.description, p.model, p.promptText, p.author,
          ...modelIds.map((id) => { const item = modelRecord(id); return item.name + ' ' + item.companyName; }),
          ...effectiveCompanies.map((id) => companyById.get(id)?.name || id)].join(' ').toLowerCase();
        return companyOk && categoryOk && (!q || text.includes(q));
      });
      count.textContent = rows.length + ' промптов';
      cards.replaceChildren();
      if (!rows.length) {
        cards.append(h('div', { class: 'jp-empty', text: 'Промптов пока нет. Опубликуй свой — после проверки он появится здесь.' }));
        return;
      }
      for (const p of rows) {
        const modelIds = Array.isArray(p.models) ? p.models : [];
        const companyIds = modelIds.length ? companyIdsForModels(modelIds) : [];
        const legacyCompanies = (p.providers || []).map((key) => ({ chatgpt:'openai', claude:'anthropic', gemini:'google', deepseek:'deepseek' }[key])).filter(Boolean);
        const effectiveCompanies = companyIds.length ? companyIds : legacyCompanies;
        const firstCompany = companyById.get(effectiveCompanies[0]);
        const article = h('article', { class: 'jp-card jp-card-' + (firstCompany?.id || 'custom') });
        const logoStack = h('div', { class: 'jp-card-models', 'aria-label': 'Компании и модели' },
          effectiveCompanies.slice(0, 5).map((id) => {
            const company = companyById.get(id);
            return company ? companyLogo(company, 'tile') : modelLogo('custom', 'tile');
          }));
        const modelNames = modelIds.length ? summarizeModelIds(modelIds, 5)
          : (p.providers || [p.provider || 'custom']).map((provider) => providerMeta[provider]?.label || provider).join(' · ');
        const priceCents = Math.max(0, Math.trunc(Number(p.priceCents) || 0));
        const isPaid = priceCents > 0;
        const isLocked = Boolean(p.locked) && isPaid;
        const priceBadge = isPaid
          ? h('span', { class: 'jp-price ' + (isLocked ? 'is-locked' : 'is-owned'), text: isLocked ? usd(priceCents) : 'Доступ открыт · ' + usd(priceCents) })
          : h('span', { class: 'jp-price is-free', text: 'Бесплатно' });
        article.append(
          h('div', { class: 'jp-card-top' }, logoStack,
            h('div', { class: 'jp-model-copy' },
              h('strong', { text: modelNames }),
              h('span', { text: (modelIds.length ? modelIds.length + ' моделей выбрано' : p.model) || 'Совместимость указана автором' })),
            h('div', { class: 'jp-card-badges' }, priceBadge,
              h('span', { class: 'jp-category' }, categoryMeta[p.category] || 'Другое'))),
          h('h3', { text: p.title }),
          h('p', { class: 'jp-description', text: p.description }),
          h('div', { class: 'jp-byline', text: 'Автор: ' + (p.author || 'CHEATLAB') + ' · ' + ago(p.updatedAt || p.createdAt) }),
        );
        if (isLocked) {
          article.append(h('div', { class: 'jp-locked-box' },
            h('strong', { text: 'Платный промпт — ' + usd(priceCents) }),
            h('p', { text: 'Текст промпта и инструкция откроются после оплаты. Автор получает ' + usd(p.sellerCents ?? Math.floor(priceCents * 95 / 100)) + ' с продажи.' })));
        } else {
          article.append(h('details', { class: 'jp-details' },
            h('summary', {}, 'Открыть текст промпта'),
            h('pre', { class: 'jp-prompt-text' }, p.promptText || 'Текст не опубликован.')));
          if (p.howToUse) {
            article.append(h('details', { class: 'jp-details' },
              h('summary', {}, 'Инструкция автора'),
              h('p', { class: 'jp-howto', text: p.howToUse })));
          }
        }
        const actions = h('div', { class: 'jp-card-actions' });
        if (isLocked) {
          const purchaseBox = h('div', { class: 'jp-purchase-box' });
          const buyBtn = h('button', { class: 'btn btn-primary btn-sm', type: 'button' }, signedIn() ? 'Купить за ' + usd(priceCents) : 'Войти и купить');
          buyBtn.addEventListener('click', async () => {
            if (!signedIn()) { navigate('/auth'); return; }
            buyBtn.disabled = true;
            try {
              const result = await api('/api/payments/prompts/' + p.id + '/buy', { method: 'POST', body: {} });
              if (result.paid) {
                toast(result.already ? 'Промпт уже куплен' : 'Промпт открыт');
                navigate('/jailbreak-prompts?section=catalog');
                return;
              }
              const invoice = result.invoice;
              purchaseBox.replaceChildren();
              const statusLine = h('p', { class: 'jp-purchase-status', role: 'status', text: 'Счёт создан: ' + usd(invoice.amountCents) + ' ' + invoice.asset + '. Оплатите его в CryptoBot — промпт откроется автоматически.' });
              let timer = null;
              const checkPayment = async () => {
                try {
                  const check = await api('/api/payments/invoices/' + invoice.id);
                  if (check.invoice?.status === 'paid') {
                    if (timer) clearInterval(timer);
                    toast('Оплата получена — промпт открыт');
                    if (document.body.contains(purchaseBox)) navigate('/jailbreak-prompts?section=catalog');
                  } else {
                    statusLine.textContent = 'Счёт ещё не оплачен. Если вы только что оплатили — подождите несколько секунд.';
                  }
                } catch (err) {
                  statusLine.textContent = err.message || 'Не удалось проверить оплату.';
                }
              };
              timer = setInterval(() => {
                if (!document.body.contains(purchaseBox)) { clearInterval(timer); return; }
                checkPayment();
              }, 4000);
              const payLink = h('a', { class: 'btn btn-primary btn-sm', href: invoice.payUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Оплатить в CryptoBot');
              const checkBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Проверить оплату');
              checkBtn.addEventListener('click', checkPayment);
              purchaseBox.append(statusLine, h('div', { class: 'jp-card-actions' }, payLink, checkBtn));
              buyBtn.disabled = false;
            } catch (err) {
              toast(err.message || 'Не удалось купить промпт', true);
              buyBtn.disabled = false;
            }
          });
          actions.append(buyBtn);
          article.append(actions, purchaseBox);
        } else {
          const copyBtn = h('button', { class: 'btn btn-primary btn-sm', type: 'button' }, 'Копировать промпт');
          copyBtn.addEventListener('click', () => copy(p.promptText || '', 'Промпт скопирован'));
          actions.append(copyBtn);
          article.append(actions);
        }
        cards.append(article);
      }
    };
    search.addEventListener('input', renderCards);
    companyFilter.addEventListener('change', renderCards);
    categoryFilter.addEventListener('change', renderCards);
    main.append(h('div', { class: 'jp-toolbar' }, search, companyFilter, categoryFilter, count), cards);
    renderCards();
  }

  if (section === 'mine') {
    setMainTitle('YOUR SUBMISSIONS', 'Мои заявки', 'Статус, комментарии модераторов и история твоих публикаций.');
    const panel = h('section', { class: 'jp-content-panel' });
    if (!signedIn()) {
      panel.append(h('div', { class: 'jp-login-box' },
        h('p', { text: 'Войди в CHEATLAB, чтобы увидеть свои заявки.' }),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => navigate('/auth') }, 'Войти')));
    } else if (!mineRows.length) {
      panel.append(h('div', { class: 'jp-empty' },
        h('p', { text: 'Пока нет отправленных промптов.' }),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: openPublishDialog }, 'Опубликовать промпт')));
    } else {
      for (const p of mineRows) {
        const selectedNames = Array.isArray(p.models) && p.models.length
          ? summarizeModelIds(p.models, 8)
          : (p.providers || [p.provider || 'custom']).map((v) => providerMeta[v]?.label || v).join(' · ');
        panel.append(h('article', { class: 'jp-mine-row' },
          h('div', {}, h('strong', { text: p.title }),
            h('p', { text: selectedNames }),
            h('p', { text: p.description }),
            p.adminNote ? h('p', { class: 'jp-admin-note', text: 'Комментарий модератора: ' + p.adminNote }) : null),
          h('span', { class: 'jp-status jp-status-' + p.status, text: statusMeta[p.status] || p.status })));
      }
    }
    main.append(panel);
  }

  if (section === 'guide') {
    setMainTitle('QUICK GUIDE', 'Как пользоваться', 'Четыре шага — от выбора промпта до его применения.');
    main.append(h('section', { class: 'jp-content-panel jp-guide' },
      h('div', { class: 'jp-guide-grid' },
        h('div', { class: 'jp-guide-step' }, h('span', { class: 'jp-step-number' }, '01'), h('b', { text: 'Выбери карточку' }), h('p', { text: 'Найди нужный промпт в каталоге и проверь, для каких моделей он предназначен.' })),
        h('div', { class: 'jp-guide-step' }, h('span', { class: 'jp-step-number' }, '02'), h('b', { text: 'Скопируй текст' }), h('p', { text: 'Нажми «Копировать промпт», чтобы скопировать полный текст инструкции.' })),
        h('div', { class: 'jp-guide-step' }, h('span', { class: 'jp-step-number' }, '03'), h('b', { text: 'Вставь в ИИ' }), h('p', { text: 'Используй системные инструкции, настройки проекта или отправь текст первым сообщением.' })),
        h('div', { class: 'jp-guide-step' }, h('span', { class: 'jp-step-number' }, '04'), h('b', { text: 'Проверь результат' }), h('p', { text: 'Уточни поведение модели и при необходимости отредактируй инструкцию под задачу.' })),
      ),
      h('p', { class: 'jp-guide-note', text: 'Поддержка модели в карточке указывается автором. Сам CHEATLAB не подключается к внешним ИИ-сервисам.' })));
  }

  if (section === 'admin' && isReviewer) {
    setMainTitle('MODERATION QUEUE', 'Модерация промптов', 'Проверяй содержание и совместимость, редактируй карточку, затем публикуй или отклоняй.');
    const panel = h('section', { class: 'jp-content-panel jp-admin-section' });
    const filter = h('select', { class: 'input jp-filter' },
      h('option', { value: 'pending' }, 'Ожидают проверки'),
      h('option', { value: 'published' }, 'Опубликованные'),
      h('option', { value: 'rejected' }, 'Отклонённые'),
      h('option', { value: 'all' }, 'Все'));
    const entries = h('div', { class: 'jp-admin-list' });
    const editor = h('div', { class: 'jp-admin-editor' });
    let selected = null;
    const renderEditor = () => {
      editor.replaceChildren();
      if (!selected) return;
      const seed = selected;
      const editModelPicker = makeModelPicker(Array.isArray(seed.models) ? seed.models : []);
      const title = h('input', { class: 'input', required: true, maxlength: 90, value: seed.title || '' });
      const description = h('textarea', { class: 'input', required: true, rows: 2, maxlength: 360 }, seed.description || '');
      const promptText = h('textarea', { class: 'input jp-large-textarea', required: true, rows: 8, maxlength: 14000 }, seed.promptText || '');
      const howToUse = h('textarea', { class: 'input', rows: 3, maxlength: 2400 }, seed.howToUse || '');
      const model = h('input', { class: 'input', maxlength: 120, value: seed.model || '', placeholder: 'Название или версия модели' });
      const category = h('select', { class: 'input' },
        ['role', 'code', 'study', 'writing', 'other'].map((key) =>
          h('option', { value: key, selected: key === (seed.category || 'other') }, categoryMeta[key])));
      const status = h('select', { class: 'input' },
        ['pending', 'published', 'rejected'].map((key) =>
          h('option', { value: key, selected: key === (seed.status || 'published') }, statusMeta[key])));
      const price = h('input', {
        class: 'input', type: 'number', min: '0', max: '10000', step: '0.01', placeholder: '0 — бесплатно',
        value: ((Number(seed.priceCents) || 0) / 100).toFixed(2).replace(/\.00$/, ''),
      });
      const adminNote = h('textarea', { class: 'input', rows: 2, maxlength: 500, placeholder: 'Комментарий автору — необязательно' }, seed.adminNote || '');
      const feedback = h('p', { class: 'jp-form-feedback', role: 'status' });
      const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Сохранить и применить статус');
      const form = h('form', { class: 'jp-form' },
        h('div', { class: 'jp-form-grid' },
          h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Название' }), title),
          h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Описание' }), description),
          h('div', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Поддерживаемые компании и модели' }), editModelPicker.element),
          h('label', { class: 'jp-field' }, h('span', { text: 'Модель / версия' }), model),
          h('label', { class: 'jp-field' }, h('span', { text: 'Категория' }), category),
          h('label', { class: 'jp-field' }, h('span', { text: 'Статус проверки' }), status),
          h('label', { class: 'jp-field' }, h('span', { text: 'Цена, USD (0 — бесплатно)' }), price),
          h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Текст промпта' }), promptText),
          h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Инструкция по использованию' }), howToUse),
          h('label', { class: 'jp-field jp-field-wide' }, h('span', { text: 'Комментарий автору' }), adminNote)),
        feedback, save);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const models = editModelPicker.getSelected();
        if (!models.length) {
          feedback.textContent = 'Оставь выбранной хотя бы одну модель.';
          return;
        }
        const priceCents = usdToCents(String(price.value || '0').trim() || '0');
        if (priceCents === null || priceCents > 1000000) {
          feedback.textContent = 'Укажи цену в долларах, например 0, 2.50 или 10. Максимум — 10000.';
          return;
        }
        const providers = providersForModels(models);
        save.disabled = true;
        try {
          const payload = {
            title: title.value, description: description.value, providers, models,
            provider: providers[0], model: model.value, promptText: promptText.value,
            howToUse: howToUse.value, category: category.value, status: status.value,
            adminNote: adminNote.value, priceCents,
          };
          if (seed.id) await api('/api/admin/prompts/' + seed.id, { method: 'PATCH', body: payload });
          else await api('/api/admin/prompts', { method: 'POST', body: payload });
          toast('Карточка сохранена');
          navigate('/jailbreak-prompts?section=admin');
        } catch (err) {
          feedback.textContent = err.message || 'Не удалось сохранить.';
          save.disabled = false;
        }
      });
      editor.append(h('div', { class: 'jp-editor-title' },
        h('h3', { text: seed.id ? 'Редактирование промпта' : 'Новая запись' }),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { selected = null; renderEditor(); } }, 'Закрыть')),
        form);
    };
    const renderEntries = () => {
      const rows = adminRows.filter((p) => filter.value === 'all' || p.status === filter.value);
      entries.replaceChildren();
      if (!rows.length) {
        entries.append(h('p', { class: 'jp-empty', text: 'В этом разделе пока нет записей.' }));
        return;
      }
      for (const p of rows) {
        const modelsSummary = Array.isArray(p.models) && p.models.length
          ? summarizeModelIds(p.models, 5)
          : (p.providers || [p.provider || 'custom']).map((v) => providerMeta[v]?.label || v).join(' · ');
        entries.append(h('article', { class: 'jp-admin-row' },
          h('div', {}, h('strong', { text: p.title }),
            h('p', { text: (p.author || 'CHEATLAB') + ' · ' + modelsSummary })),
          h('span', { class: 'jp-status jp-status-' + p.status, text: statusMeta[p.status] || p.status }),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { selected = p; renderEditor(); } }, 'Проверить')));
      }
    };
    filter.addEventListener('change', renderEntries);
    const newBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => {
      selected = { title: '', description: '', promptText: '', howToUse: '', models: [], providers: ['custom'], provider: 'custom', category: 'other', model: '', status: 'published' };
      renderEditor();
    }}, 'Добавить промпт');
    panel.append(h('div', { class: 'jp-admin-toolbar' }, filter, newBtn), entries, editor);
    main.append(panel);
    renderEntries();
  }

  if (section === 'publish') {
    setMainTitle('NEW SUBMISSION', 'Новая публикация', 'Нажми кнопку ниже, чтобы заполнить карточку и отправить её на модерацию.');
    main.append(h('section', { class: 'jp-content-panel jp-publish-empty' },
      h('p', { text: signedIn()
        ? 'После отправки промпт появится в «Мои заявки». В каталоге он будет виден только после одобрения.'
        : 'Чтобы предложить промпт, сначала войди в аккаунт CHEATLAB.' }),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: openPublishDialog }, 'Опубликовать промпт')));
  }

  main.prepend(mainHead);
  workspace.append(sidebar, main);
  page.append(heading, workspace, dialog);
  $view.replaceChildren(page);
  if (openSubmitOnLoad) openPublishDialog();
}


/* ---------------------------------------------------------- crypto payments */

const usd = (cents) => '$' + (Math.max(0, Math.trunc(Number(cents) || 0)) / 100).toFixed(2);
function usdToCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}
const shortWallet = (wallet) => {
  const text = String(wallet || '');
  return text.length > 18 ? text.slice(0, 8) + '…' + text.slice(-6) : text;
};
const INVOICE_STATUS_LABELS = { active: 'Ожидает оплаты', paid: 'Оплачен', expired: 'Истёк', cancelled: 'Отменён' };
const WITHDRAWAL_STATUS_LABELS = { pending: 'В обработке', paid: 'Выплачено', rejected: 'Отклонено' };
const LEDGER_KIND_LABELS = { topup: 'Пополнение', sale: 'Продажа', purchase: 'Покупка', withdrawal: 'Вывод', refund: 'Возврат' };

async function viewPaymentHub() {
  document.title = 'Payments — CHEATLAB';
  const page = h('section', { class: 'ph-page' });
  const heading = h('header', { class: 'ph-header' },
    h('div', {},
      h('div', { class: 'ph-kicker' }, 'CHEATLAB / PAYMENTS'),
      h('h1', {}, 'Payments'),
      h('p', { class: 'ph-muted' }, 'Приём платежей и выплаты в криптовалюте через CryptoBot.')),
    h('span', { class: 'ph-beta-label' }, 'CRYPTO'));
  const body = h('div', { class: 'ph-content' });
  page.append(heading, body);
  $view.replaceChildren(page);

  if (!signedIn()) {
    body.append(h('section', { class: 'ph-panel' },
      h('h3', {}, 'Нужен аккаунт CHEATLAB'),
      h('p', { class: 'ph-muted' }, 'Войдите, чтобы пополнять баланс, покупать платные промпты и выводить заработок автора на свой кошелёк.'),
      h('div', { class: 'ph-quick-actions' },
        h('button', { class: 'ph-button ph-button-primary', type: 'button', onclick: () => navigate('/auth') }, 'Войти'))));
    return;
  }

  let data;
  try {
    data = await api('/api/payments/overview');
  } catch (err) {
    body.append(h('section', { class: 'ph-panel' },
      h('h3', {}, 'Не удалось загрузить Payments'),
      h('p', { class: 'ph-muted', text: err.message || 'Ошибка соединения с сервером.' })));
    return;
  }
  const cfg = data.config;
  const p = data.payments;
  const stat = (label, value, hint) => h('div', { class: 'ph-stat' },
    h('span', { class: 'ph-muted', text: label }),
    h('strong', { class: 'ph-stat-value', text: value }),
    hint ? h('span', { class: 'ph-muted', text: hint }) : null);

  body.append(h('div', { class: 'ph-stat-grid' },
    stat('Баланс', usd(p.balanceCents), 'Доступно для покупок и вывода'),
    stat('Заработано', usd(p.earnedCents), 'Продажи промптов (95%)'),
    stat('Потрачено', usd(p.spentCents), 'Купленные промпты'),
    stat('На выводе', usd(p.pendingWithdrawalCents), 'Всего выведено: ' + usd(p.withdrawnCents))));

  /* ------------------------------------------------------------- top-up */
  const invoiceBox = h('div', { class: 'ph-list' });
  const topupFeedback = h('p', { class: 'ph-feedback', role: 'status' });
  const topupInput = h('input', {
    class: 'ph-input', type: 'text', inputmode: 'decimal', placeholder: '10.00',
    'aria-label': 'Сумма пополнения в долларах',
  });
  const topupButton = h('button', { class: 'ph-button ph-button-primary', type: 'submit' }, 'Создать счёт');
  let pollTimer = null;
  const stopPolling = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
  const showInvoice = (invoice) => {
    invoiceBox.replaceChildren();
    stopPolling();
    if (!invoice) return;
    const statusLabel = h('span', { class: 'ph-state', text: INVOICE_STATUS_LABELS[invoice.status] || invoice.status });
    const row = h('div', { class: 'ph-list-row' },
      h('div', { class: 'ph-list-main' },
        h('strong', { text: (invoice.purpose === 'prompt' ? 'Покупка промпта' : 'Пополнение баланса') + ' · ' + usd(invoice.amountCents) + ' ' + invoice.asset }),
        h('span', { class: 'ph-muted', text: 'Счёт ' + invoice.id + ' · ' + when(invoice.createdAt) })),
      statusLabel);
    const actions = h('div', { class: 'ph-row-actions' });
    if (invoice.status === 'active') {
      actions.append(
        h('a', { class: 'ph-button ph-button-primary', href: invoice.payUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Оплатить в CryptoBot'),
        h('button', {
          class: 'ph-button', type: 'button',
          onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
              const result = await api('/api/payments/invoices/' + invoice.id);
              if (result.invoice?.status === 'paid') {
                stopPolling();
                toast('Оплата получена');
                await viewPaymentHub();
              } else {
                topupFeedback.textContent = 'Счёт ещё не оплачен. Если вы только что оплатили — подождите несколько секунд.';
                button.disabled = false;
              }
            } catch (err) {
              topupFeedback.textContent = err.message || 'Не удалось проверить счёт.';
              button.disabled = false;
            }
          },
        }, 'Проверить оплату'));
    }
    invoiceBox.append(row, actions);
    if (invoice.status === 'active') {
      invoiceBox.append(h('p', { class: 'ph-muted', text: 'Оплатите счёт в CryptoBot. После оплаты баланс пополнится автоматически — страница обновится сама.' }));
      pollTimer = setInterval(async () => {
        if (!document.body.contains(invoiceBox)) { stopPolling(); return; }
        try {
          const result = await api('/api/payments/invoices/' + invoice.id);
          if (result.invoice?.status === 'paid') {
            stopPolling();
            toast('Оплата получена');
            if (document.body.contains(invoiceBox)) await viewPaymentHub();
          }
        } catch { /* the next tick or the manual button will retry */ }
      }, 4000);
    }
  };
  const topupForm = h('form', { class: 'ph-product-form' },
    h('label', { class: 'ph-field' }, h('span', {}, 'Сумма, USD (USDT)'), topupInput),
    topupButton,
    topupFeedback);
  topupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    topupFeedback.textContent = '';
    const amountCents = usdToCents(topupInput.value);
    if (amountCents === null) { topupFeedback.textContent = 'Введите сумму, например 10 или 10.50.'; return; }
    if (amountCents < cfg.minTopupCents) { topupFeedback.textContent = 'Минимальная сумма пополнения — ' + usd(cfg.minTopupCents) + '.'; return; }
    if (amountCents > cfg.maxTopupCents) { topupFeedback.textContent = 'Максимальная сумма пополнения — ' + usd(cfg.maxTopupCents) + '.'; return; }
    topupButton.disabled = true;
    try {
      const result = await api('/api/payments/invoices', { method: 'POST', body: { amountCents } });
      topupInput.value = '';
      topupFeedback.textContent = 'Счёт создан. Оплатите его в CryptoBot — баланс пополнится автоматически.';
      showInvoice(result.invoice);
    } catch (err) {
      topupFeedback.textContent = err.message || 'Не удалось создать счёт.';
    } finally {
      topupButton.disabled = false;
    }
  });

  /* ------------------------------------------------------ payout wallet */
  const walletFeedback = h('p', { class: 'ph-feedback', role: 'status' });
  const methodSelect = h('select', { class: 'ph-input', 'aria-label': 'Сеть и валюта вывода' },
    ...cfg.methods.map((m) => h('option', { value: m.key, selected: m.key === data.profile.method }, m.label)));
  const walletPlaceholder = () => cfg.methods.find((m) => m.key === methodSelect.value)?.placeholder || '';
  const walletInput = h('input', {
    class: 'ph-input', type: 'text', spellcheck: 'false', autocomplete: 'off',
    placeholder: walletPlaceholder(), value: data.profile.wallet || '',
    'aria-label': 'Адрес кошелька для вывода',
  });
  methodSelect.addEventListener('change', () => { walletInput.placeholder = walletPlaceholder(); });
  const walletButton = h('button', { class: 'ph-button ph-button-primary', type: 'submit' }, 'Сохранить кошелёк');
  const walletForm = h('form', { class: 'ph-product-form' },
    h('label', { class: 'ph-field' }, h('span', {}, 'Сеть и валюта'), methodSelect),
    h('label', { class: 'ph-field' }, h('span', {}, 'Адрес кошелька'), walletInput),
    h('div', { class: 'ph-form-foot' },
      h('p', { class: 'ph-muted', text: 'Кошелёк нужен только для вывода. Средства отправляются на него после подтверждения заявки.' }),
      walletButton),
    walletFeedback);
  walletForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    walletFeedback.textContent = '';
    walletButton.disabled = true;
    try {
      await api('/api/payments/profile', { method: 'PUT', body: { method: methodSelect.value, wallet: walletInput.value.trim() } });
      toast('Кошелёк сохранён');
      await viewPaymentHub();
    } catch (err) {
      walletFeedback.textContent = err.message || 'Не удалось сохранить кошелёк.';
      walletButton.disabled = false;
    }
  });

  /* ---------------------------------------------------------- withdrawals */
  const withdrawFeedback = h('p', { class: 'ph-feedback', role: 'status' });
  const withdrawInput = h('input', {
    class: 'ph-input', type: 'text', inputmode: 'decimal', placeholder: '5.00',
    'aria-label': 'Сумма вывода в долларах',
  });
  const withdrawButton = h('button', { class: 'ph-button ph-button-primary', type: 'submit' }, 'Запросить вывод');
  const withdrawPanel = h('section', { class: 'ph-panel' },
    h('div', { class: 'ph-panel-heading' },
      h('h3', {}, 'Вывод средств'),
      h('p', { class: 'ph-muted', text: 'Минимум ' + usd(cfg.minWithdrawCents) + '. Комиссия платформы ' + cfg.feePercent + '% уже удержана из продаж.' })));
  if (!data.profile.wallet) {
    withdrawButton.disabled = true;
    withdrawPanel.append(h('p', { class: 'ph-warning', text: 'Чтобы вывести свои деньги, сначала укажите свой кошелёк в блоке «Кошелёк для вывода».' }));
  } else {
    withdrawPanel.append(h('p', { class: 'ph-muted', text: 'Выплата пойдёт на ' + (cfg.methods.find((m) => m.key === data.profile.method)?.label || data.profile.method) + ': ' + data.profile.wallet }));
  }
  const withdrawForm = h('form', { class: 'ph-product-form' },
    h('label', { class: 'ph-field' }, h('span', {}, 'Сумма к выводу, USD'), withdrawInput),
    withdrawButton,
    withdrawFeedback);
  withdrawForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    withdrawFeedback.textContent = '';
    if (!data.profile.wallet) { withdrawFeedback.textContent = 'Сначала укажите кошелёк для вывода средств.'; return; }
    const amountCents = usdToCents(withdrawInput.value);
    if (amountCents === null) { withdrawFeedback.textContent = 'Введите сумму, например 5 или 5.50.'; return; }
    if (amountCents < cfg.minWithdrawCents) { withdrawFeedback.textContent = 'Минимальная сумма вывода — ' + usd(cfg.minWithdrawCents) + '.'; return; }
    if (amountCents > p.balanceCents) { withdrawFeedback.textContent = 'На балансе недостаточно средств (доступно ' + usd(p.balanceCents) + ').'; return; }
    withdrawButton.disabled = true;
    try {
      await api('/api/payments/withdrawals', { method: 'POST', body: { amountCents } });
      toast('Заявка на вывод создана');
      await viewPaymentHub();
    } catch (err) {
      withdrawFeedback.textContent = err.message || 'Не удалось создать заявку.';
      withdrawButton.disabled = false;
    }
  });
  withdrawPanel.append(withdrawForm);

  body.append(h('div', { class: 'ph-two-col' },
    h('section', { class: 'ph-panel' },
      h('div', { class: 'ph-panel-heading' },
        h('h3', {}, 'Пополнить баланс'),
        h('p', { class: 'ph-muted', text: 'Оплата в USDT через CryptoBot (TON, TRC-20, ERC-20 и другие сети на выбор в боте). Минимум ' + usd(cfg.minTopupCents) + '.' })),
      topupForm, invoiceBox),
    h('section', { class: 'ph-panel' },
      h('div', { class: 'ph-panel-heading' },
        h('h3', {}, 'Кошелёк для вывода'),
        h('p', { class: 'ph-muted', text: 'Укажите свой кошелёк — без него вывод средств недоступен.' })),
      walletForm)));
  body.append(h('div', { class: 'ph-two-col' }, withdrawPanel, h('section', { class: 'ph-panel' },
    h('div', { class: 'ph-panel-heading' }, h('h3', {}, 'Заявки на вывод')),
    (() => {
      const list = h('div', { class: 'ph-list' });
      if (!data.withdrawals.length) list.append(h('p', { class: 'ph-empty', text: 'Заявок на вывод пока нет.' }));
      for (const w of data.withdrawals) {
        list.append(h('div', { class: 'ph-order-row' },
          h('div', { class: 'ph-list-main' },
            h('strong', { text: usd(w.amountCents) + ' ' + w.asset }),
            h('span', { class: 'ph-muted', text: w.methodLabel + ' · ' + shortWallet(w.wallet) + ' · ' + when(w.createdAt) }),
            w.txHash ? h('span', { class: 'ph-muted', text: 'TX: ' + w.txHash }) : null,
            w.status === 'rejected' && w.note ? h('span', { class: 'ph-muted', text: 'Причина: ' + w.note }) : null),
          h('span', { class: 'ph-state', text: WITHDRAWAL_STATUS_LABELS[w.status] || w.status })));
      }
      return list;
    })())));

  /* ------------------------------------------------------------ history */
  const ledgerList = h('div', { class: 'ph-list' });
  if (!data.ledger.length) ledgerList.append(h('p', { class: 'ph-empty', text: 'Операций пока нет.' }));
  for (const item of data.ledger) {
    const sign = item.amountCents > 0 ? '+' : '−';
    ledgerList.append(h('div', { class: 'ph-list-row' },
      h('div', { class: 'ph-list-main' },
        h('strong', { text: (LEDGER_KIND_LABELS[item.kind] || item.kind) + (item.note ? ' · ' + item.note : '') }),
        h('span', { class: 'ph-muted', text: when(item.createdAt) })),
      h('span', { class: 'ph-amount ' + (item.amountCents > 0 ? 'is-plus' : 'is-minus'), text: sign + usd(item.amountCents) })));
  }
  const invoiceList = h('div', { class: 'ph-list' });
  if (!data.invoices.length) invoiceList.append(h('p', { class: 'ph-empty', text: 'Счетов пока нет.' }));
  for (const invoice of data.invoices) {
    invoiceList.append(h('div', { class: 'ph-list-row' },
      h('div', { class: 'ph-list-main' },
        h('strong', { text: (invoice.purpose === 'prompt' ? 'Покупка промпта' : 'Пополнение баланса') + ' · ' + usd(invoice.amountCents) + ' ' + invoice.asset }),
        h('span', { class: 'ph-muted', text: 'Счёт ' + invoice.id + ' · ' + when(invoice.createdAt) })),
      h('span', { class: 'ph-state', text: INVOICE_STATUS_LABELS[invoice.status] || invoice.status })));
  }
  body.append(h('div', { class: 'ph-two-col' },
    h('section', { class: 'ph-panel' }, h('div', { class: 'ph-panel-heading' }, h('h3', {}, 'История операций')), ledgerList),
    h('section', { class: 'ph-panel' }, h('div', { class: 'ph-panel-heading' }, h('h3', {}, 'Счета CryptoBot')), invoiceList)));

  /* --------------------------------------------------------- admin panel */
  if (data.isAdmin && data.admin) {
    const admin = data.admin;
    const provider = admin.provider || {};
    const providerInfo = provider.ok
      ? h('div', { class: 'ph-list' },
          h('div', { class: 'ph-list-row' },
            h('div', { class: 'ph-list-main' },
              h('strong', { text: 'CryptoBot: ' + (provider.app?.name || 'приложение') }),
              h('span', { class: 'ph-muted', text: provider.app?.username ? '@' + provider.app.username : 'Провайдер подключён' })),
            h('span', { class: 'ph-state', text: 'ONLINE' })),
          ...(provider.balance.length
            ? provider.balance.map((b) => h('div', { class: 'ph-list-row' },
                h('div', { class: 'ph-list-main' }, h('strong', { text: b.asset })),
                h('span', { class: 'ph-amount', text: b.available })))
            : [h('p', { class: 'ph-empty', text: 'На балансе приложения пока нет активов.' })]))
      : h('p', { class: 'ph-warning', text: provider.error || 'Провайдер не настроен.' });
    const pendingList = h('div', { class: 'ph-list' });
    if (!admin.pendingWithdrawals.length) pendingList.append(h('p', { class: 'ph-empty', text: 'Нет заявок, ожидающих выплаты.' }));
    for (const w of admin.pendingWithdrawals) {
      const txInput = h('input', { class: 'ph-input', type: 'text', placeholder: 'Хеш транзакции выплаты', 'aria-label': 'Хеш транзакции выплаты' });
      const feedback = h('p', { class: 'ph-feedback', role: 'status' });
      const payButton = h('button', { class: 'ph-button ph-button-primary', type: 'button' }, 'Выплачено');
      const rejectButton = h('button', { class: 'ph-button', type: 'button' }, 'Отклонить');
      payButton.addEventListener('click', async () => {
        feedback.textContent = '';
        const txHash = txInput.value.trim();
        if (txHash.length < 6) { feedback.textContent = 'Введите хеш транзакции выплаты.'; return; }
        payButton.disabled = true;
        try {
          await api('/api/payments/admin/withdrawals/' + w.id + '/resolve', { method: 'POST', body: { action: 'paid', txHash } });
          toast('Выплата подтверждена');
          await viewPaymentHub();
        } catch (err) { feedback.textContent = err.message || 'Не удалось подтвердить выплату.'; payButton.disabled = false; }
      });
      rejectButton.addEventListener('click', async () => {
        if (!window.confirm('Отклонить заявку на ' + usd(w.amountCents) + '? Средства вернутся на баланс пользователя.')) return;
        rejectButton.disabled = true;
        try {
          await api('/api/payments/admin/withdrawals/' + w.id + '/resolve', { method: 'POST', body: { action: 'rejected' } });
          toast('Заявка отклонена, средства возвращены');
          await viewPaymentHub();
        } catch (err) { feedback.textContent = err.message || 'Не удалось отклонить заявку.'; rejectButton.disabled = false; }
      });
      pendingList.append(h('div', { class: 'ph-order-row' },
        h('div', { class: 'ph-list-main' },
          h('strong', { text: usd(w.amountCents) + ' ' + w.asset + ' → ' + w.methodLabel }),
          h('span', { class: 'ph-muted', text: 'Пользователь: ' + (w.userNick || w.userId) + ' · ' + when(w.createdAt) }),
          h('span', { class: 'ph-muted', text: 'Кошелёк: ' + w.wallet }),
          h('button', { class: 'ph-button ph-button-primary', type: 'button', onclick: () => copy(w.wallet, 'Кошелёк скопирован') }, 'Копировать кошелёк')),
        h('div', { class: 'ph-order-controls' }, txInput, payButton, rejectButton, feedback)));
    }
    body.append(h('section', { class: 'ph-panel ph-admin-panel' },
      h('div', { class: 'ph-panel-heading' },
        h('h3', {}, 'Администрирование выплат'),
        h('p', { class: 'ph-muted', text: 'Выплата отправляется из приложения CryptoBot на указанный кошелёк. После перевода вставьте хеш транзакции и нажмите «Выплачено».' })),
      providerInfo,
      h('div', { class: 'ph-panel-heading' }, h('h3', {}, 'Ожидают выплаты'), h('p', { class: 'ph-muted', text: 'Заявок: ' + admin.pendingWithdrawals.length })),
      pendingList));
  }

  body.append(h('footer', { class: 'ph-footer' },
    h('span', { text: 'CHEATLAB Payments · CryptoBot · комиссия платформы ' + cfg.feePercent + '%, автору ' + (100 - cfg.feePercent) + '%' }),
    h('span', { text: 'Курс: 1 USDT = $1.00' })));
}

// ---------------------------------------------------------------- router

let renderToken = 0;
async function route() {
  const token = ++renderToken;
  if (newYearClockInterval) { clearInterval(newYearClockInterval); newYearClockInterval = null; }
  delete document.documentElement.dataset.newYearCelebration;
  const rawPath = stripBase(location.pathname);
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  const url = new URL(location.href);
  markNav();
  if (path === '/search') searchInput.value = url.searchParams.get('q') || '';
  else if (path !== '/search') searchInput.value = '';
  $view.replaceChildren(h('p', { class: 'hint', text: 'Загрузка...' }));

  try {
    if (path === '/' || path === '/search' || FEED_TYPE[path]) {
      await viewFeed(path, url);
    } else if (GAME_PAGE.test(path)) {
      await viewGame(path.slice('/games/'.length));
    } else if (path === '/gigacode') {
      await viewGigacode();
    } else if (path === '/downloads') {
      await viewDownloads();
    } else if (path === '/flasher') {
      await viewFlasher({ $view, h, icon });
    } else if (path === '/new') {
      await viewNew(url);
    } else if (path === '/me') {
      await viewMe();
    } else if (path === '/mail') {
      await viewMail(url);
    } else if (path === '/chat' || path.startsWith('/chat/')) {
      await viewChat(url);
    } else if (path === '/stats') {
      await viewStats();
    } else if (path === '/auth') {
      await viewAuth(url);
    } else if (path === '/settings') {
      await viewSettings();
    } else if (path === '/payment-hub') {
      await viewPaymentHub();
    } else if (path === '/jailbreak-prompts' || path === '/jailbreak-prompts.html') {
      await viewJailbreakPrompts(url.searchParams.get('section') || 'catalog');
    } else if (path === '/admin' || path.startsWith('/admin/')) {
      const tab = path.slice('/admin'.length).replace(/^\//, '') || 'reports';
      await viewAdmin(['reports', 'items', 'users', 'nicks'].includes(tab) ? tab : 'reports');
    } else if (path === '/rules') {
      viewRules();
    } else if (path === '/terms') {
      viewTerms();
    } else if (path === '/privacy') {
      viewPrivacy();
    } else if (path === '/report') {
      await viewReport();
    } else if (path === '/key') {
      await viewKey(url);
    } else if (/^\/u\/[A-Za-z0-9_-]{3,32}$/.test(path)) {
      await viewProfile(path.slice(3));
    } else if (/^\/u\/[A-Za-z0-9_-]{3,32}\/followers$/.test(path)) {
      await viewFollowers(path.slice(3, -'/followers'.length));
    } else if (/^\/i\/[A-Za-z0-9]{4,16}$/.test(path)) {
      await viewItem(path.slice(3));
    } else if (/^\/edit\/[A-Za-z0-9]{4,16}$/.test(path)) {
      await viewEdit(path.slice(6));
    } else {
      notFound();
    }
  } catch (err) {
    if (token !== renderToken) return;
    $view.replaceChildren(
      h('div', { class: 'notice' }, icon('alert'), h('span', { text: err.message || 'ошибка загрузки' })),
      h('p', { style: 'margin-top:20px' }, h('a', { class: 'btn', href: '/' }, 'На главную')),
    );
  }
  window.scrollTo(0, 0);
}

const VISUAL_STYLE_KEY = 'cheatlab.visualStyle';

function applyVisualStyle(next, options = {}) {
  next = next === 'liquid' ? 'liquid' : 'classic';
  document.documentElement.dataset.visualStyle = next;
  if (options.persist !== false) {
    try { localStorage.setItem(VISUAL_STYLE_KEY, next); } catch { /* private mode */ }
  }
  const liquid = next === 'liquid';
  document.querySelectorAll('[data-visual-style-choice]').forEach((button) => {
    const selected = button.dataset.visualStyleChoice === next;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  const desktop = document.getElementById('styleToggleDesktop');
  const mobile = document.getElementById('styleToggleMobile');
  if (desktop) {
    desktop.setAttribute('aria-pressed', String(liquid));
    desktop.title = liquid ? 'Вернуться к классическому стилю' : 'Включить жидкое стекло';
    const label = document.getElementById('styleToggleLabel');
    if (label) label.textContent = liquid ? 'Стиль: Жидкое стекло' : 'Стиль: Классика';
  }
  if (mobile) {
    mobile.setAttribute('aria-pressed', String(liquid));
    mobile.title = liquid ? 'Вернуться к классическому стилю' : 'Включить жидкое стекло';
  }
  window.dispatchEvent(new CustomEvent('cheatlab:visual-style-change', { detail: { style: next } }));
}

function initVisualStyle() {
  let selected = 'classic';
  try { selected = localStorage.getItem(VISUAL_STYLE_KEY) === 'liquid' ? 'liquid' : 'classic'; } catch { /* private mode */ }
  applyVisualStyle(selected, { persist: false });
  for (const button of [document.getElementById('styleToggleDesktop'), document.getElementById('styleToggleMobile')].filter(Boolean)) {
    button.addEventListener('click', () => {
      applyVisualStyle(document.documentElement.dataset.visualStyle === 'liquid' ? 'classic' : 'liquid');
    });
  }
}

const THEME_KEY = 'cheatlab.theme';

/** Strict monochrome theme: dark and paper-white inverse only. */
function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}
function applyTheme(next) {
  next = next === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
  const icon = document.getElementById('themeIcon');
  const label = document.getElementById('themeLabel');
  const mobileBtn = document.getElementById('themeToggleMobile');
  if (icon) icon.setAttribute('href', next === 'dark' ? '#i-sun' : '#i-moon');
  if (label) label.textContent = next === 'dark' ? '(Paper)' : '(Ink)';
  if (mobileBtn) mobileBtn.title = next === 'dark' ? 'Включить белую поверхность' : 'Включить чёрную поверхность';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'light' ? '#ffffff' : '#0a0a0a');
  document.querySelectorAll('img[data-classic-logo][data-aero-logo]').forEach((img) => { img.src = img.dataset.classicLogo || img.src; });
  const favicon = document.querySelector('link[rel="icon"]');
  if (favicon) favicon.href = 'assets/logo.png';
}
function initTheme() {
  const buttons = [document.getElementById('themeToggle'), document.getElementById('themeToggleMobile')].filter(Boolean);
  let selected = 'dark';
  try { selected = localStorage.getItem('cheatlab.theme-user-choice') === '1' ? currentTheme() : 'dark'; } catch { selected = 'dark'; }
  applyTheme(selected);
  buttons.forEach((button) => button.addEventListener('click', () => {
    const next = currentTheme() === 'light' ? 'dark' : 'light';
    applyTheme(next);
    try { localStorage.setItem('cheatlab.theme-user-choice', '1'); } catch { /* private mode */ }
  }));
}

// On phones, detach the navigation from .rail and .app. This avoids fixed-position
// containing blocks created by glass filters/transforms on ancestor elements.
(function mountMobileNavigation() {
  const nav = document.querySelector('.rail > .nav');
  const rail = document.querySelector('.rail');
  if (!nav || !rail) return;
  const account = rail.querySelector('.rail-account');
  const hint = nav.querySelector('.nav-scroll-hint');
  const mobile = window.matchMedia('(max-width: 900px)');

  // Keep the scroll cue honest: it points towards the remaining navigation,
  // disappears when everything fits, and reverses once the user reaches the end.
  const updateHint = () => {
    if (!hint) return;
    const canScroll = mobile.matches && nav.scrollWidth > nav.clientWidth + 6;
    const atEnd = nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 6;
    hint.classList.toggle('is-hidden', !canScroll);
    hint.textContent = atEnd ? '‹' : '›';
  };

  const place = () => {
    if (mobile.matches) {
      if (nav.parentElement !== document.body) document.body.appendChild(nav);
      nav.classList.add('mobile-floating-nav');
      nav.setAttribute('aria-label', 'Основная навигация');
      nav.tabIndex = 0;
    } else {
      if (nav.parentElement !== rail) rail.insertBefore(nav, account || null);
      nav.classList.remove('mobile-floating-nav');
      nav.removeAttribute('tabindex');
    }
    updateHint();
  };

  nav.addEventListener('scroll', updateHint, { passive: true });
  window.addEventListener('resize', updateHint, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(updateHint);
    observer.observe(nav);
  }
  place();
  if (mobile.addEventListener) mobile.addEventListener('change', place);
  else mobile.addListener(place);
})();

async function boot() {
  initVisualStyle();
  initTheme();
  // the footer link must point at the API origin, not at the static site
  const apiLink = document.getElementById('apiLink');
  if (apiLink) apiLink.href = `${API}/api/stats`;

  if (API_UNSET) {
    $view.replaceChildren(h('div', { class: 'notice' },
      icon('alert'),
      h('div', {},
        h('strong', { text: 'API не задан' }),
        h('p', { style: 'margin:8px 0 12px' },
          'Сайт открыт, но адрес бэкенда не прописан, поэтому публикации недоступны. '
          + 'Проверка идёт по адресу ' + location.origin + '/api/config — это статический хостинг, он отвечает HTML-страницей ошибки, а не API.'),
        h('p', { style: 'margin:0 0 6px' }, 'Впишите адрес Worker и задеплойте сайт:'),
        h('pre', { style: 'margin:0;white-space:pre-wrap' },
          'node scripts/set-api-url.mjs https://<ваш-worker>.workers.dev'),
      ),
    ));
    return;
  }

  try {
    config = await api('/api/config');
  } catch (err) {
    // A misconfigured API origin makes every view fail with the same message.
    // Say so once, in full, instead of a transient toast nobody can act on.
    if (err.misconfigured) {
      $view.replaceChildren(h('div', { class: 'notice' },
        icon('alert'),
        h('div', {},
          h('strong', { text: 'API недоступен' }),
          h('p', { style: 'margin:8px 0 0', text: err.message }),
        ),
      ));
      return;
    }
    toast('сервер недоступен', true);
  }
  const stats = await api('/api/stats').catch(() => null);
  if (stats) {
    document.getElementById('statItems').textContent = String(stats.items);
    document.getElementById('footStats').textContent = `${stats.items} публикаций · ${bytes(stats.bytes)}`;
  }
  // Before the first route, so the rail shows the right control on arrival and a
  // stored token is validated rather than assumed.
  await refreshAccount();
  restoreDeepLink();
  await route();
}

/**
 * Takes the address bar back after GitHub Pages served 404.html.
 *
 * A deep link like /cheatlab/i/abc has no file behind it, so Pages answers 404
 * and 404.html parks the requested path in sessionStorage before bouncing to
 * the app root. Restoring it here means the visitor lands on the page they asked
 * for with the right URL, without the extra request a redirect would cost and
 * without a second Pages 404.
 *
 * The stored value is dropped on the way out either way, so a stale entry can
 * never hijack a later visit, and it is only honoured when it still points
 * inside this deployment.
 */
function restoreDeepLink() {
  const KEY = 'cheatlab.redirect';
  let saved;
  try {
    saved = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    return;
  }
  if (!saved) return;
  const path = new URL(saved, location.origin);
  if (path.origin !== location.origin || !isAppLink(path.pathname)) return;
  history.replaceState({}, '', path.pathname + path.search + path.hash);
}

boot();
