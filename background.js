/**
 * background.js — сервис-воркер расширения (Manifest V3).
 * ---------------------------------------------------------------------------
 * Задачи:
 *   • хранит настройки (chrome.storage.sync) и словарь терминов (chrome.storage.local);
 *   • принимает от content.js пачки строк, прогоняет их через локальный движок
 *     перевода и возвращает перевод;
 *   • применяет словарь терминов (защита плейсхолдерами до перевода и возврат
 *     терминов после перевода) — см. shared/glossary.js;
 *   • кэширует переводы (память + chrome.storage.local), чтобы не гонять модель
 *     по десять раз за одну и ту же строку;
 *   • обслуживает контекстное меню, горячие клавиши и запросы popup.
 *
 * ВАЖНО: расширение не обращается к внешним серверам — в коде нет ни одного
 * сетевого запроса (ни fetch, ни XMLHttpRequest) и ни одного внешнего адреса.
 * Поэтому в манифестах нет разрешений на 127.0.0.1/localhost: они остались от
 * прежних версий с необязательными сетевыми движками.
 */

// В Chrome это сервис-воркер → importScripts доступен.
// В Firefox (background.scripts) файлы перечислены в манифесте до background.js,
// поэтому importScripts там не нужен и не вызывается.
if (typeof importScripts === 'function' && !(self.GHRU && self.GHRU.Engines)) {
  importScripts('shared/glossary.js', 'shared/engines.js');
}

const GH = self.GHRU || {};
const Glossary = GH.Glossary;
const Engines = GH.Engines;

/* ==========================================================================
 * Настройки по умолчанию — единственный источник истины для всего расширения.
 *
 * Движок перевода ОДИН — локальный словарь («offline» — исторический id).
 * Никаких LLM, никакого chrome.offscreen, никаких сетевых сервисов:
 * приоритет — скорость и совместимость с Firefox.
 * ======================================================================== */
const DEFAULT_SETTINGS = {
  enabled: true,            // расширение включено
  autoTranslate: false,     // переводить страницу автоматически при открытии
  engine: 'offline',        // единственный движок — словарь
  sourceLang: 'en',
  targetLang: 'ru',
  showBlockButtons: true,   // кнопка «RU» рядом с каждым блоком текста
  showSelectionButton: true,// кнопка при выделении текста
  highlight: true,          // подсвечивать переведённый текст
  maxCharsPerRequest: 6000, // ограничение размера одного запроса
  cacheEnabled: true,
  glossary: Glossary ? Glossary.DEFAULT_GLOSSARY.slice() : []
};

const SETTINGS_KEY = 'settings';
const GLOSSARY_KEY = 'glossary';
const CACHE_KEY = 'translationCache';

/* ==========================================================================
 * Хранилище
 * ======================================================================== */

/** Универсальный get с колбэком: работает и в Chrome, и в Firefox. */
function storageGet(area, key) {
  return new Promise(function (resolve) {
    let storage;
    try {
      storage = chrome.storage[area];
    } catch (e) {
      storage = null;
    }
    if (!storage) {
      resolve(undefined);
      return;
    }
    try {
      storage.get(key, function (data) {
        void chrome.runtime.lastError; // подавляем «Unchecked runtime.lastError»
        resolve(data ? data[key] : undefined);
      });
    } catch (e) {
      resolve(undefined);
    }
  });
}

function storageSet(area, value) {
  return new Promise(function (resolve, reject) {
    let storage;
    try {
      storage = chrome.storage[area];
    } catch (e) {
      storage = null;
    }
    if (!storage) {
      reject(new Error('chrome.storage.' + area + ' недоступно'));
      return;
    }
    try {
      storage.set(value, function () {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    } catch (e) {
      reject(e);
    }
  });
}

/** Читает настройки, дополняя их значениями по умолчанию. */
async function getSettings() {
  let stored = await storageGet('sync', SETTINGS_KEY);
  if (!stored) stored = await storageGet('local', SETTINGS_KEY);
  const settings = Object.assign({}, DEFAULT_SETTINGS, stored || {});
  // Словарь храним отдельно (в sync он не влезает по квоте на элемент).
  const glossary = await storageGet('local', GLOSSARY_KEY);
  settings.glossary = Array.isArray(glossary) ? glossary : DEFAULT_SETTINGS.glossary;
  return settings;
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = Object.assign({}, current, patch || {});
  // Словарь не дублируем в настройках синхронизации.
  const forSync = Object.assign({}, next);
  delete forSync.glossary;
  try {
    await storageSet('sync', { [SETTINGS_KEY]: forSync });
  } catch (e) {
    await storageSet('local', { [SETTINGS_KEY]: forSync });
  }
  return next;
}

async function saveGlossary(entries) {
  const list = (Array.isArray(entries) ? entries : [])
    .map(Glossary.normalizeEntry)
    .filter(Boolean);
  await storageSet('local', { [GLOSSARY_KEY]: list });
  return list;
}

/* ==========================================================================
 * Кэш переводов
 * ======================================================================== */
const CACHE_LIMIT = 2500;
const memCache = new Map();      // ключ → перевод
const cacheOrder = [];           // порядок вставки для вытеснения
let cacheLoaded = false;
let cacheFlushTimer = null;

async function loadCache() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  if (!DEFAULT_SETTINGS.cacheEnabled) return;
  const stored = await storageGet('local', CACHE_KEY);
  if (stored && typeof stored === 'object') {
    const keys = Object.keys(stored);
    for (let i = 0; i < keys.length; i++) {
      memCache.set(keys[i], stored[keys[i]]);
      cacheOrder.push(keys[i]);
    }
  }
}

function scheduleCacheFlush() {
  if (cacheFlushTimer) return;
  cacheFlushTimer = setTimeout(function () {
    cacheFlushTimer = null;
    const payload = {};
    const keys = Array.from(memCache.keys());
    for (let i = 0; i < keys.length; i++) payload[keys[i]] = memCache.get(keys[i]);
    storageSet('local', { [CACHE_KEY]: payload }).catch(function () {});
  }, 3000);
}

function cacheGet(key) {
  if (!memCache.has(key)) return undefined;
  // Обновляем позицию в LRU.
  const value = memCache.get(key);
  memCache.delete(key);
  memCache.set(key, value);
  return value;
}

function cacheSet(key, value) {
  if (memCache.has(key)) memCache.delete(key);
  memCache.set(key, value);
  cacheOrder.push(key);
  while (memCache.size > CACHE_LIMIT && cacheOrder.length) {
    const oldest = cacheOrder.shift();
    if (oldest !== key) memCache.delete(oldest);
  }
  scheduleCacheFlush();
}

/* ==========================================================================
 * Основной конвейер перевода
 * ======================================================================== */

/**
 * Переводит массив строк. НИКОГДА не возвращает ok:false из-за движка:
 * словарь не может «не сработать» — в худшем случае текст останется как есть
 * (поле degraded), и пользователь не увидит красной ошибки.
 *
 * @param {string[]} texts
 * @param {{engine?:string, targetLang?:string, context?:string}} [opts]
 * @returns {Promise<{ok:boolean, translations:string[], engine:string, engineLabel:string,
 *                    cached:number, degraded:boolean, error?:string}>}
 */
async function translateTexts(texts, opts) {
  opts = opts || {};
  await loadCache();

  const settings = await getSettings();
  if (!settings.enabled) {
    return {
      ok: true,
      translations: texts.slice(),
      engine: Engines.ENGINE_ID,
      engineLabel: engineLabel(Engines.ENGINE_ID),
      cached: 0,
      degraded: false,
      disabled: true
    };
  }

  const source = settings.sourceLang || 'en';
  const target = opts.targetLang || settings.targetLang || 'ru';
  // Любое устаревшее значение ('auto', 'ollama', 'libre', 'builtin')
  // превращается в словарь — молча и без ошибок.
  const engineId = Engines.normalizeEngineId(opts.engine || settings.engine);
  const compiled = Glossary.compile(settings.glossary || []);

  const out = new Array(texts.length);
  const jobs = [];
  let cachedCount = 0;
  let usedEngine = engineId;
  let degraded = false;

  for (let i = 0; i < texts.length; i++) {
    const raw = texts[i] == null ? '' : String(texts[i]);
    if (!raw.trim()) {
      out[i] = raw;
      continue;
    }
    // 1) Прячем термины словаря за плейсхолдеры.
    const protectedText = compiled.protect(raw);
    const cacheKey = engineId + '|' + source + '>' + target + '|' + protectedText.text;

    if (settings.cacheEnabled) {
      const hit = cacheGet(cacheKey);
      if (hit !== undefined) {
        out[i] = compiled.restore(hit, protectedText.tokens);
        cachedCount++;
        continue;
      }
    }
    jobs.push({ index: i, cacheKey: cacheKey, text: protectedText.text, tokens: protectedText.tokens });
  }

  if (jobs.length) {
    // Engines.run не бросает исключений; на всякий случай подстраховываемся,
    // чтобы перевод не превращался в красное уведомление.
    let result;
    try {
      result = await Engines.run(
        engineId,
        jobs.map(function (job) { return job.text; }),
        { settings: settings, source: source, target: target, context: opts.context }
      );
    } catch (error) {
      console.warn('[GH RU Translator] непредвиденный сбой движка:', error);
      result = {
        engine: Engines.ENGINE_ID,
        translations: jobs.map(function (job) { return job.text; }),
        degraded: true,
        passthrough: true
      };
    }

    usedEngine = result.engine || engineId;
    degraded = !!result.degraded;

    for (let i = 0; i < jobs.length; i++) {
      const translated = result.translations[i];
      const job = jobs[i];
      if (settings.cacheEnabled && !degraded) cacheSet(job.cacheKey, translated);
      // 2) Возвращаем термины на место.
      out[job.index] = compiled.restore(translated, job.tokens);
    }
  }

  return {
    ok: true,
    translations: out,
    engine: usedEngine,
    engineLabel: engineLabel(usedEngine),
    cached: cachedCount,
    degraded: degraded,
    glossarySize: compiled.size
  };
}

/** Человекочитаемое имя движка для UI. */
function engineLabel(engineId) {
  const meta = (Engines.ENGINE_META || {})[engineId];
  return (meta && (meta.short || meta.label)) || 'Словарь';
}

/**
 * Возможности окружения и каталог движков — одним объектом для popup.
 */
function buildCapabilities() {
  const size = Engines.dictionarySize ? Engines.dictionarySize() : { words: 0, phrases: 0 };
  return {
    isFirefox: !!Engines.isFirefox,
    defaultEngine: Engines.defaultEngineId(),
    engineIds: Engines.availableEngineIds(),
    engines: Engines.catalog(),
    dictionary: size
  };
}

/* ==========================================================================
 * Связь со вкладками
 * ======================================================================== */

function tabsSendMessage(tabId, message) {
  return new Promise(function (resolve, reject) {
    try {
      chrome.tabs.sendMessage(tabId, message, function (response) {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(response);
      });
    } catch (e) {
      reject(e);
    }
  });
}

/** Отправляет команду в content script, при необходимости внедряя его. */
async function sendToTab(tabId, message) {
  try {
    return await tabsSendMessage(tabId, message);
  } catch (e) {
    // На странице, открытой до установки/обновления расширения, контент-скрипта нет.
    if (chrome.scripting && chrome.scripting.executeScript) {
      await chrome.scripting.insertCSS({ target: { tabId: tabId }, files: ['styles.css'] });
      await chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['shared/glossary.js', 'content.js']
      });
      return await tabsSendMessage(tabId, message);
    }
    throw e;
  }
}

let badgeTimer = null;
function flashBadge(tabId, text, color) {
  if (!chrome.action || !tabId) return;
  try {
    chrome.action.setBadgeBackgroundColor({ tabId: tabId, color: color || '#1f6feb' });
    chrome.action.setBadgeText({ tabId: tabId, text: text || '' });
  } catch (e) {
    return;
  }
  if (badgeTimer) clearTimeout(badgeTimer);
  badgeTimer = setTimeout(function () {
    try {
      chrome.action.setBadgeText({ tabId: tabId, text: '' });
    } catch (e) { /* вкладка закрыта — не страшно */ }
  }, 2500);
}

/* ==========================================================================
 * Маршрутизация сообщений
 * ======================================================================== */
const MESSAGE_HANDLERS = {
  /* --- настройки ------------------------------------------------------- */
  'ghruv:settings:get': async function () {
    const settings = await getSettings();
    return {
      ok: true,
      settings: settings,
      defaults: DEFAULT_SETTINGS,
      capabilities: buildCapabilities()
    };
  },

  'ghruv:settings:set': async function (message) {
    const patch = Object.assign({}, message.patch || {});
    // Движок всегда приводим к доступному: устаревшие 'auto'/'ollama'/'libre'
    // из старых настроек станут словарём, а не ошибкой.
    if (patch.engine !== undefined) patch.engine = Engines.normalizeEngineId(patch.engine);
    const settings = await saveSettings(patch);
    // Сообщаем всем вкладкам, что настройки изменились.
    broadcastToTabs({ type: 'ghruv:settings-changed', settings: settings });
    return { ok: true, settings: settings, capabilities: buildCapabilities() };
  },

  /* --- словарь --------------------------------------------------------- */
  'ghruv:glossary:get': async function () {
    const glossary = await storageGet('local', GLOSSARY_KEY);
    return {
      ok: true,
      glossary: Array.isArray(glossary) ? glossary : DEFAULT_SETTINGS.glossary,
      defaults: DEFAULT_SETTINGS.glossary
    };
  },

  'ghruv:glossary:set': async function (message) {
    let entries = message.entries;
    if (typeof message.text === 'string') entries = Glossary.parseGlossaryText(message.text);
    const saved = await saveGlossary(entries);
    broadcastToTabs({ type: 'ghruv:glossary-changed' });
    return { ok: true, glossary: saved };
  },

  'ghruv:glossary:reset': async function () {
    const saved = await saveGlossary(DEFAULT_SETTINGS.glossary);
    broadcastToTabs({ type: 'ghruv:glossary-changed' });
    return { ok: true, glossary: saved };
  },

  /* --- перевод --------------------------------------------------------- */
  'ghruv:translate': async function (message, sender) {
    const texts = Array.isArray(message.texts) ? message.texts : [];
    if (!texts.length) {
      return {
        ok: true,
        translations: [],
        engine: Engines.ENGINE_ID,
        engineLabel: engineLabel(Engines.ENGINE_ID),
        cached: 0,
        degraded: false
      };
    }
    const result = await translateTexts(texts, {
      engine: message.engine,
      targetLang: message.targetLang,
      context: message.context
    });
    if (sender && sender.tab && sender.tab.id !== undefined) {
      flashBadge(sender.tab.id, 'RU');
    }
    return result;
  },

  /* --- каталог движков / диагностика ------------------------------------ */
  'ghruv:engines:catalog': async function () {
    return { ok: true, capabilities: buildCapabilities() };
  },

  'ghruv:engine:probe': async function () {
    // Словарь проверять не нужно, но оставляем совместимый ответ.
    const capabilities = buildCapabilities();
    capabilities.engines = await Engines.probe();
    return { ok: true, engines: capabilities.engines, capabilities: capabilities };
  },

  /* --- кэш -------------------------------------------------------------- */
  'ghruv:cache:clear': async function () {
    memCache.clear();
    cacheOrder.length = 0;
    await storageSet('local', { [CACHE_KEY]: {} });
    return { ok: true, size: 0 };
  },

  'ghruv:cache:stats': async function () {
    return { ok: true, size: memCache.size, limit: CACHE_LIMIT };
  },

  /* --- команды из popup / меню / горячих клавиш ------------------------- */
  'ghruv:tab:command': async function (message) {
    const tabId = message.tabId;
    if (!tabId) return { ok: false, error: 'нет активной вкладки' };
    const response = await sendToTab(tabId, {
      type: 'ghruv:content:command',
      action: message.action,
      scope: message.scope || 'viewport',
      mode: message.mode,
      text: message.text
    });
    return { ok: true, response: response };
  }
};

function broadcastToTabs(message) {
  try {
    chrome.tabs.query({ url: ['https://github.com/*', 'https://gist.github.com/*'] }, function (tabs) {
      void chrome.runtime.lastError;
      (tabs || []).forEach(function (tab) {
        if (tab.id === undefined) return;
        tabsSendMessage(tab.id, message).catch(function () {});
      });
    });
  } catch (e) { /* нет доступа к tabs — пропускаем */ }
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || typeof message.type !== 'string') return undefined;

  const handler = MESSAGE_HANDLERS[message.type];
  if (!handler) return undefined;

  Promise.resolve()
    .then(function () { return handler(message, sender); })
    .then(function (result) { sendResponse(result); })
    .catch(function (error) {
      sendResponse({
        ok: false,
        error: String((error && error.message) || error),
        stack: error && error.stack ? String(error.stack).split('\n').slice(0, 4).join(' | ') : undefined
      });
    });

  return true; // ответ будет асинхронным
});

/* ==========================================================================
 * Контекстное меню
 * ======================================================================== */
const GITHUB_PATTERNS = ['https://github.com/*', 'https://gist.github.com/*'];

function createContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(function () {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: 'ghruv-translate-selection',
      title: 'Перевести выделенное на русский',
      contexts: ['selection'],
      documentUrlPatterns: GITHUB_PATTERNS
    });
    chrome.contextMenus.create({
      id: 'ghruv-translate-block',
      title: 'Перевести весь блок текста',
      contexts: ['page', 'selection'],
      documentUrlPatterns: GITHUB_PATTERNS
    });
    chrome.contextMenus.create({
      id: 'ghruv-toggle-original',
      title: 'Показать оригинал / перевод',
      contexts: ['page'],
      documentUrlPatterns: GITHUB_PATTERNS
    });
  });
}

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener(function (info, tab) {
    if (!tab || tab.id === undefined) return;
    let action = null;
    if (info.menuItemId === 'ghruv-translate-selection') action = 'translate-selection';
    else if (info.menuItemId === 'ghruv-translate-block') action = 'translate-block';
    else if (info.menuItemId === 'ghruv-toggle-original') action = 'toggle-global';
    if (!action) return;
    sendToTab(tab.id, {
      type: 'ghruv:content:command',
      action: action,
      text: info.selectionText || ''
    }).catch(function () {});
  });
}

/* ==========================================================================
 * Горячие клавиши
 * ======================================================================== */
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(function (command) {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      void chrome.runtime.lastError;
      const tab = (tabs || [])[0];
      if (!tab || tab.id === undefined) return;
      const action = command === 'translate-page' ? 'translate-page' : 'toggle-global';
      sendToTab(tab.id, {
        type: 'ghruv:content:command',
        action: action,
        scope: 'viewport'
      }).catch(function () {});
    });
  });
}

/* ==========================================================================
 * Установка / обновление
 * ======================================================================== */
chrome.runtime.onInstalled.addListener(function () {
  createContextMenus();
  (async function () {
    // Записываем настройки по умолчанию, не затирая уже сохранённые.
    const stored = await storageGet('sync', SETTINGS_KEY);
    if (!stored) {
      const initial = Object.assign({}, DEFAULT_SETTINGS);
      delete initial.glossary;
      try {
        await storageSet('sync', { [SETTINGS_KEY]: initial });
      } catch (e) {
        await storageSet('local', { [SETTINGS_KEY]: initial });
      }
    }
    const glossary = await storageGet('local', GLOSSARY_KEY);
    if (!Array.isArray(glossary)) {
      await storageSet('local', { [GLOSSARY_KEY]: DEFAULT_SETTINGS.glossary });
    }
  })().catch(function (error) {
    console.warn('[GH RU Translator] инициализация настроек:', error);
  });
});

// Прогреваем кэш при старте сервис-воркера.
loadCache().catch(function () {});
