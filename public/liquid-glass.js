(() => {
  'use strict';

  const mobileQuery = window.matchMedia('(max-width: 760px)');
  const compactQuery = window.matchMedia('(max-width: 1100px)');
  const THEME_KEYS = ['ice', 'amethyst', 'aurora', 'amber'];
  const ROUTES = [
    { label: 'Скрипты', href: '/scripts' },
    { label: 'Spinog Bank', href: './spinog.html' },
    { label: 'Приложения', href: '/apps' },
    { label: 'TikTok Wrapped', href: './tiktok-wrapped.html' },
    { label: 'Скачать приложение', href: '/downloads' },
    { label: 'Прошивка M5Stick', href: '/flasher' },
    { label: 'YouTube на стике', href: './pockettube.html' },
    { label: 'Пасты', href: '/pastes' },
    { label: 'Изображения', href: '/images' },
    { label: 'Видео', href: '/videos' },
    { label: 'Файлы', href: '/files' },
    { label: 'Мои загрузки', href: '/me' },
    { label: 'Чат', href: '/chat' },
    { label: 'Ключи CheatLab', href: '/key' },
    { label: 'Email', href: '/mail' },
    { label: 'MCP для ИИ', href: '/mcp' },
    { label: 'Настройки', href: '/settings' },
  ];

  const STATIONS = [
    {
      title: 'ГЛАВНАЯ',
      cards: [],
    },
    {
      title: 'КАТАЛОГ',
      cards: [
        { title: 'Скрипты', kicker: 'КОД И АВТОМАТИЗАЦИЯ', summary: 'Публикации кода и готовых решений.', details: 'Открывай скрипты, изучай описание, код и вложения. Можно искать по названию, тегам и содержимому.', href: '/scripts' },
        { title: 'Приложения', kicker: 'ПРОЕКТЫ', summary: 'Программы и собранные проекты.', details: 'Каталог приложений CHEATLAB с описаниями, версиями и файлами публикаций.', href: '/apps' },
        { title: 'Пасты', kicker: 'БЫСТРЫЕ ЗАМЕТКИ', summary: 'Текст, конфигурации и фрагменты.', details: 'Публикуй короткие заметки и фрагменты текста. Поддерживаются поиск, ссылки и комментарии.', href: '/pastes' },
        { title: 'Изображения', kicker: 'ГАЛЕРЕЯ', summary: 'Изображения и графические материалы.', details: 'Открывай публикации с изображениями, смотри вложения и скачивай исходные файлы.', href: '/images' },
        { title: 'Видео', kicker: 'МЕДИА', summary: 'Видеопубликации и просмотр.', details: 'Просматривай видеоматериалы, описание публикации и прикреплённые файлы.', href: '/videos' },
        { title: 'Файлы', kicker: 'ХРАНИЛИЩЕ', summary: 'Файлы и вложения пользователей.', details: 'Публикации файлов с контрольными суммами, размерами, просмотром и скачиванием.', href: '/files' },
      ],
    },
    {
      title: 'ИНСТРУМЕНТЫ',
      cards: [
        { title: 'Spinog Bank', kicker: 'ВНУТРЕННЯЯ ЭКОНОМИКА', summary: 'Баланс, задания и журнал операций.', details: 'Внутренняя тестовая экономика CHEATLAB: задания пользователей, резерв наград, заявки и история операций.', href: './spinog.html' },
        { title: 'TikTok Wrapped', kicker: 'ЛИЧНАЯ СТАТИСТИКА', summary: 'Годовая статистика в листаемых карточках.', details: 'Импортируй архив TikTok и просматривай статистику в виде отдельных экранов. Личные сообщения и чувствительные сведения не выводятся.', href: './tiktok-wrapped.html' },
        { title: 'Скачать приложение', kicker: 'ANDROID', summary: 'Мобильная версия CHEATLAB.', details: 'Страница загрузки приложения и доступных сборок проекта.', href: '/downloads' },
        { title: 'Прошивка M5Stick', kicker: 'DEVICE LAB', summary: 'Веб-инструмент прошивки устройства.', details: 'Открой мастер прошивки, подключение и доступные операции для поддерживаемого устройства.', href: '/flasher' },
        { title: 'PocketTube', kicker: 'YOUTUBE / M5STICK', summary: 'Передача видео на компактный экран.', details: 'Открой веб-инструмент PocketTube для подготовки и передачи изображения на устройство.', href: './pockettube.html' },
      ],
    },
    {
      title: 'СЕРВИСЫ',
      cards: [
        { title: 'Чат', kicker: 'СООБЩЕСТВО', summary: 'Личные и групповые переписки.', details: 'Открывай диалоги, создавай группы и работай с сообщениями в реальном времени.', href: '/chat' },
        { title: 'Email', kicker: 'ПОЧТА', summary: 'Почтовые ящики и сообщения.', details: 'Открой почтовый интерфейс CHEATLAB: входящие, отправленные и работа с сообщениями.', href: '/mail' },
        { title: 'Ключи CheatLab', kicker: 'БЕЗОПАСНОСТЬ', summary: 'Ключи и доступ к функциям.', details: 'Управление ключами и настройками доступа к функциям CHEATLAB.', href: '/key' },
        { title: 'MCP для ИИ', kicker: 'ИНТЕГРАЦИИ', summary: 'Подключение инструментов к ИИ.', details: 'Просматривай и настраивай MCP-подключения, доступные в аккаунте.', href: '/mcp' },
        { title: 'Мои загрузки', kicker: 'АККАУНТ', summary: 'Твои публикации и файлы.', details: 'Управляй опубликованными материалами, редактируй их и просматривай историю.', href: '/me' },
        { title: 'Настройки', kicker: 'ПЕРСОНАЛИЗАЦИЯ', summary: 'Внешний вид и параметры сайта.', details: 'Измени оформление и поведение интерфейса. Текущие настройки и обработчики сайта сохраняются.', href: '/settings' },
      ],
    },
    {
      title: 'ПУБЛИКАЦИИ',
      cards: [],
    },
  ];

  let dynamicGroup = null;
  let dynamicWidgets = [];
  let feedObserver = null;
  let feedRenderQueued = false;

  function resolveAppHref(href) {
    const value = String(href || './');
    if (!value.startsWith('/')) return new URL(value, document.baseURI).href;
    let baseHref = document.querySelector('base')?.href;
    if (!baseHref) {
      baseHref = location.hostname === 'tatarhost.github.io'
        ? new URL('/cheatlab/', location.origin).href
        : new URL('./', location.href).href;
    }
    return new URL(value.replace(/^\/+/, ''), baseHref).href;
  }

  function navigateTo(href) {
    if (!href) return;
    const link = document.createElement('a');
    link.href = resolveAppHref(href);
    link.tabIndex = -1;
    link.setAttribute('aria-hidden', 'true');
    link.style.position = 'fixed';
    link.style.left = '-10000px';
    document.body.append(link);
    link.click();
    link.remove();
  }

  function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fitText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let index = 0;
    while (index < words.length && lines.length < maxLines) {
      let line = words[index++];
      while (index < words.length && ctx.measureText(`${line} ${words[index]}`).width <= maxWidth) {
        line += ` ${words[index++]}`;
      }
      if (lines.length === maxLines - 1 && index < words.length) {
        line += '…';
        while (ctx.measureText(line).width > maxWidth && line.length > 3) {
          line = `${line.slice(0, -2).trimEnd()}…`;
        }
        index = words.length;
      }
      lines.push(line);
    }
    lines.forEach((line, lineIndex) => ctx.fillText(line, x, y + lineIndex * lineHeight));
  }

  function drawLensFace(ctx, width, height, theme, item, back = false) {
    ctx.clearRect(0, 0, width, height);
    const pad = Math.max(17, width * 0.075);
    roundedRect(ctx, 3, 3, width - 6, height - 6, Math.max(18, width * 0.07));
    ctx.fillStyle = back ? 'rgba(5, 12, 24, 0.36)' : 'rgba(255, 255, 255, 0.035)';
    ctx.fill();
    ctx.strokeStyle = `${theme.hex1}88`;
    ctx.lineWidth = Math.max(1.3, width * 0.006);
    ctx.stroke();

    ctx.fillStyle = theme.hex1;
    ctx.font = `700 ${Math.max(11, width * 0.045)}px Segoe UI, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(back ? 'ПОДРОБНОСТИ' : (item.kicker || 'CHEATLAB'), pad, pad);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.max(20, width * (back ? 0.092 : 0.105))}px Segoe UI, sans-serif`;
    fitText(ctx, item.title, pad, pad + Math.max(27, width * 0.12), width - pad * 2, Math.max(23, width * 0.115), 2);

    ctx.fillStyle = 'rgba(245,248,255,0.82)';
    ctx.font = `500 ${Math.max(13, width * 0.054)}px Segoe UI, sans-serif`;
    const body = back ? (item.details || item.summary || '') : (item.summary || 'Открыть раздел CHEATLAB');
    fitText(ctx, body, pad, pad + Math.max(70, width * 0.36), width - pad * 2, Math.max(17, width * 0.072), back ? 4 : 3);

    ctx.fillStyle = back ? theme.hex2 : 'rgba(255,255,255,0.7)';
    ctx.font = `700 ${Math.max(10, width * 0.043)}px Segoe UI, sans-serif`;
    ctx.fillText(back ? 'НАЖМИ ЕЩЁ РАЗ — ОТКРЫТЬ' : 'НАЖМИ — ПЕРЕВЕРНУТЬ', pad, height - pad - Math.max(14, width * 0.05));

    const dot = Math.max(4, width * 0.018);
    ctx.beginPath();
    ctx.arc(width - pad, pad + dot, dot, 0, Math.PI * 2);
    ctx.fillStyle = theme.hex1;
    ctx.fill();
  }

  function drawHero(ctx, width, height, theme, back = false) {
    ctx.clearRect(0, 0, width, height);
    roundedRect(ctx, 3, 3, width - 6, height - 6, 28);
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fill();
    ctx.strokeStyle = `${theme.hex1}99`;
    ctx.lineWidth = 2;
    ctx.stroke();
    const pad = width * 0.085;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.hex1;
    ctx.font = `700 ${Math.max(12, width * 0.028)}px Segoe UI, sans-serif`;
    ctx.fillText(back ? 'DIGITAL WORKSPACE' : 'ПУБЛИКАЦИЯ СКРИПТОВ, КОДА, ИЗОБРАЖЕНИЙ, ВИДЕО И ЛЮБЫХ ФАЙЛОВ', pad, pad);
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.max(36, width * 0.105)}px Segoe UI, sans-serif`;
    ctx.fillText(back ? 'ОДНА СРЕДА.' : 'CHEATLAB', pad, pad + width * 0.12);
    ctx.fillStyle = 'rgba(245,248,255,0.84)';
    ctx.font = `500 ${Math.max(15, width * 0.034)}px Segoe UI, sans-serif`;
    fitText(ctx, back
      ? 'Скрипты, публикации, файлы, инструменты и общение — в одном пространстве.'
      : 'СКРИПТЫ / КОД / ИЗОБРАЖЕНИЯ / ВИДЕО / ФАЙЛЫ', pad, pad + width * 0.25, width - pad * 2, Math.max(20, width * 0.045), 2);
    ctx.fillStyle = theme.hex2;
    ctx.font = `700 ${Math.max(11, width * 0.026)}px Segoe UI, sans-serif`;
    ctx.fillText(back ? 'ПРОКРУЧИВАЙ СТАНЦИИ И ОТКРЫВАЙ РАЗДЕЛЫ' : 'ПРОКРУТИ ВНИЗ — ПЕРЕХОД МЕЖДУ СТАНЦИЯМИ', pad, height - pad - Math.max(15, width * 0.03));
  }

  function drawAction(ctx, width, height, theme, label, detail) {
    ctx.clearRect(0, 0, width, height);
    roundedRect(ctx, 2, 2, width - 4, height - 4, height * 0.43);
    ctx.fillStyle = 'rgba(255,255,255,0.085)';
    ctx.fill();
    ctx.strokeStyle = `${theme.hex1}bb`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${Math.max(12, Math.min(height * 0.31, width * 0.11))}px Segoe UI, sans-serif`;
    ctx.fillText(label, width / 2, height * 0.43);
    if (detail) {
      ctx.fillStyle = theme.hex1;
      ctx.font = `600 ${Math.max(10, height * 0.16)}px Segoe UI, sans-serif`;
      ctx.fillText(detail, width / 2, height * 0.75);
    }
  }

  function addGlassCard(group, item, x, y, dimensions) {
    let flipped = false;
    const mesh = LiquidGlassEngine.createWidget({
      w: dimensions.w,
      h: dimensions.h,
      thickness: 0.34,
      squircle: 0.34,
      pxScale: 150,
      isButton: true,
      tintAlpha: 0.12,
      drawFront: (ctx, w, h, theme) => drawLensFace(ctx, w, h, theme, item, false),
      drawBack: (ctx, w, h, theme) => drawLensFace(ctx, w, h, theme, item, true),
      onClick: function () {
        if (!flipped) {
          flipped = true;
          this.userData.flip();
          LiquidGlassEngine.triggerWave(0.55);
          return;
        }
        navigateTo(item.href);
      },
    });
    mesh.position.set(x, y, 0);
    if (dimensions.scale) mesh.scale.setScalar(dimensions.scale);
    group.add(mesh);
    return mesh;
  }

  function addActionButton(group, label, detail, href, x, y, width, height) {
    const mesh = LiquidGlassEngine.createWidget({
      w: width,
      h: height,
      thickness: 0.24,
      squircle: 0.74,
      pxScale: 170,
      isButton: true,
      tintAlpha: 0.20,
      drawFront: (ctx, w, h, theme) => drawAction(ctx, w, h, theme, label, detail),
      onClick: () => navigateTo(href),
    });
    mesh.position.set(x, y, 0.03);
    group.add(mesh);
    return mesh;
  }

  function stationLayout(items, group, stationIndex) {
    const mobile = mobileQuery.matches;
    const compact = compactQuery.matches;
    const columns = mobile ? 2 : 2;
    const width = mobile ? 1.45 : (compact ? 1.72 : 2.08);
    const height = mobile ? 1.16 : (compact ? 1.25 : 1.42);
    const scale = mobile ? 0.90 : 1;
    const xs = mobile ? [-0.80, 0.80] : (compact ? [-3.55, -1.62] : [-4.62, -2.25]);
    const ys = mobile ? [1.50, 0.12, -1.28] : [1.55, 0.0, -1.55];
    items.forEach((item, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      addGlassCard(group, item, xs[col], ys[row] ?? -1.55, { w: width, h: height, scale });
    });
  }

  function clearFeedLensCards() {
    if (typeof LiquidGlassEngine.removeWidget === 'function') {
      dynamicWidgets.forEach((mesh) => LiquidGlassEngine.removeWidget(mesh));
    } else {
      dynamicWidgets.forEach((mesh) => { if (mesh.parent) mesh.parent.remove(mesh); });
    }
    dynamicWidgets = [];
  }

  function renderFeedLensCards() {
    const view = document.getElementById('view');
    if (!view || !dynamicGroup) return;
    const rows = [...view.querySelectorAll('.list > .row')];
    if (!rows.length) {
      if (!view.querySelector('.hint') && !view.querySelector('.empty')) return;
      clearFeedLensCards();
      return;
    }

    clearFeedLensCards();
    const mobile = mobileQuery.matches;
    const compact = compactQuery.matches;
    const width = mobile ? 1.44 : (compact ? 1.70 : 2.04);
    const height = mobile ? 1.12 : (compact ? 1.22 : 1.40);
    const xs = mobile ? [-0.78, 0.78] : (compact ? [-3.48, -1.58] : [-4.54, -2.22]);
    const ys = mobile ? [1.46, 0.10, -1.27] : [1.53, 0, -1.53];

    rows.slice(0, 6).forEach((row, index) => {
      const title = row.querySelector('.row-title')?.textContent?.trim() || 'Публикация CHEATLAB';
      const meta = row.querySelector('.row-meta')?.textContent?.replace(/\s+/g, ' ')?.trim() || 'Публикация пользователя';
      const tags = row.querySelector('.tags')?.textContent?.replace(/\s+/g, ' ')?.trim() || '';
      const game = row.querySelector('.row-game')?.textContent?.replace(/\s+/g, ' ')?.trim() || '';
      const item = {
        title,
        kicker: `ПУБЛИКАЦИЯ ${String(index + 1).padStart(2, '0')}`,
        summary: meta,
        details: [meta, game, tags].filter(Boolean).join(' · ') || 'Открой публикацию, чтобы увидеть исходный материал и вложения.',
      };
      const href = row.getAttribute('href') || row.href;
      let flipped = false;
      const mesh = LiquidGlassEngine.createWidget({
        w: width,
        h: height,
        thickness: 0.34,
        squircle: 0.34,
        pxScale: 150,
        isButton: true,
        tintAlpha: 0.12,
        drawFront: (ctx, w, h, theme) => drawLensFace(ctx, w, h, theme, item, false),
        drawBack: (ctx, w, h, theme) => drawLensFace(ctx, w, h, theme, item, true),
        onClick: function () {
          if (!flipped) {
            flipped = true;
            this.userData.flip();
            LiquidGlassEngine.triggerWave(0.55);
            return;
          }
          if (href) navigateTo(href);
        },
      });
      const col = index % 2;
      const line = Math.floor(index / 2);
      mesh.position.set(xs[col], ys[line], 0);
      dynamicGroup.add(mesh);
      dynamicWidgets.push(mesh);
    });

    const pathname = location.pathname.replace(/\/+$/, '');
    if (/(^|\/)(scripts|apps|pastes|images|videos|files|search|games\/\d+)$/.test(pathname)) {
      LiquidGlassEngine.flyTo(4);
    }
  }

  function observeFeedCards() {
    const view = document.getElementById('view');
    if (!view || typeof MutationObserver === 'undefined') return;
    const schedule = () => {
      if (feedRenderQueued) return;
      feedRenderQueued = true;
      requestAnimationFrame(() => {
        feedRenderQueued = false;
        renderFeedLensCards();
      });
    };
    feedObserver = new MutationObserver(schedule);
    feedObserver.observe(view, { childList: true, subtree: true, characterData: true });
    schedule();
    window.addEventListener('resize', schedule, { passive: true });
  }

  function createMobileRouteBar() {
    const nav = document.createElement('nav');
    nav.className = 'liquid-mobile-nav';
    nav.setAttribute('aria-label', 'Разделы CHEATLAB');
    ROUTES.forEach((item) => {
      const a = document.createElement('a');
      a.href = resolveAppHref(item.href);
      a.textContent = item.label;
      nav.append(a);
    });
    const home = document.createElement('a');
    home.href = resolveAppHref('/');
    home.textContent = 'Главная';
    nav.prepend(home);
    document.body.append(nav);

    const accessNav = document.createElement('nav');
    accessNav.className = 'liquid-access-nav';
    accessNav.setAttribute('aria-label', 'Доступ к разделам CHEATLAB');
    [{ label: 'Главная', href: '/' }, ...ROUTES].forEach((item) => {
      const a = document.createElement('a');
      a.href = resolveAppHref(item.href);
      a.textContent = item.label;
      accessNav.append(a);
    });
    document.body.append(accessNav);
  }

  function mountExistingSiteChrome() {
    document.body.classList.add('liquid-glass-ready', 'liquid-spa');
    const rail = document.querySelector('.rail');
    const account = document.getElementById('accountSlot');
    const actions = document.querySelector('.topbar-actions');
    if (account && actions && !actions.contains(account)) {
      account.classList.add('liquid-account-slot');
      actions.prepend(account);
    }
    if (rail) rail.setAttribute('aria-hidden', 'true');
    const main = document.querySelector('.main');
    if (main) main.classList.add('liquid-content-shell');
    const view = document.getElementById('view');
    if (view) view.classList.add('liquid-view');
  }

  function mountStandaloneChrome() {
    document.body.classList.add('liquid-glass-ready', 'liquid-standalone');
    const content = document.querySelector('.spn-wrap, .tw, body > main, main');
    if (content) {
      content.classList.add('liquid-standalone-content');
      if (content.querySelector('#make')) content.classList.add('liquid-key-panel');
      if (content.querySelector('#actions') && content.querySelector('#status')) content.classList.add('liquid-auth-panel');
    }
  }

  function buildScene() {
    const canvas = document.createElement('canvas');
    canvas.id = 'liquid-glass-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);

    LiquidGlassEngine.setNav = LiquidGlassEngine.setupHUD;
    LiquidGlassEngine.init(canvas);

    const groups = STATIONS.map((station, index) => LiquidGlassEngine.addStation(-13 * index));
    dynamicGroup = groups[4];
    LiquidGlassEngine.setNav('CHEATLAB', STATIONS.map((station) => station.title));

    const home = groups[0];
    const mobile = mobileQuery.matches;
    const hero = LiquidGlassEngine.createWidget({
      w: mobile ? 2.75 : (compactQuery.matches ? 3.65 : 4.65),
      h: mobile ? 1.62 : 2.52,
      thickness: 0.46,
      squircle: 0.28,
      pxScale: 160,
      tintAlpha: 0.10,
      drawFront: (ctx, w, h, theme) => drawHero(ctx, w, h, theme, false),
      drawBack: (ctx, w, h, theme) => drawHero(ctx, w, h, theme, true),
    });
    hero.position.set(mobile ? 0 : (compactQuery.matches ? -2.62 : -3.30), mobile ? 1.82 : 0.18, 0);
    home.add(hero);

    const buttonW = mobile ? 1.35 : 2.02;
    const buttonH = mobile ? 0.55 : 0.72;
    addActionButton(home, 'ОПУБЛИКОВАТЬ', 'НОВАЯ ПУБЛИКАЦИЯ', '/new', mobile ? -0.74 : -4.52, mobile ? 0.62 : -2.03, buttonW, buttonH);
    addActionButton(home, 'ОТКРЫТЬ КАТАЛОГ', 'СКРИПТЫ И МЕДИА', '/scripts', mobile ? 0.74 : -2.08, mobile ? 0.62 : -2.03, buttonW, buttonH);

    const blobA = LiquidGlassEngine.createMorphBlob(mobile ? 0.27 : 0.38);
    blobA.position.set(mobile ? 1.16 : -0.34, mobile ? 2.30 : 2.00, -0.85);
    home.add(blobA);
    const blobB = LiquidGlassEngine.createMorphBlob(mobile ? 0.17 : 0.24);
    blobB.position.set(mobile ? -1.20 : -5.12, mobile ? 0.12 : -2.70, -0.65);
    home.add(blobB);

    stationLayout(STATIONS[1].cards, groups[1], 1);
    stationLayout(STATIONS[2].cards, groups[2], 2);
    stationLayout(STATIONS[3].cards, groups[3], 3);

    LiquidGlassEngine.setDispersion(1.0);
    LiquidGlassEngine.flyTo(0);
    createMobileRouteBar();
    observeFeedCards();

    window.__cheatlabLiquidStation = 0;
    window.addEventListener('cheatlab:glass-station', (event) => {
      const index = Number(event.detail && event.detail.index);
      if (Number.isInteger(index)) window.__cheatlabLiquidStation = Math.max(0, Math.min(4, index));
    });

    window.addEventListener('cheatlab:glass-theme', (event) => {
      const key = event.detail && event.detail.key;
      if (!THEME_KEYS.includes(key)) return;
      document.documentElement.dataset.glassTheme = key;
      try { localStorage.setItem('cheatlab.liquid-glass-theme', key); } catch {}
    });

    let savedTheme = 'ice';
    try {
      const stored = localStorage.getItem('cheatlab.liquid-glass-theme');
      if (THEME_KEYS.includes(stored)) savedTheme = stored;
    } catch {}
    LiquidGlassEngine.setTheme(Math.max(0, THEME_KEYS.indexOf(savedTheme)));

    window.addEventListener('wheel', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.liquid-mobile-nav, .liquid-access-nav, .topbar, input, textarea, select, [contenteditable="true"]')) return;

      const scrollHost = target?.closest('.liquid-view, .liquid-standalone-content');
      const direction = Math.sign(event.deltaY);
      const atTop = scrollHost && scrollHost.scrollTop <= 1 && direction < 0;
      const atBottom = scrollHost && scrollHost.scrollTop + scrollHost.clientHeight >= scrollHost.scrollHeight - 2 && direction > 0;
      const canFly = !scrollHost || atTop || atBottom;

      if (Math.abs(event.deltaY) > 18) {
        LiquidGlassEngine.triggerWave(Math.min(1.1, Math.abs(event.deltaY) / 700));
        if (canFly && direction) {
          const current = Number.isInteger(window.__cheatlabLiquidStation) ? window.__cheatlabLiquidStation : 0;
          const next = Math.max(0, Math.min(4, current + direction));
          if (next !== current) {
            window.__cheatlabLiquidStation = next;
            LiquidGlassEngine.flyTo(next);
          }
        }
      }
    }, { passive: true });

    window.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], .liquid-mobile-nav, .liquid-access-nav')) return;

      const direction = event.key === 'PageDown' || event.key === 'ArrowDown' ? 1
        : event.key === 'PageUp' || event.key === 'ArrowUp' ? -1 : 0;
      if (!direction) return;

      const scrollHost = target?.closest('.liquid-view, .liquid-standalone-content');
      if (scrollHost) {
        const atTop = scrollHost.scrollTop <= 1 && direction < 0;
        const atBottom = scrollHost.scrollTop + scrollHost.clientHeight >= scrollHost.scrollHeight - 2 && direction > 0;
        if (!atTop && !atBottom) return;
      }

      const current = Number.isInteger(window.__cheatlabLiquidStation) ? window.__cheatlabLiquidStation : 0;
      const next = Math.max(0, Math.min(4, current + direction));
      if (next !== current) {
        event.preventDefault();
        window.__cheatlabLiquidStation = next;
        LiquidGlassEngine.flyTo(next);
      }
    });
  }

  function start() {
    if (typeof window.THREE === 'undefined' || typeof window.LiquidGlassEngine === 'undefined') {
      document.body.classList.add('liquid-glass-fallback');
      return;
    }
    try {
      if (document.querySelector('.app')) mountExistingSiteChrome();
      else mountStandaloneChrome();
      buildScene();
    } catch (error) {
      console.error('[CHEATLAB Liquid Glass] Не удалось запустить 3D-сцену:', error);
      document.getElementById('liquid-glass-canvas')?.remove();
      document.body.classList.add('liquid-glass-fallback');
      document.body.classList.remove('liquid-spa', 'liquid-standalone', 'liquid-glass-ready');
      const rail = document.querySelector('.rail');
      const account = document.getElementById('accountSlot');
      if (rail) rail.removeAttribute('aria-hidden');
      const accountHome = rail?.querySelector('.rail-account');
      if (account && accountHome && !accountHome.contains(account)) accountHome.append(account);
      document.querySelector('.liquid-mobile-nav')?.remove();
      document.querySelector('.liquid-access-nav')?.remove();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();