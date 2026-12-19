# Политика конфиденциальности — GitHub RU Translator

**Коротко: расширение не собирает и не передаёт никакие данные.**

Дата: 19 декабря 2026 г. · Версия: 1.2.3

## Что происходит с данными

* Расширение **не отправляет** текст страниц, ваши настройки или любые другие
  данные на серверы автора или третьих лиц. Сетевых запросов в коде нет вообще —
  это проверяется автотестом, который валит сборку при появлении любого
  сетевого API.
* Перевод выполняется **в памяти браузера** встроенным словарём (1191 слово и
  196 фраз), который поставляется вместе с расширением.
* **Никаких аккаунтов, регистрации, аналитики, телеметрии и рекламы.**

## Что хранится локально

В `browser.storage.local` вашего браузера лежит только то, что нужно для работы:

* ваши настройки расширения;
* ваш личный словарь терминов (если вы его заполняли);
* кэш переводов — чтобы повторные тексты не пересчитывались.

Эти данные **не покидают ваш компьютер**. Удалить их можно в любой момент:
удаление расширения стирает его хранилище, либо очистите его вручную в
настройках расширения.

## Разрешения и зачем они нужны

| Разрешение | Зачем |
|---|---|
| `storage` | хранить настройки, словарь терминов и кэш |
| `contextMenus` | пункт «перевести выделенное» в правом клике |
| `activeTab` | перевести текущую вкладку по вашему действию |
| `scripting` | вставить проход перевода в уже открытую вкладку GitHub |
| доступ к `github.com` и `gist.github.com` | расширение работает только на этих сайтах |

Расширение **не читает** другие сайты и не имеет доступа к вашим файлам,
паролям, истории или вкладкам.

## Открытый код

Весь код открыт под лицензией MIT: <https://github.com/aether-st/github-ru-translator>.
Любое утверждение выше можно проверить самостоятельно — в том числе в исходниках
и в наборе тестов.

## Изменения

Если политика изменится, новая версия будет опубликована в этом файле, а запись
об изменении появится в `CHANGELOG.md`.

## Контакты

Вопросы и сообщения о проблемах: <https://github.com/aether-st/github-ru-translator/issues> ·
почта: simayory74@gmail.com

---

# Privacy Policy — GitHub RU Translator

**In short: the extension collects and transmits no data at all.**

* It makes **no network requests**: the translation dictionary (1191 words,
  196 phrases) ships inside the extension and runs entirely in browser memory.
  A test fails the build if any network API appears in the code.
* No accounts, no analytics, no telemetry, no ads.
* Local storage holds only your settings, your optional term glossary and a
  translation cache. None of it leaves your computer; uninstalling the extension
  removes it.
* Permissions: `storage` (settings/glossary/cache), `contextMenus` (translate
  selection), `activeTab` (translate current tab on demand), `scripting`
  (inject the translation pass into an open GitHub tab), host access limited to
  `github.com` and `gist.github.com`.
* Open source under MIT: <https://github.com/aether-st/github-ru-translator>

Contact: <https://github.com/aether-st/github-ru-translator/issues> ·
simayory74@gmail.com
