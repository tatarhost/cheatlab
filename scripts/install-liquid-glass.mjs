import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const publicDir = resolve(root, 'public');
const pages = [
  'index.html',
  'spinog.html',
  'tiktok-wrapped.html',
  'pockettube.html',
  'launcher-key.html',
  'app-authorize.html',
];

const stylesheet = '  <link rel="stylesheet" href="liquid-glass.css?v=1" data-liquid-glass-install="stylesheet">';
const scripts = [
  '  <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js" data-liquid-glass-install="three"></script>',
  `  <script data-liquid-glass-install="three-fallback">if (!window.THREE) document.write('<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js"><\\/script>');</script>`,
  '  <script src="liquid-glass-engine.js?v=1" data-liquid-glass-install="engine"></script>',
  '  <script src="liquid-glass.js?v=1" data-liquid-glass-install="site"></script>',
].join('\n');

async function patchPage(file) {
  const path = resolve(publicDir, file);
  let html;
  try {
    html = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(`Не удалось прочитать public/${file}: ${error.message}`);
  }

  let changed = false;
  if (!html.includes('data-liquid-glass-install="stylesheet"')) {
    const headClose = html.toLowerCase().lastIndexOf('</head>');
    if (headClose < 0) throw new Error(`В public/${file} не найден </head>`);
    html = `${html.slice(0, headClose)}\n${stylesheet}\n${html.slice(headClose)}`;
    changed = true;
  }

  if (!html.includes('data-liquid-glass-install="site"')) {
    const bodyClose = html.toLowerCase().lastIndexOf('</body>');
    if (bodyClose < 0) throw new Error(`В public/${file} не найден </body>`);
    html = `${html.slice(0, bodyClose)}\n${scripts}\n${html.slice(bodyClose)}`;
    changed = true;
  }

  if (changed) await writeFile(path, html, 'utf8');
  return { file, changed };
}

for (const file of pages) {
  const result = await patchPage(file);
  process.stdout.write(`${result.changed ? 'UPDATED' : 'OK      '} public/${result.file}\n`);
}

process.stdout.write('\nLiquid Glass подключён. Исходные app.js, Worker API и маршруты не изменялись.\n');