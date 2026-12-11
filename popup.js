/**
 * popup.js — логика окна настроек.
 * ---------------------------------------------------------------------------
 * Движок перевода в расширении ОДИН — локальный словарь (GlossaryEngine).
 * Поэтому:
 *   • список движков строится из каталога фонового скрипта и в Firefox
 *     содержит единственный пункт «Словарь (оффлайн)»; выбор заблокирован;
 *   • нет полей LibreTranslate и Ollama — эти движки удалены из проекта;
 *   • красного уведомления об ошибке перевода нет: словарь не может «не
 *     сработать» — в худшем случае текст останется как в оригинале.
 */
(function () {
  'use strict';

  const Glossary = (self.GHRU && self.GHRU.Glossary) || null;

  const CHECKBOXES = [
    'enabled',
    'autoTranslate',
    'showBlockButtons',
    'showSelectionButton',
    'highlight',
    'cacheEnabled'
  ];
  const SELECTS = ['engine', 'targetLang'];

  let settings = null;
  let capabilities = {
    isFirefox: false,
    defaultEngine: 'offline',
    engines: [{ id: 'offline', label: 'Словарь (оффлайн)', recommended: true, state: 'available' }],
    dictionary: { words: 0, phrases: 0 }
  };
  let saveTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  /** Promise-обёртка над chrome.runtime.sendMessage (Chrome + Firefox). */
  function sendBg(message) {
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

  /** kind: 'ok' | 'warn' | 'error'. Красный — только для настоящих сбоев. */
  function setStatus(text, kind) {
    const el = $('status');
    el.textContent = text || '';
    if (kind) el.setAttribute('data-kind', kind);
    else el.removeAttribute('data-kind');
  }

  /* ======================================================================
   * Каталог движков (единственный — словарь)
   * ==================================================================== */

  function normalizeCapabilities(response) {
    if (response && response.capabilities) return response.capabilities;
    return capabilities; // старый/неполный ответ — используем значение по умолчанию
  }

  function applyCapabilities() {
    const select = $('engine');
    const engines = Array.isArray(capabilities.engines) && capabilities.engines.length
      ? capabilities.engines
      : [{ id: 'offline', label: 'Словарь (оффлайн)', recommended: true, state: 'available' }];

    select.textContent = '';
    engines.forEach(function (engine) {
      const option = document.createElement('option');
      option.value = engine.id;
      option.textContent = engine.label + (engine.recommended ? ' — рекомендуется' : '');
      if (engine.state && engine.state !== 'available') {
        option.textContent += ' (недоступен)';
        option.disabled = true;
      }
      select.appendChild(option);
    });

    // Других движков нет — выбор фиксирован. В Firefox это принципиально:
    // ML-переводчика и offscreen там не существует.
    const onlyOne = engines.length <= 1;
    select.disabled = onlyOne;
    if (onlyOne) select.value = engines[0].id;
    else select.value = capabilities.defaultEngine || engines[0].id;

    const dict = capabilities.dictionary || { words: 0, phrases: 0 };
    $('engineHint').textContent = capabilities.isFirefox
      ? 'В Firefox доступен только словарь: ' + dict.words + ' слов, ' + dict.phrases + ' фраз. Сеть не используется.'
      : 'Локальный словарь: ' + dict.words + ' слов, ' + dict.phrases + ' фраз. Мгновенно, без сети.';

    $('engineSummary').textContent =
      'Движок: ' + engines[0].label + '. Слов: ' + dict.words + ', словосочетаний: ' + dict.phrases +
      '. Незнакомые слова остаются как в оригинале — ошибка перевода невозможна.';

    $('fxNote').hidden = !capabilities.isFirefox;
  }

  /* ======================================================================
   * Настройки
   * ==================================================================== */

  function render() {
    CHECKBOXES.forEach(function (id) {
      const el = $(id);
      if (el) el.checked = !!settings[id];
    });
    SELECTS.forEach(function (id) {
      const el = $(id);
      if (!el) return;
      // Значение, которого нет в списке (например, старый 'ollama'),
      // молча подменяем движком по умолчанию.
      const known = Array.prototype.some.call(el.options, function (option) {
        return option.value === settings[id];
      });
      el.value = known ? settings[id] : capabilities.defaultEngine || 'offline';
    });
  }

  function collectPatch() {
    const patch = {};
    CHECKBOXES.forEach(function (id) {
      const el = $(id);
      if (el) patch[id] = el.checked;
    });
    SELECTS.forEach(function (id) {
      const el = $(id);
      if (el && !el.disabled) patch[id] = el.value;
      else if (el && el.options.length === 1) patch[id] = el.options[0].value;
    });
    return patch;
  }

  async function saveSettings(patch, message) {
    try {
      const response = await sendBg({ type: 'ghruv:settings:set', patch: patch });
      if (response && response.ok) {
        settings = response.settings;
        if (response.capabilities) {
          capabilities = response.capabilities;
          applyCapabilities();
        }
        if (message) setStatus(message, 'ok');
      } else {
        setStatus('Не удалось сохранить настройки', 'warn');
      }
    } catch (error) {
      setStatus('Не удалось сохранить настройки: ' + String((error && error.message) || error), 'error');
    }
  }

  function scheduleSave(patch) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      saveSettings(patch, 'Настройки сохранены');
    }, 400);
  }

  /* ======================================================================
   * Словарь пользовательских терминов
   * ==================================================================== */

  function updateGlossaryCount() {
    const entries = Glossary ? Glossary.parseGlossaryText($('glossaryText').value) : [];
    $('glossaryCount').textContent = 'Записей: ' + entries.length;
  }

  async function loadGlossary() {
    try {
      const response = await sendBg({ type: 'ghruv:glossary:get' });
      if (response && response.ok) {
        $('glossaryText').value = Glossary ? Glossary.serializeGlossary(response.glossary) : '';
        updateGlossaryCount();
      }
    } catch (error) {
      setStatus('Словарь недоступен: ' + String((error && error.message) || error), 'error');
    }
  }

  async function saveGlossary() {
    const text = $('glossaryText').value;
    try {
      const response = await sendBg({ type: 'ghruv:glossary:set', text: text });
      if (response && response.ok) {
        $('glossaryText').value = Glossary ? Glossary.serializeGlossary(response.glossary) : text;
        updateGlossaryCount();
        setStatus('Словарь сохранён: ' + (response.glossary || []).length + ' записей', 'ok');
      } else {
        setStatus('Не удалось сохранить словарь', 'warn');
      }
    } catch (error) {
      setStatus('Ошибка сохранения словаря: ' + String((error && error.message) || error), 'error');
    }
  }

  /* ======================================================================
   * Диагностика движка
   * ==================================================================== */

  function renderEngines(engines) {
    const container = $('probeResults');
    container.textContent = '';

    if (!engines || !engines.length) {
      const empty = document.createElement('div');
      empty.className = 'ghruv-engine-detail';
      empty.textContent = 'Каталог движков пуст — это внутренняя ошибка.';
      container.appendChild(empty);
      return;
    }

    engines.forEach(function (engine) {
      const row = document.createElement('div');
      row.className = 'ghruv-engine';
      row.setAttribute('data-state', engine.state || (engine.available ? 'available' : 'unavailable'));

      const dot = document.createElement('span');
      dot.className = 'ghruv-engine-dot';

      const info = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'ghruv-engine-name';
      name.textContent = engine.label;
      const detail = document.createElement('div');
      detail.className = 'ghruv-engine-detail';
      detail.textContent = engine.detail || engine.state || '';

      info.appendChild(name);
      info.appendChild(detail);
      row.appendChild(dot);
      row.appendChild(info);
      container.appendChild(row);
    });
  }

  async function probeEngine(silent) {
    if (!silent) setStatus('Проверяю словарь…');
    try {
      const response = await sendBg({ type: 'ghruv:engines:catalog' });
      if (response && response.ok) {
        capabilities = normalizeCapabilities(response);
        applyCapabilities();
        renderEngines(capabilities.engines);
        if (!silent) {
          const dict = capabilities.dictionary || { words: 0, phrases: 0 };
          setStatus('Словарь готов: ' + dict.words + ' слов, ' + dict.phrases + ' фраз', 'ok');
        }
      } else {
        setStatus('Не удалось прочитать каталог движков', 'warn');
      }
    } catch (error) {
      setStatus('Не удалось проверить движок: ' + String((error && error.message) || error), 'error');
    }
  }

  /* ======================================================================
   * Команды для активной вкладки
   * ==================================================================== */

  function getActiveTab() {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
          void chrome.runtime.lastError;
          resolve((tabs || [])[0] || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function isGitHubUrl(url) {
    return typeof url === 'string' && /^https:\/\/(gist\.)?github\.com\//.test(url);
  }

  async function runCommand(action, scope) {
    const tab = await getActiveTab();
    if (!tab || tab.id === undefined) {
      setStatus('Нет активной вкладки', 'warn');
      return;
    }
    if (tab.url && !isGitHubUrl(tab.url)) {
      setStatus('Откройте страницу github.com — расширение работает только там', 'warn');
      return;
    }

    setStatus('Выполняю…');
    try {
      const response = await sendBg({
        type: 'ghruv:tab:command',
        tabId: tab.id,
        action: action,
        scope: scope || 'viewport'
      });
      const inner = (response && response.response) || {};

      if (!response || !response.ok) {
        setStatus('Команда не выполнена: ' + ((response && response.error) || 'неизвестная причина'), 'warn');
        return;
      }
      if (inner.error) {
        setStatus('Не удалось: ' + inner.error, 'warn');
        return;
      }

      if (action === 'translate-page') {
        const count = inner.translated || 0;
        if (inner.degraded) {
          // Словарь не смог ничего заменить — текст остался как есть. Это не сбой.
          setStatus('Словарь не нашёл знакомых слов: текст оставлен как в оригинале', 'warn');
        } else if (count) {
          setStatus('Переведено фрагментов: ' + count + ' · движок: ' + engineLabel(inner.engine), 'ok');
        } else {
          setStatus('Нечего переводить — текст уже переведён или неизвестные слова', undefined);
        }
      } else if (action === 'toggle-global') {
        setStatus('Режим: ' + (inner.mode === 'src' ? 'оригинал' : 'перевод'), 'ok');
      } else if (action === 'restore') {
        setStatus('Перевод убран со страницы', 'ok');
      } else {
        setStatus('Готово', 'ok');
      }
    } catch (error) {
      setStatus('Команда не выполнена: ' + String((error && error.message) || error), 'warn');
    }
  }

  function engineLabel(id) {
    const found = (capabilities.engines || []).filter(function (engine) {
      return engine.id === id;
    })[0];
    return (found && found.short) || (found && found.label) || 'Словарь';
  }

  /* ======================================================================
   * Вкладки окна настроек
   * ==================================================================== */

  function initTabs() {
    const tabs = Array.prototype.slice.call(document.querySelectorAll('.ghruv-tab'));
    const panels = Array.prototype.slice.call(document.querySelectorAll('.ghruv-panel'));
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        const name = tab.getAttribute('data-tab');
        tabs.forEach(function (t) { t.setAttribute('aria-selected', t === tab ? 'true' : 'false'); });
        panels.forEach(function (panel) {
          panel.classList.toggle('ghruv-active', panel.getAttribute('data-panel') === name);
        });
      });
    });
  }

  /* ======================================================================
   * Инициализация
   * ==================================================================== */

  function bindControls() {
    CHECKBOXES.forEach(function (id) {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', function () {
        saveSettings(collectPatch(), 'Настройки сохранены');
      });
    });

    SELECTS.forEach(function (id) {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', function () {
        saveSettings(collectPatch(), 'Настройки сохранены');
      });
    });

    $('clearCache').addEventListener('click', async function () {
      await sendBg({ type: 'ghruv:cache:clear' });
      setStatus('Кэш очищен', 'ok');
      refreshCacheInfo();
    });

    $('probeAll').addEventListener('click', function () { probeEngine(false); });

    $('saveGlossary').addEventListener('click', saveGlossary);
    $('resetGlossary').addEventListener('click', async function () {
      const response = await sendBg({ type: 'ghruv:glossary:reset' });
      if (response && response.ok) {
        $('glossaryText').value = Glossary ? Glossary.serializeGlossary(response.glossary) : '';
        updateGlossaryCount();
        setStatus('Словарь сброшен к значениям по умолчанию', 'ok');
      }
    });
    $('copyGlossary').addEventListener('click', function () {
      const text = $('glossaryText').value;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () { setStatus('Словарь скопирован в буфер обмена', 'ok'); },
          function () { setStatus('Не удалось скопировать', 'warn'); }
        );
      }
    });
    $('importGlossary').addEventListener('click', async function () {
      try {
        const text = await navigator.clipboard.readText();
        if (!text) {
          setStatus('Буфер обмена пуст', 'warn');
          return;
        }
        $('glossaryText').value = text;
        updateGlossaryCount();
        setStatus('Вставлено из буфера обмена — не забудьте «Сохранить»', 'ok');
      } catch (error) {
        setStatus('Браузер не дал прочитать буфер обмена — вставьте вручную', 'warn');
      }
    });
    $('glossaryText').addEventListener('input', updateGlossaryCount);

    $('btnTranslatePage').addEventListener('click', function () { runCommand('translate-page', 'viewport'); });
    $('btnTranslateAll').addEventListener('click', function () { runCommand('translate-page', 'all'); });
    $('btnToggleOriginal').addEventListener('click', function () { runCommand('toggle-global'); });
    $('btnRestore').addEventListener('click', function () { runCommand('restore'); });
  }

  async function refreshCacheInfo() {
    try {
      const response = await sendBg({ type: 'ghruv:cache:stats' });
      if (response && response.ok) {
        $('cacheInfo').textContent = 'В кэше: ' + response.size + ' / ' + response.limit;
      }
    } catch (e) { /* некритично */ }
  }

  async function init() {
    initTabs();
    bindControls();

    try {
      const response = await sendBg({ type: 'ghruv:settings:get' });
      if (!response || !response.ok) {
        setStatus('Не удалось прочитать настройки', 'error');
        return;
      }
      settings = response.settings;
      capabilities = normalizeCapabilities(response);
      applyCapabilities();
      render();
    } catch (error) {
      setStatus('Фоновый скрипт недоступен: ' + String((error && error.message) || error), 'error');
      return;
    }

    await loadGlossary();
    refreshCacheInfo();
    probeEngine(true);

    const tab = await getActiveTab();
    if (tab && tab.url && !isGitHubUrl(tab.url)) {
      setStatus('Откройте страницу github.com, чтобы переводить текст');
      ['btnTranslatePage', 'btnTranslateAll', 'btnToggleOriginal', 'btnRestore'].forEach(function (id) {
        $(id).disabled = true;
      });
    } else if (tab) {
      setStatus('Готово к работе');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
