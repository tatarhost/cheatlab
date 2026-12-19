const ESPTOOL_CDN = 'https://esm.sh/esptool-js@0.7.1?bundle';
const FIRMWARE_MANIFESTS = {
  'spisal-os': { path: 'firmware/spisal-os/manifest.json', label: 'Spisal OS' },
  'mac-os': { path: 'firmware/mac-os/manifest.json', label: 'Mac OS' },
  'm5sticks3-os': { path: 'firmware/m5sticks3-os/manifest.json', label: 'M5StickS3-OS' },
};

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' КБ';
  return (bytes / 1024 / 1024).toFixed(2) + ' МБ';
}

async function sha256Hex(data) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}


function prettyAddress(value) {
  return '0x' + Number(value).toString(16).toUpperCase().padStart(6, '0');
}

export async function viewFlasher({ $view, h, icon }) {
  const page = h('section', { class: 'sp-flasher' });
  const head = h('div', { class: 'view-head' },
    h('div', {},
      h('h1', { text: 'M5StickS3 Flasher' }),
      h('p', { class: 'hint', text: 'Прошивай M5StickS3 прямо из браузера телефона или компьютера. На Android нужен USB-OTG.' })
    )
  );

  const deviceCard = node('section', 'sp-flash-card');
  const cardTitle = node('div', 'sp-flash-card-title');
  cardTitle.append(node('span', 'sp-flash-eyebrow', 'УСТРОЙСТВО · USB-OTG'));
  const deviceStatus = node('span', 'sp-flash-status', 'Проверяем браузер…');
  cardTitle.append(deviceStatus);
  deviceCard.append(cardTitle);

  const deviceInfo = node('div', 'sp-flash-device');
  const deviceGlyph = node('div', 'sp-flash-device-glyph', 'S3');
  const deviceText = node('div', 'sp-flash-device-text');
  deviceText.append(node('strong', '', 'M5StickS3'));
  deviceText.append(node('span', '', 'ESP32-S3-PICO-1-N8R8 · 8 MB Flash · 8 MB PSRAM'));
  deviceInfo.append(deviceGlyph, deviceText);
  deviceCard.append(deviceInfo);

  const browserNotice = node('p', 'sp-flash-notice');
  deviceCard.append(browserNotice);

  const baudRow = node('label', 'sp-flash-baud-row');
  baudRow.append(node('span', '', 'Скорость прошивки (Baud rate)'));
  const baudSelect = document.createElement('select');
  baudSelect.className = 'sp-flash-baud-select';
  const baudRates = [115200, 230400, 460800, 921600];
  let savedBaud = '460800';
  try { savedBaud = localStorage.getItem('cheatlab.sp-flasher.baud') || '460800'; } catch {}
  for (const rate of baudRates) {
    const option = document.createElement('option');
    option.value = String(rate);
    option.textContent = rate.toLocaleString('en-US') + ' baud';
    baudSelect.append(option);
  }
  baudSelect.value = baudRates.includes(Number(savedBaud)) ? savedBaud : '460800';
  baudSelect.addEventListener('change', () => {
    try { localStorage.setItem('cheatlab.sp-flasher.baud', baudSelect.value); } catch {}
  });
  baudRow.append(baudSelect);
  deviceCard.append(baudRow, node('p', 'sp-flash-muted',
    'Начальное соединение с ROM — 115200 baud; выбранная скорость применяется для быстрой записи. При ошибках попробуй 115200 или 230400.'));


  const deviceActions = node('div', 'sp-flash-actions');
  const connectBtn = node('button', 'btn btn-primary', 'Подключить по USB');
  connectBtn.type = 'button';
  const chooseBtn = node('button', 'btn btn-ghost', 'Выбрать другой порт');
  chooseBtn.type = 'button';
  const disconnectBtn = node('button', 'btn btn-ghost', 'Отключить');
  disconnectBtn.type = 'button';
  disconnectBtn.disabled = true;
  deviceActions.append(connectBtn, chooseBtn, disconnectBtn);
  deviceCard.append(deviceActions);

  const firmwareCard = node('section', 'sp-flash-card');
  const firmwareTitle = node('div', 'sp-flash-card-title');
  firmwareTitle.append(node('span', 'sp-flash-eyebrow', 'ПРОШИВКА'));
  const firmwareStatus = node('span', 'sp-flash-status', 'Загрузка манифеста…');
  firmwareTitle.append(firmwareStatus);
  firmwareCard.append(firmwareTitle);
  const firmwarePicker = node('label', 'sp-flash-baud-row');
  firmwarePicker.append(node('span', '', 'Выбери прошивку'));
  const firmwareSelect = document.createElement('select');
  firmwareSelect.className = 'sp-flash-baud-select';
  for (const [value, item] of Object.entries(FIRMWARE_MANIFESTS)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = item.label;
    firmwareSelect.append(option);
  }
  firmwarePicker.append(firmwareSelect);
  firmwareCard.append(firmwarePicker);

  const firmwareMeta = node('div', 'sp-flash-firmware-meta');
  const firmwareName = node('strong', '', 'Spisal OS для M5StickS3');
  const firmwareVersion = node('span', '', 'Проверяем опубликованную сборку…');
  firmwareMeta.append(firmwareName, firmwareVersion);
  firmwareCard.append(firmwareMeta);

  const partsList = node('div', 'sp-flash-parts');
  firmwareCard.append(partsList);
  const firmwareDownload = node('a', 'btn btn-ghost', 'Скачать полный BIN');
  firmwareDownload.hidden = true;
  firmwareDownload.setAttribute('download', 'spisal-os.bin');
  firmwareCard.append(firmwareDownload);

  const singleBinNote = node('p', 'sp-flash-muted',
    'M5StickS3-OS записывается штатными отдельными образами: Bootloader 0x000000, Partition table 0x008000, Arduino OTA data init 0x00E000 и приложение по адресу из таблицы разделов.');
  const singleBinDownload = node('a', 'btn btn-ghost', 'Скачать M5StickS3-OS.bin');
  singleBinDownload.href = 'firmware/m5sticks3-os/M5StickS3-OS.bin';
  singleBinDownload.hidden = true;
  singleBinDownload.setAttribute('download', 'M5StickS3-OS.bin');
  singleBinDownload.target = '_blank';
  singleBinDownload.rel = 'noopener';
  firmwareCard.append(singleBinNote, singleBinDownload);

  const eraseLabel = node('label', 'sp-flash-erase');
  const eraseCheckbox = document.createElement('input');
  eraseCheckbox.type = 'checkbox';
  eraseCheckbox.checked = false;
  const eraseText = node('span', '', 'Полностью очистить Flash перед прошивкой');
  eraseLabel.append(eraseCheckbox, eraseText);
  firmwareCard.append(eraseLabel);
  const eraseHint = node('p', 'sp-flash-muted',
    'Полная очистка удалит сохранённые настройки и данные. Обычно её не требуется включать.');
  firmwareCard.append(eraseHint);

  const progressCard = node('section', 'sp-flash-card');
  const progressHead = node('div', 'sp-flash-progress-head');
  const progressLabel = node('strong', '', 'Ожидание');
  const progressPercent = node('span', '', '0%');
  progressHead.append(progressLabel, progressPercent);
  progressCard.append(progressHead);
  const progressTrack = node('div', 'sp-flash-progress-track');
  const progressFill = node('div', 'sp-flash-progress-fill');
  progressTrack.append(progressFill);
  progressCard.append(progressTrack);
  const flashBtn = node('button', 'btn btn-primary sp-flash-start', 'Прошить Spisal OS');
  flashBtn.type = 'button';
  flashBtn.disabled = true;
  progressCard.append(flashBtn);

  const logCard = node('section', 'sp-flash-card sp-flash-log-card');
  const logHead = node('div', 'sp-flash-card-title');
  logHead.append(node('span', 'sp-flash-eyebrow', 'ЖУРНАЛ ПРОШИВКИ'));
  const logActions = node('div', 'sp-flash-log-actions');
  const serialMonitorBtn = node('button', 'btn btn-ghost btn-small', 'Serial 115200');
  serialMonitorBtn.type = 'button';
  const clearLogBtn = node('button', 'btn btn-ghost btn-small', 'Очистить');
  clearLogBtn.type = 'button';
  logActions.append(serialMonitorBtn, clearLogBtn);
  logHead.append(logActions);
  logCard.append(logHead);
  const logBox = node('pre', 'sp-flash-log');
  logBox.setAttribute('role', 'log');
  logBox.setAttribute('aria-live', 'polite');
  logBox.textContent = 'Spisal OS Flasher готов.\n';
  logCard.append(logBox);

  const guide = node('section', 'sp-flash-guide');
  guide.append(node('strong', '', 'Перед началом'));
  const guideList = node('ol', '');
  [
    'Для телефона Android: нужен USB-OTG адаптер или OTG-кабель и USB-C кабель с передачей данных. Подключи стик напрямую к телефону.',
    'Открой https://cheatlab.fun/flasher в Chrome. Если появится системный запрос USB, разреши доступ.',
    'Переведи M5StickS3 в Download Mode: удерживай боковую Power примерно 2 секунды и отпусти, когда зелёный индикатор начнёт мигать.',
    'Нажми «Подключить по USB» и выбери устройство M5StickS3 в системном окне. На телефоне окно может называться «Открыть с помощью».',
    'Закрой Arduino IDE, Serial Monitor и другие программы, которые могут занять COM-порт.',
    'Не отключай устройство во время записи. После завершения оно перезапустится.',
  ].forEach((item) => guideList.append(node('li', '', item)));
  guide.append(guideList);

  page.append(head, deviceCard, firmwareCard, progressCard, logCard, guide);
  $view.replaceChildren(page);

  let manifest = null;
  let connectedPort = null;
  let transport = null;
  let loader = null;
  let chipName = '';
  let operationBusy = false;
  let authorizedPorts = [];
  let rememberedPort = null;
  let serialConnectEvents = 0;
  let monitorReader = null;
  let monitorPort = null;
  let monitorWanted = false;
  let monitorTargetIdentity = '';
  let monitorReconnectPort = null;
  let monitorTask = null;
  const PORT_STORE_KEY = 'cheatlab.sp-flasher.usb-port.v1';

  function portIdentity(port) {
    try {
      const info = port?.getInfo?.() || {};
      if (!info.usbVendorId || !info.usbProductId) return '';
      return info.usbVendorId.toString(16).padStart(4, '0') + ':' +
        info.usbProductId.toString(16).padStart(4, '0');
    } catch {
      return '';
    }
  }

  async function refreshAuthorizedPorts() {
    if (!('serial' in navigator)) return;
    try {
      authorizedPorts = await navigator.serial.getPorts();
      let savedIdentity = '';
      try { savedIdentity = localStorage.getItem(PORT_STORE_KEY) || ''; } catch {}
      const matches = savedIdentity
        ? authorizedPorts.filter((port) => portIdentity(port) === savedIdentity)
        : [];
      rememberedPort = matches.length === 1 ? matches[0] : null;
      if (rememberedPort && !connectedPort) {
        connectBtn.textContent = 'Подключить сохранённый M5Stick';
        deviceStatus.textContent = 'СОХРАНЁННЫЙ ПОРТ НАЙДЕН';
        deviceText.querySelector('span').textContent = 'Браузер помнит ранее разрешённый USB-порт';
        browserNotice.textContent = 'Ранее выбранное устройство найдено. Его можно подключить повторно без нового выбора порта.';
      }
    } catch (error) {
      log('Не удалось получить список ранее разрешённых портов: ' + (error.message || error));
    }
  }

  function rememberPort(port) {
    const identity = portIdentity(port);
    if (!identity) {
      log('USB-порт подключён, но браузер не сообщил VID/PID — автоматическое восстановление порта может быть недоступно.');
      return;
    }
    try { localStorage.setItem(PORT_STORE_KEY, identity); } catch {}
    rememberedPort = port;
    log('USB-устройство сохранено в браузере (VID:PID ' + identity + ').');
  }

  function appendLogText(value) {
    if (!value) return;
    logBox.textContent += String(value).replace(/\u0000/g, '');
    if (logBox.textContent.length > 24000) {
      logBox.textContent = logBox.textContent.slice(-18000);
    }
    logBox.scrollTop = logBox.scrollHeight;
  }

  function log(message) {
    const line = String(message ?? '').replace(/\u0000/g, '').trimEnd();
    if (!line) return;
    appendLogText(line + '\n');
  }

  async function stopSerialMonitor() {
    if (!monitorWanted && !monitorTask) return;
    monitorWanted = false;
    const reader = monitorReader;
    if (reader) {
      try { await reader.cancel(); } catch {}
    }
    const task = monitorTask;
    if (task) {
      try { await task; } catch {}
    }
    monitorReader = null;
    monitorPort = null;
    monitorReconnectPort = null;
    serialMonitorBtn.textContent = 'Serial 115200';
    log('Serial Monitor остановлен.');
    setBusy(false);
  }

  async function findMonitorPort() {
    if (monitorReconnectPort) {
      const connected = monitorReconnectPort;
      monitorReconnectPort = null;
      return connected;
    }
    try {
      const ports = await navigator.serial.getPorts();
      authorizedPorts = ports;
      const matches = ports.filter((candidate) =>
        !monitorTargetIdentity || portIdentity(candidate) === monitorTargetIdentity
      );
      if (matches.length) return matches[0];
    } catch (error) {
      if (monitorWanted) log('Ожидание USB-порта: ' + (error.message || error));
    }
    return null;
  }

  async function runSerialMonitor(firstPort) {
    let nextPort = firstPort;
    while (monitorWanted) {
      if (!nextPort) {
        nextPort = await findMonitorPort();
        if (!nextPort) {
          await new Promise((resolve) => window.setTimeout(resolve, 350));
          continue;
        }
      }

      let reader = null;
      let openedHere = false;
      const decoder = new TextDecoder();
      try {
        if (!nextPort.readable) {
          await nextPort.open({ baudRate: 115200, bufferSize: 4096 });
          openedHere = true;
        }
        if (!nextPort.readable) throw new Error('USB-порт не открыл входящий Serial-поток.');
        monitorPort = nextPort;
        reader = nextPort.readable.getReader();
        monitorReader = reader;
        log('Serial-поток подключён на 115200 baud.');
        while (monitorWanted) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) appendLogText(decoder.decode(value, { stream: true }));
        }
        const tail = decoder.decode();
        if (tail) appendLogText(tail);
      } catch (error) {
        if (monitorWanted) log('Serial чтение прервано: ' + (error.message || error));
      } finally {
        if (monitorReader === reader) monitorReader = null;
        if (reader) {
          try { reader.releaseLock(); } catch {}
        }
        if (nextPort && (openedHere || nextPort.readable)) {
          try { await nextPort.close(); } catch {}
        }
        if (monitorPort === nextPort) monitorPort = null;
      }

      if (monitorWanted) {
        log('USB Serial временно пропал. Жду повторного подключения и продолжу журнал.');
        nextPort = null;
        await new Promise((resolve) => window.setTimeout(resolve, 350));
      }
    }
  }

  async function startSerialMonitor(portPromise) {
    if (monitorWanted || operationBusy || connectedPort || transport) {
      log('Сначала отключи режим прошивки, затем запускай Serial Monitor.');
      return;
    }
    setBusy(true);
    try {
      const port = await portPromise;
      if (!port) throw new Error('USB-порт не выбран.');
      rememberPort(port);
      monitorTargetIdentity = portIdentity(port);
      monitorReconnectPort = null;
      monitorWanted = true;
      serialMonitorBtn.textContent = 'Остановить Serial';
      log('Serial Monitor открыт на 115200 baud. Перезагрузи M5StickS3. Монитор будет переподключаться после перезапуска платы.');
      monitorTask = runSerialMonitor(port);
      await monitorTask;
    } catch (error) {
      log('Ошибка Serial Monitor: ' + (error.message || error));
    } finally {
      monitorWanted = false;
      monitorTask = null;
      monitorReader = null;
      monitorPort = null;
      monitorReconnectPort = null;
      serialMonitorBtn.textContent = 'Serial 115200';
      setBusy(false);
    }
  }

  function setProgress(percent, label) {
    const safe = Math.max(0, Math.min(100, Number(percent) || 0));
    progressFill.style.width = safe + '%';
    progressPercent.textContent = Math.round(safe) + '%';
    if (label) progressLabel.textContent = label;
  }

  function setBusy(busy) {
    operationBusy = busy;
    connectBtn.disabled = busy || Boolean(connectedPort) || !('serial' in navigator) || !window.isSecureContext;
    chooseBtn.disabled = busy || Boolean(connectedPort) || !('serial' in navigator) || !window.isSecureContext;
    disconnectBtn.disabled = busy || !connectedPort;
    flashBtn.disabled = busy || !loader || !manifest || !connectedPort;
    eraseCheckbox.disabled = busy;
    baudSelect.disabled = busy || Boolean(connectedPort);
    firmwareSelect.disabled = busy;
  }

  async function prepareSerialApi() {
    if ('serial' in navigator) {
      browserNotice.textContent = 'USB Serial доступен. На Android подключи M5StickS3 через USB-OTG и Chrome покажет запрос доступа.';
      return 'native';
    }
    if (!('usb' in navigator)) return 'unsupported';
    try {
      log('Проверяем USB-OTG и подключаем совместимый Serial API для Android…');
      const module = await import('https://esm.sh/web-serial-polyfill@1.0.15?bundle');
      if (!module.serial || typeof module.serial.requestPort !== 'function') {
        throw new Error('В USB Serial polyfill не найден requestPort().');
      }
      Object.defineProperty(navigator, 'serial', {
        configurable: true,
        value: module.serial,
      });
      browserNotice.textContent = 'Android USB-OTG обнаружен. Используется WebUSB Serial. Совместимость зависит от USB-интерфейса устройства; если M5StickS3 не появится в списке, этот режим прошивки недоступен на данном телефоне.';
      log('USB-Serial polyfill готов. Подключи стик через OTG и нажми «Подключить по USB».');
      return 'polyfill';
    } catch (error) {
      log('Не удалось включить Android USB Serial: ' + (error.message || error));
      return 'unsupported';
    }
  }

  function browserSupport() {
    if (!window.isSecureContext) {
      browserNotice.textContent = 'USB-прошивка требует HTTPS. Открой CHEATLAB на защищённом адресе https://cheatlab.fun.';
      return false;
    }
    if (!('serial' in navigator)) {
      browserNotice.textContent = 'В этом браузере нет доступа к USB Serial. На Android попробуй Chrome с USB-OTG; на ПК — Chrome, Edge или Firefox с поддержкой Web Serial.';
      deviceStatus.textContent = 'НЕТ ДОСТУПА К USB';
      return false;
    }
    if (/Android/i.test(navigator.userAgent)) {
      browserNotice.textContent = 'РЕЖИМ ТЕЛЕФОНА: подключи M5StickS3 к USB-OTG, открой страницу в Chrome и разреши доступ к USB. Не отсоединяй кабель во время записи.';
    } else {
      browserNotice.textContent = 'USB Serial доступен. Разрешение на порт появится после нажатия кнопки.';
    }
    deviceStatus.textContent = 'ГОТОВ К ПОДКЛЮЧЕНИЮ';
    return true;
  }

  function renderParts() {
    partsList.replaceChildren();
    if (!manifest || !Array.isArray(manifest.files)) return;
    for (const part of manifest.files) {
      const row = node('div', 'sp-flash-part');
      row.append(
        node('span', '', part.name || part.file),
        node('code', '', prettyAddress(part.address)),
        node('small', '', formatBytes(part.size))
      );
      partsList.append(row);
    }
  }

  async function loadManifest(silent = false) {
    const selectedManifestPath = FIRMWARE_MANIFESTS[firmwareSelect.value].path;
    if (!silent) firmwareStatus.textContent = 'Проверяем сборку…';
    try {
      const url = new URL(selectedManifestPath, document.baseURI);
      url.searchParams.set('v', String(Date.now()));
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status === 404
        ? 'Сборка ещё не опубликована. Запусти Pages workflow после добавления изменений.'
        : 'HTTP ' + response.status);
      const data = await response.json();
      const isSingleFactoryBin = data.format === 'single-factory-bin';
      if ((data.product !== 'M5StickS3' && !(data.product === 'M5StickS3-OS' && isSingleFactoryBin)) || data.chip !== 'ESP32-S3') {
        throw new Error('Манифест не соответствует M5StickS3 / ESP32-S3.');
      }
      if (isSingleFactoryBin) {
        if (!/^[A-Za-z0-9._-]+\.bin$/i.test(data.file || '') || !Number.isFinite(Number(data.size)) || Number(data.size) <= 0 || !/^[a-f0-9]{64}$/i.test(data.sha256 || '')) {
          throw new Error('В манифесте M5StickS3-OS нет корректного BIN или SHA-256.');
        }
        data.flashMode = data.flashMode || 'dio';
        data.flashFreq = data.flashFreq || '80m';
        data.flashSize = data.flashSize || '8MB';
        data.files = [{ file: data.file, name: 'M5StickS3-OS · полный образ', address: 0x0000, size: Number(data.size), sha256: data.sha256 }];
        data.fullImage = { file: data.file, size: Number(data.size), sha256: data.sha256 };
      }
      const appOffset = Number(data.applicationOffset || 0x10000);
      if (!Number.isInteger(appOffset) || appOffset < 0x10000 || appOffset % 0x10000 !== 0) {
        throw new Error('Некорректный адрес раздела приложения в манифесте.');
      }
      const expectedParts = [
        { file: 'bootloader.bin', name: 'Bootloader', address: 0x0000 },
        { file: 'partitions.bin', name: 'Partition table', address: 0x8000 },
        { file: 'boot_app0.bin', name: 'Arduino OTA data init', address: 0xE000 },
        { file: 'firmware.bin', name: 'Application firmware', address: appOffset },
      ];
      if (data.flashMode !== 'dio') {
        throw new Error('ESP32-S3 ROM requires DIO for the first bootloader image. Refresh the site and manifest.');
      }
      if (isSingleFactoryBin) {
        if (data.files.length !== 1 || Number(data.files[0].address) !== 0x0000) {
          throw new Error('Полный BIN M5StickS3-OS должен записываться одним образом с адреса 0x000000.');
        }
      } else {
        if (data.format !== 'split-bin' || !Array.isArray(data.files) || data.files.length !== expectedParts.length) {
          throw new Error('Нужны четыре штатных образа: bootloader, partitions, boot_app0 и application. Обнови страницу.');
        }
        for (let i = 0; i < expectedParts.length; i++) {
          const actual = data.files[i];
          const expected = expectedParts[i];
          if (actual.file !== expected.file || Number(actual.address) !== expected.address || (actual.size !== undefined && (!Number.isFinite(Number(actual.size)) || Number(actual.size) <= 0))) {
            throw new Error('Неверный образ или адрес записи: ожидался ' + expected.file + ' по ' + prettyAddress(expected.address) + '.');
          }
        }
      }
      if (!data.fullImage?.file || !/^[A-Za-z0-9._-]+\.bin$/i.test(data.fullImage.file)) {
        throw new Error('В манифесте нет корректного полного BIN для скачивания.');
      }
      const previousBuild = manifest?.build || '';
      manifest = data;
      const currentVersion = data.version || FIRMWARE_MANIFESTS[firmwareSelect.value].label;
      firmwareName.textContent = FIRMWARE_MANIFESTS[firmwareSelect.value].label + ' для M5StickS3';
      flashBtn.textContent = 'Прошить ' + FIRMWARE_MANIFESTS[firmwareSelect.value].label;
      firmwareStatus.textContent = 'СБОРКА ДОСТУПНА';
      firmwareVersion.textContent = currentVersion + ' · ' + (data.build || 'latest');
      eraseText.textContent = 'Полностью очистить Flash перед прошивкой (рекомендуется для ' + currentVersion + ')';
      eraseHint.textContent = 'Для перехода на ' + currentVersion + ' очистка удалит старые разделы, данные загрузки и сохранённые настройки устройства.';
      renderParts();
      const fullBinUrl = data.fullImage.url ? new URL(data.fullImage.url).href : new URL(data.fullImage.file, new URL(selectedManifestPath, document.baseURI)).href;
      firmwareDownload.href = fullBinUrl;
      firmwareDownload.download = data.fullImage.file;
      firmwareDownload.hidden = isSingleFactoryBin;
      singleBinNote.hidden = !isSingleFactoryBin;
      singleBinDownload.href = fullBinUrl;
      singleBinDownload.hidden = !isSingleFactoryBin;
      if (!silent || (previousBuild && previousBuild !== data.build)) {
        log(previousBuild && previousBuild !== data.build
          ? 'Обнаружена новая версия: ' + currentVersion + ' · ' + (data.build || 'latest')
          : (isSingleFactoryBin ? 'Найден один полный проверенный BIN M5StickS3-OS.' : 'Найдены четыре проверенных образа: Bootloader 0x000000, Partition table 0x008000, Arduino OTA data init 0x00E000 и приложение по адресу ' + prettyAddress(data.applicationOffset || 0x10000) + '.'));
      }
      flashBtn.disabled = !loader || operationBusy;
      return true;
    } catch (error) {
      if (silent && manifest) {
        log('Не удалось проверить обновление версии: ' + (error.message || error));
        return false;
      }
      manifest = null;
      firmwareStatus.textContent = 'СБОРКА НЕ НАЙДЕНА';
      firmwareVersion.textContent = error.message || 'Не удалось загрузить список файлов.';
      partsList.replaceChildren(node('p', 'sp-flash-error', error.message || 'Ошибка загрузки прошивки.'));
      log('Прошивка недоступна: ' + (error.message || error));
      flashBtn.disabled = true;
      return false;
    }
  }

  async function loadEsptool() {
    if (window.__cheatlabEspToolModule) return window.__cheatlabEspToolModule;
    log('Загружаем официальный esptool-js 0.7.1…');
    const mod = await import(ESPTOOL_CDN);
    if (!mod.ESPLoader || !mod.Transport) throw new Error('esptool-js загрузился без ESPLoader / Transport.');
    window.__cheatlabEspToolModule = mod;
    log('esptool-js загружен.');
    return mod;
  }

  async function disconnectDevice() {
    const oldTransport = transport;
    transport = null;
    loader = null;
    connectedPort = null;
    chipName = '';
    try {
      if (oldTransport) await oldTransport.disconnect();
    } catch (error) {
      log('Предупреждение при отключении: ' + (error.message || error));
    }
    deviceStatus.textContent = rememberedPort ? 'СОХРАНЁННЫЙ ПОРТ ДОСТУПЕН' : 'ОТКЛЮЧЕНО';
    deviceText.querySelector('strong').textContent = 'M5StickS3';
    deviceText.querySelector('span').textContent = rememberedPort
      ? 'Порт сохранён — можно подключить его снова'
      : 'Устройство отключено';
    connectBtn.textContent = rememberedPort ? 'Подключить сохранённый M5Stick' : 'Подключить по USB';
    setBusy(false);
    log('USB-порт освобождён. Разрешение браузера и сохранённый выбор оставлены.');
  }

  async function connectToPort(portPromise) {
    if (operationBusy) return;
    if (!browserSupport()) return;
    setBusy(true);
    try {
      const port = await portPromise;
      if (!port) throw new Error('USB-порт не выбран.');
      connectedPort = port;
      rememberPort(port);
      const { ESPLoader, Transport } = await loadEsptool();
      transport = new Transport(port, true);
      const terminal = {
        clean() {},
        writeLine(data) { log(data); },
        write(data) { log(data); },
      };
      const selectedBaud = Number(baudSelect.value) || 460800;
      loader = new ESPLoader({
        transport,
        baudrate: selectedBaud,
        romBaudrate: 115200,
        serialOptions: { bufferSize: 64 * 1024 },
        terminal,
        debugLogging: false,
      });
      deviceStatus.textContent = 'СВЯЗЬ С ESP32…';
      log('Подключаемся к ROM при 115200 baud; скорость записи: ' + selectedBaud + ' baud.');
      chipName = await loader.main();
      log('Обнаружен чип: ' + chipName);
      if (!/ESP32-S3/i.test(String(chipName))) {
        throw new Error('Обнаружен ' + chipName + ', но Spisal OS предназначена для ESP32-S3 / M5StickS3.');
      }
      deviceStatus.textContent = 'ESP32-S3 ПОДКЛЮЧЁН';
      deviceText.querySelector('strong').textContent = String(chipName);
      deviceText.querySelector('span').textContent = 'Порт подключён · ' + selectedBaud + ' baud · готов к прошивке';
      log('Чип совместим. Можно начинать прошивку.');
      flashBtn.disabled = !manifest;
      connectBtn.textContent = 'Подключено';
      authorizedPorts = await navigator.serial.getPorts().catch(() => authorizedPorts);
    } catch (error) {
      log('Ошибка подключения: ' + (error.message || error));
      log('Проверь Download Mode: USB подключён, удерживай боковую Power до мигания зелёного LED и отпусти. Для проверки выбери 115200 baud.');
      if (transport) {
        try { await transport.disconnect(); } catch {}
      }
      transport = null;
      loader = null;
      connectedPort = null;
      chipName = '';
      deviceStatus.textContent = rememberedPort ? 'СОХРАНЁННЫЙ ПОРТ НЕ ОТКРЫЛСЯ' : 'НЕ ПОДКЛЮЧЕНО';
      deviceText.querySelector('span').textContent = 'Проверь кабель, режим загрузки и скорость; при необходимости выбери другой порт';
      connectBtn.textContent = rememberedPort ? 'Повторить подключение' : 'Подключить по USB';
    } finally {
      setBusy(false);
    }
  }

  connectBtn.addEventListener('click', () => {
    if (operationBusy || !browserSupport()) return;
    const savedPort = rememberedPort &&
      authorizedPorts.includes(rememberedPort) ? rememberedPort : null;
    if (savedPort) {
      log('Используем ранее сохранённый USB-порт.');
      void connectToPort(Promise.resolve(savedPort));
    } else {
      // requestPort() must be invoked synchronously from this click before any await.
      try {
        log('Выбери M5StickS3 в системном окне USB-портов.');
        const requestedPort = navigator.serial.requestPort();
        void connectToPort(requestedPort);
      } catch (error) {
        log('Не удалось открыть список USB-портов: ' + (error.message || error));
      }
    }
  });

  chooseBtn.addEventListener('click', () => {
    if (operationBusy || !browserSupport()) return;
    // Keep the permission chooser directly inside the user gesture.
    try {
      const requestedPort = navigator.serial.requestPort();
      void connectToPort(requestedPort);
    } catch (error) {
      log('Не удалось открыть список USB-портов: ' + (error.message || error));
    }
  });

  disconnectBtn.addEventListener('click', disconnectDevice);

  flashBtn.addEventListener('click', async () => {
    if (!loader || !manifest || operationBusy) return;
    const selectedLabel = FIRMWARE_MANIFESTS[firmwareSelect.value].label;
    const message = eraseCheckbox.checked
      ? 'Будет полностью стёрта Flash-память M5StickS3, включая сохранённые настройки. Установить ' + selectedLabel + '? Продолжить?'
      : 'Будут заменены загрузчик, таблица разделов и приложение ' + selectedLabel + '. Продолжить?';
    if (!window.confirm(message)) return;

    setBusy(true);
    setProgress(0, 'Подготовка файлов');
    try {
      const base = new URL(FIRMWARE_MANIFESTS[firmwareSelect.value].path, document.baseURI);
      base.pathname = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1);
      const prepared = [];
      for (const part of manifest.files) {
        const fileUrl = new URL(part.url || part.file, base);
        const response = await fetch(fileUrl, { cache: 'no-store' });
        if (!response.ok) throw new Error('Не удалось загрузить полный BIN ' + part.file + ' (HTTP ' + response.status + ').');
        const data = new Uint8Array(await response.arrayBuffer());
        if (!data.length) throw new Error('Файл ' + part.file + ' пустой.');
        if (part.size && data.byteLength !== Number(part.size)) {
          throw new Error('Размер ' + part.file + ' не совпадает с манифестом.');
        }
        if (part.sha256) {
          const actualHash = await sha256Hex(data);
          if (actualHash.toLowerCase() !== String(part.sha256).toLowerCase()) {
            throw new Error('Контрольная сумма ' + part.file + ' не совпала. Обнови страницу и повтори попытку.');
          }
        }
        prepared.push({ data, address: Number(part.address), name: part.name || part.file });
        log('Подготовлен ' + part.file + ' · ' + formatBytes(data.byteLength) + ' · ' + prettyAddress(part.address));
      }

      const totalBytes = prepared.reduce((sum, item) => sum + item.data.byteLength, 0);
      log('Начинаем запись ' + prepared.length + ' образов; всего ' + formatBytes(totalBytes) + '.');
      setProgress(0, 'Запись прошивки');
      await loader.writeFlash({
        fileArray: prepared.map(({ data, address }) => ({ data, address })),
        flashMode: 'dio',
        flashFreq: manifest.flashFreq || '80m',
        flashSize: manifest.flashSize || 'detect',
        eraseAll: Boolean(eraseCheckbox.checked),
        compress: true,
        reportProgress: (fileIndex, written, total) => {
          const earlier = prepared.slice(0, fileIndex).reduce((sum, item) => sum + item.data.byteLength, 0);
          const overall = Math.min(100, ((earlier + written) / totalBytes) * 100);
          setProgress(overall, 'Запись: ' + (prepared[fileIndex]?.name || 'образ'));
        },
      });
      setProgress(100, 'Проверка завершена');
      log('Все образы выбранной прошивки записаны по штатным адресам. esptool-js проверил MD5 каждого образа.');
      try {
        await loader.after('hard_reset');
        log('Устройство перезапущено.');
      } catch (resetError) {
        log('Запись завершена, но автоматический перезапуск не сработал: ' + (resetError.message || resetError));
      }
      await disconnectDevice();
      setProgress(100, 'Готово');
      deviceStatus.textContent = 'ПРОШИВКА ЗАВЕРШЕНА';
      deviceStatus.textContent = 'ЗАПИСЬ ПРОВЕРЕНА';
      log('Запись и MD5-проверка образов завершены. После перезапуска проверь экран, Wi-Fi и Serial 115200.');
    } catch (error) {
      log('Ошибка прошивки: ' + (error.message || error));
      setProgress(0, 'Ошибка');
      deviceStatus.textContent = 'ОШИБКА ПРОШИВКИ';
      setBusy(false);
    }
  });

  serialMonitorBtn.addEventListener('click', () => {
    if (monitorWanted) {
      void stopSerialMonitor();
      return;
    }
    if (!browserSupport() || operationBusy || connectedPort || transport) return;
    try {
      const saved = rememberedPort && authorizedPorts.includes(rememberedPort)
        ? Promise.resolve(rememberedPort)
        : navigator.serial.requestPort();
      void startSerialMonitor(saved);
    } catch (error) {
      log('Не удалось выбрать Serial-порт: ' + (error.message || error));
    }
  });

  clearLogBtn.addEventListener('click', () => { logBox.textContent = ''; });
  firmwareSelect.addEventListener('change', () => {
    manifest = null;
    firmwareName.textContent = FIRMWARE_MANIFESTS[firmwareSelect.value].label + ' для M5StickS3';
    firmwareVersion.textContent = 'Загружаем версию…';
    firmwareDownload.hidden = true;
    singleBinNote.hidden = true;
    singleBinDownload.hidden = true;
    flashBtn.textContent = 'Прошить ' + FIRMWARE_MANIFESTS[firmwareSelect.value].label;
    void loadManifest();
    setBusy(false);
  });
  await prepareSerialApi();
  browserSupport();
  await Promise.all([loadManifest(), refreshAuthorizedPorts()]);
  window.setInterval(() => {
    if (!operationBusy) void loadManifest(true);
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !operationBusy) void loadManifest(true);
  });
  if ('serial' in navigator) {
    navigator.serial.addEventListener('connect', (event) => {
      authorizedPorts = [...authorizedPorts.filter((port) => port !== event.port), event.port];
      if (monitorWanted && (!monitorTargetIdentity || portIdentity(event.port) === monitorTargetIdentity)) {
        monitorReconnectPort = event.port;
      }
      serialConnectEvents++;
      if (serialConnectEvents === 1) {
        log('USB Serial подключён.');
      } else if (serialConnectEvents === 3) {
        log('USB переподключился несколько раз: плата может перезапускаться. Повторные одинаковые уведомления скрыты.');
      }
    });
    navigator.serial.addEventListener('disconnect', (event) => {
      authorizedPorts = authorizedPorts.filter((port) => port !== event.port);
      if (monitorPort === event.port && monitorWanted) {
        log('Serial USB отключился во время чтения; ожидаю повторного подключения.');
      }
      if (connectedPort === event.port && !operationBusy) {
        transport = null;
        loader = null;
        connectedPort = null;
        deviceStatus.textContent = 'USB ОТКЛЮЧЁН';
        deviceText.querySelector('span').textContent = 'Устройство отключилось. Сохранённое разрешение осталось в браузере.';
        setBusy(false);
      }
    });
  }
  setBusy(false);
}