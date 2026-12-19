# Карточка в AMO: готовые тексты

Всё, что нужно вписать в форму отправки на addons.mozilla.org, в одном месте.
Тексты проверены по коду и README — ничего не выдумано.

Короткие версии полей, которые ограничены по длине, лежат в манифестах
(`name` — 39 символов при лимите 45, `description` — 119 при лимите 132);
в AMO эти поля заполняются автоматически из манифеста, менять их не обязательно.

---

## 1. Описание (поле «Описание»)

Минимум не задан, **рекомендуется 250 символов**; первые 250 символов попадают
во все списки, поэтому главное стоит в начале. Markdown поддерживается частично.

```markdown
Переводит README, issue, pull request'ы, комментарии и релизы GitHub на русский —
**прямо в браузере и без единого сетевого запроса**. Встроенный словарь на 1191
слово и 196 фраз отвечает за миллисекунды, а текст страницы никуда не
отправляется: ни на серверы переводчиков, ни в нейросети. Поэтому расширению не
нужны ни аккаунт, ни подключение к интернету.

Кнопка **RU** появляется у каждого блока с текстом: нажмите — абзац станет
русским. Оригинал не исчезает: `Alt+Shift+T` возвращает его, `Alt+Shift+R`
переводит все видимые блоки сразу. Есть пункт «перевести выделенное» в правом
клике и кнопка при выделении текста.

**Что остаётся на месте**
- код и команды (`<pre>`, `<code>`, `kbd`), имена файлов и API;
- ссылки, картинки, таблицы, списки и прочее форматирование Markdown;
- имена пользователей, названия репозиториев, номера issue.

**Возможности**
- README, issue, PR, комментарии, релизы, gist — 14 типов блоков GitHub;
- три способа перевести: кнопка у блока, кнопка при выделении, правый клик;
- горячие клавиши: `Alt+Shift+R` — видимые блоки, `Alt+Shift+T` — оригинал/перевод;
- свой словарь терминов: `commit = коммит`, `Docker !` (оставить как есть);
- кэш переводов: повторные тексты берутся из памяти;
- тёмная тема, уведомления о статусе, корректная работа с навигацией GitHub.

**Чего расширение не делает (честно)**
- не переводит другие сайты — только `github.com` и `gist.github.com`;
- переводит словарём, а не нейросетью: сложные литературные фразы могут звучать
  буквально. Зато мгновенно, офлайн и без отправки текста наружу.

Открытый исходный код (MIT): весь код, словарь и тесты — в репозитории.
```

## 2. Description (English listing)

AMO по умолчанию показывает карточку на английском, поэтому дублируем.

```markdown
Translates GitHub READMEs, issues, pull requests, comments and releases into
Russian — **in your browser, with no network requests at all**. A built-in
dictionary of 1191 words and 196 phrases answers in milliseconds, and page text
is never sent anywhere: no translation servers, no AI models, no accounts.

An **RU** button appears next to every text block — click it and the block turns
Russian. The original never disappears: `Alt+Shift+T` toggles it back, and
`Alt+Shift+R` translates every visible block at once.

**Kept intact:** code and commands (`<pre>`, `<code>`, `kbd`), file and API names,
links, images, tables, lists and the rest of the Markdown formatting, plus
usernames, repository names and issue numbers.

**Features**
- README, issues, PRs, comments, releases, gists — 14 kinds of GitHub blocks;
- three ways to translate: block button, selection button, right-click menu;
- hotkeys: `Alt+Shift+R` (visible blocks), `Alt+Shift+T` (original/translation);
- your own term glossary: `commit = коммит`, `Docker !` to keep a term as is;
- translation cache and dark theme support.

**Honest limits:** GitHub and gist.github.com only; dictionary-based, so complex
literary phrasing may sound literal. In exchange it is instant, offline and
private.

Open source under MIT.
```

## 3. Краткое описание (Summary, до 250 символов)

```text
Перевод README, issue и комментариев GitHub на русский встроенным словарём — без сети, моделей и отправки текста наружу.
```

## 4. Ответы на вопросы формы

| Вопрос | Ответ | Почему |
|---|---|---|
| **Это дополнение экспериментальное?** | **Нет** | Это рабочая версия 1.2.3 с набором тестов и CI. Флаг «экспериментальное» ставят прототипам — он лишь отпугнёт пользователей. |
| **Требует оплаты, платных услуг, дополнительного ПО или оборудования?** | **Нет** | Расширение бесплатное (MIT), работает само по себе: ни аккаунта, ни сервера, ни подписки, ни сторонних программ. |

## 5. Категории (до 3)

Отметь **две**:

1. **Языковые инструменты** — основная: перевод текста.
2. **Приватность и защита** — честная: перевод идёт локально, текст страницы не
   покидает браузер, в отличие от онлайн-переводчиков. Для этого расширения это
   реальное преимущество, а не натяжка.

Третью можно взять **Веб-разработка** (аудитория — люди на GitHub), но это
натяжка: расширение не помогает писать код. Без неё точнее.

## 6. Теги

```
github, перевод, русский, readme, локализация, словарь, offline, приватность,
issues, pull requests, документация, gist, translate, russian, devtools
```

## 7. Ссылки для карточки

| Поле | Значение |
|---|---|
| Домашняя страница | `https://aetherst.ru/` |
| Поддержка (сайт) | `https://github.com/aether-st/github-ru-translator/issues` |
| Почта поддержки | `simayory74@gmail.com` |
| Политика конфиденциальности | `https://github.com/aether-st/github-ru-translator/blob/main/PRIVACY.md` |

## 8. Заметки для рецензентов (Notes for reviewers)

Поле необязательное, но с ним проверка проходит быстрее. Английский — потому что
рецензенты Mozilla читают на нём.

```text
No network requests. The extension ships a local dictionary (shared/engines.js)
and translates entirely inside the content script. There is no fetch/XHR/WebSocket
anywhere in the code, no remote code and no telemetry — the test suite fails the
build if a network API appears (see test/smoke-test.mjs).

How to test in 30 seconds:
1. Install the extension and grant access to github.com
   (Firefox: about:addons → Permissions → grant github.com).
2. Open any repository with an English README, for example
   https://github.com/aether-st/github-ru-translator
3. Click the RU button next to a text block — it turns Russian.
   Alt+Shift+T toggles the original back; Alt+Shift+R translates all visible blocks.

Permissions and why they are needed:
- storage          — user settings, personal term glossary, translation cache;
- contextMenus     — "translate selection" item in the right-click menu;
- activeTab        — translate the current tab on user action;
- scripting        — inject the translation pass into an already open GitHub tab;
- host permissions — limited to https://github.com/* and https://gist.github.com/*.

No build step: the package contains source files copied as-is (tools/pack.sh),
byte-identical to the public repository. No bundler, minifier or template engine.

Version 1.2.3 · Manifest V3 · MIT · source: github.com/aether-st/github-ru-translator
```

## 10. «Нужно ли отправлять исходный код?» — ответ **Нет**

Вопрос формы перечисляет генераторы кода, минификаторы, сборщики (webpack и
подобные), шаблонизаторы HTML/CSS и «любые инструменты, берущие код или файлы
и генерирующие файлы для включения в расширение». Ничего из этого не
используется — все четыре галочки остаются пустыми, отвечаем **«Нет»**.

**Доказательства (проверено на самой сборке `dist/firefox.zip`):**

| Что проверяли | Результат |
|---|---|
| Файлы кода в архиве против исходников в репозитории | **12 из 12 совпадают побайтово** |
| Сборщики, минификаторы, шаблонизаторы | нет: `dependencies` пусты, в `devDependencies` только `jsdom` для тестов |
| Признаки минификации | нет: `content.js` — 1148 строк, самая длинная 144 символа; `background.js` — 613 строк / 105; `popup.js` — 486 / 118; `shared/engines.js` — 1206 / 121 |
| Что делает `tools/pack.sh` | только `cp` файлов как есть и переименование `manifest.firefox.json` → `manifest.json` |

**Единственное, что создаётся скриптами, и как это объяснить, если спросят:**

- `icons/*.png` — сгенерированы скриптом `tools/make-icons.py`, но он **не
  запускается при сборке**: готовые PNG лежат в репозитории, скрипт там же и
  открыт;
- `КАК-УСТАНОВИТЬ.txt` (956 байт) — текстовая инструкция, которую `pack.sh`
  пишет через `cat`. Это не код.

Ни то, ни другое не мешает рецензенту читать код: он в архиве ровно такой же,
как в публичном репозитории.

**Готовый ответ, если рецензент всё-таки спросит:**

```text
No build step is involved. tools/pack.sh only copies source files as-is and
renames manifest.firefox.json to manifest.json; every code file in the submitted
package is byte-identical to the public repository
(github.com/aether-st/github-ru-translator). There is no bundler, minifier,
transpiler or template engine — dependencies are empty and devDependencies
contains jsdom for tests only. The only generated assets are the icon PNGs
(committed to the repository, produced by the public tools/make-icons.py) and a
plain-text install note written by pack.sh.
```

## 9. Проверка перед отправкой

```bash
bash tools/pack.sh                                  # сборка dist/firefox.zip
npx --yes addons-linter@10.18.0 dist/firefox        # 0 ошибок, 0 предупреждений
```

В CI этот же линтер выполняется на каждую сборку, поэтому отказ магазина видно
до отправки.
