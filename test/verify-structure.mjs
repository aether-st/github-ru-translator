/**
 * test/verify-structure.mjs
 * ---------------------------------------------------------------------------
 * Структурная проверка расширения: манифесты, наличие всех файлов,
 * корректность путей, порядок подгрузки скриптов, отсутствие инлайновых
 * обработчиков в HTML (их запрещает CSP Manifest V3).
 *
 * Запуск:  node test/verify-structure.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

let errors = 0;
let checks = 0;

function ok(message) {
  checks++;
  console.log('  ✔ ' + message);
}
function fail(message) {
  checks++;
  errors++;
  console.error('  ✘ ' + message);
}
function exists(relPath) {
  return fs.existsSync(path.join(root, relPath));
}

/**
 * Убирает комментарии, чтобы проверки «в коде не осталось X» не срабатывали
 * на пояснениях вида «здесь больше нет chrome.offscreen».
 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

/* ------------------------------------------------------------ 1. манифесты */
for (const manifestName of ['manifest.json', 'manifest.firefox.json']) {
  console.log('\n' + manifestName + ':');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(root, manifestName), 'utf8'));
    ok('корректный JSON');
  } catch (error) {
    fail('не удалось разобрать: ' + error.message);
    continue;
  }

  if (manifest.manifest_version === 3) ok('manifest_version = 3');
  else fail('manifest_version должен быть 3');

  const referenced = new Set();
  if (manifest.background) {
    if (manifest.background.service_worker) referenced.add(manifest.background.service_worker);
    (manifest.background.scripts || []).forEach((s) => referenced.add(s));
  }
  if (manifest.action && manifest.action.default_popup) referenced.add(manifest.action.default_popup);
  (manifest.content_scripts || []).forEach((cs) => {
    (cs.js || []).forEach((s) => referenced.add(s));
    (cs.css || []).forEach((s) => referenced.add(s));
  });
  Object.values(Object.assign({}, manifest.icons, manifest.action && manifest.action.default_icon))
    .forEach((p) => referenced.add(p));

  let missing = 0;
  for (const file of referenced) {
    if (!exists(file)) {
      fail('файл из манифеста не найден: ' + file);
      missing++;
    }
  }
  if (!missing) ok('все ' + referenced.size + ' файлов из манифеста существуют');

  const contentScript = (manifest.content_scripts || [])[0];
  if (contentScript && contentScript.js && contentScript.js[0] === 'shared/glossary.js') {
    ok('глоссарий подключён к content script до content.js');
  } else {
    fail('shared/glossary.js должен идти первым в content_scripts.js');
  }

  const csp = manifest.content_security_policy && manifest.content_security_policy.extension_pages;
  if (!csp || !/unsafe-inline/.test(csp)) ok('CSP не разрешает инлайновые скрипты');
  else fail('CSP содержит unsafe-inline');
}

/* ------------------------------------------- 2. Firefox-специфичные отличия */
console.log('\nОтличия Firefox-манифеста:');
const chromeManifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const firefoxManifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.firefox.json'), 'utf8'));
if (firefoxManifest.background.scripts && !firefoxManifest.background.service_worker) {
  ok('использует background.scripts (Firefox не умеет service_worker)');
} else {
  fail('Firefox-манифест должен использовать background.scripts');
}
if (!(firefoxManifest.permissions || []).includes('offscreen')) ok('без permissions.offscreen (в Firefox его нет)');
else fail('offscreen не поддерживается в Firefox');
if (!firefoxManifest.background.service_worker) ok('Firefox-манифест не содержит background.service_worker');
else fail('Firefox упадёт с «background.service_worker is currently disabled»');
if (!chromeManifest.background.scripts) ok('Chrome-манифест не содержит background.scripts');
else fail('Chrome MV3 не поддерживает background.scripts');
if (!firefoxManifest.content_security_policy) ok('Firefox-манифест без content_security_policy (по умолчанию та же политика)');
else fail('Firefox-манифест не должен переопределять CSP');
if (firefoxManifest.browser_specific_settings && firefoxManifest.browser_specific_settings.gecko) {
  ok('задан browser_specific_settings.gecko');
} else {
  fail('нет browser_specific_settings.gecko');
}
if (!(chromeManifest.permissions || []).includes('offscreen')) ok('Chrome-манифест без permissions.offscreen (движок только словарный)');
else fail('permissions.offscreen больше не нужен — удалите его');
if (chromeManifest.background.service_worker === 'background.js') ok('Chrome использует service worker');
else fail('Chrome-манифест должен использовать service_worker');

/* ------------------------------------------- 3.4 Версии и разрешения ------ */
console.log('\nВерсии и лишние разрешения:');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const versions = {
  'manifest.json': chromeManifest.version,
  'manifest.firefox.json': firefoxManifest.version,
  'package.json': pkg.version,
  'package-lock.json': lock.version
};
const uniqueVersions = [...new Set(Object.values(versions))];
if (uniqueVersions.length === 1) ok('версия совпадает во всех файлах: ' + uniqueVersions[0]);
else fail('версии разошлись: ' + JSON.stringify(versions));

for (const [manifestName, manifest] of [['manifest.json', chromeManifest], ['manifest.firefox.json', firefoxManifest]]) {
  const hosts = (manifest.host_permissions || []).join(' ');
  if (/localhost|127\.0\.0\.1/.test(hosts)) {
    fail(manifestName + ': разрешение на localhost/127.0.0.1 больше не нужно — в коде нет сети');
  } else {
    ok(manifestName + ': нет разрешений на localhost/127.0.0.1');
  }
}

/* ------------------------------------------- 3.5 Лимиты магазинов ---------- */
// Chrome Web Store и addons.mozilla.org отклоняют загрузку, если превысить эти
// поля. Именно на этом падала загрузка в AMO: «/name must NOT have more than
// 45 characters». Проверяем оба манифеста, чтобы это не вернулось.
console.log('\nЛимиты магазинов (Chrome и AMO):');
const FIELD_LIMITS = { name: 45, short_name: 12, description: 132 };
for (const [manifestName, manifest] of [['manifest.json', chromeManifest], ['manifest.firefox.json', firefoxManifest]]) {
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = String(manifest[field] || '');
    if (value.length <= limit) ok(`${manifestName}: ${field} — ${value.length} из ${limit}`);
    else fail(`${manifestName}: ${field} длиннее ${limit} символов (${value.length})`);
  }
}

// Декларация сбора данных появилась только в Firefox 140: если её добавить при
// strict_min_version ниже, линтер Mozilla выдаёт предупреждение о неподдерживаемом
// ключе. Проверяем, что одно согласовано с другим.
const gecko = (firefoxManifest.browser_specific_settings || {}).gecko || {};
const minVersion = parseFloat(String(gecko.strict_min_version || '0'));
const consent = gecko.data_collection_permissions;
// AMO отклоняет загрузку с ошибкой «The "data_collection_permissions" property
// is missing» — поле обязательно, а не желательно.
if (!consent) {
  fail('AMO требует browser_specific_settings.gecko.data_collection_permissions');
} else if (minVersion < 140) {
  // Поле поддерживается только с Firefox 140: при меньшем минимуме линтер
  // ругается на неподдерживаемый ключ, а старые версии его игнорируют.
  fail(`data_collection_permissions требует Firefox 140+, а strict_min_version = ${minVersion}`);
} else {
  const required = (consent || {}).required || [];
  if (required.length === 1 && required[0] === 'none') {
    ok('Объявление о сборе данных: none (Firefox ' + minVersion + '+)');
  } else {
    fail('Расширение ничего не собирает — в required должно быть только "none"');
  }

  // На Android то же поле появилось только в 142, поэтому у платформы свой
  // минимум: без него AMO показывает предупреждение о неподдерживаемом ключе.
  const androidMin = parseFloat(String(((firefoxManifest.browser_specific_settings || {}).gecko_android || {}).strict_min_version || '0'));
  if (androidMin >= 142) ok('Firefox для Android: минимум ' + androidMin + ' (нужен 142+)');
  else fail('Для Android нужен strict_min_version 142+ (gecko_android), сейчас ' + (androidMin || 'не задан'));
}

/* ------------------------------------------- 3.5 CSS переключения и подсветки */
console.log('\nCSS (переключение оригинал/перевод):');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const cssExpectations = [
  [/\.ghruv-src\s*\{[^}]*display:\s*none/, 'оригинал скрыт, пока показан перевод'],
  [/\[data-ghruv-mode='src'\]\s*\.ghruv-src[\s\S]{0,90}display:\s*inline/, 'режим блока показывает оригинал'],
  [/\[data-ghruv-mode='src'\]\s*\.ghruv-dst[\s\S]{0,90}display:\s*none/, 'режим блока скрывает перевод'],
  [/html\.ghruv-show-src\s+\.ghruv-dst[\s\S]{0,90}display:\s*none/, 'глобальный режим скрывает перевод'],
  [/\.ghruv-blockbtn\s*\{[^}]*position:\s*absolute/, 'кнопка блока позиционирована в углу'],
  [/\.ghruv-selbtn\s*\{[^}]*position:\s*fixed/, 'кнопка выделения следует за выделением'],
  [/\.ghruv-popover\s*\{/, 'есть стили поповера'],
  [/\.ghruv-toast\s*\{/, 'есть стили тоста'],
  [/prefers-color-scheme:\s*dark/, 'есть тёмная тема']
];
for (const [pattern, label] of cssExpectations) {
  if (pattern.test(css)) ok(label);
  else fail('в styles.css нет правила: ' + label);
}

/* ------------------------------------------------------- 4. HTML без инлайна */
console.log('\nHTML (CSP Manifest V3):');
for (const htmlFile of ['popup.html']) {
  const html = fs.readFileSync(path.join(root, htmlFile), 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail(htmlFile + ': найден инлайновый <script>');
  else ok(htmlFile + ': нет инлайновых <script>');

  if (/\son[a-z]+\s*=/i.test(html)) fail(htmlFile + ': найден инлайновый обработчик on*=')
  else ok(htmlFile + ': нет инлайновых обработчиков');
}

if (!fs.existsSync(path.join(root, 'offscreen'))) ok('папка offscreen удалена (движок только словарный)');
else fail('папка offscreen должна быть удалена');

/* ------------------------------------ 5. Только словарь: нет внешних движков */
console.log('\nДвижок перевода (только локальный словарь):');
const engines = fs.readFileSync(path.join(root, 'shared/engines.js'), 'utf8');
const enginesCode = stripComments(engines);
const popupJs = fs.readFileSync(path.join(root, 'popup.js'), 'utf8');
const backgroundJs = fs.readFileSync(path.join(root, 'background.js'), 'utf8');

const mustBeGone = [
  [/chrome\.offscreen|createDocument|getContexts/, 'chrome.offscreen API'],
  [/Translator\.create|window\.Translator|\bai\.translator/, 'встроенный ML-переводчик'],
  [/libretranslate|libreUrl|127\.0\.0\.1:5000/i, 'LibreTranslate'],
  [/ollama|11434/i, 'Ollama'],
  [/chrome\.i18n/, 'chrome.i18n'],
  [/Ни один движок/, 'сообщение «Ни один движок не сработал»']
];
for (const [pattern, label] of mustBeGone) {
  if (!pattern.test(enginesCode)) ok('в engines.js нет: ' + label);
  else fail('в engines.js остался код: ' + label);
}

const mustExist = [
  [engines, /detectFirefox/, 'определение Firefox (typeof browser)'],
  [engines, /FIREFOX_ENGINE_IDS\s*=\s*\[ENGINE_ID\]/, 'в Firefox список движков = только словарь'],
  [engines, /normalizeEngineId/, 'приведение устаревших id движков к словарю'],
  [engines, /async function run/, 'единственная точка запуска перевода'],
  [engines, /passthrough: true/, 'гарантированный откат к оригиналу вместо ошибки'],
  [backgroundJs, /Engines\.normalizeEngineId/, 'background приводит движок к доступному'],
  [backgroundJs, /degraded/, 'background отдаёт флаг degraded вместо ошибки'],
  [backgroundJs, /ghruv:engines:catalog/, 'каталог движков для popup'],
  [popupJs, /ghruv:engines:catalog/, 'popup читает каталог движков'],
  [popupJs, /onlyOne|engines\.length <= 1/, 'popup блокирует выбор, если движок один'],
  [popupJs, /fxNote/, 'popup объясняет, почему в Firefox только словарь']
];
for (const [source, pattern, label] of mustExist) {
  if (pattern.test(source)) ok(label);
  else fail('не найдено: ' + label);
}

// В попапе не должно остаться полей удалённых движков.
for (const deadId of ['libreUrl', 'libreApiKey', 'ollamaUrl', 'ollamaModel']) {
  if (!popupJs.includes(deadId) && !fs.readFileSync(path.join(root, 'popup.html'), 'utf8').includes(deadId)) {
    ok('нет поля ' + deadId);
  } else {
    fail('осталось поле удалённого движка: ' + deadId);
  }
}

/* ---------------------------------- 6. Словарь: базовые термины разработчика */
console.log('\nСловарь терминов:');
const glossaryJs = fs.readFileSync(path.join(root, 'shared/glossary.js'), 'utf8');
const requiredTerms = ['commit', 'push', 'pull', 'branch', 'merge', 'node', 'asset',
  'sprite', 'rigidbody', 'signal', 'slot', 'Godot', 'GDScript', 'Python', 'shader',
  // ключевые слова языков: они не должны переводиться на страницах с кодом
  'await', 'async', 'const', 'true', 'false', 'null', 'def', 'int', 'let', 'var'];
const missingTerms = requiredTerms.filter((term) => !new RegExp("source: '" + term + "'").test(glossaryJs));
if (!missingTerms.length) ok('все запрошенные термины есть: ' + requiredTerms.join(', '));
else fail('нет терминов в glossary.js: ' + missingTerms.join(', '));

const wordsStart = enginesCode.indexOf('const WORDS = {');
const wordsBlock = enginesCode.slice(wordsStart, enginesCode.indexOf('\n  };', wordsStart));
const wordCount = (wordsBlock.match(/[A-Za-z_][A-Za-z0-9_]*\s*:\s*'/g) || []).length;
// Порог поднят вместе с расширением словаря по корпусу реальных README:
// 1191 слово (было 782). Если словарь внезапно усохнет — проверка это заметит.
if (wordCount > 1000) ok('словарь движка расширен: ' + wordCount + ' слов');
else fail('словарь движка подозрительно мал: ' + wordCount + ' слов');

/* ------------------------------------------ 7. возможности content.js ------ */
console.log('\nКлючевые возможности content.js:');
const content = fs.readFileSync(path.join(root, 'content.js'), 'utf8');
const contentExpectations = [
  [/MutationObserver/, 'следит за SPA-перерисовками (MutationObserver)'],
  [/ghruv-src/, 'создаёт скрытый оригинал (span.ghruv-src)'],
  [/ghruv-dst/, 'создаёт перевод (span.ghruv-dst)'],
  [/ghruv-blockbtn/, 'добавляет кнопку к блоку текста'],
  [/translateSelection/, 'переводит выделенный текст'],
  [/contenteditable/, 'не лезет в поля редактирования'],
  [/response\.degraded/, 'обрабатывает degraded как предупреждение, а не ошибку']
];
for (const [pattern, label] of contentExpectations) {
  if (pattern.test(content)) ok(label);
  else fail('в content.js не найдено: ' + label);
}

/* --------------------------- 8.5 id попапа: HTML ↔ popup.js ---------------- */
console.log('\nСоответствие id в popup.html и popup.js:');
const popupHtml = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
const htmlIds = new Set((popupHtml.match(/id="([^"]+)"/g) || []).map((m) => m.slice(4, -1)));
// Прямые обращения $( 'id' ) — по ним ищем «битые» id.
const directIds = new Set((popupJs.match(/\$\('([^']+)'\)/g) || []).map((m) => m.slice(3, -2)));
// Плюс id из списков CHECKBOXES/SELECTS — по ним ищем «мёртвые» id в HTML.
const quotedIds = new Set((popupJs.match(/'([a-zA-Z][A-Za-z0-9]*)'/g) || []).map((m) => m.slice(1, -1)));
const referencedIds = new Set([...directIds, ...[...quotedIds].filter((id) => htmlIds.has(id))]);

const orphanIds = [...directIds].filter((id) => !htmlIds.has(id));
if (!orphanIds.length) ok('все ' + directIds.size + ' элементов из popup.js есть в popup.html');
else fail('popup.js обращается к отсутствующим id: ' + orphanIds.join(', '));

const unusedIds = [...htmlIds].filter((id) => !referencedIds.has(id));
if (!unusedIds.length) ok('в popup.html нет «мёртвых» id (' + htmlIds.size + ' элементов)');
else fail('в popup.html остались неиспользуемые id: ' + unusedIds.join(', '));

/* ---------------------------------------- 9. документация ------------------ */
console.log('\nДокументация (ссылки и оглавление):');

/** Slug по правилам GitHub: нижний регистр, только буквы/цифры/пробелы/-/_ */
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const headings = readme
  .split('\n')
  .filter((line) => /^#{2,3}\s+/.test(line))
  .map((line) => slugify(line.replace(/^#{2,3}\s+/, '').trim()));
const anchors = [...readme.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
const brokenAnchors = anchors.filter((a) => !headings.includes(a));
if (!brokenAnchors.length) ok('оглавление README совпадает с заголовками (' + anchors.length + ' ссылок)');
else fail('битые якоря в оглавлении README: ' + brokenAnchors.join(', '));

for (const doc of ['README.md', 'README.en.md', 'CONTRIBUTING.md', 'CHANGELOG.md']) {
  const text = fs.readFileSync(path.join(root, doc), 'utf8');
  const links = [...text.matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+?)(?:#[^)]*)?\)/g)].map((m) => m[1]);
  const unique = [...new Set(links)];
  const missing = unique.filter((link) => !fs.existsSync(path.join(root, link)));
  if (missing.length) fail(doc + ': ссылки на несуществующие файлы → ' + missing.join(', '));
  else ok(doc + ': все локальные ссылки существуют (' + unique.length + ')');
}

for (const doc of ['README.md', 'README.en.md', 'LICENSE', 'CHANGELOG.md', 'CONTRIBUTING.md']) {
  const text = fs.readFileSync(path.join(root, doc), 'utf8');
  const fences = (text.match(/^```/gm) || []).length;
  if (fences % 2 === 0) ok(doc + ': блоки кода закрыты');
  else fail(doc + ': непарные ``` (' + fences + ')');
}

/* ------------------------------------------- 8. приватность ---------------- */
console.log('\nПриватность (никаких внешних серверов):');
// Никаких адресов вообще: ни внешних, ни локальных. Раньше в списке исключений
// были 127.0.0.1/localhost — они остались от сетевых движков прошлых версий.
const forbidden = /https?:\/\/[a-z0-9.-]+\//gi;
let leaks = 0;
for (const file of ['background.js', 'content.js', 'popup.js', 'shared/engines.js', 'shared/glossary.js']) {
  const code = fs.readFileSync(path.join(root, file), 'utf8');
  const matches = code.match(forbidden) || [];
  const real = matches.filter((url) => !/w3\.org|schemas|example\.com|github\.com|libretranslate/.test(url));
  if (real.length) {
    fail(file + ': внешние адреса → ' + real.join(', '));
    leaks++;
  }
}
if (!leaks) ok('в коде нет обращений к внешним серверам');

console.log('\nПроверок: ' + checks + ', ошибок: ' + errors);
process.exitCode = errors ? 1 : 0;
