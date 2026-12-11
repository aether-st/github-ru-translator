/**
 * test/e2e-jsdom.mjs
 * ---------------------------------------------------------------------------
 * Полноценный E2E-тест БЕЗ браузера и БЕЗ установки расширения.
 *
 * Что происходит:
 *   1. Поднимается крошечный статический HTTP-сервер на 127.0.0.1 (stdlib).
 *   2. В headless-DOM (jsdom) открывается test/manual-test.html, который
 *      подменяет chrome.* заглушкой и подключает НАСТОЯЩИЕ
 *      shared/glossary.js, shared/engines.js, content.js и styles.css.
 *   3. Страница сама прогоняет 29 проверок (перевод, сохранение Markdown,
 *      кнопки, переключение оригинал/перевод, откат) и отдаёт отчёт в
 *      window.__ghruvTestReport.
 *
 * Требуется jsdom (только для тестов):  npm install
 * Запуск:                               npm run test:e2e
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

let JSDOM;
let VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = await import('jsdom'));
} catch (error) {
  console.error('Не найден jsdom. Установите зависимости: npm install');
  process.exit(3);
}

/* ------------------------------------------------ микро-сервер статики */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8'
};

function startServer(dir) {
  const server = http.createServer((request, response) => {
    const urlPath = decodeURIComponent((request.url || '/').split('?')[0]);
    const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
    const filePath = path.join(dir, safe);
    if (!filePath.startsWith(dir)) {
      response.writeHead(403).end('forbidden');
      return;
    }
    fs.readFile(filePath, (error, data) => {
      if (error) {
        response.writeHead(404).end('not found');
        return;
      }
      response.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      response.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/* --------------------------------------------------------------- прогон */
const { server, port } = await startServer(root);
const url = 'http://127.0.0.1:' + port + '/test/manual-test.html';

const logs = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => logs.push('jsdomError: ' + (e && (e.stack || e.message))));
virtualConsole.on('error', (...args) => logs.push('console.error: ' + args.join(' ')));
virtualConsole.on('warn', (...args) => logs.push('console.warn: ' + args.join(' ')));

let dom;
let failed = 0;
try {
  dom = await JSDOM.fromURL(url, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole
  });

  const { window } = dom;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !window.__ghruvTestReport) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const report = window.__ghruvTestReport;
  if (!report) {
    console.error('Отчёт не получен. Логи страницы:');
    logs.forEach((line) => console.error('  ' + line));
    failed = 1;
  } else {
    console.log('\nE2E в headless-DOM (реальные content.js, shared/*, styles.css):\n');
    for (const check of report.checks) {
      console.log('  ' + (check.ok ? '✔' : '✘') + ' ' + check.name + (check.detail ? '  → ' + check.detail : ''));
    }
    console.log('\nПройдено: ' + report.passed + ', провалено: ' + report.failed);
    if (report.failed) console.log('Провалы: ' + report.failedNames.join('; '));
    failed = report.failed;
  }

  if (logs.length) {
    console.log('\nЛоги страницы (первые 10):');
    logs.slice(0, 10).forEach((line) => console.log('  ' + line));
  }
} catch (error) {
  console.error('E2E упал: ' + ((error && error.stack) || error));
  failed = 1;
} finally {
  if (dom) dom.window.close();
  server.close();
}

process.exit(failed ? 1 : 0);
