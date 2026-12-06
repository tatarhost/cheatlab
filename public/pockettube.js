(() => {
  const $ = (id) => document.getElementById(id);
  const addressInput = $('pt-device-address');
  const youtubeInput = $('pt-youtube-link');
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
  if (!addressInput || !canvas) return;

  const ctx = canvas.getContext('2d', { alpha: false });
  let deviceReady = false;
  let deviceBase = '';
  let captureStream = null;
  let sending = false;
  let streaming = false;
  let frameTimer = 0;
  let frameCount = 0;

  function setStatus(node, text) {
    node.textContent = text;
  }

  function getDeviceBase() {
    const raw = addressInput.value.trim();
    if (!raw) throw new Error('Введи адрес стика.');
    const url = new URL(raw.includes('://') ? raw : 'http://' + raw);
    if (url.protocol !== 'http:' || url.username || url.password) {
      throw new Error('Укажи локальный HTTP-адрес стика, например http://192.168.4.1');
    }
    return url.origin;
  }

  function getYoutubeId(raw) {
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
    } else if (host.includes('youtube.com')) {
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
    deviceMessage.textContent = 'Проверяем локальную сеть и доступ к стику…';
    try {
      deviceBase = getDeviceBase();
      const response = await fetch(deviceBase + '/api/video/status', {
        cache: 'no-store',
        mode: 'cors'
      });
      if (!response.ok) throw new Error('Стик ответил HTTP ' + response.status);
      const data = await response.json();
      deviceReady = true;
      deviceState.textContent = 'ПОДКЛЮЧЕНО';
      deviceMessage.textContent = 'M5StickS3 отвечает. IP: ' +
        (data.ip || new URL(deviceBase).hostname) + ' · CHEATLAB Mac OS 2.4.0';
      relayState.textContent = data.receiving ? 'RECEIVING' : 'READY';
      return true;
    } catch (error) {
      deviceReady = false;
      deviceState.textContent = 'НЕТ СВЯЗИ';
      deviceMessage.textContent = (error && error.message ? error.message : 'Ошибка соединения') +
        ' · Разреши сайту доступ к локальной сети и проверь Wi‑Fi стика.';
      return false;
    }
  }

  function loadYoutube() {
    try {
      const id = getYoutubeId(youtubeInput.value);
      player.src = 'https://www.youtube-nocookie.com/embed/' + id +
        '?playsinline=1&controls=1&rel=0&autoplay=0';
      player.hidden = false;
      placeholder.hidden = true;
      playerState.textContent = 'РОЛИК ЗАГРУЖЕН';
      relayMessage.textContent = 'Запусти воспроизведение в плеере. Затем нажми «Начать трансляцию».';
    } catch (error) {
      playerState.textContent = 'ОШИБКА ССЫЛКИ';
      relayMessage.textContent = error.message || 'Не удалось загрузить YouTube.';
    }
  }

  function postForm(path, values = {}) {
    return fetch(deviceBase + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams(values),
      cache: 'no-store',
      mode: 'cors'
    }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Стик ответил HTTP ' + response.status);
      return data;
    });
  }

  async function startCapture() {
    if (!deviceReady) {
      relayMessage.textContent = 'Сначала нажми «Подключить».';
      return;
    }
    if (!player.src) {
      relayMessage.textContent = 'Сначала загрузи ссылку YouTube и запусти видео.';
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      relayMessage.textContent = 'Этот браузер не поддерживает захват вкладки. На Android Chrome и Firefox мобильный getDisplayMedia сейчас недоступен. Без APK веб-страница не может получать кадры из YouTube iframe.';
      return;
    }

    let stream;
    try {
      // This call must be made directly from the click handler.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 8, max: 10 } },
        audio: false,
        preferCurrentTab: true
      });
    } catch (error) {
      relayMessage.textContent = 'Захват не начался: ' + (error.message || error) +
        '. Выбери текущую вкладку CHEATLAB в окне браузера.';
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
      relayMessage.textContent = 'Не удалось начать передачу: ' + (error.message || error);
      return;
    }

    streaming = true;
    sending = false;
    frameCount = 0;
    $('pt-frames').textContent = '0';
    $('pt-fps').textContent = '0';
    relayState.textContent = 'LIVE';
    playerState.textContent = 'ТРАНСЛЯЦИЯ';
    $('pt-start').disabled = true;
    $('pt-stop').disabled = false;
    $('pt-stop-floating').hidden = false;
    document.body.classList.add('pt-broadcasting');
    relayMessage.textContent = 'Передача активна. Держи эту вкладку открытой.';
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) videoTrack.addEventListener('ended', stopCapture, { once: true });
    pumpFrames();
  }

  function pumpFrames() {
    if (!streaming || sending) {
      if (streaming) frameTimer = window.setTimeout(pumpFrames, 160);
      return;
    }
    if (captureVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !captureVideo.videoWidth || !captureVideo.videoHeight) {
      frameTimer = window.setTimeout(pumpFrames, 160);
      return;
    }

    sending = true;
    try {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 240, 135);
      ctx.drawImage(captureVideo, 0, 0, 240, 135);
      canvas.toBlob(async (blob) => {
        try {
          if (!streaming || !blob) return;
          if (blob.size > 48 * 1024) {
            relayMessage.textContent = 'Кадр больше лимита 48 КБ. Уменьши качество трансляции или закрой другие элементы экрана.';
            return;
          }
          const response = await fetch(deviceBase + '/api/video/frame', {
            method: 'POST',
            headers: { 'Content-Type': 'image/jpeg' },
            body: blob,
            cache: 'no-store',
            mode: 'cors'
          });
          if (!response.ok) throw new Error('Стик ответил HTTP ' + response.status);
          frameCount += 1;
          $('pt-frames').textContent = String(frameCount);
          $('pt-fps').textContent = '6';
        } catch (error) {
          if (streaming) {
            relayMessage.textContent = 'Передача приостановлена: ' + (error.message || error) +
              '. Проверь локальную сеть и разрешение браузера.';
          }
        } finally {
          sending = false;
          if (streaming) frameTimer = window.setTimeout(pumpFrames, 160);
        }
      }, 'image/jpeg', 0.38);
    } catch (error) {
      sending = false;
      relayMessage.textContent = 'Ошибка подготовки кадра: ' + (error.message || error);
      if (streaming) frameTimer = window.setTimeout(pumpFrames, 500);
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
    document.body.classList.remove('pt-broadcasting');
    $('pt-stop-floating').hidden = true;
    $('pt-start').disabled = false;
    $('pt-stop').disabled = true;
    relayState.textContent = 'STOPPED';
    playerState.textContent = player.src ? 'РОЛИК ЗАГРУЖЕН' : 'ОЖИДАНИЕ';
    if (wasStreaming && deviceReady) {
      try {
        await postForm('/api/video/stop');
        relayMessage.textContent = 'Трансляция остановлена. Кадры не сохранялись во Flash.';
      } catch (error) {
        relayMessage.textContent = 'Локальная трансляция остановлена. Стик не подтвердил остановку: ' + (error.message || error);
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
    compatibility.textContent = 'Открой сайт по HTTPS. Доступ к локальной сети и захват вкладки требуют защищённого контекста.';
  } else if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    compatibility.textContent = 'Захват вкладки не поддерживается этим браузером. На Android Chrome и Firefox мобильный getDisplayMedia недоступен. Без APK браузер не может извлекать кадры из YouTube iframe.';
  } else {
    compatibility.classList.add('pt-ok');
    compatibility.textContent = 'Браузер поддерживает захват. Для передачи выбери вкладку CHEATLAB в диалоге браузера. Разрешение спрашивается каждый раз.';
  }

  if (/Android/i.test(navigator.userAgent) &&
      (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function')) {
    compatibility.textContent += ' На этом Android-устройстве веб-версия сможет открыть интерфейс и плеер, но не сможет передавать YouTube-видео на стик.';
  }

  window.addEventListener('pagehide', () => {
    if (streaming) void stopCapture();
  }, { once: true });
})();
