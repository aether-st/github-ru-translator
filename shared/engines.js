/**
 * shared/engines.js
 * ---------------------------------------------------------------------------
 * ЕДИНСТВЕННЫЙ движок перевода расширения — локальный словарь (GlossaryEngine).
 *
 * Почему так:
 *   • приоритет — скорость: словарь отвечает за миллисекунды и не грузит CPU;
 *   • никаких внешних сервисов, никаких ML-моделей, никакого chrome.offscreen;
 *   • одинаковое поведение в Chrome и Firefox (Firefox не умеет ни Translator
 *     API, ни offscreen-документы, а Ollama/LibreTranslate слишком тяжёлые).
 *
 * Гарантии:
 *   1. `run()` НИКОГДА не бросает исключение → падение движка физически
 *      невозможно оформить как ошибку пользователю (в Firefox — тем более).
 *   2. Незнакомое слово не переводится, а остаётся как в оригинале.
 *   3. Если по какой-то причине не сработал даже словарь — возвращается
 *      исходный текст с флагом degraded, а не ошибка.
 *
 * Файл — обычный (не модульный) скрипт: importScripts() в сервис-воркере,
 * background.scripts в Firefox, <script src> в popup и vm.runInNewContext в тестах.
 *
 * Экспорт: globalThis.GHRU.Engines
 */
(function (root) {
  'use strict';

  const GHRU = (root.GHRU = root.GHRU || {});
  if (GHRU.Engines) return; // защита от повторного importScripts

  /* ======================================================================
   * 1. Определение браузера
   * ==================================================================== */

  /**
   * Firefox определяем по наличию глобального `browser` (WebExtensions).
   * В Chrome/Chromium этого объекта нет — там только `chrome`.
   * Дополнительно смотрим User-Agent: это спасает, если код запущен в
   * контексте, где `browser` не успел появиться.
   */
  function detectFirefox() {
    try {
      if (typeof browser !== 'undefined' && browser && browser.runtime) return true;
    } catch (e) { /* ReferenceError в Chrome — это нормально */ }
    try {
      if (typeof navigator !== 'undefined' && /firefox|fxios/i.test(String(navigator.userAgent || ''))) {
        return true;
      }
    } catch (e) { /* нет navigator — не Firefox-специфично */ }
    return false;
  }

  const IS_FIREFOX = detectFirefox();

  // Идентификаторы движков. 'offline' сохранён для совместимости с уже
  // сохранёнными настройками; в интерфейсе он называется «Словарь».
  const ENGINE_ID = 'offline';
  const ENGINE_ALIASES = ['offline', 'glossary', 'dictionary', 'auto', 'словарь', ''];

  // В Firefox список движков состоит ровно из одного элемента.
  const FIREFOX_ENGINE_IDS = [ENGINE_ID];
  const CHROMIUM_ENGINE_IDS = [ENGINE_ID];

  const ENGINE_META = {
    offline: {
      id: 'offline',
      label: 'Словарь (оффлайн)',
      short: 'Словарь',
      kind: 'dictionary',
      recommended: true
    }
  };

  /* ======================================================================
   * 2. Утилиты
   * ==================================================================== */

  // Плейсхолдеры глоссария (\uE000N\uE001) и инлайн-кода из content.js
  // (\uE002N\uE003) — их нельзя разбивать, склеивать и «переводить».
  const ANY_TOKEN_RE = /([\uE000\uE002]\d+[\uE001\uE003])/g;
  const IS_TOKEN_RE = /^[\uE000\uE002]\d+[\uE001\uE003]$/;

  function hasLetters(value) {
    return /[\p{L}]/u.test(String(value == null ? '' : value));
  }

  /** Режет массив строк на пачки: не больше maxItems штук и maxChars символов. */
  function chunkTexts(texts, maxItems, maxChars) {
    const chunks = [];
    let current = [];
    let chars = 0;
    for (let i = 0; i < texts.length; i++) {
      const len = String(texts[i]).length;
      if (current.length && (current.length >= maxItems || chars + len > maxChars)) {
        chunks.push(current);
        current = [];
        chars = 0;
      }
      current.push(texts[i]);
      chars += len;
    }
    if (current.length) chunks.push(current);
    return chunks;
  }

  /* ======================================================================
   * 3. Словарь
   * ==================================================================== */

  // Артикли и связки, которые в русском не нужны: удаляем.
  const DROP_WORDS = {
    a: 1, an: 1, the: 1, is: 1, are: 1, am: 1, be: 1, been: 1, being: 1, to: 1, of: 1,
    // Служебные глаголы и местоимения. В русском предложение строится иначе:
    // «the tests were not passing» читается лучше как «тесты не passing»,
    // чем как «тесты were не passing».
    was: 1, were: 1, do: 1, does: 1, did: 1, has: 1, have: 1, had: 1,
    will: 1, would: 1, shall: 1, its: 1
  };

  // Устойчивые словосочетания — обрабатываются до пословного перевода
  // (от длинных к коротким).
  const PHRASES = [
    // --- общие обороты -----------------------------------------------------
    ['for more information', 'дополнительная информация'],
    ['for more details', 'подробнее'],
    ['for example', 'например'],
    ['for instance', 'например'],
    ['getting started', 'начало работы'],
    ['quick start guide', 'краткое руководство'],
    ['quick start', 'быстрый старт'],
    ['step by step', 'пошагово'],
    ['out of the box', 'из коробки'],
    ['keep in mind', 'имейте в виду'],
    ['make sure', 'убедитесь'],
    ['note that', 'обратите внимание, что'],
    ['in order to', 'чтобы'],
    ['as well as', 'а также'],
    ['such as', 'такие как'],
    ['based on', 'на основе'],
    ['instead of', 'вместо'],
    ['in addition to', 'в дополнение к'],
    ['in addition', 'кроме того'],
    ['in case of', 'в случае'],
    ['in case', 'в случае'],
    ['in this case', 'в этом случае'],
    ['due to', 'из-за'],
    ['according to', 'согласно'],
    ['at least', 'как минимум'],
    ['more than', 'более чем'],
    ['less than', 'меньше чем'],
    ['as soon as', 'как только'],
    ['if you want', 'если хотите'],
    ['you can', 'вы можете'],
    ['you need', 'вам нужно'],
    ['you should', 'вам следует'],
    ['feel free', 'можете смело'],
    ['does not', 'не'],
    ['do not', 'не'],
    ['is not', 'не является'],
    ['are not', 'не'],
    ['not only', 'не только'],
    ['run the following command', 'выполните следующую команду'],
    ['the following command', 'следующая команда'],
    ['copy the following', 'скопируйте следующее'],
    ['add the following', 'добавьте следующее'],
    ['see the documentation', 'см. документацию'],
    ['of the', ''],
    ['to the', 'к'],
    ['in the', 'в'],
    ['on the', 'на'],
    ['for the', 'для'],

    // --- разработка и инструменты -----------------------------------------
    ['command line interface', 'интерфейс командной строки'],
    ['command line', 'командная строка'],
    ['source code', 'исходный код'],
    ['open source', 'открытый исходный код'],
    ['pull requests', 'пул-реквесты'],
    ['pull request', 'пул-реквест'],
    ['merge conflicts', 'конфликты слияния'],
    ['merge conflict', 'конфликт слияния'],
    ['breaking changes', 'ломающие изменения'],
    ['breaking change', 'ломающее изменение'],
    ['unit tests', 'модульные тесты'],
    ['unit test', 'модульный тест'],
    ['test suite', 'набор тестов'],
    ['code review', 'ревью кода'],
    ['bug report', 'отчёт об ошибке'],
    ['release notes', 'заметки о выпуске'],
    ['table of contents', 'содержание'],
    ['continuous integration', 'непрерывная интеграция'],
    ['continuous delivery', 'непрерывная доставка'],
    ['package manager', 'менеджер пакетов'],
    ['dependency injection', 'внедрение зависимостей'],
    ['environment variables', 'переменные окружения'],
    ['environment variable', 'переменная окружения'],
    ['user interface', 'пользовательский интерфейс'],
    ['web server', 'веб-сервер'],
    ['data structure', 'структура данных'],
    ['design pattern', 'шаблон проектирования'],
    ['best practices', 'лучшие практики'],
    ['known issues', 'известные проблемы'],
    ['type hints', 'аннотации типов'],
    ['virtual environment', 'виртуальное окружение'],
    ['garbage collector', 'сборщик мусора'],
    ['working directory', 'рабочий каталог'],
    ['working tree', 'рабочее дерево'],
    ['default branch', 'ветка по умолчанию'],
    ['remote repository', 'удалённый репозиторий'],
    ['local repository', 'локальный репозиторий'],
    ['commit message', 'сообщение коммита'],
    ['commit history', 'история коммитов'],
    ['merge request', 'запрос на слияние'],
    ['stack trace', 'трассировка стека'],
    ['root directory', 'корневой каталог'],
    ['exit code', 'код возврата'],

    // --- игры / Godot -------------------------------------------------------
    ['sprite sheet', 'спрайт-лист'],
    ['tile set', 'набор тайлов'],
    ['rigid body', 'твёрдое тело'],
    ['game engine', 'игровой движок'],
    ['game loop', 'игровой цикл'],
    ['frame rate', 'частота кадров'],
    ['delta time', 'дельта времени'],
    ['level design', 'дизайн уровней'],
    ['health points', 'очки здоровья'],
    ['user experience', 'пользовательский опыт'],
    ['frames per second', 'кадров в секунду'],
    ['per second', 'в секунду'],
    ['make sure that', 'убедитесь, что'],
    ['in the meantime', 'тем временем'],

    // --- связки «is/are + причастие»: без них пословный перевод звучит рвано ---
    ['are installed', 'устанавливаются'],
    ['is installed', 'установлен'],
    ['are run', 'запускаются'],
    ['is run', 'запускается'],
    ['are set', 'заданы'],
    ['is set', 'задан'],
    ['are listed', 'перечислены'],
    ['is listed', 'указан'],
    ['are used', 'используются'],
    ['is used', 'используется'],
    ['are called', 'называются'],
    ['is called', 'называется'],
    ['are defined', 'определены'],
    ['is defined', 'определён'],
    ['are required', 'требуются'],
    ['is required', 'требуется'],
    ['are available', 'доступны'],
    ['is available', 'доступен'],
    ['are enabled', 'включены'],
    ['is enabled', 'включён'],
    ['is disabled', 'отключён'],
    ['are disabled', 'отключены'],
    ['is supported', 'поддерживается'],
    ['are supported', 'поддерживаются'],

    // --- порядок действий -------------------------------------------------
    ['first step', 'первый шаг'],
    ['second step', 'второй шаг'],
    ['next step', 'следующий шаг'],
    ['last step', 'последний шаг'],
    ['as described', 'как описано'],

    // --- служебные обороты -------------------------------------------------
    ['it is', ''],
    ['it was', ''],
    ['this is', 'это'],
    ['that is', 'это'],
    ['there is', 'есть'],
    ['there are', 'есть'],
    ['as well', 'также'],
    ['and so on', 'и так далее'],

    // --- типовые строки интерфейса и README GitHub -------------------------
    ['no description', 'нет описания'],
    ['website, or topics provided', 'сайт и темы не указаны'],
    ['files changed', 'изменённые файлы'],
    ['commits ahead of', 'коммитов опережает'],
    ['commits behind', 'коммитов отстаёт от'],
    ['ahead of', 'впереди'],
    ['requested a review', 'запросил ревью'],
    ['requested changes', 'запросил изменения'],
    ['has been archived', 'был архивирован'],
    ['at this time', 'в данный момент'],
    ['all rights reserved', 'все права защищены'],
    ['machine learning', 'машинное обучение'],
    ['operating system', 'операционная система'],
    ['mailing list', 'список рассылки'],
    ['be able to', 'мочь'],
    ['you will be able to', 'вы сможете'],
    ['email us', 'напишите нам'],
    ['reach out', 'связаться'],
    ['comes with', 'поставляется с'],
    ['is based on', 'основан на'],
    ['as soon as possible', 'как можно скорее'],
    ['code of conduct', 'кодекс поведения'],
    ['terms of service', 'условия использования'],
    ['privacy policy', 'политика конфиденциальности'],
    ['good first issue', 'хорошая первая задача'],
    ['help wanted', 'нужна помощь'],
    ['perform that action', 'выполнить это действие'],

    // --- согласование: словарь не умеет род и падеж, поэтому частые обороты
    //     заданы целиком («Это репозиторий» → «Этот репозиторий») -----------
    ['this repository', 'этот репозиторий'],
    ['this branch', 'эта ветка'],
    ['this file', 'этот файл'],
    ['this issue', 'эта проблема'],
    ['this project', 'этот проект'],
    ['this tool', 'этот инструмент'],
    ['this version', 'эта версия'],
    ['this library', 'эта библиотека'],
    ['by the owner', 'владельцем'],
    ['the owner', 'владелец'],
    ['set up', 'настроить'],
    ['to install', 'для установки'],
    ['read more about', 'подробнее о'],
    ['read more', 'подробнее'],
    ['about it', 'об этом'],
    ['for parsing', 'для разбора'],
    ['memory leaks', 'утечки памяти'],
    ['memory leak', 'утечка памяти'],
    ['improved performance', 'улучшена производительность'],
    ['contributions are welcome', 'вклад приветствуется'],
    // В переводах фраз НЕ должно быть латиницы: словесный проход идёт после
    // фраз и перевёл бы такое слово повторно («создать issue» → «создать проблема»).
    ['please open an issue first', 'пожалуйста, сначала создайте проблему'],
    ['please open an issue', 'пожалуйста, создайте проблему'],
    ['open an issue', 'создать проблему'],
    ['read more about it', 'подробнее об этом'],
    ['please note', 'обратите внимание'],
    ['is not supported', 'не поддерживается'],
    ['is not available', 'недоступен']
  ];

  // Сокращения обрабатываются ОТДЕЛЬНЫМ проходом — до общих словосочетаний.
  // Иначе фраза «you can» съедала начало «you can’t», и в переводе оставалось
  // «Вы можете’t». Формы с местоимением идут в списке отдельно: так выходит
  // «вы не можете», а не «вы не может».
  const CONTRACTIONS = [
    ["you can't", 'вы не можете'],
    ["we can't", 'мы не можем'],
    ["i can't", 'я не могу'],
    ["they can't", 'они не могут'],
    ["it can't", 'не может'],
    ["you don't", 'вы не'],
    ["we don't", 'мы не'],
    ["i don't", 'я не'],
    ["they don't", 'они не'],
    ["it doesn't", 'не'],
    ["you're", 'вы'],
    ["we're", 'мы'],
    ["they're", 'они'],
    ["i'm", 'я'],
    ["you've", 'вы'],
    ["we've", 'мы'],
    ["i've", 'я'],
    ["you'll", 'вы'],
    ["can't", 'не может'],
    ['cannot', 'не может'],
    ["won't", 'не будет'],
    ["don't", 'не'],
    ["doesn't", 'не'],
    ["didn't", 'не'],
    ["isn't", 'не'],
    ["aren't", 'не'],
    ["wasn't", 'не'],
    ["weren't", 'не'],
    ["wouldn't", 'не будет'],
    ["shouldn't", 'не следует'],
    ["couldn't", 'не удалось'],
    ["it's", 'это'],
    ["that's", 'это'],
    ["there's", 'есть'],
    ["let's", 'давайте']
  ];

  // Пословный словарь (ключи в нижнем регистре).
  const WORDS = {
    /* ---------------------- общая лексика -------------------------------- */
    about: 'о', above: 'выше', add: 'добавить', added: 'добавлен', adding: 'добавление',
    after: 'после', again: 'снова', against: 'против', all: 'все', allow: 'позволять',
    allows: 'позволяет', also: 'также', always: 'всегда', and: 'и', any: 'любой',
    app: 'приложение', application: 'приложение', apply: 'применить', argument: 'аргумент',
    array: 'массив', as: 'как', at: 'в', available: 'доступен', back: 'назад',
    based: 'основанный', because: 'потому что', before: 'до', behavior: 'поведение',
    below: 'ниже', best: 'лучший', better: 'лучше', between: 'между', binary: 'бинарный',
    both: 'оба', bug: 'ошибка', build: 'сборка', building: 'сборка',
    but: 'но', by: 'от', cache: 'кэш', call: 'вызов', called: 'вызывается',
    can: 'может', cannot: 'не может', case: 'случай', change: 'изменение',
    changed: 'изменено', changes: 'изменения', check: 'проверить', checks: 'проверки',
    class: 'класс', clean: 'чистый', code: 'код',
    command: 'команда', community: 'сообщество',
    component: 'компонент', config: 'конфигурация', configuration: 'конфигурация',
    configure: 'настроить', contains: 'содержит', content: 'содержимое',
    contribute: 'внести вклад', contributors: 'участники', copy: 'копировать',
    could: 'мог бы', create: 'создать', created: 'создан', creating: 'создание',
    current: 'текущий', custom: 'пользовательский', data: 'данные',
    database: 'база данных', default: 'по умолчанию', delete: 'удалить',
    dependencies: 'зависимости', dependency: 'зависимость', deploy: 'развернуть',
    deployment: 'развёртывание', description: 'описание', develop: 'разрабатывать',
    developer: 'разработчик', development: 'разработка', different: 'другой',
    directory: 'каталог', disable: 'отключить', doc: 'документация', docs: 'документация',
    documentation: 'документация', download: 'скачать', each: 'каждый', easy: 'простой',
    edit: 'изменить', else: 'иначе', enable: 'включить', enabled: 'включён',
    end: 'конец', ensure: 'убедиться', entry: 'запись', environment: 'окружение',
    error: 'ошибка', errors: 'ошибки', example: 'пример', examples: 'примеры',
    execute: 'выполнить', exists: 'существует', exit: 'выход', expected: 'ожидаемый',
    extension: 'расширение', external: 'внешний', fail: 'сбой', failed: 'не удалось',
    feature: 'возможность', features: 'возможности', file: 'файл', files: 'файлы',
    find: 'найти', first: 'первый', fix: 'исправление', fixed: 'исправлено',
    flags: 'флаги', folder: 'папка', following: 'следующий', for: 'для',
    format: 'формат', found: 'найден', from: 'из', function: 'функция',
    functionality: 'функциональность', get: 'получить', given: 'заданный',
    global: 'глобальный', guide: 'руководство', handler: 'обработчик', has: 'имеет',
    header: 'заголовок', help: 'помощь', here: 'здесь', how: 'как', however: 'однако',
    if: 'если', image: 'изображение', implement: 'реализовать', implementation: 'реализация',
    import: 'импорт', in: 'в', include: 'включать', includes: 'включает', index: 'индекс',
    info: 'информация', information: 'информация', init: 'инициализация', input: 'ввод',
    instance: 'экземпляр', instead: 'вместо', interface: 'интерфейс', into: 'в',
    issue: 'проблема', issues: 'проблемы', its: 'его', just: 'просто', key: 'ключ',
    known: 'известный', language: 'язык', last: 'последний', latest: 'последний',
    layer: 'слой', learn: 'узнать', length: 'длина', level: 'уровень',
    library: 'библиотека', license: 'лицензия', like: 'как', line: 'строка',
    link: 'ссылка', list: 'список', load: 'загрузить', loader: 'загрузчик',
    local: 'локальный', log: 'журнал', logging: 'логирование', look: 'посмотреть',
    made: 'сделан', main: 'основной', make: 'сделать', manager: 'менеджер',
    manual: 'руководство', many: 'много', may: 'может',
    message: 'сообщение', method: 'метод', might: 'может', missing: 'отсутствует',
    mode: 'режим', model: 'модель', module: 'модуль', modules: 'модули',
    more: 'больше', most: 'большинство', multiple: 'несколько', must: 'должен',
    name: 'имя', need: 'нужно', needed: 'необходим', new: 'новый', next: 'следующий',
    no: 'нет', none: 'нет', not: 'не', note: 'примечание',
    now: 'сейчас', number: 'число', object: 'объект', off: 'выключено',
    offer: 'предлагать', on: 'на', once: 'один раз', one: 'один', only: 'только',
    open: 'открыть', option: 'параметр', options: 'параметры', or: 'или',
    order: 'порядок', other: 'другой', our: 'наш', out: 'из', output: 'вывод',
    over: 'над', overview: 'обзор', package: 'пакет', packages: 'пакеты',
    page: 'страница', parameter: 'параметр', parameters: 'параметры', parse: 'разобрать',
    parser: 'парсер', path: 'путь', performance: 'производительность',
    permission: 'разрешение', permissions: 'разрешения', please: 'пожалуйста',
    plugin: 'плагин', plugins: 'плагины',
    port: 'порт', possible: 'возможно', post: 'публикация', prefix: 'префикс',
    print: 'печатать', problem: 'проблема', process: 'процесс', production: 'продакшен',
    project: 'проект', properties: 'свойства', property: 'свойство', provide: 'предоставить',
    provides: 'предоставляет', query: 'запрос',
    quick: 'быстрый', read: 'читать', ready: 'готов', reason: 'причина',
    recommend: 'рекомендуется', refactor: 'рефакторинг', reference: 'ссылка',
    release: 'релиз', releases: 'релизы', remove: 'удалить', removed: 'удалён',
    render: 'отрисовать', request: 'запрос',
    require: 'требовать', required: 'требуется', requirements: 'требования',
    requires: 'требует', reset: 'сбросить', resolve: 'разрешить', response: 'ответ',
    result: 'результат', results: 'результаты', return: 'возвращать',
    returns: 'возвращает', review: 'ревью', root: 'корень', rule: 'правило',
    rules: 'правила', run: 'запустить', running: 'запуск', runtime: 'среда выполнения',
    same: 'тот же', sample: 'пример', save: 'сохранить', script: 'скрипт',
    scripts: 'скрипты', search: 'поиск', see: 'см.', server: 'сервер',
    service: 'служба', set: 'установить', settings: 'настройки', setup: 'настройка',
    should: 'должен', show: 'показать', simple: 'простой', since: 'поскольку',
    size: 'размер', so: 'поэтому', some: 'некоторый', source: 'источник',
    spec: 'спецификация', specific: 'конкретный', speed: 'скорость', stack: 'стек',
    standard: 'стандартный', start: 'начать', state: 'состояние', step: 'шаг',
    steps: 'шаги', still: 'всё ещё', string: 'строка', structure: 'структура',
    style: 'стиль', styles: 'стили', such: 'такой', support: 'поддержка',
    supported: 'поддерживается', sure: 'уверен', switch: 'переключить',
    syntax: 'синтаксис', system: 'система', table: 'таблица', tag: 'тег',
    target: 'цель', test: 'тест', tests: 'тесты', testing: 'тестирование',
    than: 'чем', that: 'что', their: 'их', them: 'их', then: 'затем',
    there: 'там', these: 'эти', they: 'они', this: 'это', those: 'те',
    through: 'через', time: 'время', token: 'токен', tool: 'инструмент',
    tools: 'инструменты', top: 'верх', try: 'попробовать', type: 'тип',
    types: 'типы', under: 'под', unit: 'модуль', update: 'обновить',
    updated: 'обновлён', upgrade: 'обновление', usage: 'использование',
    use: 'использовать', used: 'используется', user: 'пользователь',
    users: 'пользователи', using: 'используя', valid: 'допустимый',
    validate: 'проверить', validation: 'проверка', value: 'значение',
    values: 'значения', variable: 'переменная', variables: 'переменные',
    version: 'версия', versions: 'версии', via: 'через', view: 'представление',
    want: 'хотите', warning: 'предупреждение', was: 'был', way: 'способ',
    we: 'мы', welcome: 'добро пожаловать', when: 'когда', where: 'где',
    which: 'который', while: 'пока', will: 'будет', window: 'окно',
    with: 'с', without: 'без', work: 'работать', works: 'работает',
    workflow: 'рабочий процесс', would: 'был бы', write: 'записать',
    you: 'вы', your: 'ваш',

    /* ---------------------- благодарности, лицензии, README ---------------- */
    thank: 'спасибо', thanks: 'спасибо', author: 'автор', authors: 'авторы',
    copyright: 'авторское право', notice: 'уведомление', distributed: 'распространяется',
    warranty: 'гарантия', liability: 'ответственность', limitations: 'ограничения',
    software: 'программное обеспечение', rights: 'права', reserved: 'сохранены',
    hope: 'надеемся', enjoy: 'приятного использования', star: 'звезда',
    donate: 'поддержать', sponsor: 'спонсор', sponsors: 'спонсоры',
    contact: 'связаться', credits: 'благодарности', acknowledgements: 'благодарности',
    roadmap: 'планы развития', faq: 'частые вопросы', demo: 'демонстрация',
    screenshot: 'скриншот', screenshots: 'скриншоты', badge: 'бейдж', badges: 'бейджи',
    contributing: 'участие в разработке', installation: 'установка',
    tip: 'совет', deprecated: 'устаревший',
    experimental: 'экспериментальный', stable: 'стабильный', nightly: 'ночная сборка',
    maintainer: 'мейнтейнер', maintainers: 'мейнтейнеры',

    /* ---------------------- Git и совместная работа ------------------------ */
    repository: 'репозиторий', repositories: 'репозитории', repo: 'репозиторий',
    commit: 'коммит', commits: 'коммиты', branch: 'ветка', branches: 'ветки',
    merge: 'слияние', merging: 'слияние', merged: 'слияние выполнено',
    rebase: 'перебазирование', stash: 'отложенные изменения',
    checkout: 'переключение', clone: 'клонировать',
    fork: 'форк', remote: 'удалённый репозиторий', upstream: 'вышестоящий репозиторий',
    origin: 'origin', fetch: 'получить', push: 'отправить', pull: 'подтянуть',
    tags: 'теги', diff: 'диф', patch: 'патч',
    hunk: 'фрагмент', conflict: 'конфликт', conflicts: 'конфликты',
    revert: 'откатить', cherry: 'выборочно', submodule: 'подмодуль',
    worktree: 'рабочее дерево', blame: 'авторство строк', bisect: 'бисекция',
    hook: 'хук', hooks: 'хуки', staging: 'индексация',
    tracker: 'трекер',
    label: 'метка', labels: 'метки', milestone: 'веха', assignee: 'исполнитель',
    draft: 'черновик', pending: 'в ожидании', approved: 'одобрено',
    rejected: 'отклонено', closed: 'закрыт', reopened: 'переоткрыт',
    reviewers: 'рецензенты', approve: 'одобрить', submit: 'отправить',

    /* ---------------------- Linux, shell, инфраструктура ------------------- */
    shell: 'оболочка', terminal: 'терминал', console: 'консоль', daemon: 'демон',
    socket: 'сокет', mount: 'монтирование', kernel: 'ядро', driver: 'драйвер',
    distro: 'дистрибутив', sudo: 'sudo',
    archive: 'архив', checksum: 'контрольная сумма', signature: 'подпись',
    mirror: 'зеркало', boot: 'загрузка', startup: 'запуск',
    shutdown: 'выключение', restart: 'перезапуск', crash: 'падение',
    timeout: 'тайм-аут', retry: 'повторить', attempt: 'попытка',
    queue: 'очередь', worker: 'воркер', task: 'задача', scheduler: 'планировщик',
    thread: 'поток', memory: 'память', disk: 'диск', network: 'сеть',
    stream: 'поток', buffer: 'буфер', chunk: 'блок', latency: 'задержка',
    throughput: 'пропускная способность', concurrency: 'параллелизм',
    parallel: 'параллельный', batch: 'пакетная обработка', event: 'событие',
    listener: 'слушатель', callback: 'обратный вызов', promise: 'промис',
    pipeline: 'конвейер', stage: 'этап', job: 'задача', trigger: 'запускать',
    schedule: 'расписание', webhook: 'вебхук', payload: 'полезная нагрузка',
    endpoint: 'эндпоинт', route: 'маршрут', middleware: 'промежуточный слой',
    secret: 'секрет', secrets: 'секреты', artifact: 'артефакт',
    container: 'контейнер', volume: 'том', registry: 'реестр',
    

    /* ---------------------- Python ---------------------------------------- */
    interpreter: 'интерпретатор', virtualenv: 'виртуальное окружение',
    venv: 'виртуальное окружение', decorator: 'декоратор',
    generator: 'генератор', iterator: 'итератор', tuple: 'кортеж',
    dict: 'словарь', integer: 'целое число', float: 'число с плавающей точкой',
    boolean: 'логическое значение', attribute: 'атрибут', exception: 'исключение',
    traceback: 'трассировка', raise: 'выбросить', catch: 'перехватить',
    coroutine: 'корутина', docstring: 'строка документации',
    packaging: 'упаковка',

    /* ---------------------- игры, Godot, GDScript -------------------------- */
    scene: 'сцена', scenes: 'сцены', node: 'узел', nodes: 'узлы',
    sprite: 'спрайт', sprites: 'спрайты', texture: 'текстура', textures: 'текстуры',
    animation: 'анимация', animations: 'анимации', animator: 'аниматор',
    signal: 'сигнал', signals: 'сигналы', slot: 'слот', slots: 'слоты',
    rigidbody: 'твёрдое тело', collider: 'коллайдер', collision: 'столкновение',
    physics: 'физика', gravity: 'гравитация', velocity: 'скорость',
    tilemap: 'карта тайлов', tileset: 'набор тайлов', tile: 'тайл', tiles: 'тайлы',
    viewport: 'область просмотра', camera: 'камера', light: 'источник света',
    material: 'материал', shader: 'шейдер', mesh: 'меш', particles: 'частицы',
    audio: 'звук', sound: 'звук', music: 'музыка', asset: 'ресурс', assets: 'ресурсы',
    prefab: 'префаб', instantiate: 'создать экземпляр', autoload: 'автозагрузка',
    singleton: 'синглтон', inspector: 'инспектор', editor: 'редактор',
    addon: 'аддон', gameplay: 'геймплей', spawn: 'появление', respawn: 'возрождение',
    health: 'здоровье', damage: 'урон', score: 'очки', enemy: 'противник',
    player: 'игрок', boss: 'босс', hud: 'HUD', inventory: 'инвентарь',
    item: 'предмет', weapon: 'оружие', ability: 'способность',
    cooldown: 'перезарядка', frame: 'кадр', frames: 'кадры',
    loop: 'цикл', tick: 'тик', delta: 'дельта', draw: 'отрисовка',
    pathfinding: 'поиск пути', navmesh: 'навигационная сетка', hitbox: 'хитбокс',
    joystick: 'джойстик', gamepad: 'геймпад', cursor: 'курсор',
    checkpoint: 'контрольная точка', leaderboard: 'таблица лидеров',
    multiplayer: 'многопользовательский', singleplayer: 'одиночный',
    menu: 'меню', button: 'кнопка', dialog: 'диалог',
    engine: 'движок', gdscript: 'GDScript', godot: 'Godot',

    /* ---------------------- частотные глаголы ------------------------------ */
    attach: 'прикрепить', attached: 'прикреплён', connect: 'подключить',
    connected: 'подключён', connection: 'соединение', collide: 'сталкиваться',
    collides: 'сталкивается', detect: 'обнаружить', detection: 'обнаружение',
    display: 'отобразить', hide: 'скрыть', ignore: 'игнорировать', skip: 'пропустить',
    split: 'разделить', stop: 'остановить', pause: 'пауза', play: 'воспроизвести',
    resume: 'возобновить', move: 'переместить', replace: 'заменить',
    resize: 'изменить размер', scroll: 'прокрутить', select: 'выбрать',
    send: 'отправить', serve: 'обслуживать', store: 'хранить',
    sync: 'синхронизировать', toggle: 'переключить', track: 'отслеживать',
    unload: 'выгрузить', wait: 'ждать', wrap: 'обернуть', keep: 'держать',
    match: 'совпадение', notify: 'уведомить', register: 'зарегистрировать',
    reload: 'перезагрузить', launch: 'запустить', iterate: 'перебирать',
    warn: 'предупредить', debug: 'отладка', refresh: 'обновить',
    persist: 'сохранять', restore: 'восстановить', export: 'экспорт',
    upload: 'загрузить на сервер', migrate: 'мигрировать', migration: 'миграция',

    /* ---------------------- данные, сеть, хранилища ------------------------ */
    schema: 'схема', transaction: 'транзакция', snapshot: 'снимок',
    backup: 'резервная копия', storage: 'хранилище', stale: 'устаревший',
    invalidate: 'сбросить', snippet: 'фрагмент кода', alias: 'псевдоним',
    template: 'шаблон', preset: 'предустановка', hotfix: 'срочное исправление',
    rollback: 'откат', tutorial: 'руководство',

    /* ---------------------- интерфейс ------------------------------------- */
    widget: 'виджет', layout: 'разметка', theme: 'тема', icon: 'иконка',
    tooltip: 'подсказка', modal: 'модальное окно', popup: 'всплывающее окно',
    banner: 'баннер', footer: 'подвал', sidebar: 'боковая панель',
    toolbar: 'панель инструментов', dropdown: 'выпадающий список',
    checkbox: 'флажок', slider: 'ползунок', progress: 'прогресс',
    notification: 'уведомление', 

    /* ---------------------- время и измерения ------------------------------ */
    per: 'в', second: 'второй', seconds: 'секунды',
    millisecond: 'миллисекунда', milliseconds: 'миллисекунды',
    minute: 'минута', minutes: 'минуты', hour: 'час', hours: 'часы',
    day: 'день', days: 'дни', week: 'неделя', month: 'месяц', year: 'год',

    /* ---------------------- пробелы, найденные проверкой ------------------- */
    install: 'установить', installed: 'установлен', uninstall: 'удалить',
    installer: 'установщик', compile: 'скомпилировать', compilation: 'компиляция',
    report: 'отчёт', reports: 'отчёты', reviewer: 'рецензент', approver: 'утверждающий',
    coverage: 'покрытие', assertion: 'утверждение', expect: 'ожидать',
    mock: 'мок', stub: 'заглушка', fixture: 'фикстура', benchmark: 'бенчмарк',
    warnings: 'предупреждения', trace: 'трассировка', maintain: 'поддерживать',
    flag: 'флаг', arguments: 'аргументы', commands: 'команды', access: 'доступ',
    keys: 'ключи', credentials: 'учётные данные', client: 'клиент',
    session: 'сессия', cookie: 'куки', cookies: 'куки', paths: 'пути',
    relative: 'относительный', absolute: 'абсолютный', downgrade: 'понижение версии',
    rename: 'переименовать', paste: 'вставить', modify: 'изменить',
    fast: 'быстрый', slow: 'медленный', complex: 'сложный', hard: 'сложный',
    summary: 'сводка', feedback: 'обратная связь', question: 'вопрос',
    questions: 'вопросы', answer: 'ответ', answers: 'ответы',

    /* ---------------------- пробелы, найденные прогоном движка ------------ */
    // Эти слова раньше оставались латиницей прямо посреди русской фразы.
    owner: 'владелец', owners: 'владельцы', ahead: 'впереди',
    contribution: 'вклад', contributions: 'вклады',
    someone: 'кто-то', anyone: 'кто угодно', everyone: 'все',
    perform: 'выполнить', performs: 'выполняет', performed: 'выполнено',
    collaborate: 'сотрудничать', collaboration: 'совместная работа',
    leak: 'утечка', leaks: 'утечки',
    improve: 'улучшить', improves: 'улучшает', improved: 'улучшено',
    improvement: 'улучшение', improvements: 'улучшения',
    pass: 'проходить', passes: 'проходит', passed: 'пройден', passing: 'прохождение',
    avoid: 'избегать', prevent: 'предотвратить', prevents: 'предотвращает',
    handle: 'обработать', handles: 'обрабатывает', handled: 'обработано',
    throw: 'выбросить', failure: 'сбой',
    succeed: 'успешно завершиться', success: 'успех', successful: 'успешный',
    successfully: 'успешно', appear: 'появиться', appears: 'появляется',
    seem: 'казаться', belong: 'принадлежать',
    contain: 'содержать', 
    exclude: 'исключать', excluded: 'исключён',
    publish: 'опубликовать', published: 'опубликован',
    downstream: 'нижестоящий', approval: 'одобрение',
    topic: 'тема', topics: 'темы', website: 'сайт',
    changelog: 'история изменений', document: 'документ', documents: 'документы',
    word: 'слово', words: 'слова', address: 'адрес', addresses: 'адреса',
    it: 'это', parsing: 'разбор',

    /* ---------------------- множественное число --------------------------- */
    // Раньше форма выводилась из единственного числа угадыванием основы:
    // «notes» вообще превращалось в «Не» (основа -es давала «not»).
    notes: 'заметки', bugs: 'ошибки', lines: 'строки', pages: 'страницы',
    messages: 'сообщения', responses: 'ответы', requests: 'запросы',
    names: 'имена', states: 'состояния', cases: 'случаи', classes: 'классы',
    processes: 'процессы',

    /* ---------------------- составные слова через дефис ------------------- */
    // Любое слово с дефисом считалось кодом и оставалось латиницей.
    'read-only': 'только для чтения', 'cross-platform': 'кроссплатформенный',
    'multi-platform': 'мультиплатформенный', 'open-source': 'с открытым кодом',
    'command-line': 'командная строка', 'real-time': 'в реальном времени',
    'up-to-date': 'актуальный', 'built-in': 'встроенный',
    'user-friendly': 'удобный', 'step-by-step': 'пошаговый',
    'third-party': 'сторонний', 'well-known': 'известный',
    'high-quality': 'качественный', 'low-level': 'низкоуровневый',
    'end-to-end': 'сквозной', 'dependency-free': 'без зависимостей',

    /* ---------------------------------------------------------------------
     * Расширение словаря по корпусу из 46 реальных README с GitHub
     * (465 КБ текста): брались слова, которых не было в словаре и которые
     * встречаются чаще всего. Разделы: множественное число, затем слова.
     * ------------------------------------------------------------------- */

    /* ---- множественное число: раньше выводилось из единственного -------- */
    // «projects» → «Проект», «images» → «Изображение». Формы заданы явно.
    applications: 'приложения', apps: 'приложения', arrays: 'массивы',
    binaries: 'бинарники', builds: 'сборки', components: 'компоненты',
    contents: 'содержимое', demos: 'демонстрации', developers: 'разработчики',
    directories: 'каталоги', downloads: 'загрузки', engines: 'движки',
    exports: 'экспортирует', extensions: 'расширения', fixes: 'исправления',
    functions: 'функции', gets: 'получает', guides: 'руководства',
    helps: 'помогает', icons: 'иконки', images: 'изображения',
    interfaces: 'интерфейсы', items: 'элементы', kernels: 'ядра',
    languages: 'языки', libraries: 'библиотеки', licenses: 'лицензии',
    lists: 'списки', logos: 'логотипы', logs: 'логи', makes: 'делает',
    models: 'модели', months: 'месяцы', networks: 'сети', news: 'новости',
    objects: 'объекты', others: 'другие', patches: 'патчи',
    pipelines: 'конвейеры', problems: 'проблемы', projects: 'проекты',
    providers: 'провайдеры', removes: 'удаляет', roadmaps: 'планы развития',
    runs: 'работает', services: 'сервисы', snapshots: 'снимки',
    stars: 'звёзды', strings: 'строки', structures: 'структуры',
    supports: 'поддерживает', systems: 'системы', tables: 'таблицы',
    targets: 'цели', tasks: 'задачи', templates: 'шаблоны',
    threads: 'потоки', tutorials: 'руководства', uses: 'использует',
    ways: 'способы', workflows: 'рабочие процессы', writes: 'записывает',
    years: 'годы', adds: 'добавляет',

    /* ---- частотные слова, которых не было в словаре --------------------- */
    watch: 'смотреть', him: 'его', interview: 'интервью', details: 'подробности',
    center: 'центр', algorithm: 'алгоритм', algorithms: 'алгоритмы',
    tree: 'дерево', trees: 'деревья', actions: 'действия', core: 'ядро',
    part: 'часть', what: 'что', web: 'веб', design: 'дизайн',
    static: 'статический', sort: 'сортировать', browser: 'браузер',
    full: 'полный', text: 'текст', color: 'цвет', security: 'безопасность',
    built: 'собран', good: 'хороший', home: 'главная', team: 'команда',
    campaign: 'кампания', title: 'заголовок', cloud: 'облако',
    resources: 'ресурсы', computer: 'компьютер', status: 'статус',
    media: 'медиа', framework: 'фреймворк', agent: 'агент', agents: 'агенты',
    translations: 'переводы', practice: 'практика', know: 'знать',
    architecture: 'архитектура', university: 'университет',
    picture: 'картинка', dark: 'тёмный', right: 'правый',
    instructions: 'инструкции', section: 'раздел', intro: 'введение',
    small: 'маленький', optional: 'необязательный', programming: 'программирование',
    additional: 'дополнительный', take: 'взять', complete: 'полный',
    course: 'курс', book: 'книга', books: 'книги', until: 'до',
    she: 'она', her: 'её', white: 'белый', members: 'участники',
    own: 'собственный', official: 'официальный', single: 'одиночный',
    assistant: 'ассистент', large: 'большой', science: 'наука',
    heap: 'куча', prefers: 'предпочитает', scheme: 'схема',
    skills: 'навыки', platform: 'платформа', follow: 'следовать',
    etc: 'и т. д.', black: 'чёрный', site: 'сайт', real: 'реальный',
    major: 'основной', every: 'каждый', channel: 'канал', high: 'высокий',
    blue: 'синий', click: 'нажать', well: 'хорошо', max: 'максимум',
    complexity: 'сложность', lot: 'много', context: 'контекст',
    common: 'общий', articles: 'статьи', great: 'отличный',
    legacy: 'устаревший', graph: 'граф', graphs: 'графы', much: 'много',
    automatically: 'автоматически', operations: 'операции', very: 'очень',
    red: 'красный', backers: 'спонсоры', introduction: 'введение',
    research: 'исследование', dynamic: 'динамический', share: 'поделиться',
    practices: 'практики', flat: 'плоский', designed: 'спроектирован',
    technical: 'технический', understand: 'понимать', several: 'несколько',
    strong: 'сильный', already: 'уже', mark: 'отметить', study: 'изучение',
    across: 'по', short: 'короткий', communication: 'коммуникация',
    automation: 'автоматизация', existing: 'существующий',
    directly: 'напрямую', knowledge: 'знания', minor: 'незначительный',
    integrations: 'интеграции', online: 'онлайн', discussions: 'обсуждения',
    compiler: 'компилятор', thinking: 'мышление', viewer: 'просмотрщик',
    free: 'бесплатный', two: 'два', backend: 'бэкенд', bits: 'биты',
    sum: 'сумма', enough: 'достаточно', sorting: 'сортировка',
    studio: 'студия', social: 'социальный', product: 'продукт',
    experience: 'опыт', interactive: 'интерактивный', guidelines: 'рекомендации',
    plan: 'план', refer: 'обратитесь', basic: 'базовый', engineer: 'инженер',
    series: 'серия', elements: 'элементы', cards: 'карточки',
    insert: 'вставить', principle: 'принцип', admin: 'администратор',
    neural: 'нейронный', execution: 'выполнение',
    infrastructure: 'инфраструктура', interact: 'взаимодействовать',
    general: 'общий', join: 'присоединиться', world: 'мир',
    choose: 'выбрать', people: 'люди', policy: 'политика', even: 'даже',
    privacy: 'конфиденциальность', conduct: 'поведение', reserved: 'зарезервировано',
    previous: 'предыдущий', useful: 'полезный', generation: 'поколение',
    transform: 'преобразовать', efficient: 'эффективный', least: 'наименьший',

    /* ---- второй проход по корпусу: частотные слова из остатка ------------ */
    subject: 'тема', math: 'математика', minimal: 'минимальный',
    program: 'программа', manage: 'управлять', discussion: 'обсуждение',
    driven: 'управляемый', visit: 'посетить', live: 'живой',
    solution: 'решение', solutions: 'решения', inference: 'вывод',
    scale: 'масштаб', frontend: 'фронтенд', hardware: 'аппаратное обеспечение',
    paper: 'статья', analysis: 'анализ', algorithmic: 'алгоритмический',
    patterns: 'паттерны', space: 'пространство', able: 'способен',
    important: 'важный', zero: 'ноль', machine: 'машина', wide: 'широкий',
    active: 'активный', modern: 'современный', integration: 'интеграция',
    authentication: 'аутентификация', profile: 'профиль',
    troubleshooting: 'устранение неполадок', faster: 'быстрее',
    fully: 'полностью', form: 'форма', control: 'управление',
    hashing: 'хеширование', who: 'кто', side: 'сторона', matrix: 'матрица',
    few: 'несколько', insertion: 'вставка', greater: 'больше',
    worst: 'худший', isolation: 'изоляция', involved: 'вовлечён',
    count: 'количество', reach: 'достичь', email: 'почта', terms: 'условия',
    internals: 'внутренности', bit: 'бит', something: 'что-то',
    written: 'написан', rich: 'богатый', little: 'немного', place: 'место',
    auto: 'авто', put: 'поместить', alternative: 'альтернатива',
    body: 'тело', various: 'различные', host: 'хост', less: 'меньше',
    during: 'во время', beginner: 'начинающий', training: 'обучение',
    why: 'почему', cover: 'охватывать', recursion: 'рекурсия',
    aka: 'также известный как', linear: 'линейный', detail: 'деталь',
    long: 'длинный', flavor: 'вариант', lectures: 'лекции', close: 'закрыть',
    detailed: 'подробный', documented: 'документирован',
    pointer: 'указатель', empty: 'пустой',
    tail: 'хвост', computing: 'вычисления', reliability: 'надёжность',
    block: 'блок', refs: 'ссылки', prerequisites: 'предварительные требования',
    'self-hosted': 'размещённый самостоятельно',
    'data-driven': 'на основе данных'
  };

  /* ======================================================================
   * 4. Пословный перевод
   * ==================================================================== */

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Собирает правила замены: длинные фразы применяются первыми. */
  function buildRules(list) {
    return list.slice()
      .sort(function (a, b) { return b[0].length - a[0].length; })
      .map(function (pair) {
        const body = escapeRegExp(pair[0]);
        let re;
        try {
          re = new RegExp('(?<![\\p{L}\\p{N}_])' + body + '(?![\\p{L}\\p{N}_])', 'giu');
        } catch (e) {
          re = new RegExp('\\b' + body + '\\b', 'gi');
        }
        return { re: re, ru: pair[1] };
      });
  }

  /** Последовательно применяет правила к тексту. */
  function applyRules(text, rules) {
    let out = text;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      rule.re.lastIndex = 0;
      out = out.replace(rule.re, rule.ru);
    }
    return out;
  }

  const CONTRACTION_RULES = buildRules(CONTRACTIONS);
  const PHRASE_RULES = buildRules(PHRASES);

  // Файлы, пакеты и конфиги: package.json, Node.js, index.html, main.gd,
  // requirements.txt, .gitignore и т.п. Их НЕЛЬЗЯ разбирать по словам, иначе
  // «Node.js» превратится в «Узел.js», а «package.json» — в «пакет.json».
  const FILE_TOKEN_RE = new RegExp(
    '[\\w.@/-]*\\.(?:' +
      'js|jsx|mjs|cjs|ts|tsx|json|json5|md|markdown|txt|yml|yaml|toml|ini|cfg|conf|lock|log|csv|sql|' +
      'py|pyi|ipynb|sh|bash|zsh|ps1|bat|cmd|go|rs|c|h|cc|cpp|hpp|cs|java|kt|rb|php|pl|lua|gd|tscn|tres|' +
      'godot|glsl|hlsl|shader|html|htm|css|scss|sass|less|xml|svg|png|jpg|jpeg|gif|webp|ico|' +
      'zip|tar|gz|xz|exe|so|dll|dylib|deb|rpm|apk|whl|jar|wasm|' +
      'gitignore|gitattributes|editorconfig|env|npmrc|nvmrc|dockerignore|eslintrc|prettierrc' +
      ')\\b',
    'gi'
  );
  const KEEP_TOKEN_RE = /\uE004(\d+)\uE005/g;
  const KEEP_TOKEN_OPEN = '\uE004';
  const KEEP_TOKEN_CLOSE = '\uE005';

  /** Слова-«идентификаторы» (код, пути, аббревиатуры) не трогаем. */
  function shouldKeepWord(word) {
    if (word.length <= 1) return true;
    if (/[_.\/@#\d]/.test(word)) return true;   // foo_bar, v1.2, path/to, @user
    if (/^[A-Z]{2,}$/.test(word)) return true;  // API, CLI, HTTP
    if (/[a-z][A-Z]/.test(word)) return true;   // camelCase, getElementById
    if (/-/.test(word)) return true;            // foo-bar
    return false;
  }

  /** Варианты основы слова: issues → issue, running → run/runе, parsed → parse. */
  function wordStems(word) {
    const out = [];
    if (word.length > 4 && word.endsWith('ies')) out.push(word.slice(0, -3) + 'y');
    // -es отбрасываем только после шипящих и свистящих: boxes → box, watches → watch,
    // dishes → dish. Иначе «notes» давало основу «not» и переводилось как «Не».
    if (word.length > 3 && /(?:s|x|z|ch|sh)es$/.test(word)) out.push(word.slice(0, -2));
    if (word.length > 3 && word.endsWith('s')) out.push(word.slice(0, -1));
    if (word.length > 5 && word.endsWith('ing')) {
      const base = word.slice(0, -3);
      out.push(base, base + 'e', undouble(base));
    }
    if (word.length > 4 && word.endsWith('ed')) {
      const base = word.slice(0, -2);
      out.push(base, base + 'e', undouble(base));
    }
    if (word.length > 4 && word.endsWith('ly')) out.push(word.slice(0, -2));
    return out;
  }

  function undouble(base) {
    if (base.length > 2 && base.charAt(base.length - 1) === base.charAt(base.length - 2)) {
      return base.slice(0, -1);
    }
    return base + '\u0000'; // заведомо несуществующий ключ
  }

  function lookupWord(lower) {
    if (Object.prototype.hasOwnProperty.call(WORDS, lower)) return WORDS[lower];
    const stems = wordStems(lower);
    for (let i = 0; i < stems.length; i++) {
      const stem = stems[i];
      if (Object.prototype.hasOwnProperty.call(WORDS, stem)) return WORDS[stem];
    }
    return null;
  }

  function matchCase(original, translated) {
    if (!translated) return translated;
    if (original.length > 1 && original === original.toUpperCase() && /[A-Za-z]/.test(original)) {
      return translated.toUpperCase();
    }
    if (original.charAt(0) === original.charAt(0).toUpperCase()) {
      return translated.charAt(0).toUpperCase() + translated.slice(1);
    }
    return translated;
  }

  /**
   * Перевод одного слова.
   * ГЛАВНОЕ ПРАВИЛО: если слова нет в словаре — возвращаем его как есть
   * (латиницей), а не ошибку и не пустую строку.
   */
  function translateWord(word) {
    const lower = word.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(DROP_WORDS, lower)) return '';
    // Составные слова ищем целиком: read-only, cross-platform, command-line.
    // Если такого слова в словаре нет — возвращаем как есть (это может быть код).
    if (lower.indexOf('-') !== -1) {
      const compound = lookupWord(lower);
      return compound ? matchCase(word, compound) : word;
    }
    if (shouldKeepWord(word)) return word;
    const hit = lookupWord(lower);
    if (!hit) return word; // незнакомое слово остаётся в оригинале
    return matchCase(word, hit);
  }

  /** Приводит результат в порядок: двойные пробелы, пробел перед запятой и т.п. */
  function tidy(text) {
    return String(text)
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/([(\[])\s+/g, '$1')
      .replace(/\s+([)\]}])/g, '$1')
      // « - » между словами — это тире, а не дефис: «a - b» → «a — b».
      .replace(/(\S)\s+-\s+(\S)/g, '$1 — $2')
      // После удалённых служебных слов остаются осиротевшие знаки: «, ,» и «, .».
      .replace(/\s*,\s*,+/g, ',')
      .replace(/,\s*([.!?])/g, '$1')
      .replace(/^\s*[,;:]\s*/, '')
      .replace(/^\s+/, '')
      .replace(/\s+$/, '')
      .replace(/(^|[.!?…]\s+)([а-яё])/g, function (m, prefix, letter) {
        return prefix + letter.toUpperCase();
      });
  }

  function translateSegmentOffline(segment) {
    // Типографские апострофы (‘ ’ ´) приводим к ASCII: иначе «can’t» не совпадает
    // с фразой «can't» и в переводе остаётся «может’t».
    let out = String(segment).replace(/[\u2018\u2019\u02BC\u00B4]/g, "'");

    // 1) Прячем имена файлов/пакетов за служебные метки — они неприкосновенны.
    const keeped = [];
    FILE_TOKEN_RE.lastIndex = 0;
    out = out.replace(FILE_TOKEN_RE, function (match) {
      const idx = keeped.length;
      keeped.push(match);
      return KEEP_TOKEN_OPEN + idx + KEEP_TOKEN_CLOSE;
    });

    // 2) Сокращения — до словосочетаний, иначе «you can» съедает «you can’t».
    out = applyRules(out, CONTRACTION_RULES);

    // 3) Словосочетания (от длинных к коротким).
    out = applyRules(out, PHRASE_RULES);

    // 4) Отдельные слова: неизвестные остаются латиницей.
    out = out.replace(/[A-Za-z][A-Za-z'-]*/g, function (word) {
      return translateWord(word);
    });

    // 5) Возвращаем имена файлов и пакетов на место.
    if (keeped.length) {
      KEEP_TOKEN_RE.lastIndex = 0;
      out = out.replace(KEEP_TOKEN_RE, function (match, digits) {
        const idx = Number(digits);
        return keeped[idx] === undefined ? match : keeped[idx];
      });
    }
    return out;
  }

  /** Перевод одной строки с сохранением плейсхолдеров. */
  function translateOneOffline(text) {
    const source = String(text == null ? '' : text);
    const pieces = source.split(ANY_TOKEN_RE);
    const translated = pieces.map(function (piece) {
      if (!piece) return '';
      if (IS_TOKEN_RE.test(piece)) return piece;
      return translateSegmentOffline(piece);
    });
    const result = tidy(translated.join(''));
    // Если после чистки не осталось текста (например, строка из одних артиклей) —
    // возвращаем оригинал: пустой ответ хуже непереведённого.
    return result || source;
  }

  /* ======================================================================
   * 5. GlossaryEngine — единственный движок
   * ==================================================================== */

  const GlossaryEngine = {
    id: ENGINE_ID,
    label: ENGINE_META.offline.label,
    kind: 'dictionary',

    /** Словарь доступен всегда: ни сети, ни модели, ни разрешений. */
    async available() {
      return {
        state: 'available',
        detail: isFirefox()
          ? 'Встроенный словарь: ' +
            wordCount() +
            ' слов и ' +
            phraseCount() +
            ' словосочетаний. Работает без сети и без модели.'
          : 'Встроенный словарь: ' + wordCount() + ' слов и ' + phraseCount() + ' словосочетаний.'
      };
    },

    /**
     * Переводит массив строк. НИКОГДА не бросает исключение:
     * при любой внутренней проблеме возвращает исходный текст.
     */
    async translate(texts) {
      return texts.map(function (text) {
        const source = String(text == null ? '' : text);
        try {
          return translateOneOffline(source);
        } catch (error) {
          console.warn('[GH RU Translator] словарь не смог обработать строку:', error);
          return source; // «не найдено» → оригинал, но не ошибка
        }
      });
    },

    _translateOne: translateOneOffline // для тестов
  };

  const ENGINES = { offline: GlossaryEngine };

  function wordCount() {
    return Object.keys(WORDS).length;
  }

  function phraseCount() {
    return PHRASES.length;
  }

  function isFirefox() {
    return IS_FIREFOX;
  }

  /* ======================================================================
   * 6. Выбор движка (никогда не приводит к ошибке)
   * ==================================================================== */

  /** Список доступных движков: в Firefox — только словарь. */
  function availableEngineIds() {
    return (IS_FIREFOX ? FIREFOX_ENGINE_IDS : CHROMIUM_ENGINE_IDS).slice();
  }

  function defaultEngineId() {
    return ENGINE_ID;
  }

  function isAllowed(engineId) {
    return availableEngineIds().indexOf(engineId) !== -1;
  }

  /**
   * Приводит любой запрошенный идентификатор к допустимому.
   * Устаревшие значения из настроек ('auto', 'ollama', 'libre', 'builtin')
   * молча превращаются в словарь — без ошибок и без предупреждений.
   */
  function normalizeEngineId(engineId) {
    const id = String(engineId == null ? '' : engineId).trim().toLowerCase();
    if (isAllowed(id)) return id;
    if (ENGINE_ALIASES.indexOf(id) !== -1) return ENGINE_ID;
    // 'ollama' | 'libre' | 'libretranslate' | 'builtin' | что угодно ещё
    return defaultEngineId();
  }

  /** Порядок попыток. Словарь всегда последний и всегда рабочий. */
  function buildOrder(engineId) {
    const normalized = normalizeEngineId(engineId);
    const order = [];
    if (isAllowed(normalized)) order.push(normalized);
    availableEngineIds().forEach(function (id) {
      if (order.indexOf(id) === -1) order.push(id);
    });
    if (order.indexOf(ENGINE_ID) === -1) order.push(ENGINE_ID);
    return order;
  }

  /**
   * Каталог движков для UI.
   * Firefox: одна строка — «Словарь». Chrome: то же самое (других движков нет).
   */
  function catalog() {
    return availableEngineIds().map(function (id) {
      const meta = ENGINE_META[id] || { id: id, label: id, kind: 'unknown' };
      return {
        id: id,
        label: meta.label,
        short: meta.short || meta.label,
        kind: meta.kind,
        recommended: !!meta.recommended,
        available: true,
        state: 'available',
        detail:
          id === ENGINE_ID
            ? 'Слов: ' + wordCount() + ', словосочетаний: ' + phraseCount() + '. Сеть не используется.'
            : 'Локальный движок'
      };
    });
  }

  /** Диагностика для popup (асинхронная обёртка над catalog). */
  async function probe() {
    const engines = catalog();
    for (let i = 0; i < engines.length; i++) {
      const engine = ENGINES[engines[i].id];
      if (!engine || !engine.available) continue;
      try {
        const info = await engine.available();
        engines[i].state = info.state;
        engines[i].detail = info.detail || engines[i].detail;
        engines[i].available = info.state === 'available';
      } catch (error) {
        engines[i].state = 'error';
        engines[i].detail = String((error && error.message) || error);
      }
    }
    return engines;
  }

  /**
   * Прогоняет тексты через движки.
   *
   * @returns {Promise<{engine:string, translations:string[], degraded:boolean, passthrough?:boolean, errors?:string[]}>}
   *          НИКОГДА не reject. Если не сработал даже словарь — вернёт
   *          исходные строки с degraded: true.
   */
  async function run(engineId, texts, ctx) {
    const list = Array.isArray(texts) ? texts : [];
    const order = buildOrder(engineId);
    const errors = [];

    for (let i = 0; i < order.length; i++) {
      const id = order[i];
      const engine = ENGINES[id];
      if (!engine || !isAllowed(id)) continue;
      try {
        const translations = await engine.translate(list, ctx || {});
        if (Array.isArray(translations) && translations.length === list.length) {
          return { engine: id, translations: translations, degraded: false, errors: errors.length ? errors : undefined };
        }
        errors.push(id + ': вернул ' + (translations && translations.length) + ' строк вместо ' + list.length);
      } catch (error) {
        errors.push(id + ': ' + String((error && error.message) || error));
      }
    }

    // Абсолютный запасной вариант: отдаём оригинал, без исключений и без
    // сообщений об ошибке — пользователь в худшем случае увидит исходный текст.
    if (errors.length) {
      console.warn('[GH RU Translator] словарь не сработал, возвращаю оригинал:', errors.join(' | '));
    }
    return {
      engine: ENGINE_ID,
      translations: list.map(function (text) { return String(text == null ? '' : text); }),
      degraded: true,
      passthrough: true,
      errors: errors.length ? errors : undefined
    };
  }

  /* ======================================================================
   * 7. Экспорт
   * ==================================================================== */

  GHRU.Engines = {
    isFirefox: IS_FIREFOX,
    ENGINE_ID: ENGINE_ID,
    ENGINE_META: ENGINE_META,
    glossary: GlossaryEngine,
    offline: GlossaryEngine, // псевдоним для совместимости
    availableEngineIds: availableEngineIds,
    defaultEngineId: defaultEngineId,
    normalizeEngineId: normalizeEngineId,
    isAllowed: isAllowed,
    catalog: catalog,
    probe: probe,
    run: run,
    hasLetters: hasLetters,
    chunkTexts: chunkTexts,
    dictionarySize: function () { return { words: wordCount(), phrases: phraseCount() }; },
    // для тестов
    _translateOne: translateOneOffline,
    _phrases: PHRASES,
    _contractions: CONTRACTIONS
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
