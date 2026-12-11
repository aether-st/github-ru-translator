/**
 * content.js — работа со страницей GitHub.
 * ---------------------------------------------------------------------------
 * Что делает:
 *   1. Находит блоки «человеческого» текста (README, тело issue/PR, комментарии,
 *      релизы, описания коммитов).
 *   2. Разбирает блок на абзацы/пункты/заголовки и переводит ИХ текст, не ломая
 *      Markdown-разметку: жирный/курсив/ссылки/списки/таблицы/картинки остаются
 *      на месте, потому что мы не перестраиваем DOM, а только заменяем
 *      текстовые узлы парой <span class="ghruv-src"> + <span class="ghruv-dst">.
 *   3. Инлайн-код (`code`) не переводится, а превращается в плейсхолдер:
 *      переводчик видит его как \uE002N\uE003 и сохраняет порядок слов.
 *   4. Добавляет кнопку «RU/EN» рядом с блоком и всплывающую кнопку при
 *      выделении текста.
 *   5. Позволяет мгновенно переключаться между оригиналом и переводом —
 *      и для блока, и для всей страницы (без повторного перевода).
 *   6. Следит за SPA-навигацией GitHub и дозагружает новые блоки.
 */

(function () {
  'use strict';

  // Защита от двойной инъекции (например, если скрипт внедрили извне).
  if (window.__ghruvContentLoaded) return;
  window.__ghruvContentLoaded = true;

  const Glossary = (self.GHRU && self.GHRU.Glossary) || null;

  /* ======================================================================
   * Константы и селекторы
   * ==================================================================== */

  // Плейсхолдеры для инлайн-кода и границ текстовых узлов.
  // Отдельный диапазон (E002/E003), чтобы не конфликтовать с глоссарием (E000/E001).
  const TOKEN_RE = /\uE002\s*(\d+)\s*\uE003/g;
  const TOKEN_TEST_RE = /^\uE002\s*\d+\s*\uE003$/;

  // Контейнеры GitHub, внутри которых лежит Markdown-текст.
  const BLOCK_SELECTORS = [
    '.markdown-body',
    '[class*="markdown-body"]',
    '[data-testid="markdown-body"]',
    '[data-testid="readme"]',
    '[data-testid="issue-body"]',
    '[data-testid="comment-body"]',
    '[data-testid="pull-request-body"]',
    '[data-testid="review-comment-body"]',
    '.comment-body',
    '.js-comment-body',
    '.readme',
    '.release-body',
    '.commit-desc',
    '.gh-comment-content',
    '[itemprop="articleBody"]'
  ];
  const BLOCK_SELECTOR = BLOCK_SELECTORS.join(',');

  // «Единица перевода» — то, что переводится одним куском и сохраняет смысл:
  // абзац, пункт списка, заголовок, ячейка таблицы и т.п.
  const UNIT_TAGS = new Set([
    'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'TD', 'TH', 'DT', 'DD', 'SUMMARY', 'FIGCAPTION', 'CAPTION', 'BLOCKQUOTE'
  ]);

  // Поддеревья, которые никогда не переводим.
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG', 'MATH',
    'PRE', 'KBD', 'SAMP', 'VAR', 'TT', 'IMG'
  ]);

  const STATE = { IDLE: 'idle', BUSY: 'busy', DONE: 'done', ERROR: 'error', EMPTY: 'empty' };

  /* ======================================================================
   * Состояние модуля
   * ==================================================================== */

  let settings = {
    enabled: true,
    autoTranslate: false,
    engine: 'auto',
    targetLang: 'ru',
    showBlockButtons: true,
    showSelectionButton: true,
    highlight: true,
    maxCharsPerRequest: 6000
  };

  /** Все созданные пары src/dst — нужны для полного отката. */
  const allRecords = [];
  /** Блоки, которые мы уже видели (для применения настроек и отката). */
  const knownBlocks = new Set();
  /** block → {records: [{src, dst}]} */
  const blockRegistry = new WeakMap();

  let translationCount = 0;
  let lastEngine = null;
  let lastEngineLabel = null;
  let observer = null;
  let scanTimer = null;
  let urlWatcher = null;
  let lastUrl = location.href;
  let lastContextMenuTarget = null;

  /* ======================================================================
   * Мелкие утилиты
   * ==================================================================== */

  function hasLetters(text) {
    return /[\p{L}]/u.test(String(text || ''));
  }

  function isOurElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const cls = typeof el.className === 'string' ? el.className : '';
    return cls.indexOf('ghruv-') !== -1;
  }

  function sendToBackground(message) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      try {
        const maybePromise = chrome.runtime.sendMessage(message, function (response) {
          const error = chrome.runtime.lastError;
          if (error) {
            if (!settled) { settled = true; reject(new Error(error.message)); }
          } else if (!settled) { settled = true; resolve(response); }
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            function (r) { if (!settled) { settled = true; resolve(r); } },
            function (e) { if (!settled) { settled = true; reject(e); } }
          );
        }
      } catch (e) {
        if (!settled) { settled = true; reject(e); }
      }
    });
  }

  /* ======================================================================
   * Поиск блоков
   * ==================================================================== */

  function collectBlocks() {
    const found = new Set();
    for (let i = 0; i < BLOCK_SELECTORS.length; i++) {
      let nodes;
      try {
        nodes = document.querySelectorAll(BLOCK_SELECTORS[i]);
      } catch (e) {
        continue;
      }
      for (let j = 0; j < nodes.length; j++) {
        const el = nodes[j];
        if (!el.isConnected) continue;
        if (isOurElement(el)) continue;
        // Не переводим поля редактирования комментариев.
        if (el.isContentEditable) continue;
        if (el.closest('[contenteditable="true"]')) continue;
        found.add(el);
      }
    }
    // Убираем вложенные блоки: переводим только самый внешний.
    const list = [];
    found.forEach(function (el) {
      let parent = el.parentElement;
      while (parent) {
        if (found.has(parent)) return; // внутри другого блока — пропускаем
        parent = parent.parentElement;
      }
      list.push(el);
    });
    return list;
  }

  /** Ближайший известный блок для произвольного узла (для контекстного меню). */
  function findBlockFor(node) {
    let el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el) {
      try {
        if (el.matches && el.matches(BLOCK_SELECTOR)) return el;
      } catch (e) { /* некорректный селектор на экзотическом узле */ }
      el = el.parentElement;
    }
    return null;
  }

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  /* ======================================================================
   * Разбор блока на «единицы перевода»
   * ==================================================================== */

  /**
   * Возвращает Map<unitElement, parts[]>, где part — либо
   * {type:'text', node}, либо {type:'code', element}.
   * Части идут в порядке документа — это важно для плейсхолдеров.
   */
  function collectUnits(block) {
    const units = new Map();

    function unitOf(node) {
      let el = node.nodeType === 1 ? node : node.parentElement;
      while (el && el !== block) {
        if (UNIT_TAGS.has(el.tagName)) return el;
        el = el.parentElement;
      }
      return block; // «свободный» текст прямо в контейнере
    }

    function addPart(node, part) {
      const unit = unitOf(node);
      let parts = units.get(unit);
      if (!parts) {
        parts = [];
        units.set(unit, parts);
      }
      parts.push(part);
    }

    const walker = document.createTreeWalker(
      block,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: function (node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (isOurElement(node)) return NodeFilter.FILTER_REJECT;
            const tag = node.tagName;
            if (tag === 'CODE') return NodeFilter.FILTER_ACCEPT; // инлайн-код → плейсхолдер
            if (SKIP_TAGS.has(tag)) return NodeFilter.FILTER_REJECT; // и всё поддерево
            return NodeFilter.FILTER_SKIP; // обычный контейнер: идём внутрь
          }
          const parent = node.parentElement;
          if (parent && parent.closest('pre, code, kbd, samp, script, style, textarea, svg')) {
            return NodeFilter.FILTER_REJECT; // текст внутри кода не переводим
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let node = walker.nextNode();
    while (node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        addPart(node, { type: 'code', element: node, index: -1 });
      } else {
        const text = node.nodeValue;
        // Пробелы, пунктуацию и эмодзи отдельными «единицами» не считаем.
        if (text && hasLetters(text)) {
          addPart(node, { type: 'text', node: node, index: -1, original: text });
        }
      }
      node = walker.nextNode();
    }
    return units;
  }

  /**
   * Собирает строку для отправки в переводчик.
   * Если в единице больше одного текстового узла, каждый из них помечается
   * маркером — так мы потом разложим перевод обратно по узлам и сохраним
   * инлайн-разметку (жирный шрифт, ссылки и т.д.).
   */
  function buildRequest(parts) {
    const textParts = parts.filter(function (p) { return p.type === 'text'; });
    const needMarkers = textParts.length > 1;
    let source = '';
    let index = 0;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      part.index = index++;
      if (part.type === 'code') {
        source += '\uE002' + part.index + '\uE003';
      } else {
        if (needMarkers) source += '\uE002' + part.index + '\uE003';
        source += part.original;
      }
    }
    return { source: source, parts: parts, textParts: textParts, needMarkers: needMarkers };
  }

  /**
   * Раскладывает перевод обратно по текстовым узлам.
   * @returns {Map<number,string>|null} null — разложить не удалось (нужен запасной путь).
   */
  function distribute(translation, request) {
    const text = String(translation == null ? '' : translation);
    const result = new Map();

    // Один текстовый узел — просто убираем служебные маркеры кода.
    if (!request.needMarkers) {
      const clean = text
        .replace(/\uE002\s*\d+\s*\uE003/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      if (request.textParts.length) result.set(request.textParts[0].index, clean);
      return result;
    }

    // Несколько узлов — режем по маркерам и следим за их порядком.
    const positions = [];
    TOKEN_RE.lastIndex = 0;
    let match = TOKEN_RE.exec(text);
    while (match) {
      positions.push({ index: Number(match[1]), start: match.index, end: TOKEN_RE.lastIndex });
      match = TOKEN_RE.exec(text);
    }

    const expected = request.textParts.map(function (p) { return p.index; });
    const found = positions
      .map(function (p) { return p.index; })
      .filter(function (idx) { return expected.indexOf(idx) !== -1; });

    const orderOk =
      found.length === expected.length &&
      found.every(function (value, i) { return value === expected[i]; });

    if (!orderOk) return null; // переводчик переставил/потерял маркеры

    for (let i = 0; i < positions.length; i++) {
      const position = positions[i];
      if (expected.indexOf(position.index) === -1) continue;
      const end = i + 1 < positions.length ? positions[i + 1].start : text.length;
      result.set(position.index, text.slice(position.end, end).trim());
    }
    return result;
  }

  /** Сохраняет пробелы по краям, иначе код «прилипнет» к словам. */
  function fitSpacing(original, translated) {
    let out = String(translated == null ? '' : translated).replace(/\s+/g, ' ').trim();
    if (!out) return '';
    if (/^\s/.test(original)) out = ' ' + out;
    if (/\s$/.test(original)) out = out + ' ';
    return out;
  }

  /* ======================================================================
   * Отрисовка перевода
   * ==================================================================== */

  /**
   * Заменяет текстовый узел парой <span.ghruv-src> + <span.ghruv-dst>.
   * Оригинал остаётся в DOM (скрыт через CSS), поэтому переключение
   * «оригинал ↔ перевод» мгновенное и не требует повторного перевода.
   */
  function renderTranslation(node, translated) {
    const parent = node.parentNode;
    if (!parent || !node.isConnected) return null;

    const src = document.createElement('span');
    src.className = 'ghruv-src';
    src.setAttribute('data-ghruv', 'src');
    src.textContent = node.nodeValue;

    const dst = document.createElement('span');
    dst.className = 'ghruv-dst';
    dst.setAttribute('data-ghruv', 'dst');
    dst.setAttribute('lang', 'ru');
    dst.textContent = translated;

    parent.replaceChild(src, node);
    parent.insertBefore(dst, src.nextSibling);

    const record = { src: src, dst: dst, engine: lastEngine };
    allRecords.push(record);
    translationCount++;
    return record;
  }

  function registerBlock(block, records) {
    let entry = blockRegistry.get(block);
    if (!entry) {
      entry = { records: [] };
      blockRegistry.set(block, entry);
    }
    for (let i = 0; i < records.length; i++) entry.records.push(records[i]);
    block.classList.add('ghruv-block');
    if (!block.dataset.ghruvMode) block.dataset.ghruvMode = 'dst';
  }

  /** Полный откат одного блока: убираем переводы и возвращаем текстовые узлы. */
  function restoreBlock(block) {
    const entry = blockRegistry.get(block);
    if (entry) {
      for (let i = 0; i < entry.records.length; i++) {
        const record = entry.records[i];
        if (record.dst.parentNode) record.dst.parentNode.removeChild(record.dst);
        if (record.src.parentNode) {
          const textNode = document.createTextNode(record.src.textContent);
          record.src.parentNode.replaceChild(textNode, record.src);
        }
        const idx = allRecords.indexOf(record);
        if (idx !== -1) allRecords.splice(idx, 1);
      }
      blockRegistry.delete(block);
    }
    delete block.dataset.ghruvState;
    delete block.dataset.ghruvMode;
    updateBlockButton(block);
  }

  function restoreAll() {
    const blocks = Array.from(knownBlocks).filter(function (b) { return b.isConnected; });
    for (let i = 0; i < blocks.length; i++) restoreBlock(blocks[i]);
    // Страховка: подчищаем «осиротевшие» спаны (например, если GitHub
    // перерисовал контейнер и запись о блоке потерялась).
    const leftovers = document.querySelectorAll('.ghruv-src, .ghruv-dst');
    for (let i = 0; i < leftovers.length; i++) {
      const el = leftovers[i];
      if (el.classList.contains('ghruv-dst')) {
        if (el.parentNode) el.parentNode.removeChild(el);
      } else {
        const textNode = document.createTextNode(el.textContent);
        if (el.parentNode) el.parentNode.replaceChild(textNode, el);
      }
    }
    allRecords.length = 0;
    translationCount = 0;
    lastEngine = null;
    lastEngineLabel = null;
  }

  /* ======================================================================
   * Кнопка блока
   * ==================================================================== */

  function updateBlockButton(block) {
    const button = block.querySelector(':scope > .ghruv-blockbtn');
    if (!button) return;
    const state = block.dataset.ghruvState || STATE.IDLE;
    const mode = block.dataset.ghruvMode || 'dst';

    button.classList.remove('ghruv-busy', 'ghruv-error');
    if (state === STATE.BUSY) {
      button.textContent = '…';
      button.title = 'Перевод…';
      button.classList.add('ghruv-busy');
    } else if (state === STATE.ERROR) {
      button.textContent = 'RU';
      button.title = 'Не удалось перевести. Клик — попробовать снова';
      button.classList.add('ghruv-error');
    } else if (state === STATE.DONE && mode === 'dst') {
      button.textContent = 'EN';
      button.title = 'Показать оригинал';
    } else if (state === STATE.DONE && mode === 'src') {
      button.textContent = 'RU';
      button.title = 'Показать перевод';
    } else {
      button.textContent = 'RU';
      button.title = 'Перевести блок на русский';
    }
  }

  function ensureBlockButton(block) {
    if (!settings.showBlockButtons) {
      removeBlockButton(block);
      return;
    }
    if (block.querySelector(':scope > .ghruv-blockbtn')) return;
    if (getComputedStyle(block).position === 'static') {
      // Кнопка позиционируется абсолютно — нужен relative-контейнер.
      block.style.position = 'relative';
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghruv-ui ghruv-blockbtn';
    button.setAttribute('data-ghruv-ui', '1');
    button.textContent = 'RU';
    button.title = 'Перевести блок на русский';
    button.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      onBlockButtonClick(block);
    });
    block.appendChild(button);
    updateBlockButton(block);
  }

  function removeBlockButton(block) {
    const button = block.querySelector(':scope > .ghruv-blockbtn');
    if (button && button.parentNode) button.parentNode.removeChild(button);
  }

  function setBlockState(block, state) {
    block.dataset.ghruvState = state;
    updateBlockButton(block);
  }

  function onBlockButtonClick(block) {
    const state = block.dataset.ghruvState || STATE.IDLE;
    if (state === STATE.BUSY) return;
    if (state === STATE.DONE) {
      const mode = block.dataset.ghruvMode === 'src' ? 'dst' : 'src';
      block.dataset.ghruvMode = mode;
      updateBlockButton(block);
      return;
    }
    translateBlocks([block], { force: true });
  }

  /* ======================================================================
   * Конвейер перевода
   * ==================================================================== */

  function collectJobs(blocks, options) {
    const jobs = [];
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      knownBlocks.add(block);
      if (options.onlyVisible && !isVisible(block)) continue;
      const state = block.dataset.ghruvState;
      if (state === STATE.DONE && !options.force) continue;
      if (state === STATE.BUSY) continue;

      let units;
      try {
        units = collectUnits(block);
      } catch (e) {
        setBlockState(block, STATE.ERROR);
        continue;
      }
      let added = 0;
      units.forEach(function (parts) {
        const request = buildRequest(parts);
        if (!request.textParts.length) return; // только код/картинки — нечего переводить
        if (!hasLetters(request.source)) return;
        jobs.push({ block: block, request: request, needsFallback: false });
        added++;
      });
      if (added) setBlockState(block, STATE.BUSY);
      else if (state !== STATE.DONE) setBlockState(block, STATE.EMPTY);
    }
    return jobs;
  }

  function splitIntoBatches(jobs, maxChars) {
    const batches = [];
    let current = [];
    let chars = 0;
    for (let i = 0; i < jobs.length; i++) {
      const length = jobs[i].request.source.length;
      if (current.length && (current.length >= 20 || chars + length > maxChars)) {
        batches.push(current);
        current = [];
        chars = 0;
      }
      current.push(jobs[i]);
      chars += length;
    }
    if (current.length) batches.push(current);
    return batches;
  }

  function renderJob(job, map) {
    const records = [];
    for (let i = 0; i < job.request.textParts.length; i++) {
      const part = job.request.textParts[i];
      const translated = map.get(part.index);
      if (!translated) continue;
      const record = renderTranslation(part.node, fitSpacing(part.original, translated));
      if (record) records.push(record);
    }
    if (records.length) {
      registerBlock(job.block, records);
      setBlockState(job.block, STATE.DONE);
    } else if ((job.block.dataset.ghruvState || '') === STATE.BUSY) {
      setBlockState(job.block, STATE.ERROR);
    }
  }

  /**
   * Переводит указанные блоки: одна (или несколько) пачка запросов в
   * background.js, затем раскладка результата по текстовым узлам.
   */
  async function translateBlocks(blocks, options) {
    options = options || {};
    if (!settings.enabled) {
      showToast('Перевод выключен в настройках расширения.', 'warn');
      return { translated: 0, error: 'disabled' };
    }
    if (!blocks.length) return { translated: 0 };

    const jobs = collectJobs(blocks, options);
    if (!jobs.length) return { translated: 0 };

    const before = translationCount;
    const batches = splitIntoBatches(jobs, settings.maxCharsPerRequest || 6000);
    let degraded = false;

    try {
      for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        const response = await sendToBackground({
          type: 'ghruv:translate',
          texts: batch.map(function (job) { return job.request.source; }),
          engine: settings.engine,
          targetLang: settings.targetLang,
          context: location.pathname
        });
        if (!response || !response.ok) {
          throw new Error((response && response.error) || 'фоновый скрипт не ответил');
        }
        lastEngine = response.engine;
        if (response.engineLabel) lastEngineLabel = response.engineLabel;

        // Словарь не нашёл знакомых слов и вернул оригинал: ничего не рисуем,
        // чтобы не подменять текст «переводом», равным оригиналу.
        if (response.degraded) {
          degraded = true;
          for (let i = 0; i < batch.length; i++) {
            const block = batch[i].block;
            if ((block.dataset.ghruvState || '') === STATE.BUSY) setBlockState(block, STATE.IDLE);
          }
          continue;
        }

        for (let i = 0; i < batch.length; i++) {
          const translation = response.translations[i];
          const map = distribute(translation, batch[i].request);
          if (!map) {
            batch[i].needsFallback = true; // маркеры не сохранились — см. ниже
            continue;
          }
          renderJob(batch[i], map);
        }
      }

      // Запасной путь: переводим каждый текстовый узел отдельно.
      const fallback = jobs.filter(function (job) { return job.needsFallback; });
      if (fallback.length) await translatePerNode(fallback);
    } catch (error) {
      jobs.forEach(function (job) {
        if ((job.block.dataset.ghruvState || '') === STATE.BUSY) setBlockState(job.block, STATE.ERROR);
      });
      showToast('Не удалось получить перевод: ' + String((error && error.message) || error), 'error');
      return { translated: translationCount - before, error: String((error && error.message) || error) };
    }

    const translated = translationCount - before;
    if (translated) {
      showToast('Переведено фрагментов: ' + translated + ' · ' + (lastEngineLabel || 'словарь'), 'ok');
    } else if (degraded) {
      // Не ошибка: словарь просто не знает этих слов — текст остался английским.
      showToast('Словарь не нашёл знакомых слов — текст оставлен как в оригинале.', 'warn');
    }
    return {
      translated: translated,
      engine: lastEngine,
      engineLabel: lastEngineLabel,
      degraded: degraded
    };
  }

  /** Резервный режим: по одному текстовому узлу на строку (без маркеров). */
  async function translatePerNode(jobs) {
    const flat = [];
    jobs.forEach(function (job) {
      job.request.textParts.forEach(function (part) {
        flat.push({ job: job, part: part, text: part.original });
      });
    });
    if (!flat.length) return;

    const batches = [];
    let current = [];
    let chars = 0;
    flat.forEach(function (item) {
      if (current.length && (current.length >= 20 || chars + item.text.length > (settings.maxCharsPerRequest || 6000))) {
        batches.push(current);
        current = [];
        chars = 0;
      }
      current.push(item);
      chars += item.text.length;
    });
    if (current.length) batches.push(current);

    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b];
      const response = await sendToBackground({
        type: 'ghruv:translate',
        texts: batch.map(function (item) { return item.text; }),
        engine: settings.engine,
        targetLang: settings.targetLang,
        context: location.pathname + ' (fallback)'
      });
      if (!response || !response.ok) throw new Error((response && response.error) || 'нет ответа');

      const byJob = new Map();
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i];
        let list = byJob.get(item.job);
        if (!list) {
          list = [];
          byJob.set(item.job, list);
        }
        const translated = response.translations[i];
        const record = renderTranslation(item.part.node, fitSpacing(item.part.original, translated));
        if (record) list.push(record);
      }
      byJob.forEach(function (records, job) {
        if (records.length) {
          registerBlock(job.block, records);
          setBlockState(job.block, STATE.DONE);
        }
      });
    }
  }

  /* ======================================================================
   * Всплывающие подсказки
   * ==================================================================== */

  let toastTimer = null;
  function showToast(text, kind) {
    let toast = document.querySelector('.ghruv-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'ghruv-ui ghruv-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.setAttribute('data-kind', kind || 'ok');
    toast.classList.add('ghruv-toast-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove('ghruv-toast-visible');
    }, kind === 'error' ? 8000 : 3500);
  }

  /* ======================================================================
   * Перевод выделенного текста
   * ==================================================================== */

  let selectionButton = null;
  let popover = null;
  let lastSelectionText = '';

  function ensureSelectionButton() {
    if (selectionButton) return selectionButton;
    selectionButton = document.createElement('button');
    selectionButton.type = 'button';
    selectionButton.className = 'ghruv-ui ghruv-selbtn';
    selectionButton.textContent = 'RU';
    selectionButton.title = 'Перевести выделенное на русский';
    selectionButton.addEventListener('mousedown', function (event) {
      event.preventDefault();
      event.stopPropagation();
    });
    selectionButton.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      translateSelection(lastSelectionText);
    });
    document.body.appendChild(selectionButton);
    return selectionButton;
  }

  function hideSelectionUI() {
    if (selectionButton) selectionButton.classList.remove('ghruv-visible');
    if (popover) popover.classList.remove('ghruv-visible');
  }

  function onMouseUp(event) {
    if (!settings.showSelectionButton) return;
    if (event.target && event.target.closest && event.target.closest('.ghruv-ui')) return;

    // Даём браузеру завершить обновление Selection.
    setTimeout(function () {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        hideSelectionUI();
        return;
      }
      const text = String(selection.toString()).trim();
      if (text.length < 2 || text.length > 5000 || !hasLetters(text)) {
        hideSelectionUI();
        return;
      }
      let rect;
      try {
        rect = selection.getRangeAt(0).getBoundingClientRect();
      } catch (e) {
        return;
      }
      if (!rect || (!rect.width && !rect.height)) return;

      lastSelectionText = text;
      const button = ensureSelectionButton();
      button.style.left = Math.min(window.innerWidth - 48, Math.max(4, rect.right - 8)) + 'px';
      button.style.top = Math.max(4, rect.top - 30) + 'px';
      button.classList.add('ghruv-visible');
    }, 10);
  }

  function ensurePopover() {
    if (popover) return popover;
    popover = document.createElement('div');
    popover.className = 'ghruv-ui ghruv-popover';
    popover.innerHTML =
      '<div class="ghruv-popover-head">' +
      '<span class="ghruv-popover-title">Перевод</span>' +
      '<span class="ghruv-popover-engine"></span>' +
      '<button type="button" class="ghruv-popover-close" title="Закрыть">×</button>' +
      '</div>' +
      '<div class="ghruv-popover-body"></div>' +
      '<div class="ghruv-popover-foot">' +
      '<button type="button" class="ghruv-btn ghruv-copy">Копировать</button>' +
      '<button type="button" class="ghruv-btn ghruv-goto-block">Перевести весь блок</button>' +
      '</div>';
    popover.querySelector('.ghruv-popover-close').addEventListener('click', function () {
      popover.classList.remove('ghruv-visible');
    });
    popover.querySelector('.ghruv-copy').addEventListener('click', function () {
      const body = popover.querySelector('.ghruv-popover-body');
      copyText(body.textContent || '');
    });
    popover.querySelector('.ghruv-goto-block').addEventListener('click', function () {
      const selection = window.getSelection();
      let node = selection && selection.anchorNode ? selection.anchorNode : null;
      const block = node ? findBlockFor(node) : null;
      if (block) {
        translateBlocks([block], { force: true });
        popover.classList.remove('ghruv-visible');
      } else {
        showToast('Не удалось определить блок текста.', 'warn');
      }
    });
    document.body.appendChild(popover);
    return popover;
  }

  function copyText(text) {
    const done = function () { showToast('Скопировано в буфер обмена', 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, onDone) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      onDone();
    } catch (e) {
      showToast('Не удалось скопировать', 'error');
    }
    document.body.removeChild(area);
  }

  async function translateSelection(text) {
    if (!text) return;
    const pop = ensurePopover();
    const body = pop.querySelector('.ghruv-popover-body');
    const engineLabel = pop.querySelector('.ghruv-popover-engine');
    body.textContent = 'Перевод…';
    body.classList.add('ghruv-loading');
    engineLabel.textContent = '';
    pop.classList.add('ghruv-visible');

    try {
      const response = await sendToBackground({
        type: 'ghruv:translate',
        texts: [text],
        engine: settings.engine,
        targetLang: settings.targetLang,
        context: 'selection'
      });
      if (!response || !response.ok) throw new Error((response && response.error) || 'нет ответа');
      body.classList.remove('ghruv-loading');
      body.textContent = response.translations[0] || '';
      engineLabel.textContent = response.engine || '';
    } catch (error) {
      body.classList.remove('ghruv-loading');
      body.textContent = 'Ошибка: ' + String((error && error.message) || error);
      body.classList.add('ghruv-error-text');
    }
  }

  /* ======================================================================
   * Настройки
   * ==================================================================== */

  async function loadSettings() {
    try {
      const response = await sendToBackground({ type: 'ghruv:settings:get' });
      if (response && response.ok && response.settings) {
        settings = Object.assign(settings, response.settings);
      }
    } catch (e) {
      // Фоновый скрипт ещё не поднялся — работаем со значениями по умолчанию.
    }
    return settings;
  }

  function applySettings() {
    const root = document.documentElement;
    root.classList.toggle('ghruv-highlight', !!settings.highlight);
    root.classList.toggle('ghruv-enabled', !!settings.enabled);

    knownBlocks.forEach(function (block) {
      if (!block.isConnected) {
        knownBlocks.delete(block);
        return;
      }
      if (settings.showBlockButtons) ensureBlockButton(block);
      else removeBlockButton(block);
    });

    if (!settings.showSelectionButton) hideSelectionUI();
    if (!settings.enabled) restoreAll();
  }

  /* ======================================================================
   * Режим «оригинал / перевод»
   * ==================================================================== */

  function setGlobalMode(showSource) {
    document.documentElement.classList.toggle('ghruv-show-src', !!showSource);
    return { mode: showSource ? 'src' : 'dst' };
  }

  function toggleGlobalMode() {
    const showSource = !document.documentElement.classList.contains('ghruv-show-src');
    return setGlobalMode(showSource);
  }

  /* ======================================================================
   * Сканирование страницы и наблюдение за DOM
   * ==================================================================== */

  function scan(options) {
    options = options || {};
    const blocks = collectBlocks();
    for (let i = 0; i < blocks.length; i++) {
      knownBlocks.add(blocks[i]);
      if (settings.showBlockButtons) ensureBlockButton(blocks[i]);
    }
    if (!settings.enabled) return blocks;
    if (options.force) {
      translateBlocks(blocks, { force: true, onlyVisible: options.onlyVisible !== false });
    } else if (settings.autoTranslate) {
      translateBlocks(blocks, { onlyVisible: true });
    }
    return blocks;
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(function () {
      scanTimer = null;
      scan();
    }, 600);
  }

  function isOurMutation(record) {
    if (isOurElement(record.target)) return true;
    if (
      record.target &&
      record.target.nodeType === 3 &&
      record.target.parentElement &&
      record.target.parentElement.closest('.ghruv-src, .ghruv-dst, .ghruv-ui')
    ) {
      return true;
    }
    const added = record.addedNodes || [];
    const removed = record.removedNodes || [];
    if (!added.length && !removed.length) return false;

    // Считаем мутацию «нашей», если среди затронутых узлов есть наш span/кнопка.
    for (let i = 0; i < added.length; i++) {
      if (isOurElement(added[i])) return true;
      if (added[i].nodeType === 3 && added[i].parentElement && added[i].parentElement.closest('.ghruv-src, .ghruv-dst, .ghruv-ui')) return true;
    }
    for (let i = 0; i < removed.length; i++) {
      if (isOurElement(removed[i])) return true;
    }
    return false;
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(function (records) {
      let relevant = false;
      for (let i = 0; i < records.length; i++) {
        if (!isOurMutation(records[i])) {
          relevant = true;
          break;
        }
      }
      if (relevant) scheduleScan();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  /** GitHub — SPA: следим за сменой URL и событиями Turbo-навигации. */
  function startUrlWatcher() {
    function onNavigate() {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      hideSelectionUI();
      document.documentElement.classList.remove('ghruv-show-src');
      scheduleScan();
    }
    ['turbo:load', 'pjax:end', 'soft-nav:end', 'popstate'].forEach(function (name) {
      window.addEventListener(name, onNavigate, true);
    });
    urlWatcher = setInterval(onNavigate, 1000);
  }

  /* ======================================================================
   * Команды из popup / меню / горячих клавиш
   * ==================================================================== */

  async function handleCommand(message) {
    switch (message.action) {
      case 'toggle-global':
        return toggleGlobalMode();

      case 'show-source':
        return setGlobalMode(true);

      case 'show-translation':
        return setGlobalMode(false);

      case 'translate-page': {
        const blocks = collectBlocks();
        for (let i = 0; i < blocks.length; i++) {
          knownBlocks.add(blocks[i]);
          if (settings.showBlockButtons) ensureBlockButton(blocks[i]);
        }
        const scope = message.scope || 'viewport';
        const target = scope === 'all' ? blocks : blocks.filter(isVisible);
        return translateBlocks(target, { force: true });
      }

      case 'translate-block': {
        let block = findBlockFor(lastContextMenuTarget);
        if (!block) {
          const selection = window.getSelection();
          block = selection && selection.anchorNode ? findBlockFor(selection.anchorNode) : null;
        }
        if (!block) return { error: 'блок не найден' };
        return translateBlocks([block], { force: true });
      }

      case 'translate-selection':
        await translateSelection(message.text || lastSelectionText);
        return { ok: true };

      case 'restore':
        restoreAll();
        return { restored: true };

      case 'get-state':
        return {
          translated: translationCount,
          engine: lastEngine,
          mode: document.documentElement.classList.contains('ghruv-show-src') ? 'src' : 'dst',
          blocks: knownBlocks.size
        };

      default:
        return { error: 'неизвестная команда: ' + message.action };
    }
  }

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || typeof message.type !== 'string') return undefined;

    if (message.type === 'ghruv:content:command') {
      handleCommand(message)
        .then(function (result) { sendResponse(Object.assign({ ok: true }, result || {})); })
        .catch(function (error) {
          sendResponse({ ok: false, error: String((error && error.message) || error) });
        });
      return true;
    }

    if (message.type === 'ghruv:settings-changed' || message.type === 'ghruv:glossary-changed') {
      if (message.settings) settings = Object.assign(settings, message.settings);
      else loadSettings().then(applySettings);
      applySettings();
      sendResponse({ ok: true });
      return true;
    }

    return undefined;
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes) {
      if (changes.settings || changes.glossary) {
        loadSettings().then(applySettings);
      }
    });
  }

  /* ======================================================================
   * Инициализация
   * ==================================================================== */

  function init() {
    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('mousedown', function (event) {
      if (event.target && event.target.closest && event.target.closest('.ghruv-ui')) return;
      if (popover) popover.classList.remove('ghruv-visible');
    }, true);
    document.addEventListener('contextmenu', function (event) {
      lastContextMenuTarget = event.target;
    }, true);
    window.addEventListener('scroll', function () {
      if (selectionButton) selectionButton.classList.remove('ghruv-visible');
    }, { passive: true });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') hideSelectionUI();
    }, true);

    loadSettings().then(function () {
      applySettings();
      scan();
      startObserver();
      startUrlWatcher();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
