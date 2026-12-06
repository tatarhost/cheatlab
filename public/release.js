/* CHEATLAB release notes and version policy.
   Bugfix: increment patch 11..99, then carry into minor and reset patch to 0.
   Feature release: increment minor and keep the patch sequence, e.g. 1.1.11 -> 1.2.11. */
(() => {
  const release = {
    version: '1.2.21',
    title: 'PocketTube Web для M5StickS3',
    changes: [
      'Полностью обновлена визуальная система CHEATLAB: навигация, поиск, списки, панели, формы, чат и почта.',
      'Классическая чёрно-белая тема стала чище и выразительнее; Frutiger Aero осталась отдельной альтернативой.',
      'Анимации стали короче и осмысленнее: переход между разделами вместо каскада эффектов на каждом элементе.',
      'Улучшена мобильная компоновка, нижняя прокручиваемая навигация и безопасные отступы.',
      'Добавлена веб-страница PocketTube: YouTube в браузере и передача видеокадров на M5StickS3 без APK.',
      'CHEATLAB Mac OS обновлена до версии 2.4.0: добавлены CORS и подключение веб-клиента к локальному стику.',
      'Предыдущие кадры не ставятся в очередь и не записываются во Flash; поддерживаемые браузеры передают до 6 кадров в секунду.'
    ]
  };
  const key = 'cheatlab.release.seen';
  try { if (localStorage.getItem(key) === release.version) return; } catch {}
  const backdrop = document.createElement('div');
  backdrop.className = 'cl-release-backdrop';
  backdrop.setAttribute('role', 'presentation');
  const dialog = document.createElement('section');
  dialog.className = 'cl-release-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'cl-release-title');
  const kicker = document.createElement('div');
  kicker.className = 'cl-release-kicker';
  kicker.textContent = 'CHEATLAB • ЧТО НОВОГО';
  const title = document.createElement('h2');
  title.className = 'cl-release-version';
  title.id = 'cl-release-title';
  title.textContent = 'Версия ' + release.version;
  const subtitle = document.createElement('p');
  subtitle.textContent = release.title;
  const list = document.createElement('ul');
  list.className = 'cl-release-list';
  for (const change of release.changes) {
    const item = document.createElement('li');
    item.textContent = change;
    list.appendChild(item);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'cl-release-close';
  close.textContent = 'Понятно';
  const dismiss = () => {
    try { localStorage.setItem(key, release.version); } catch {}
    backdrop.remove();
  };
  close.addEventListener('click', dismiss);
  backdrop.addEventListener('click', event => { if (event.target === backdrop) dismiss(); });
  dialog.append(kicker, title, subtitle, list, close);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
  close.focus();
  document.addEventListener('keydown', function onKey(event) {
    if (event.key !== 'Escape') return;
    dismiss();
    document.removeEventListener('keydown', onKey);
  });
})();
