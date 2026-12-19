# GitHub RU Translator

**Читайте GitHub по-русски — мгновенно, локально, без сети.**

Расширение для Firefox и Chrome (Manifest V3) переводит README, issue,
pull request'ы и комментарии на русский язык встроенным словарём:
1191 слово и 196 словосочетаний, включая IT- и gamedev-лексику.

[![Тесты](https://github.com/aether-st/github-ru-translator/actions/workflows/ci.yml/badge.svg)](https://github.com/aether-st/github-ru-translator/actions/workflows/ci.yml)
[![Лицензия: MIT](https://img.shields.io/badge/%D0%BB%D0%B8%D1%86%D0%B5%D0%BD%D0%B7%D0%B8%D1%8F-MIT-2ea043.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-1f6feb.svg)](manifest.json)
[![Firefox](https://img.shields.io/badge/Firefox-140%2B-ff7139.svg)](manifest.firefox.json)

> Требуется Firefox **140+** (это текущий ESR); для Firefox для Android — **142+**, там нужное поле манифеста появилось позже.

**Язык:** **Русский** · [English](README.en.md)

---

## Содержание

- [⚡ Быстрый старт](#-быстрый-старт)
- [Зачем это](#зачем-это)
- [Возможности](#возможности)
- [Как это выглядит](#как-это-выглядит)
- [Установка](#установка)
- [Использование](#использование)
- [Словарь терминов](#словарь-терминов)
- [Архитектура](#архитектура)
- [Разработка и тесты](#разработка-и-тесты)
- [Ограничения (честно)](#ограничения-честно)
- [FAQ](#faq)
- [Конфиденциальность](#конфиденциальность)
- [Лицензия](#лицензия)

---

## ⚡ Быстрый старт

**1. Возьмите готовую сборку** из [Releases](https://github.com/aether-st/github-ru-translator/releases/latest):
`firefox.zip` или `chrome.zip`. Хотите собрать сами — `bash tools/pack.sh`.

**2. Установите расширение.**

| Firefox | Chrome / Edge |
|---|---|
| `about:debugging#/runtime/this-firefox` → **Загрузить временное дополнение** → `dist/firefox/manifest.json` или скачанный `firefox.zip` | `chrome://extensions` → **Режим разработчика** → **Загрузить распакованное расширение** → корень проекта или распакованный `chrome.zip` |

**3. Откройте любой репозиторий на GitHub** и нажмите кнопку **RU** в правом
верхнем углу блока текста.

> **Firefox:** после загрузки зайдите в `about:addons` → **Разрешения** и выдайте
> доступ к `github.com` — в Firefox MV3 доступ к сайтам выдаёт пользователь.

---

## Зачем это

GitHub — англоязычный. Читать README и обсуждения в issue на неродном языке
долго и утомительно, а онлайн-переводчики отправляют текст страницы на чужие
серверы и тормозят на каждой строке.

Это расширение переводит **на месте и в памяти процесса**:

- 🚀 **Мгновенно** — словарь отвечает за миллисекунды, никаких нейросетей;
- 🔒 **Приватно** — ни одного сетевого запроса (это проверяется тестом);
- 🧩 **Аккуратно** — Markdown, код, ссылки и таблицы остаются на месте;
- 🔁 **Обратимо** — оригинал никуда не исчезает, переключение одним кликом.

---

## Возможности

| | Возможность |
|---|---|
| 🌍 | **README, issue, PR, комментарии, релизы** — 14 типов контейнеров GitHub |
| 🖱️ | **Три способа перевести**: кнопка `RU` у блока, кнопка при выделении текста, правый клик |
| ⌨️ | **Горячие клавиши**: `Alt+Shift+R` — видимые блоки, `Alt+Shift+T` — оригинал/перевод |
| 📐 | **Форматирование Markdown не ломается**: списки, таблицы, `<strong>`, ссылки, картинки |
| 💻 | **Код неприкосновенен**: `<pre>`, `<code>`, `kbd`, имена файлов и API-идентификаторы |
| 🔄 | **Оригинал ↔ перевод** мгновенно: по блоку, по странице или полный откат |
| 📖 | **Словарь терминов**: свои правила вида `commit = коммит` и `Docker !` |
| ⚡ | **Кэш переводов**: повторные тексты берутся из памяти |
| 🌚 | **Тёмная тема**, тосты статуса, работа с SPA-навигацией GitHub |
| 🦊 | **Один код для Firefox и Chrome** — обе сборки из одного репозитория |

---

## Как это выглядит

![Как выглядит перевод README](docs/demo.png)

```text
EN  Getting started
RU  Начало работы

EN  Clone the repository, create a new branch and commit your changes.
RU  Клонировать репозиторий, создать новый ветка и коммит ваш изменения.

EN  The rigidbody collides with the tilemap; check the shader and the asset path.
RU  твёрдое тело сталкивается с карта тайлов; проверить шейдер и ресурс путь.

EN  Edit package.json and main.gd, then run the game loop at 60 frames per second.
RU  Изменить package.json и main.gd, затем запустить игровой цикл в 60 кадров в секунду.
```

Под каждой фразой остаётся невидимый оригинал, поэтому кнопка `EN` возвращает
английский текст без повторного перевода.

---

## Установка

<details open>
<summary><b>Firefox</b></summary>

> Корень проекта — сборка для Chrome: там `background.service_worker`, который
> Firefox не поддерживает и отклоняет с ошибкой
> `background.service_worker is currently disabled. Add background.scripts.`
> Для Firefox нужна отдельная сборка — она собирается одной командой.

```bash
bash tools/pack.sh            # создаст dist/firefox/ и dist/firefox.zip
```

1. `about:debugging#/runtime/this-firefox`
2. **Загрузить временное дополнение** → `dist/firefox/manifest.json`
   (или сразу `dist/firefox.zip`)
3. `about:addons` → **Разрешения** → доступ к `github.com`

Постоянная установка: подпись в AMO либо `xpinstall.signatures.required = false`
в Developer Edition/Nightly и установка `dist/firefox.zip`.

</details>

<details>
<summary><b>Chrome / Chromium / Edge</b></summary>

1. `chrome://extensions`
2. Включить **Режим разработчика**
3. **Загрузить распакованное расширение** → корень проекта или `dist/chrome`

</details>

<details>
<summary><b>GitHub Enterprise</b></summary>

Добавьте домен в `matches` и `host_permissions` в обоих манифестах, например
`https://github.mycompany.com/*`.

</details>

---

## Использование

| Действие | Результат |
|---|---|
| Кнопка **`RU`** в углу блока (появляется при наведении) | переводит блок; после перевода кнопка становится `EN` |
| **Выделить текст** | всплывает кнопка `RU` → поповер с переводом и кнопками «Копировать» / «Перевести весь блок» |
| **Правый клик** | «Перевести выделенное», «Перевести весь блок», «Показать оригинал / перевод» |
| `Alt+Shift+R` | перевести все видимые блоки страницы |
| `Alt+Shift+T` | переключить оригинал / перевод |
| Иконка расширения | перевести страницу или всё, переключить режим, откатить перевод, открыть словарь |

---

## Словарь терминов

Вкладка **«Словарь»** в окне расширения. Одна запись на строку:

```text
# строки с решёткой — комментарии
Docker !                 # не переводить, вернуть как в оригинале
commit = коммит          # всегда переводить именно так
push = отправить         # хотите «push» латиницей — напишите: push !
pull request = пул-реквест
```

<details>
<summary>Что уже есть в базовом словаре</summary>

**Термины разработки:** `commit`, `push`, `pull`, `branch`, `merge`, `node`,
`asset`, `sprite`, `rigidbody`, `signal`, `slot`, `shader`, `tilemap`, `hitbox`,
`raycast`, `pathfinding`, `docstring`, `interpreter`, `decorator`, `schema`,
`migration`, `rollback`, `endpoint`, `webhook`, `middleware`.

**Никогда не переводятся:** `Godot`, `GDScript`, `Node.js`, `Sprite2D`,
`RigidBody2D`, `CharacterBody2D`, `TileMap`, `ShaderMaterial`, `Python`, `PyPI`,
`pip`, `venv`, `CMake`, `GCC`, `Ubuntu`, `Debian`, `systemd`, `bash`, `API`,
`JSON`, `README`, `Docker`.

**Защита имён файлов:** `package.json`, `main.gd`, `requirements.txt`,
`.gitignore`, `index.html` и другие — распознаются по расширению и не
разбираются по словам (иначе `Node.js` стал бы `Узел.js`).

</details>

Поиск идёт по **целым словам**: `API` не срабатывает внутри `APIKey`, а `node` —
внутри `node_modules`. Экспорт и импорт словаря — кнопками в той же вкладке.

---

## Архитектура

![Архитектура](docs/architecture.svg)

| Слой | Файл | Отвечает за |
|---|---|---|
| Страница | `content.js` | поиск блоков, разбор Markdown на «единицы перевода», отрисовка `src`/`dst`, кнопки, выделение, откат |
| Фон | `background.js` | настройки в `chrome.storage`, кэш, применение словаря терминов, каталог движков, контекстное меню, горячие клавиши |
| Движок | `shared/engines.js` | единственный движок — локальный словарь; определение Firefox; гарантия «никогда не падать» |
| Термины | `shared/glossary.js` | пользовательский словарь, плейсхолдеры, сохранение регистра |
| Интерфейс | `popup.html`, `popup.js`, `styles.css` | настройки, словарь, диагностика, тёмная тема |

<details>
<summary>Три уровня плейсхолдеров и зачем они нужны</summary>

| Диапазон | Кто использует | Зачем |
|---|---|---|
| `\uE000N\uE001` | `shared/glossary.js` | прячет термины словаря до перевода и возвращает после, сохраняя регистр |
| `\uE002N\uE003` | `content.js` | границы текстовых узлов и инлайн-кода: абзац переводится целиком, а результат раскладывается обратно по узлам — так выживают `<strong>`, `<a>` и `<code>` |
| `\uE004N\uE005` | `shared/engines.js` | имена файлов и пакетов, которые нельзя разбирать по словам |

</details>

<details>
<summary>Структура репозитория</summary>

```text
github-ru-translator/
├── manifest.json              # Chrome MV3: service_worker, commands
├── manifest.firefox.json      # Firefox MV3: background.scripts, gecko id
├── background.js              # сервис-воркер: настройки, словарь, кэш, каталог движков
├── content.js                 # работа со страницей: блоки, разбор Markdown, отрисовка
├── popup.html / popup.js      # окно настроек: перевод, движок, словарь, справка
├── styles.css                 # стили перевода, кнопок, поповера и popup
├── shared/
│   ├── engines.js             # локальный словарь + выбор движка (Firefox-safe)
│   └── glossary.js            # термины, парсер, плейсхолдеры
├── docs/
│   ├── architecture.svg       # схема выше
│   ├── demo.html              # витрина: настоящий content.js на GitHub-подобной странице
│   ├── demo.png               # скриншот витрины (для README и карточек продуктов)
│   └── AMO_LISTING.md         # готовые тексты для карточки в addons.mozilla.org
├── PRIVACY.md                 # политика конфиденциальности (RU + EN)
├── icons/                     # иконки 16/32/48/128 (генерируются скриптом)
├── tools/make-icons.py        # генератор иконок без зависимостей
├── tools/pack.sh              # сборка dist/chrome.zip и dist/firefox.zip
└── test/                      # 169 автопроверок, см. ниже
```

</details>

---

## Разработка и тесты

```bash
npm install        # только для тестов (jsdom)
npm test           # весь набор: 39 + 17 + 84 + 29 = 169 проверок
npm run test:unit        # логика словаря и движка (node:vm)
npm run test:firefox     # background.js в окружении Firefox
npm run test:structure   # манифесты, CSP, приватность, CSS, id попапа
npm run test:e2e         # реальный content.js в headless-DOM

# Лимиты магазинов и проверка, которой AMO валидирует загрузку:
# name ≤ 45, short_name ≤ 12, description ≤ 132 (Chrome и AMO)
npx --yes addons-linter@10.18.0 dist/firefox
npm run icons            # перегенерировать иконки
npm run serve            # ручная проверка: http://127.0.0.1:8777/test/manual-test.html
```

| Набор | Проверок | Что доказывает |
|---|---:|---|
| `smoke-test.mjs` | 39 | словарь, защита терминов, IT/gamedev-лексика, режим Firefox, `run()` без исключений |
| `background-fx.mjs` | 17 | Firefox-окружение: `browser.*` есть, LLM/offscreen отсутствуют, устаревшие настройки приводятся к словарю |
| `verify-structure.mjs` | 76 | манифесты, отсутствие кода удалённых движков, CSP, приватность, соответствие id |
| `e2e-jsdom.mjs` | 29 | сохранение Markdown, кнопки, переключение и откат на реальном `content.js` |

Тот же набор выполняется в CI на каждый push и pull request
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

---

## Ограничения (честно)

- Перевод **пословный**. Согласование падежей и родов не выполняется:
  `новый ветка`, `ваш изменения` — ожидаемый результат, а не баг.
- Частые обороты заданы **целиком** — `this repository` → «этот репозиторий»,
  `by the owner` → «владельцем», — поэтому в них согласование верное. Всё, чего
  нет в списке фраз (`PHRASES` в `shared/engines.js`), переводится пословно.
- Незнакомые слова **остаются английскими**. Это осознанное поведение:
  непереведённое слово лучше неверного перевода.
- Качество растёт от вашего словаря: добавьте нужные фразы в `PHRASES`
  (`shared/engines.js`) или записи вида `ветка = ветку` в пользовательский словарь.
- Заголовки issue/PR не переводятся (они редактируются inline), а заголовки
  **внутри** Markdown (h1–h6) — переводятся.
- Поиск по странице (Ctrl+F) находит только видимый вариант текста.

---

## FAQ

<details>
<summary><b>Почему нет нейросетевого перевода?</b></summary>

Мы убрали ML-переводчик Chrome, LibreTranslate и Ollama: они требуют загрузки
модели, ресурсов и не работают в Firefox. Остался словарь — он моментальный,
одинаковый во всех браузерах и не отправляет данные наружу.

</details>

<details>
<summary><b>Firefox пишет «background.service_worker is currently disabled»</b></summary>

Вы загрузили сборку для Chrome. Соберите Firefox-версию (`bash tools/pack.sh`)
и загрузите `dist/firefox/manifest.json`.

</details>

<details>
<summary><b>Перевод не появился — что проверить?</b></summary>

1. Открыта ли страница `github.com` (расширение работает только там).
2. Выданы ли разрешения: `about:addons` → расширение → **Разрешения**
   (Firefox MV3).
3. Включено ли расширение в окне настроек.

</details>

<details>
<summary><b>Текст переведён коряво. Можно ли поправить?</b></summary>

Да — добавьте фразу в словарь терминов: `enable logging = включить логирование`.
Словарь проверяется раньше пословного перевода, поэтому такие записи выигрывают.

</details>

<details>
<summary><b>Отправляются ли мои данные куда-либо?</b></summary>

Нет. В коде нет ни одного `fetch` — это проверяется тестом
`verify-structure`. Настройки и кэш лежат в локальном хранилище браузера.

</details>

---

## Конфиденциальность

Расширение **не собирает и не передаёт данные**: словарь поставляется внутри
расширения, сетевых запросов в коде нет (это проверяет тест), аккаунтов и
аналитики тоже нет. Подробности — [PRIVACY.md](PRIVACY.md), готовые тексты для
карточки в AMO — [docs/AMO_LISTING.md](docs/AMO_LISTING.md).

## Лицензия

[MIT](LICENSE) © 2026 Aether Studio
