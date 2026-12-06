/* PocketTube Web 2.5.0 — desktop browser → local M5StickS3 relay. */
(() => {
  const $ = (id) => document.getElementById(id);
  const addressInput = $('pt-device-address');
  const youtubeInput = $('pt-youtube-link');
  if (!addressInput || !youtubeInput) return;

  const deviceState = $('pt-device-state');
  const deviceMessage = $('pt-device-message');
  const playerState = $('pt-player-state');
  const relayState = $('pt-relay-state');
  const relayMessage = $('pt-relay-message');
  const compatibility = $('pt-compatibility');
  const player = $('pt-player');
  const placeholder = $('pt-player-placeholder');
  const captureVideo = $('pt-capture-source');
  const canvas = $('pt-capture-canvas');
  const ctx = canvas.getContext('2d', { alpha: false });

  const ADDRESS_KEY = 'pockettube.deviceAddress';
  let deviceReady = false;
  let deviceBase = '';
  let captureStream = null;
  let sending = false;
  let streaming = false;
  let frameTimer = 0;
  let frameCount = 0;
  let sentInWindow = 0;
  let fpsWindowStart = 0;
  let consecutiveErrors = 0;

  try {
    const saved = localStorage.getItem(ADDRESS_KEY);
    if (saved) addressInput.value = saved;
  } catch {}

  function getDeviceBase() {
    const raw = addressInput.value.trim();
    if (!raw) throw new Error('Введи локальный IP стика из Wi‑Fi панели.');
    const url = new URL(raw.includes('://') ? raw : 'http://' + raw);
    if (url.protocol !== 'http:' || url.username || url.password) {
      throw new Error('Введи адрес локального устройства, например http://192.168.1.120');
    }
    return url.origin;
  }

  function localFetch(path, options = {}) {
    // Chrome Local Network Access: grants the HTTPS site permission to reach
    // the HTTP device on a private LAN after the user approves the prompt.
    return fetch(deviceBase + path, Object.assign({
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      targetAddressSpace: 'local'
    }, options));
  }

  function videoIdFromLink(raw) {
    const value = raw.trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
    let url;
    try {
      url = new URL(value.startsWith('http') ? value : 'https://' + value);
    } catch {
      throw new Error('Проверь ссылку YouTube.');
    }

    const host = (url.hostname || '').toLowerCase();
    let id = null;
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      id = url.pathname.split('/').filter(Boolean)[0];
    } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      id = url.searchParams.get('v');
      if (!id) {
        const parts = url.pathname.split('/').filter(Boolean);
        const marker = parts.findIndex((part) => ['embed', 'shorts', 'live'].includes(part));
        if (marker >= 0) id = parts[marker + 1];
      }
    }

    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
      throw new Error('Не удалось найти ID ролика в ссылке.');
    }
    return id;
  }

  async function connectDevice() {
    deviceReady = false;
    deviceState.textContent = 'ПОДКЛЮЧЕНИЕ…';
    deviceState.classList.remove('good');
    deviceMessage.textContent = 'Запрашиваем локальный доступ и проверяем стик…';

    try {
      deviceBase = getDeviceBase();
      const response = await localFetch('/api/video/status');
      if (!response.ok) throw new Error('Стик ответил HTTP ' + response.status);
      const data = await response.json();

      deviceReady = true;
      deviceState.textContent = 'ПОДКЛЮЧЕНО';
      deviceState.classList.add('good');
      deviceMessage.textContent = 'M5StickS3 найден · IP ' + (data.ip || new URL(deviceBase).hostname) +
        ' · Mac OS 2.5.0';
      relayState.textContent = data.receiving ? 'RECEIVING' : 'READY';
      try { localStorage.setItem(ADDRESS_KEY, deviceBase); } catch {}
      return true;
    } catch (error) {
      deviceReady = false;
      deviceState.textContent = 'НЕТ СВЯЗИ';
      deviceState.classList.remove('good');
      const detail = error && error.message ? error.message : 'ошибка сети';
      deviceMessage.textContent = detail + '. Проверь, что ПК и стик подключены к одному роутеру. В Chrome/Edge нажми «Разрешить доступ к локальной сети», если появится запрос.';
      return false;
    }
  }

  function loadYoutube() {
    try {
      const id = videoIdFromLink(youtubeInput.value);
      player.src = 'https://www.youtube-nocookie.com/embed/' + id +
        '?playsinline=1&controls=1&rel=0&autoplay=0';
      player.hidden = false;
      placeholder.hidden = true;
      playerState.textContent = 'РОЛИК ЗАГРУЖЕН';
      relayMessage.textContent = 'Нажми Play в плеере. После начала видео запускай трансляцию.';
    } catch (error) {
      playerState.textContent = 'ОШИБКА ССЫЛКИ';
      relayMessage.textContent = error.message || 'Не удалось загрузить YouTube.';
    }
  }

  async function postForm(path, values = {}) {
    const body = new URLSearchParams(values);
    const response = await localFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Стик ответил HTTP ' + response.status);
    return data;
  }

  function blobFromCanvas(quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  }

  async function captureJpeg() {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 240, 135);
    ctx.drawImage(captureVideo, 0, 0, 240, 135);

    let blob = await blobFromCanvas(0.38);
    if (blob && blob.size <= 48 * 1024) return blob;
    blob = await blobFromCanvas(0.28);
    if (blob && blob.size <= 48 * 1024) return blob;
    blob = await blobFromCanvas(0.20);
    if (blob && blob.size <= 48 * 1024) return blob;
    throw new Error('Кадр превышает лимит 48 КБ даже при низком качестве.');
  }

  async function startCapture() {
    if (!deviceReady) {
      relayMessage.textContent = 'Сначала подключи стик к домашнему роутеру и нажми «Подключить».';
      return;
    }
    if (!player.src) {
      relayMessage.textContent = 'Сначала вставь ссылку YouTube и нажми «Открыть видео».';
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      relayMessage.textContent = 'Этот браузер не поддерживает захват вкладки. Используй Chrome или Edge на ПК, затем выбери вкладку PocketTube.';
      return;
    }

    let stream;
    try {
      // getDisplayMedia must be called directly from the user click.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 6, max: 8 } },
        audio: false,
        preferCurrentTab: true
      });
    } catch (error) {
      relayMessage.textContent = 'Захват не начался: ' + (error.message || error) +
        '. Выбери вкладку PocketTube в окне браузера.';
      return;
    }

    captureStream = stream;
    captureVideo.srcObject = stream;
    try {
      await captureVideo.play();
      await postForm('/api/video/start', { title: 'YouTube' });
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      captureStream = null;
      captureVideo.srcObject = null;
      relayMessage.textContent = 'Не удалось начать трансляцию: ' + (error.message || error);
      return;
    }

    streaming = true;
    sending = false;
    frameCount = 0;
    sentInWindow = 0;
    fpsWindowStart = Date.now();
    consecutiveErrors = 0;
    $('pt-frames').textContent = '0';
    $('pt-fps').textContent = '0';
    relayState.textContent = 'LIVE';
    relayState.classList.add('good');
    playerState.textContent = 'ТРАНСЛЯЦИЯ';
    $('pt-start').disabled = true;
    $('pt-stop').disabled = false;
    $('pt-stop-floating').hidden = false;
    document.body.classList.add('broadcasting');
    relayMessage.textContent = 'Передача активна. Не закрывай эту вкладку.';
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) videoTrack.addEventListener('ended', stopCapture, { once: true });
    pumpFrames();
  }

  async function sendFrame() {
    const blob = await captureJpeg();
    const response = await localFetch('/api/video/frame', {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob
    });
    if (!response.ok) throw new Error('Стик ответил HTTP ' + response.status);
  }

  async function pumpFrames() {
    if (!streaming) return;
    if (sending) {
      frameTimer = window.setTimeout(pumpFrames, 160);
      return;
    }
    if (captureVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !captureVideo.videoWidth || !captureVideo.videoHeight) {
      frameTimer = window.setTimeout(pumpFrames, 160);
      return;
    }

    sending = true;
    try {
      await sendFrame();
      frameCount += 1;
      sentInWindow += 1;
      consecutiveErrors = 0;
      $('pt-frames').textContent = String(frameCount);
      const now = Date.now();
      if (now - fpsWindowStart >= 1000) {
        $('pt-fps').textContent = String(sentInWindow);
        sentInWindow = 0;
        fpsWindowStart = now;
      }
    } catch (error) {
      consecutiveErrors += 1;
      relayMessage.textContent = 'Передача прервалась: ' + (error.message || error) +
        '. Проверь Wi-Fi и доступ к локальной сети.';
      if (consecutiveErrors >= 4) {
        sending = false;
        await stopCapture();
        return;
      }
    } finally {
      sending = false;
      if (streaming) frameTimer = window.setTimeout(pumpFrames, 160);
    }
  }

  async function stopCapture() {
    const wasStreaming = streaming;
    streaming = false;
    window.clearTimeout(frameTimer);
    if (captureStream) {
      captureStream.getTracks().forEach((track) => track.stop());
      captureStream = null;
    }
    captureVideo.srcObject = null;
    document.body.classList.remove('broadcasting');
    $('pt-stop-floating').hidden = true;
    $('pt-start').disabled = false;
    $('pt-stop').disabled = true;
    relayState.textContent = 'STOPPED';
    relayState.classList.remove('good');
    playerState.textContent = player.src ? 'РОЛИК ЗАГРУЖЕН' : 'ОЖИДАНИЕ';

    if (wasStreaming && deviceReady) {
      try {
        await postForm('/api/video/stop');
        relayMessage.textContent = 'Трансляция остановлена. Кадры не записывались во Flash.';
      } catch (error) {
        relayMessage.textContent = 'Передача остановлена локально. Стик не подтвердил остановку: ' + (error.message || error);
      }
    } else {
      relayMessage.textContent = 'Трансляция остановлена.';
    }
  }

  $('pt-connect').addEventListener('click', connectDevice);
  $('pt-load').addEventListener('click', loadYoutube);
  $('pt-start').addEventListener('click', startCapture);
  $('pt-stop').addEventListener('click', stopCapture);
  $('pt-stop-floating').addEventListener('click', stopCapture);
  youtubeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') loadYoutube();
  });

  if (!window.isSecureContext) {
    compatibility.textContent = 'Открой сайт по HTTPS. Захват экрана и разрешение локальной сети требуют защищённого соединения.';
  } else if (/Android|iPhone|iPad/i.test(navigator.userAgent)) {
    compatibility.textContent = 'Мобильные браузеры не поддерживают нужный захват вкладки. Эта веб-версия предназначена для ПК; на телефоне доступна настройка стика.';
  } else if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    compatibility.textContent = 'В этом браузере нет захвата вкладки. Используй актуальный Chrome или Edge на ПК.';
  } else {
    let supportsLocalAddressSpace = false;
    try {
      supportsLocalAddressSpace =
        new Request(location.href, { targetAddressSpace: 'local' }).targetAddressSpace === 'local';
    } catch {}
    if (supportsLocalAddressSpace) {
      compatibility.classList.add('good');
      compatibility.textContent = 'Браузер поддерживает захват и локальный доступ. При первом подключении разреши сайту обращаться к устройствам домашней сети, затем выбери вкладку PocketTube.';
    } else {
      compatibility.textContent = 'Захват вкладки работает, но браузер может блокировать HTTPS → HTTP на локальном IP. Разреши доступ к локальной сети, если появится запрос. Если соединение не проходит, попробуй актуальный Chrome или Edge.';
    }
  }

  window.addEventListener('pagehide', () => {
    if (streaming) void stopCapture();
  }, { once: true });
})();
