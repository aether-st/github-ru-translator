/**
 * test/background-fx.mjs
 * ---------------------------------------------------------------------------
 * Проверяет background.js + shared/engines.js в окружении Firefox:
 *   • есть глобальный browser (значит IS_FIREFOX === true);
 *   • нет importScripts (в Firefox скрипты перечислены в background.scripts);
 *   • chrome.* работает через колбэки, а не через промисы;
 *   • НЕТ chrome.offscreen, Translator API, LibreTranslate и Ollama — их в
 *     проекте больше нет вообще.
 *
 * Главная проверка: движок всегда один (словарь), устаревшие настройки
 * ('auto', 'ollama', 'builtin') молча приводятся к словарю, а перевод
 * НИКОГДА не заканчивается ошибкой.
 *
 * Запуск: node test/background-fx.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

/* ------------------------------------------------ заглушки chrome.* (Firefox) */
function makeArea(store) {
  return {
    get(key, callback) {
      setTimeout(() => callback({ [key]: store[key] }), 0);
    },
    set(value, callback) {
      Object.assign(store, value);
      setTimeout(() => { if (callback) callback(); }, 0);
    }
  };
}

const syncStore = {};
const localStore = {};
const captured = { onMessage: [], onInstalled: [], onCommand: [], onMenuClick: [] };
let menuCount = 0;
const badge = {};

const chromeMock = {
  runtime: {
    lastError: undefined,
    onMessage: { addListener: (fn) => captured.onMessage.push(fn) },
    onInstalled: { addListener: (fn) => captured.onInstalled.push(fn) },
    getURL: (p) => 'moz-extension://test/' + p
    // ВАЖНО: нет getContexts, нет offscreen — как в Firefox.
  },
  storage: {
    sync: makeArea(syncStore),
    local: makeArea(localStore),
    onChanged: { addListener() {} }
  },
  contextMenus: {
    onClicked: { addListener: (fn) => captured.onMenuClick.push(fn) },
    removeAll: (cb) => { if (cb) setTimeout(cb, 0); },
    create: () => { menuCount++; }
  },
  commands: { onCommand: { addListener: (fn) => captured.onCommand.push(fn) } },
  action: {
    setBadgeText: (opts) => { badge.text = opts.text; },
    setBadgeBackgroundColor: (opts) => { badge.color = opts.color; }
  },
  tabs: {
    query: (query, cb) => { if (cb) setTimeout(() => cb([]), 0); },
    sendMessage: (id, message, cb) => { if (cb) setTimeout(() => cb({ ok: true }), 0); }
  },
  scripting: {
    insertCSS: async () => {},
    executeScript: async () => {}
  }
};

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  chrome: chromeMock,
  // Признак Firefox: в Chrome глобального browser нет.
  browser: { runtime: { getBrowserInfo: async () => ({ name: 'Firefox', version: '161.0' }) } },
  fetch: async () => { throw new Error('сеть в тестах запрещена'); }
};
const context = vm.createContext(sandbox);
// В воркере/фоновой странице есть глобальный self — эмулируем его.
sandbox.self = sandbox;

/* ------------------------------------------------------------------- загрузка */
let loadError = null;
try {
  // Ровно тот порядок, что указан в manifest.firefox.json → background.scripts.
  for (const file of ['shared/glossary.js', 'shared/engines.js', 'background.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  }
} catch (error) {
  loadError = error;
}

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ✔ ' + name);
  } catch (error) {
    console.error('  ✘ ' + name);
    console.error('    ' + (error && error.message));
    process.exitCode = 1;
  }
}

/** Вызывает обработчик сообщений background.js и ждёт sendResponse. */
function sendMessage(message, sender) {
  return new Promise((resolve) => {
    if (!captured.onMessage.length) {
      resolve(undefined);
      return;
    }
    let done = false;
    const respond = (response) => {
      if (!done) { done = true; resolve(response); }
    };
    const returned = captured.onMessage[0](message, sender || {}, respond);
    // Если обработчик вернул false/undefined — ответа не будет.
    setTimeout(() => { if (!done && !returned) resolve(undefined); }, 3000);
  });
}

console.log('\nbackground.js в окружении Firefox (background.scripts, без importScripts):\n');

await check('скрипт загружается без ошибок', () => {
  assert.equal(loadError, null, loadError && loadError.stack);
});

await check('зарегистрирован обработчик сообщений', () => {
  assert.equal(captured.onMessage.length, 1);
});

await check('ghruv:settings:get отдаёт настройки по умолчанию', async () => {
  const response = await sendMessage({ type: 'ghruv:settings:get' });
  assert.ok(response && response.ok, JSON.stringify(response));
  assert.equal(response.settings.enabled, true);
  assert.equal(response.settings.engine, 'offline', 'движок по умолчанию должен быть словарём');
  assert.ok(response.settings.glossary.length > 30, 'словарь по умолчанию пуст');
});

await check('режим Firefox определён, других движков в каталоге нет', async () => {
  const response = await sendMessage({ type: 'ghruv:settings:get' });
  const caps = response.capabilities;
  assert.ok(caps, 'нет capabilities');
  assert.equal(caps.isFirefox, true, 'Firefox не определён');
  assert.equal(JSON.stringify(caps.engineIds), JSON.stringify(['offline']));
  assert.equal(caps.engines.length, 1);
  assert.equal(caps.engines[0].id, 'offline');
  assert.equal(caps.defaultEngine, 'offline');
  assert.ok(caps.dictionary.words > 400, 'слов в словаре: ' + caps.dictionary.words);
  console.log('    словарь: ' + caps.dictionary.words + ' слов, ' + caps.dictionary.phrases + ' фраз');
});

await check('каталог движков: только словарь, без LLM и offscreen', async () => {
  const response = await sendMessage({ type: 'ghruv:engines:catalog' });
  assert.ok(response && response.ok);
  const ids = response.capabilities.engines.map((e) => e.id);
  assert.equal(JSON.stringify(ids), JSON.stringify(['offline']));
  const raw = JSON.stringify(response);
  ['ollama', 'libre', 'builtin', 'offscreen'].forEach((needle) => {
    assert.ok(!raw.toLowerCase().includes(needle), 'в каталоге осталось: ' + needle);
  });
});

await check('ghruv:glossary:get отдаёт словарь', async () => {
  const response = await sendMessage({ type: 'ghruv:glossary:get' });
  assert.ok(response && response.ok);
  assert.ok(Array.isArray(response.glossary) && response.glossary.length > 30);
});

await check('ghruv:settings:set сохраняет патч', async () => {
  const response = await sendMessage({ type: 'ghruv:settings:set', patch: { autoTranslate: true } });
  assert.ok(response && response.ok, JSON.stringify(response));
  assert.equal(response.settings.autoTranslate, true);
  const again = await sendMessage({ type: 'ghruv:settings:get' });
  assert.equal(again.settings.autoTranslate, true);
});

await check('ghruv:translate переводит словарём (движок offline)', async () => {
  const response = await sendMessage({
    type: 'ghruv:translate',
    texts: ['Clone the repository and run the tests.', 'Use the API.'],
    context: 'test'
  });
  assert.ok(response && response.ok, JSON.stringify(response));
  assert.equal(response.engine, 'offline');
  assert.equal(response.degraded, false);
  assert.equal(response.translations.length, 2);
  assert.ok(/репозиторий/.test(response.translations[0]), response.translations[0]);
  assert.ok(/API/.test(response.translations[1]), response.translations[1]);
  console.log('    «Clone the repository and run the tests.» → «' + response.translations[0] + '»');
});

await check('устаревший движок («ollama», «builtin», «auto») → словарь, без ошибки', async () => {
  for (const stale of ['ollama', 'libre', 'builtin', 'auto', 'libretranslate']) {
    const response = await sendMessage({ type: 'ghruv:translate', texts: ['Create a new branch.'], engine: stale });
    assert.ok(response && response.ok, stale + ' → ' + JSON.stringify(response));
    assert.equal(response.engine, 'offline', stale + ' не приведён к словарю');
    assert.equal(response.degraded, false);
    assert.ok(/ветк/i.test(response.translations[0]), stale + ' → ' + response.translations[0]);
  }
});

await check('незнакомые слова возвращаются как есть (не ошибка)', async () => {
  const response = await sendMessage({ type: 'ghruv:translate', texts: ['Zzqqx wwvvuu'] });
  assert.ok(response && response.ok, 'перевод не должен падать');
  assert.equal(response.translations[0], 'Zzqqx wwvvuu', 'оригинал не сохранён');
  assert.equal(response.degraded, false);
});

await check('кириллица и цифры не портятся', async () => {
  const response = await sendMessage({ type: 'ghruv:translate', texts: ['Привет, мир! 42'] });
  assert.ok(response && response.ok);
  assert.equal(response.translations[0], 'Привет, мир! 42');
});

await check('повторный перевод берётся из кэша', async () => {
  const response = await sendMessage({
    type: 'ghruv:translate',
    texts: ['Clone the repository and run the tests.']
  });
  assert.ok(response && response.ok);
  assert.equal(response.cached, 1, 'кэш не сработал: cached=' + response.cached);
});

await check('ghruv:cache:stats и ghruv:cache:clear работают', async () => {
  const stats = await sendMessage({ type: 'ghruv:cache:stats' });
  assert.ok(stats && stats.ok && stats.size > 0, JSON.stringify(stats));
  const cleared = await sendMessage({ type: 'ghruv:cache:clear' });
  assert.ok(cleared && cleared.ok);
  const after = await sendMessage({ type: 'ghruv:cache:stats' });
  assert.equal(after.size, 0);
});

await check('ghruv:engine:probe отдаёт каталог без ошибок', async () => {
  const response = await sendMessage({ type: 'ghruv:engine:probe' });
  assert.ok(response && response.ok, JSON.stringify(response));
  assert.equal(response.engines.length, 1);
  assert.equal(response.engines[0].id, 'offline');
  assert.equal(response.engines[0].state, 'available');
  assert.equal(response.engines[0].available, true);
});

await check('ghruv:settings:set не даёт сохранить недоступный движок', async () => {
  const response = await sendMessage({ type: 'ghruv:settings:set', patch: { engine: 'ollama' } });
  assert.ok(response && response.ok);
  assert.equal(response.settings.engine, 'offline', 'сохранён недоступный движок');
});

await check('onInstalled создаёт пункты контекстного меню', async () => {
  menuCount = 0;
  assert.equal(captured.onInstalled.length, 1);
  captured.onInstalled[0]();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(menuCount, 3, 'создано пунктов меню: ' + menuCount);
});

await check('неизвестный тип сообщения игнорируется (без исключений)', async () => {
  const response = await sendMessage({ type: 'ghruv:совсем-не-то' });
  assert.equal(response, undefined);
});

console.log('\nПройдено проверок: ' + passed);
if (process.exitCode) console.error('Есть падающие проверки.');
else console.log('background.js совместим с окружением Firefox.');
