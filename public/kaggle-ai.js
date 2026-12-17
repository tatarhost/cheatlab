const PLAN_PRICE = 100;
const MODEL_ID = 'qwen4-35b-a3b';
const MODEL_NAME = 'Qwen4-35B-A3B';

const fmtDate = (value) => value ? new Date(Number(value)).toLocaleString('ru-RU') : '—';
const money = (value) => Number(value || 0).toLocaleString('ru-RU', { maximumFractionDigits: 3 });

function option(h, value, label) {
  return h('option', { value }, label);
}
function inputField(h, label, input) {
  return h('label', { class: 'kaggle-ai-field' }, h('span', { class: 'kaggle-ai-label', text: label }), input);
}
function downloadText(name, value) {
  const blob = new Blob([value], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function opencodeConfig(baseUrl, key) {
  return {
    $schema: 'https://opencode.ai/config.json',
    model: `cheatlab/${MODEL_ID}`,
    providers: {
      cheatlab: {
        name: 'CHEATLAB Kaggle',
        package: '@opencode/ai/providers/openai-compatible',
        settings: {
          baseURL: baseUrl,
          apiKey: key,
          headerTimeout: 300000,
          chunkTimeout: 900000,
        },
        models: {
          [MODEL_ID]: {
            name: MODEL_NAME,
            limit: { context: 1048576, output: 8192 },
          },
        },
      },
    },
  };
}

async function parseSse(response, onText) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  let reportedTokens = 0;
  let finished = false;

  const consume = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') { if (payload === '[DONE]') finished = true; return; }
    let item;
    try { item = JSON.parse(payload); } catch { return; }
    const choice = item.choices?.[0];
    const delta = choice?.delta?.content ?? choice?.message?.content;
    if (typeof delta === 'string' && delta) {
      output += delta;
      onText(output);
    } else if (Array.isArray(delta)) {
      for (const part of delta) {
        if (typeof part?.text === 'string') output += part.text;
      }
      onText(output);
    }
    const usage = item.usage?.completion_tokens;
    if (Number.isFinite(Number(usage)) && Number(usage) > 0) reportedTokens = Number(usage);
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) consume(line);
  }
  buffer += decoder.decode();
  if (buffer) consume(buffer);
  return { text: output, tokens: reportedTokens || Math.max(1, Math.ceil(output.length / 4)), finished };
}

export async function viewKaggleAi({ $view, h, icon, api, toast, copy, API, account, streamFetch }) {
  if (!account) {
    $view.replaceChildren(
      h('section', { class: 'kaggle-ai-page' },
        h('div', { class: 'kaggle-ai-hero' },
          h('div', { class: 'kaggle-ai-kicker', text: 'CHEATLAB / KAGGLE AI' }),
          h('h1', { text: 'Qwen4-35B-A3B' }),
          h('p', { text: 'Месячный безлимитный доступ к модели через защищённый прокси CHEATLAB.' }),
          h('a', { class: 'btn btn-primary', href: '/auth' }, 'Войти в CHEATLAB'),
        ),
      ),
    );
    return;
  }

  let state = await api('/api/kaggle-ai/me');
  let personalToken = '';
  let purchaseBusy = false;
  let tokenBusy = false;
  let messages = [];

  const page = h('section', { class: 'kaggle-ai-page' });
  const hero = h('header', { class: 'kaggle-ai-hero' },
    h('div', { class: 'kaggle-ai-kicker', text: 'CHEATLAB / PRIVATE MODEL GATEWAY' }),
    h('div', { class: 'kaggle-ai-hero-row' },
      h('div', {},
        h('h1', { text: MODEL_NAME }),
        h('p', { text: 'OpenAI-совместимый доступ к твоему Kaggle AI через серверный прокси. Ключ Kaggle остаётся только на сервере.' }),
      ),
      h('div', { class: 'kaggle-ai-model-mark' }, h('span', { text: 'Q4' }), h('small', { text: 'MOE' })),
    ),
  );

  const accountCard = h('section', { class: 'kaggle-ai-card kaggle-ai-access-card' });
  const statusValue = h('strong', { class: 'kaggle-ai-status-value', text: 'Загрузка…' });
  const expiryValue = h('span', { class: 'kaggle-ai-muted', text: '—' });
  const balanceValue = h('strong', { class: 'kaggle-ai-balance', text: money(state.balance) + ' SPN' });
  const accessLine = h('div', { class: 'kaggle-ai-status-line' }, h('span', { text: 'Статус доступа' }), statusValue);
  const expiryLine = h('div', { class: 'kaggle-ai-status-line' }, h('span', { text: 'Действует до' }), expiryValue);
  const balanceLine = h('div', { class: 'kaggle-ai-status-line' }, h('span', { text: 'Баланс Spinog Bank' }), balanceValue);
  const buyHint = h('p', { class: 'kaggle-ai-muted', text: '100 SPN = 100 000 внутренних единиц. Подписка действует 30 дней и не ограничивает число запросов.' });
  const buyButton = h('button', { class: 'btn btn-primary', type: 'button', onclick: buyAccess }, 'Купить доступ за 100 SPN');
  const accountNote = h('p', { class: 'kaggle-ai-note', text: '' });
  accountCard.append(
    h('div', { class: 'kaggle-ai-card-head' },
      h('div', {}, h('span', { class: 'kaggle-ai-kicker', text: 'SUBSCRIPTION' }), h('h2', { text: 'Доступ к модели' })),
      h('span', { class: 'kaggle-ai-price' }, '100 SPN', h('small', { text: '/ 30 дней' })),
    ),
    h('div', { class: 'kaggle-ai-status-grid' }, accessLine, expiryLine, balanceLine),
    buyHint, buyButton, accountNote,
  );

  const tokenCard = h('section', { class: 'kaggle-ai-card kaggle-ai-token-card', hidden: true });
  const tokenInput = h('input', { class: 'input', type: 'password', readonly: true, autocomplete: 'off', spellcheck: false, placeholder: 'Токен ещё не создан' });
  const tokenNote = h('p', { class: 'kaggle-ai-muted', text: 'Токен показывается только при выпуске. Сохрани его в надёжном месте. Его можно перевыпустить — старый при этом перестанет работать.' });
  const tokenCopy = h('button', { class: 'btn', type: 'button', onclick: () => personalToken && copy(personalToken, 'API-токен скопирован') }, 'Копировать токен');
  const tokenRotate = h('button', { class: 'btn', type: 'button', onclick: rotateToken }, 'Выпустить / сменить токен');
  const jsonCopy = h('button', { class: 'btn btn-primary', type: 'button', onclick: copyOpenCode }, 'Копировать JSON');
  const jsonDownload = h('button', { class: 'btn', type: 'button', onclick: downloadOpenCode }, 'Скачать opencode.json');
  const jsonPreview = h('pre', { class: 'kaggle-ai-json-preview', text: 'Сначала выпусти персональный API-токен.' });
  tokenCard.append(
    h('div', { class: 'kaggle-ai-card-head' }, h('div', {}, h('span', { class: 'kaggle-ai-kicker', text: 'PERSONAL API KEY' }), h('h2', { text: 'Подключение к OpenCode' }))),
    inputField(h, 'Токен CHEATLAB', tokenInput),
    tokenNote,
    h('div', { class: 'kaggle-ai-actions' }, tokenCopy, tokenRotate),
    h('div', { class: 'kaggle-ai-divider' }),
    h('div', {}, h('h3', { text: 'opencode.json' }), h('p', { class: 'kaggle-ai-muted', text: 'Base URL использует API Worker CHEATLAB; Kaggle-токен в этом файле отсутствует.' })),
    jsonPreview,
    h('div', { class: 'kaggle-ai-actions' }, jsonCopy, jsonDownload),
  );

  const chatCard = h('section', { class: 'kaggle-ai-card kaggle-ai-chat-card', hidden: true });
  const chatLog = h('div', { class: 'kaggle-ai-chat-log', role: 'log', 'aria-live': 'polite' });
  const chatForm = h('form', { class: 'kaggle-ai-chat-form', onsubmit: sendMessage });
  const chatInput = h('textarea', { class: 'input', rows: 3, maxlength: 12000, placeholder: 'Напиши вопрос Qwen4…' });
  const chatSend = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Отправить');
  const chatMeta = h('div', { class: 'kaggle-ai-chat-meta', text: 'Скорость генерации появится после ответа модели.' });
  chatCard.append(
    h('div', { class: 'kaggle-ai-card-head' }, h('div', {}, h('span', { class: 'kaggle-ai-kicker', text: 'IN-BROWSER CHAT' }), h('h2', { text: 'Чат с Qwen4' }))),
    chatLog,
    chatMeta,
    chatForm,
  );
  chatForm.append(chatInput, chatSend);

  let adminPanel = null;
  let adminTunnelStatus = null;
  let adminKey = null;
  let adminConfigStatus = null;
  let adminStatus = null;
  let adminStatusBadge = null;
  let adminGpuRows = null;
  let adminStatusRaw = null;
  let adminLogs = null;
  let contextSelect = null;
  let kvSelect = null;
  let mtpSelect = null;
  let memorySelect = null;
  let thinkingToggle = null;
  let refreshAdminStatusFn = null;
  if (state.admin || account.admin) {
    adminPanel = h('section', { class: 'kaggle-ai-card kaggle-ai-admin-card' });
    adminTunnelStatus = h('p', { class: 'kaggle-ai-muted', text: 'Обратный WebSocket-туннель ещё не подключён.' });
    adminKey = h('input', { class: 'input', type: 'password', placeholder: 'Ключ локального FastAPI API', autocomplete: 'new-password' });
    adminConfigStatus = h('p', { class: 'kaggle-ai-muted', text: 'Загрузка конфигурации…' });
    adminStatus = h('div', { class: 'kaggle-ai-admin-status' });
    adminStatusBadge = h('span', { class: 'kaggle-ai-model-status', text: 'Статус неизвестен' });
    adminGpuRows = h('div', { class: 'kaggle-ai-gpu-list' });
    adminStatusRaw = h('pre', { class: 'kaggle-ai-admin-output', text: 'Статус ещё не загружен.' });
    adminStatus.append(adminStatusBadge, adminGpuRows, adminStatusRaw);
    adminLogs = h('pre', { class: 'kaggle-ai-admin-output kaggle-ai-log-output', text: 'Логи ещё не загружены.' });
    contextSelect = h('select', { class: 'input' },
      option(h, '65536', '65 536'), option(h, '262144', '262 144'),
      option(h, '524288', '524 288'), option(h, '1048576', '1 048 576'),
    );
    contextSelect.value = '1048576';
    kvSelect = h('select', { class: 'input' }, option(h, 'q8_0', 'q8_0'), option(h, 'f16', 'f16'));
    mtpSelect = h('select', { class: 'input' }, ...[0, 1, 2, 3, 4].map((v) => option(h, String(v), String(v))));
    memorySelect = h('select', { class: 'input' },
      option(h, 'vram_fast', 'vram_fast'), option(h, 'fit_auto', 'fit_auto'), option(h, 'moe_cache', 'moe_cache'),
    );
    thinkingToggle = h('input', { type: 'checkbox', checked: true });
    const saveConfig = h('button', { class: 'btn btn-primary', type: 'button', onclick: saveAdminConfig }, 'Сохранить');
    const statusButton = h('button', { class: 'btn', type: 'button', onclick: () => refreshAdminStatusFn?.() }, 'Обновить статус');
    const logsButton = h('button', { class: 'btn', type: 'button', onclick: loadLogs }, 'Обновить логи');
    const restartButton = h('button', { class: 'btn btn-primary', type: 'button', onclick: restartModel }, 'Перезапустить');
    const stopButton = h('button', { class: 'btn', type: 'button', onclick: stopModel }, 'Остановить');
    adminPanel.append(
      h('div', { class: 'kaggle-ai-card-head' }, h('div', {}, h('span', { class: 'kaggle-ai-kicker', text: 'ADMIN ONLY' }), h('h2', { text: 'Управление Kaggle' }))),
      h('div', { class: 'kaggle-ai-admin-form' },
        adminTunnelStatus,
        inputField(h, 'API key локального сервера (для /v1 и админ-команд)', adminKey),
        h('p', { class: 'kaggle-ai-muted', text: 'Внешний Tunnel URL больше не нужен. API key шифруется перед сохранением в D1; пустое поле оставляет ключ без изменений.' }),
        saveConfig, adminConfigStatus,
      ),
      h('div', { class: 'kaggle-ai-divider' }),
      h('div', { class: 'kaggle-ai-admin-toolbar' }, h('h3', { text: 'Состояние модели' }), statusButton),
      adminStatus,
      h('div', { class: 'kaggle-ai-divider' }),
      h('div', { class: 'kaggle-ai-control-grid' },
        inputField(h, 'Контекст', contextSelect),
        inputField(h, 'KV-кэш', kvSelect),
        inputField(h, 'MTP', mtpSelect),
        inputField(h, 'Режим памяти', memorySelect),
        h('label', { class: 'kaggle-ai-toggle' }, thinkingToggle, h('span', { text: 'Thinking' })),
      ),
      h('div', { class: 'kaggle-ai-actions' }, restartButton, stopButton),
      h('div', { class: 'kaggle-ai-divider' }),
      h('div', { class: 'kaggle-ai-admin-toolbar' }, h('h3', { text: 'Последние логи llama-server' }), logsButton),
      adminLogs,
    );
  }

  function renderState() {
    const active = Boolean(state.access?.active);
    statusValue.textContent = active ? 'Активен' : 'Не активен';
    statusValue.classList.toggle('is-active', active);
    expiryValue.textContent = active ? fmtDate(state.access.expiresAt) : '—';
    balanceValue.textContent = money(state.balance) + ' SPN';
    buyButton.textContent = active ? 'Доступ уже активен' : 'Купить доступ за 100 SPN';
    buyButton.disabled = active || purchaseBusy || Number(state.balance) < PLAN_PRICE;
    buyHint.textContent = active
      ? 'Подписка без лимита запросов активна. Следующую покупку можно сделать после окончания срока.'
      : Number(state.balance) < PLAN_PRICE
        ? 'Не хватает SPN. Пополни баланс через Spinog Bank.'
        : '100 SPN списываются на сервере в транзакции. Подписка на 30 дней без лимита запросов.';
    accountNote.textContent = active
      ? 'Безлимитный доступ действует до указанной даты. Повторная покупка станет доступна после окончания подписки.'
      : 'Доступ не активен. После покупки будет выдан персональный API-токен.';
    tokenCard.hidden = !active;
    chatCard.hidden = !active;
    if (!active) {
      personalToken = '';
      tokenInput.value = '';
      jsonPreview.textContent = 'Для создания opencode.json сначала приобрети доступ и выпусти персональный токен.';
    } else if (personalToken) {
      jsonPreview.textContent = JSON.stringify(opencodeConfig(API + '/api/kaggle-ai/v1', personalToken), null, 2);
    }
  }

  function setToken(value) {
    personalToken = value || '';
    tokenInput.value = personalToken;
    tokenInput.type = personalToken ? 'password' : 'text';
    tokenCopy.disabled = !personalToken;
    jsonCopy.disabled = !personalToken;
    jsonDownload.disabled = !personalToken;
    jsonPreview.textContent = personalToken
      ? JSON.stringify(opencodeConfig(API + '/api/kaggle-ai/v1', personalToken), null, 2)
      : 'Токен не создан. Нажми «Выпустить / сменить токен».';
  }

  function copyOpenCode() {
    if (!personalToken) { toast('Сначала выпусти API-токен', true); return; }
    copy(JSON.stringify(opencodeConfig(API + '/api/kaggle-ai/v1', personalToken), null, 2), 'opencode.json скопирован');
  }
  function downloadOpenCode() {
    if (!personalToken) { toast('Сначала выпусти API-токен', true); return; }
    downloadText('opencode.json', JSON.stringify(opencodeConfig(API + '/api/kaggle-ai/v1', personalToken), null, 2));
    toast('opencode.json подготовлен');
  }

  async function buyAccess() {
    if (purchaseBusy) return;
    purchaseBusy = true;
    buyButton.disabled = true;
    buyButton.textContent = 'Обработка покупки…';
    try {
      const requestId = crypto.randomUUID().replace(/-/g, '');
      const result = await api('/api/kaggle-ai/buy', { method: 'POST', body: { requestId } });
      state = await api('/api/kaggle-ai/me');
      if (result.token) setToken(result.token);
      else if (state.access?.active) setToken('');
      toast(result.message || 'Доступ обновлён');
      renderState();
    } catch (error) {
      toast(error.message || 'Покупка не прошла', true);
      state = await api('/api/kaggle-ai/me').catch(() => state);
    } finally {
      purchaseBusy = false;
      renderState();
    }
  }

  async function rotateToken() {
    if (tokenBusy) return;
    tokenBusy = true;
    tokenRotate.disabled = true;
    try {
      const result = await api('/api/kaggle-ai/token', { method: 'POST', body: {} });
      setToken(result.token);
      toast('Персональный токен выпущен. Предыдущий отозван.');
    } catch (error) { toast(error.message || 'Не удалось выпустить токен', true); }
    finally { tokenBusy = false; tokenRotate.disabled = false; }
  }

  function addMessage(role, text) {
    const item = h('article', { class: 'kaggle-ai-message ' + (role === 'user' ? 'is-user' : 'is-assistant') });
    item.append(h('span', { class: 'kaggle-ai-message-role', text: role === 'user' ? 'ТЫ' : 'QWEN4' }));
    const body = h('p', { class: 'kaggle-ai-message-body', text: text || '' });
    item.append(body);
    chatLog.append(item);
    chatLog.scrollTop = chatLog.scrollHeight;
    return body;
  }

  async function sendMessage(event) {
    event.preventDefault();
    const text = chatInput.value.trim();
    if (!text || chatSend.disabled) return;
    chatInput.value = '';
    messages.push({ role: 'user', content: text });
    addMessage('user', text);
    const assistantBody = addMessage('assistant', '');
    chatSend.disabled = true;
    chatMeta.textContent = 'Модель генерирует ответ…';
    const started = performance.now();
    try {
      const response = await streamFetch('/api/kaggle-ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
        body: JSON.stringify({
          model: MODEL_ID,
          messages: messages.slice(-16),
          stream: true,
          stream_options: { include_usage: true },
          temperature: 0.6,
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || payload.error || 'Kaggle AI HTTP ' + response.status);
      }
      if (!response.body) throw new Error('Пустой поток от модели.');
      const result = await parseSse(response, (value) => {
        assistantBody.textContent = value;
        chatLog.scrollTop = chatLog.scrollHeight;
      });
      const elapsed = Math.max(0.001, (performance.now() - started) / 1000);
      messages.push({ role: 'assistant', content: result.text });
      chatMeta.textContent = `${result.tokens} токенов · ${(result.tokens / elapsed).toFixed(1)} tok/s${result.finished ? ' · поток завершён' : ''}`;
      if (!result.text) assistantBody.textContent = 'Модель вернула пустой ответ.';
    } catch (error) {
      assistantBody.textContent = 'Ошибка: ' + (error.message || 'Не удалось получить ответ.');
      chatMeta.textContent = 'Запрос не выполнен.';
      messages.pop();
    } finally {
      chatSend.disabled = false;
      chatInput.focus();
    }
  }

  async function saveAdminConfig() {
    if (!adminKey) return;
    try {
      const result = await api('/api/kaggle-ai/admin/config', {
        method: 'POST',
        body: { api_key: adminKey.value.trim() },
      });
      adminKey.value = '';
      adminConfigStatus.textContent = 'Настройки сохранены. API key хранится в D1 в зашифрованном виде.';
      toast('Kaggle подключение сохранено');
      adminTunnelStatus.textContent = result.tunnelOnline
        ? 'Kaggle GPU node подключён через Durable Object WebSocket.'
        : 'Ключ сохранён. Kaggle GPU node пока offline — запусти Python tunnel client в Kaggle.';
      await refreshAdminStatus();
    } catch (error) {
      adminConfigStatus.textContent = error.message || 'Не удалось сохранить настройки.';
      toast(adminConfigStatus.textContent, true);
    }
  }

  async function readAdminConfig() {
    try {
      const result = await api('/api/kaggle-ai/admin/config');
      adminTunnelStatus.textContent = result.tunnelOnline
        ? 'Kaggle GPU node подключён через Durable Object WebSocket.'
        : 'Kaggle GPU node offline. Запусти kaggle_tunnel_client.py в своей Kaggle-сессии.';
      adminConfigStatus.textContent = result.apiKeySet
        ? 'Локальный API key сохранён · ' + (result.encryptionReady ? 'шифрование включено' : 'ключ шифрования отсутствует')
        : 'API key локального сервера ещё не сохранён.';
      if (!result.encryptionReady) adminConfigStatus.textContent += ' Выполни один раз: wrangler secret put KAGGLE_CONFIG_ENCRYPTION_KEY';
    } catch (error) {
      adminConfigStatus.textContent = error.message || 'Не удалось загрузить конфигурацию.';
    }
  }

  function gpuGb(value, key = '') {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    const k = key.toLowerCase();
    if (k.includes('byte')) return n / (1024 ** 3);
    if (k.includes('_mb') || k.endsWith('mb')) return n / 1024;
    if (k.includes('_gb') || k.endsWith('gb')) return n;
    if (n > 100000) return n / (1024 ** 3);
    if (n > 1024) return n / 1024;
    return n;
  }

  function firstMetric(object, keys) {
    for (const key of keys) {
      const value = object?.[key];
      if (value !== undefined && value !== null && Number.isFinite(Number(value))) return { value, key };
    }
    return null;
  }

  function renderGpuMeters(result) {
    adminGpuRows.replaceChildren();
    const candidates = [result.gpus, result.gpu, result.devices, result.gpu_stats, result.vram];
    const gpus = candidates.find(Array.isArray) || [];
    if (!gpus.length) {
      adminGpuRows.append(h('p', { class: 'kaggle-ai-muted', text: 'VRAM-метрики не переданы в /api/status.' }));
      return;
    }
    for (const gpu of gpus) {
      const memory = gpu.memory || gpu.vram || gpu.cuda_memory || {};
      const used = firstMetric(gpu, ['vram_used_gb','memory_used_gb','used_vram_gb','memory_used_bytes','vram_used_bytes','memory_used_mb','used_memory'])
        || firstMetric(memory, ['used_gb','used_bytes','used_mb','used']);
      const total = firstMetric(gpu, ['vram_total_gb','memory_total_gb','total_vram_gb','memory_total_bytes','vram_total_bytes','memory_total_mb','total_memory'])
        || firstMetric(memory, ['total_gb','total_bytes','total_mb','total']);
      const usedGb = used ? gpuGb(used.value, used.key) : null;
      const totalGb = total ? gpuGb(total.value, total.key) : null;
      const percent = totalGb > 0 && usedGb !== null ? Math.min(100, Math.max(0, usedGb / totalGb * 100)) : null;
      const name = String(gpu.name || gpu.gpu_name || gpu.device_name || gpu.id || 'GPU');
      const row = h('div', { class: 'kaggle-ai-gpu-row' });
      row.append(
        h('div', { class: 'kaggle-ai-gpu-head' },
          h('strong', { text: name }),
          h('span', { text: percent === null ? 'VRAM не указана' : `${usedGb.toFixed(1)} / ${totalGb.toFixed(1)} GB · ${percent.toFixed(0)}%` }),
        ),
      );
      const track = h('div', { class: 'kaggle-ai-vram-track' });
      if (percent !== null) track.append(h('div', { class: 'kaggle-ai-vram-fill', style: `width:${percent}%` }));
      row.append(track);
      adminGpuRows.append(row);
    }
  }

  async function refreshAdminStatus() {
    try {
      const result = await api('/api/kaggle-ai/admin/status');
      const rawStatus = String(result.status || result.state || result.model_status || result.server_state || '').toLowerCase();
      let stateLabel = 'Неизвестно';
      let stateKind = 'unknown';
      if (result.ready === true || result.loaded === true || /ready|running|loaded|online|healthy|^ok$/.test(rawStatus)) {
        stateLabel = 'Готова'; stateKind = 'ready';
      } else if (result.loading === true || /load|starting|initializ|boot|warming/.test(rawStatus)) {
        stateLabel = 'Загружается'; stateKind = 'loading';
      } else if (result.running === false || result.ready === false || /stop|idle|offline|closed|shutdown/.test(rawStatus)) {
        stateLabel = 'Остановлена'; stateKind = 'stopped';
      }
      adminStatusBadge.textContent = stateLabel;
      adminStatusBadge.dataset.state = stateKind;
      renderGpuMeters(result);
      adminStatusRaw.textContent = JSON.stringify(result, null, 2);
    } catch (error) {
      adminStatusBadge.textContent = 'Ошибка статуса';
      adminStatusBadge.dataset.state = 'error';
      adminGpuRows.replaceChildren();
      adminStatusRaw.textContent = error.message || 'Не удалось получить статус модели.';
    }
  }

  async function loadLogs() {
    try {
      const response = await streamFetch('/api/kaggle-ai/admin/logs', { method: 'GET', headers: { Accept: 'text/plain, application/json' } });
      const text = await response.text();
      if (!response.ok) throw new Error(text.slice(0, 500) || 'HTTP ' + response.status);
      adminLogs.textContent = text || 'Логи пусты.';
      adminLogs.scrollTop = adminLogs.scrollHeight;
    } catch (error) {
      adminLogs.textContent = error.message || 'Не удалось загрузить логи.';
    }
  }

  function controlPayload() {
    return {
      context: Number(contextSelect.value),
      kv_cache: kvSelect.value,
      mtp: Number(mtpSelect.value),
      memory_mode: memorySelect.value,
      thinking: Boolean(thinkingToggle.checked),
    };
  }

  async function restartModel() {
    try {
      const result = await api('/api/kaggle-ai/admin/control/restart', { method: 'POST', body: controlPayload() });
      adminStatus.textContent = JSON.stringify(result, null, 2);
      toast('Команда перезапуска отправлена');
      await refreshAdminStatus();
      await loadLogs();
    } catch (error) { toast(error.message || 'Не удалось перезапустить модель', true); }
  }
  async function stopModel() {
    try {
      const result = await api('/api/kaggle-ai/admin/control/stop', { method: 'POST', body: {} });
      adminStatus.textContent = JSON.stringify(result, null, 2);
      toast('Команда остановки отправлена');
      await refreshAdminStatus();
      await loadLogs();
    } catch (error) { toast(error.message || 'Не удалось остановить модель', true); }
  }

  page.append(hero, accountCard, tokenCard, chatCard);
  if (adminPanel) page.append(adminPanel);
  $view.replaceChildren(page);
  renderState();
  setToken('');
  if (adminPanel) {
    await readAdminConfig();
    refreshAdminStatusFn = refreshAdminStatus;
    await refreshAdminStatus();
    await loadLogs();
  }
}
