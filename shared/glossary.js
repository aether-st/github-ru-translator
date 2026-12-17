/**
 * shared/glossary.js
 * ---------------------------------------------------------------------------
 * Пользовательский словарь терминов + механика «защиты» терминов при переводе.
 *
 * Идея: перед отправкой текста в движок перевода мы заменяем все термины из
 * словаря на непечатные плейсхолдеры вида \uE0000\uE001. Машинный переводчик
 * (или LLM) видит вместо термина «непереводимый» символ и с большой
 * вероятностью оставляет его на месте. После перевода мы возвращаем термин
 * обратно — либо в исходном виде (режим keep), либо в заданном пользователем
 * переводе (режим map).
 *
 * Файл — обычный (не модульный) скрипт: он подключается
 *   • как content script (см. manifest.json → content_scripts.js)
 *   • через importScripts() в сервис-воркере (background.js)
 *   • через <script src> в popup.html
 *   • через vm.runInNewContext() в тестах (test/smoke-test.mjs)
 *
 * Экспорт: globalThis.GHRU.Glossary
 */
(function (root) {
  'use strict';

  // Плейсхолдеры в Private Use Area: они не являются буквами ни для одного
  // языка, поэтому переводчики не пытаются их «перевести», а сохраняют как есть.
  const TOKEN_OPEN = '\uE000';
  const TOKEN_CLOSE = '\uE001';
  const TOKEN_RE_SOURCE = TOKEN_OPEN + '\\s*(\\d+)\\s*' + TOKEN_CLOSE;

  /**
   * Словарь по умолчанию. Формат записи:
   *   source  — английский термин (то, что ищем в тексте);
   *   target  — перевод (используется только при mode: 'map');
   *   mode    — 'keep'  → не переводить, вернуть как в оригинале;
   *             'map'   → вернуть строго указанный target;
   *   caseSensitive — учитывать регистр при поиске;
   *   wholeWord     — искать только целые слова (false — подстроку).
   */
  const DEFAULT_GLOSSARY = [
    // --- то, что почти всегда оставляют латиницей -------------------------
    { source: 'API', target: 'API', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'CLI', target: 'CLI', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'SDK', target: 'SDK', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'JSON', target: 'JSON', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'YAML', target: 'YAML', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'TOML', target: 'TOML', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'HTTP', target: 'HTTP', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'HTTPS', target: 'HTTPS', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'REST', target: 'REST', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'GraphQL', target: 'GraphQL', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'WebSocket', target: 'WebSocket', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'URL', target: 'URL', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'URI', target: 'URI', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'HTML', target: 'HTML', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'CSS', target: 'CSS', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'DOM', target: 'DOM', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'SQL', target: 'SQL', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'JWT', target: 'JWT', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'OAuth', target: 'OAuth', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'SSH', target: 'SSH', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'TLS', target: 'TLS', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'TCP', target: 'TCP', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'UDP', target: 'UDP', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'CI/CD', target: 'CI/CD', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'CI', target: 'CI', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'README', target: 'README', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Dockerfile', target: 'Dockerfile', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Makefile', target: 'Makefile', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'GitHub', target: 'GitHub', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'GitLab', target: 'GitLab', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Docker', target: 'Docker', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Kubernetes', target: 'Kubernetes', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Linux', target: 'Linux', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'macOS', target: 'macOS', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Windows', target: 'Windows', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'JavaScript', target: 'JavaScript', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'TypeScript', target: 'TypeScript', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Python', target: 'Python', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Node.js', target: 'Node.js', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'npm', target: 'npm', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'React', target: 'React', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Webpack', target: 'Webpack', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Vite', target: 'Vite', mode: 'keep', caseSensitive: true, wholeWord: true },

    // --- общепринятые русские эквиваленты технических терминов -------------
    { source: 'commit', target: 'коммит', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'commits', target: 'коммиты', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'repository', target: 'репозиторий', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'pull request', target: 'пул-реквест', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'pull requests', target: 'пул-реквесты', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'changelog', target: 'список изменений', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'maintainer', target: 'мейнтейнер', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'contributor', target: 'участник', mode: 'map', caseSensitive: false, wholeWord: true },

    /* ==================================================================
     * Git и совместная работа (целевая аудитория — разработчики)
     * ================================================================== */
    { source: 'commit message', target: 'сообщение коммита', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'commit history', target: 'история коммитов', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'merge conflict', target: 'конфликт слияния', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'default branch', target: 'ветка по умолчанию', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'cherry-pick', target: 'выборочное применение', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'commits', target: 'коммиты', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'commit', target: 'коммит', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'branches', target: 'ветки', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'branch', target: 'ветка', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'merge', target: 'слияние', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'rebase', target: 'перебазирование', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'stash', target: 'отложенные изменения', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'checkout', target: 'переключение', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'push', target: 'отправить', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'pull', target: 'подтянуть', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'fetch', target: 'получить', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'diff', target: 'диф', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'conflict', target: 'конфликт', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'worktree', target: 'рабочее дерево', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'submodule', target: 'подмодуль', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'gitignore', target: 'gitignore', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'HEAD', target: 'HEAD', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'origin', target: 'origin', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'upstream', target: 'upstream', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'git', target: 'git', mode: 'keep', caseSensitive: false, wholeWord: true },
    { source: 'GitHub Actions', target: 'GitHub Actions', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'await', target: 'await', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'async', target: 'async', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'const', target: 'const', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'def', target: 'def', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'int', target: 'int', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'str', target: 'str', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'bool', target: 'bool', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'true', target: 'true', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'false', target: 'false', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'null', target: 'null', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'let', target: 'let', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'var', target: 'var', mode: 'keep', caseSensitive: true, wholeWord: true },

    /* ==================================================================
     * Godot / GDScript / игровая разработка
     * ================================================================== */
    { source: 'sprite sheet', target: 'спрайт-лист', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'rigid body', target: 'твёрдое тело', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'game engine', target: 'игровой движок', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'game loop', target: 'игровой цикл', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'frame rate', target: 'частота кадров', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'delta time', target: 'дельта времени', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'rigidbody', target: 'твёрдое тело', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'sprites', target: 'спрайты', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'sprite', target: 'спрайт', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'assets', target: 'ресурсы', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'asset', target: 'ресурс', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'signals', target: 'сигналы', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'signal', target: 'сигнал', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'slots', target: 'слоты', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'slot', target: 'слот', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'nodes', target: 'узлы', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'scenes', target: 'сцены', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'scene', target: 'сцена', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'gameplay', target: 'геймплей', mode: 'map', caseSensitive: false, wholeWord: true },
    // Node.js и API-имена Godot должны идти ДО короткого 'node' —
    // компилятор сортирует правила по длине, поэтому здесь порядок не важен,
    // но так список читается понятнее.
    { source: 'Node.js', target: 'Node.js', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'node', target: 'узел', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'Godot', target: 'Godot', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'GDScript', target: 'GDScript', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'GDShader', target: 'GDShader', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Node2D', target: 'Node2D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Node3D', target: 'Node3D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Sprite2D', target: 'Sprite2D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'RigidBody2D', target: 'RigidBody2D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'CharacterBody2D', target: 'CharacterBody2D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'StaticBody2D', target: 'StaticBody2D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Area2D', target: 'Area2D', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'TileMap', target: 'TileMap', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'ShaderMaterial', target: 'ShaderMaterial', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'AnimationPlayer', target: 'AnimationPlayer', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'AnimationTree', target: 'AnimationTree', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'PackedScene', target: 'PackedScene', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'SceneTree', target: 'SceneTree', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'ResourceLoader', target: 'ResourceLoader', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'FileAccess', target: 'FileAccess', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Viewport', target: 'Viewport', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'shader', target: 'шейдер', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'tilemap', target: 'карта тайлов', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'hitbox', target: 'хитбокс', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'raycast', target: 'рейкаст', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'pathfinding', target: 'поиск пути', mode: 'map', caseSensitive: false, wholeWord: true },

    /* ==================================================================
     * Python и его окружение
     * ================================================================== */
    { source: 'virtual environment', target: 'виртуальное окружение', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'type hints', target: 'аннотации типов', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'docstring', target: 'строка документации', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'interpreter', target: 'интерпретатор', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'decorator', target: 'декоратор', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'Python', target: 'Python', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'PyPI', target: 'PyPI', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'pip', target: 'pip', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'venv', target: 'venv', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'virtualenv', target: 'virtualenv', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'NumPy', target: 'NumPy', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'pandas', target: 'pandas', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'PyTorch', target: 'PyTorch', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Django', target: 'Django', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Flask', target: 'Flask', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'FastAPI', target: 'FastAPI', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Jupyter', target: 'Jupyter', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'requirements.txt', target: 'requirements.txt', mode: 'keep', caseSensitive: true, wholeWord: true },

    /* ==================================================================
     * Linux, сборка, окружение
     * ================================================================== */
    { source: 'working directory', target: 'рабочий каталог', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'package manager', target: 'менеджер пакетов', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'daemon', target: 'демон', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'kernel', target: 'ядро', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'distro', target: 'дистрибутив', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'mount', target: 'монтирование', mode: 'map', caseSensitive: false, wholeWord: true },
    { source: 'CMake', target: 'CMake', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'GCC', target: 'GCC', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Clang', target: 'Clang', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'LLVM', target: 'LLVM', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Ninja', target: 'Ninja', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Ubuntu', target: 'Ubuntu', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Debian', target: 'Debian', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Fedora', target: 'Fedora', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Alpine', target: 'Alpine', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'Arch', target: 'Arch', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'systemd', target: 'systemd', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'bash', target: 'bash', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'zsh', target: 'zsh', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'POSIX', target: 'POSIX', mode: 'keep', caseSensitive: true, wholeWord: true }
  ];

  /** Приводит «сырую» запись словаря к каноническому виду. */
  function normalizeEntry(raw) {
    if (!raw) return null;
    const source = String(raw.source == null ? '' : raw.source).trim();
    if (!source) return null;
    const mode = raw.mode === 'map' ? 'map' : 'keep';
    const target = raw.target == null ? source : String(raw.target);
    return {
      source: source,
      target: mode === 'map' ? target : source,
      mode: mode,
      // По умолчанию регистр не важен, но для коротких аббревиатур (Go, C)
      // пользователю стоит включать caseSensitive.
      caseSensitive: !!raw.caseSensitive,
      wholeWord: raw.wholeWord !== false
    };
  }

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Компилирует список записей в набор правил поиска/замены.
   * Длинные термины обрабатываются первыми, чтобы «pull request» не был
   * съеден правилом «request».
   */
  function compile(entries) {
    const list = (Array.isArray(entries) ? entries : [])
      .map(normalizeEntry)
      .filter(Boolean);

    const rules = list
      .map(function (entry) {
        const body = escapeRegExp(entry.source);
        const flags = entry.caseSensitive ? 'g' : 'gi';

        let re = null;
        if (entry.wholeWord) {
          // \p{L}\p{N}_ вокруг слова — корректная «граница слова» и для
          // латиницы, и для текста с кириллицей/подчёркиваниями.
          try {
            re = new RegExp(
              '(?<![\\p{L}\\p{N}_])' + body + '(?![\\p{L}\\p{N}_])',
              flags + 'u'
            );
          } catch (e) {
            // Старый движок без lookbehind — откатываемся на \b.
            re = null;
          }
        }
        if (!re) {
          try {
            re = new RegExp(entry.wholeWord ? '\\b' + body + '\\b' : body, flags);
          } catch (e) {
            re = new RegExp(escapeRegExp(entry.source), 'gi');
          }
        }
        return { entry: entry, re: re };
      })
      .sort(function (a, b) {
        return b.entry.source.length - a.entry.source.length;
      });

    /**
     * Заменяет термины на плейсхолдеры.
     * Для режима map сохраняем регистр оригинала: «Commit» → «Коммит»,
     * «commit» → «коммит» — иначе начало предложения останется со строчной.
     * @returns {{text: string, tokens: string[]}}
     */
    function protect(text) {
      let out = text == null ? '' : String(text);
      const tokens = [];
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        rule.re.lastIndex = 0;
        out = out.replace(rule.re, function (match) {
          const idx = tokens.length;
          // keep → возвращаем ровно то, что было в тексте (сохраняя регистр),
          // map  → возвращаем заданный пользователем перевод.
          tokens.push(rule.entry.mode === 'keep' ? match : matchTargetCase(match, rule.entry.target));
          return TOKEN_OPEN + idx + TOKEN_CLOSE;
        });
      }
      return { text: out, tokens: tokens };
    }

    /** Переносит заглавную букву оригинала на перевод: Commit → Коммит. */
    function matchTargetCase(match, target) {
      const source = String(match || '');
      const value = String(target == null ? '' : target);
      if (!value) return value;
      const firstSource = source.charAt(0);
      if (firstSource !== firstSource.toUpperCase() || firstSource === firstSource.toLowerCase()) {
        return value; // оригинал со строчной (или не буква) — не трогаем
      }
      if (source.length > 1 && source === source.toUpperCase() && /[A-Za-z]/.test(source)) {
        return value.toUpperCase(); // API → API
      }
      return value.charAt(0).toUpperCase() + value.slice(1);
    }

    /** Убирает «осиротевшие» плейсхолдеры, если переводчик их всё же испортил. */
    function stripTokens(text) {
      return String(text == null ? '' : text).replace(
        new RegExp('[' + TOKEN_OPEN + TOKEN_CLOSE + ']', 'g'),
        ''
      );
    }

    /**
     * Возвращает термины на место после перевода.
     * Терпит лишние пробелы внутри плейсхолдера (некоторые MT их добавляют).
     */
    function restore(text, tokens) {
      let out = text == null ? '' : String(text);
      if (!tokens || !tokens.length) return stripTokens(out);
      out = out.replace(new RegExp(TOKEN_RE_SOURCE, 'g'), function (match, digits) {
        const idx = Number(digits);
        if (Number.isFinite(idx) && tokens[idx] !== undefined) return tokens[idx];
        return match;
      });
      return stripTokens(out);
    }

    return {
      rules: rules,
      protect: protect,
      restore: restore,
      stripTokens: stripTokens,
      size: rules.length
    };
  }

  /**
   * Разбор текстового представления словаря (редактор в popup).
   * Формат строки:  `термин = перевод`  либо  `термин !` (не переводить).
   * `#` в начале строки — комментарий. Пустые строки игнорируются.
   */
  function parseGlossaryText(text) {
    const result = [];
    const lines = String(text == null ? '' : text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;

      const keepMatch = line.match(/^(.*?)\s*[!]\s*$/);
      if (keepMatch) {
        const entry = normalizeEntry({ source: keepMatch[1], mode: 'keep' });
        if (entry) result.push(entry);
        continue;
      }

      const mapMatch = line.match(/^(.*?)\s*(?:=>|=|\|)\s*(.*)$/);
      if (mapMatch) {
        const entry = normalizeEntry({
          source: mapMatch[1],
          target: mapMatch[2],
          mode: 'map'
        });
        if (entry) result.push(entry);
        continue;
      }

      const entry = normalizeEntry({ source: line, mode: 'keep' });
      if (entry) result.push(entry);
    }
    return result;
  }

  /** Обратная операция: словарь → текст для textarea в popup. */
  function serializeGlossary(entries) {
    return (Array.isArray(entries) ? entries : [])
      .map(normalizeEntry)
      .filter(Boolean)
      .map(function (e) {
        return e.mode === 'keep' ? e.source + ' !' : e.source + ' = ' + e.target;
      })
      .join('\n');
  }

  const Glossary = {
    TOKEN_OPEN: TOKEN_OPEN,
    TOKEN_CLOSE: TOKEN_CLOSE,
    DEFAULT_GLOSSARY: DEFAULT_GLOSSARY,
    normalizeEntry: normalizeEntry,
    compile: compile,
    parseGlossaryText: parseGlossaryText,
    serializeGlossary: serializeGlossary,
    escapeRegExp: escapeRegExp
  };

  root.GHRU = root.GHRU || {};
  root.GHRU.Glossary = Glossary;
})(typeof globalThis !== 'undefined' ? globalThis : self);
