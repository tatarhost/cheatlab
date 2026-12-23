(() => {
  const $ = id => document.getElementById(id);
  const API = document.querySelector('meta[name="cheatlab-api"]')?.content?.replace(/\/+$/, '') || '';
  const session = (() => { try { return JSON.parse(localStorage.getItem('cheatlab.session') || 'null'); } catch { return null; } })();
  function clientId() {
    let id = localStorage.getItem('cheatlab.client');
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      localStorage.setItem('cheatlab.client', id);
    }
    return id;
  }
  const headers = () => ({
    'content-type': 'application/json',
    'x-cheatlab-client': clientId(),
    ...(session?.token ? { 'x-cheatlab-session': session.token } : {})
  });
  const messages = [];
  function bubble(role, text, model = '') {
    const item = document.createElement('article');
    item.className = 'ail-bubble ' + role;
    const label = document.createElement('small');
    label.textContent = role === 'user' ? 'Вы' : 'AIL AI' + (model ? ' · ' + model : '');
    const body = document.createElement('div');
    body.className = 'ail-bubble-text';
    body.textContent = text;
    item.append(label, body);
    $('ailMessages').append(item);
    $('ailMessages').scrollTop = $('ailMessages').scrollHeight;
    return body;
  }
  async function send(event) {
    event.preventDefault();
    const prompt = $('ailPrompt').value.trim();
    if (!prompt) return;
    if (!session?.token) {
      $('ailChatStatus').textContent = 'Для чата войди в CHEATLAB.';
      location.href = './auth';
      return;
    }
    const model = $('ailModel').value;
    bubble('user', prompt);
    $('ailPrompt').value = '';
    $('ailSend').disabled = true;
    $('ailChatStatus').textContent = 'Модель генерирует ответ…';
    const pending = bubble('assistant', 'Думаю…');
    try {
      const response = await fetch(API + '/api/ail/chat', {
        method: 'POST', headers: headers(), cache: 'no-store',
        body: JSON.stringify({ message: prompt, history: messages.slice(-8), model })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
      pending.textContent = data.answer || 'Модель вернула пустой ответ.';
      messages.push({ role: 'user', content: prompt }, { role: 'assistant', content: pending.textContent });
      while (messages.length > 10) messages.shift();
      $('ailChatStatus').textContent = 'Ответ получен · ' + (data.model || model) + ' · ' + (data.provider || 'Workers AI');
    } catch (error) {
      pending.textContent = 'Ошибка: ' + error.message;
      $('ailChatStatus').textContent = 'Запрос не выполнен.';
    } finally {
      $('ailSend').disabled = false;
      $('ailPrompt').focus();
    }
  }
  $('ailChatForm')?.addEventListener('submit', send);
  $('ailPrompt')?.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('ailChatForm').requestSubmit();
    }
  });
  $('ailModel')?.addEventListener('change', () => {
    $('ailChatStatus').textContent = 'Выбрана модель: ' + $('ailModel').selectedOptions[0].textContent;
  });
  $('ailChatStatus').textContent = session?.token ? 'Готов к работе · авторизация CHEATLAB' : 'Войди в CHEATLAB, чтобы отправлять сообщения.';
})();
