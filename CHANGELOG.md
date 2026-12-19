# История изменений

Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/),
версии — по [Semantic Versioning](https://semver.org/lang/ru/).

## [1.2.1] — 2026-12-19

### Исправлено

- **Загрузка в addons.mozilla.org отклонялась: «/name must NOT have more than
  45 characters».** Имя было 47 символов. Теперь «GitHub RU Translator — GitHub
  по-русски» (39). Заодно под лимиты магазинов приведены остальные поля:
  `short_name` 16 → 9 (лимит Chrome — 12), `description` 151/159 → 119
  (лимит Chrome и AMO — 132). Раньше они проходили только потому, что загрузка
  валилась раньше — на имени.
- `author: local` → `Aether Studio`.

### Добавлено

- Проверки лимитов магазинов в `test/verify-structure.mjs` (name, short_name,
  description) и согласованность `data_collection_permissions` с
  `strict_min_version`.
- Шаг `addons-linter` в CI: та же проверка, которой AMO валидирует загрузку,
  теперь выполняется на каждую сборку — отказ магазина видно до отправки.

### Примечание

- Firefox требует поле `browser_specific_settings.gecko.data_collection_permissions`
  (какие данные собирает расширение). Оно поддерживается начиная с Firefox 140,
  поэтому при заявленном `strict_min_version: 115` линтер предупреждает о
  неподдерживаемом ключе. Совместимость с 115+ сохранена: для обновления
  существующего расширения это предупреждение, а не ошибка. Чтобы в карточке AMO
  появилась отметка «данные не собираются», нужно поднять минимум до 140 — тогда
  достаточно добавить `{"required": ["none"]}`.

## [1.2.0] — 2026-12-17

### Добавлено

- **Словарь расширен по корпусу реальных README.** Скачал 46 README популярных
  проектов (465 КБ текста: CPython, Django, React, Kubernetes, Godot, Playwright,
  Tauri, Home Assistant, «coding-interview-university» и другие), посчитал частоты
  и добавил то, чего не хватало чаще всего. Итог: **869 → 1191 слово (+322)** и
  **180 → 196 словосочетаний (+16)**.
- **64 формы множественного числа заданы явно.** Раньше они выводились из
  единственного числа: `projects` → «Проект», `images` → «Изображение»,
  `structures` → «Структура». Теперь — «проекты», «изображения», «структуры»:
  `applications`, `binaries`, `components`, `developers`, `downloads`, `guides`,
  `libraries`, `licenses`, `models`, `problems`, `services`, `templates`,
  `tutorials`, `workflows` и другие.
- **Частотные слова из README:** `interview`, `complexity`, `infrastructure`,
  `patterns`, `prerequisites`, `troubleshooting`, `reliability`, `authentication`,
  `integration`, `machine`, `modern`, `profile`, `analysis`, `research`,
  `knowledge`, `experience`, `product`, `platform`, `skills`, `policy` и другие
  (всего 258 новых слов помимо форм множественного числа).
- **Типовые строки README теперь переводятся целиком:** «All rights reserved» →
  «Все права защищены», «Code of conduct» → «Кодекс поведения», «Privacy policy»
  → «Политика конфиденциальности», «Good first issue» → «Хорошая первая задача»,
  «Help wanted» → «Нужна помощь», «Machine learning» → «Машинное обучение»,
  «Operating system» → «Операционная система», «Mailing list» → «Список рассылки»,
  «You will be able to…» → «Вы сможете…», «Email us» → «Напишите нам»,
  «Reach out» → «Связаться».
- **Ключевые слова языков в глоссарии** (`await`, `async`, `const`, `def`, `int`,
  `let`, `var`, `true`, `false`, `null`): на страницах с кодом они защищены явно,
  чтобы однажды не перевестись как обычные слова.
- **4 проверки** (всего 161): формы множественного числа, частотные слова,
  строки README и «runs on».

### Исправлено

- `runs` → «работает» (было «запуски»: «Инструмент запуски на Linux»).
- `documented` → «документирован» (было «документ»).
- Удалены 9 дублирующихся ключей словаря — второе значение молча побеждало первое
  (`contains`, `dependency`, `dialog`, `environment`, `issue`, `issues`, `level`,
  `tag`, `variable`). Порог проверки размера словаря поднят с 400 до 1000 слов.

## [1.1.0] — 2026-12-17

### Исправлено

- **Сокращения больше не рвутся об апостроф.** «You can’t perform that action»
  превращалось в «Вы можете’t perform…»: правило «you can» срабатывало раньше, чем
  «can’t». Теперь сокращения обрабатываются отдельным проходом (35 форм) до общих
  словосочетаний, а типографские апострофы (`‘ ’ ´`) приводятся к ASCII.
- **Основа слова `-es`.** Отбрасывалась у любого слова, поэтому «notes» давало
  основу «not» и переводилось как «Не». Теперь `-es` отбрасывается только после
  шипящих и свистящих: `boxes` → `box`, `watches` → `watch`.
- **Множественное число** больше не подменяется единственным: `notes`, `bugs`,
  `lines`, `pages`, `requests`, `messages`, `responses`, `names`, `states`,
  `cases`, `classes`, `processes`, `words`, `addresses`.
- **Составные слова через дефис** переводятся, если есть в словаре: `read-only`,
  `cross-platform`, `command-line`, `open-source`, `real-time`, `up-to-date`,
  `built-in`, `user-friendly`, `step-by-step`, `third-party`, `well-known`,
  `high-quality`, `low-level`, `end-to-end`, `dependency-free`, `multi-platform`.
  Незнакомые по-прежнему остаются как есть — это может быть код.
- **Служебные глаголы** (`was`, `were`, `do`, `does`, `did`, `has`, `have`, `had`,
  `will`, `would`, `shall`) не остаются латиницей посреди русской фразы.
- **Знаки препинания.** После удаления служебных слов не остаётся «, ,» и «, .»,
  а « - » между словами превращается в тире.
- **Латиница в переводах фраз.** Словесный проход идёт после фраз и переводил
  такое слово второй раз («создать issue» → «создать проблема»). Теперь это
  запрещено правилом и проверяется тестом.

### Добавлено

- **87 новых слов** — в основном те, что раньше оставались латиницей прямо
  посреди фразы: `owner`, `ahead`, `contributions`, `someone`, `failure`,
  `website`, `changelog`, `document`, `improve`, `pass`, `avoid`, `prevent`,
  `handle`, `publish`, `approval`, `topic` и другие.
- **45 словосочетаний**: сокращения с местоимениями («you can’t» → «вы не можете»),
  служебные обороты («it is», «there is», «as well») и типовые строки GitHub —
  «Files changed», «No description, website, or topics provided»,
  «This repository has been archived by the owner», «Please open an issue first»,
  «Read more about it in the documentation».
- **Согласование частых оборотов.** Словарь не умеет род и падеж, поэтому такие
  пары заданы целиком: «this repository» → «этот репозиторий», «this branch» →
  «эта ветка», «by the owner» → «владельцем».
- **13 новых проверок** (всего 157): сокращения, дефисные слова, множественное
  число, служебные глаголы, латиница и дубликаты в таблицах фраз.

### Изменено

- **Меньше разрешений.** Из обоих манифестов убраны `http://127.0.0.1/*` и
  `http://localhost/*` — они остались от прежних версий с сетевыми движками,
  а в коде нет ни одного сетевого запроса. Проверка приватности теперь запрещает
  любые http(s)-адреса в поставляемых скриптах.
- **CI:** `npm ci` вместо `npm install`, проверка синтаксиса всех пяти
  поставляемых скриптов (`node --check`), матрица Node 22 и 24, экшены запинены
  по SHA (теги мутабельны).
- **Версия** синхронизирована в `manifest.json`, `manifest.firefox.json`,
  `package.json` и `package-lock.json` (раньше `package.json` отставал) —
  расхождение теперь ловит тест.
- README: актуальные размеры словаря (869 слов, 180 словосочетаний) и число
  проверок.

## [1.0.1] — 2026-12-11

### Добавлено

- Витрина расширения — `docs/demo.html`: настоящий `content.js` и словарь на
  GitHub-подобной странице; из неё собран скриншот `docs/demo.png` для README
  и карточек продукта.
- 70 новых слов и 30 словосочетаний: `install`, `compile`, `report`, `coverage`,
  `mock`, `stub`, `fixture`, `benchmark`, `credentials`, `session`, `cookie`,
  `reviewer`, `approver`, `feedback`, `summary` и другие частотные слова из
  README и обсуждений.
- Связки «is/are + причастие»: `are listed` → «перечислены», `is set` → «задан»,
  `are installed` → «устанавливаются», `is supported` → «поддерживается» —
  без них пословный перевод звучал рвано.
- Порядок действий: `first step` → «первый шаг», `next step` → «следующий шаг».

### Исправлено

- `second` переводится как «второй» (раньше — «секунда», из-за чего
  «Second step» превращалось в «Секунда шаг»); для времени остались
  `seconds` и словосочетание `per second`.
- Вернулись случайно потерянные при рефакторинге `install`, `compile`,
  `compilation`.

## [1.0.0] — 2026-12-11

Первая публичная версия.

### Добавлено

- Перевод README, issue, pull request'ов, комментариев, релизов и описаний
  коммитов на русский язык (14 типов контейнеров GitHub).
- Три способа перевести текст: кнопка `RU` у блока, кнопка при выделении,
  контекстное меню; горячие клавиши `Alt+Shift+R` и `Alt+Shift+T`.
- Сохранение форматирования Markdown: переводятся только текстовые узлы,
  код и структура остаются нетронутыми.
- Мгновенное переключение «оригинал ↔ перевод» по блоку и по всей странице,
  а также полный откат перевода.
- Пользовательский словарь терминов (`термин !` — не переводить,
  `термин = перевод`) с защитой плейсхолдерами и сохранением регистра.
- Кэш переводов (LRU + `chrome.storage.local`).
- Сборки для Chrome/Edge (`manifest.json`) и Firefox (`manifest.firefox.json`),
  скрипт `tools/pack.sh` и генератор иконок `tools/make-icons.py`.
- Схема архитектуры `docs/architecture.svg` и документация на двух языках.
- 144 автопроверки: логика словаря, окружение Firefox, структура проекта и
  E2E-тест реального `content.js` в headless-DOM; запуск в CI.

### Изменено

- **Движок перевода один — локальный словарь.** Удалены ML-переводчик Chrome
  (`Translator API`), offscreen-документ, LibreTranslate и Ollama: они требуют
  модели, ресурсов и не работают в Firefox. Словарь отвечает за миллисекунды и
  ведёт себя одинаково во всех браузерах.
- `Engines.run()` больше не бросает исключений: при любом сбое возвращается
  исходный текст с флагом `degraded`, поэтому красного уведомления об ошибке
  перевода в интерфейсе нет.
- Устаревшие значения движка (`auto`, `ollama`, `libre`, `builtin`) молча
  приводятся к словарю.
- Словарь расширен с 330 до 735 слов и с 60 до 106 словосочетаний: добавлена
  IT- и gamedev-лексика (Godot, GDScript, Python, Git, Linux).
- Имена файлов и пакетов (`Node.js`, `package.json`, `main.gd`) защищены от
  пословного разбора.

### Удалено

- Папка `offscreen/`, разрешение `offscreen` в манифесте, поля LibreTranslate и
  Ollama в настройках, весь код обращения к внешним сервисам.

[1.0.1]: https://github.com/aether-st/github-ru-translator/releases/tag/v1.0.1
[1.0.0]: https://github.com/aether-st/github-ru-translator/releases/tag/v1.0.0
