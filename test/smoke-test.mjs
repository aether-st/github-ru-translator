/**
 * test/smoke-test.mjs
 * ---------------------------------------------------------------------------
 * Проверяет логику расширения БЕЗ браузера: словарь терминов и оффлайн-движок
 * загружаются в изолированный контекст Node (node:vm) и прогоняются по
 * контрольным примерам.
 *
 * Запуск:  node test/smoke-test.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

/* ---------------------------------------------------------------- загрузка */
const sandbox = {
  console,
  // Заглушка сети: локальных серверов в тесте нет, движки должны «упасть»
  // и цепочка «авто» обязана дойти до оффлайн-словаря.
  fetch: async () => {
    throw new Error('нет соединения (тест)');
  }
};
const context = vm.createContext(sandbox);

for (const file of ['shared/glossary.js', 'shared/engines.js']) {
  const code = fs.readFileSync(path.join(root, file), 'utf8');
  vm.runInContext(code, context, { filename: file });
}

const { Glossary, Engines } = context.GHRU;
assert.ok(Glossary, 'Glossary не загрузился');
assert.ok(Engines, 'Engines не загрузился');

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

/* ------------------------------------------------------- 1. разбор словаря */
console.log('\nСловарь терминов:');

await check('парсит «термин !» и «термин = перевод»', () => {
  const entries = Glossary.parseGlossaryText(
    ['# комментарий', 'Docker !', 'commit = коммит', 'pull request = пул-реквест', ''].join('\n')
  );
  assert.equal(entries.length, 3);
  assert.equal(entries[0].mode, 'keep');
  assert.equal(entries[1].target, 'коммит');
  assert.equal(entries[2].source, 'pull request');
});

await check('сериализация обратима', () => {
  const text = 'Docker !\ncommit = коммит';
  const back = Glossary.serializeGlossary(Glossary.parseGlossaryText(text));
  assert.equal(back, text);
});

await check('словарь по умолчанию не пустой', () => {
  assert.ok(Glossary.DEFAULT_GLOSSARY.length > 30);
});

/* -------------------------------------------- 2. защита терминов при переводе */
console.log('\nЗащита терминов плейсхолдерами:');

await check('термины прячутся и возвращаются на место', () => {
  const compiled = Glossary.compile([
    { source: 'API', mode: 'keep', caseSensitive: true, wholeWord: true },
    { source: 'commit', target: 'коммит', mode: 'map', wholeWord: true }
  ]);
  const original = 'Use the API to create a commit.';
  const protectedText = compiled.protect(original);

  assert.ok(!/API/.test(protectedText.text), 'API должен быть скрыт');
  assert.ok(!/commit/.test(protectedText.text), 'commit должен быть скрыт');

  const restored = compiled.restore(protectedText.text, protectedText.tokens);
  assert.equal(restored, 'Use the API to create a коммит.');
});

await check('целые слова: «API» не трогает «APIKey»', () => {
  const compiled = Glossary.compile([{ source: 'API', mode: 'keep', caseSensitive: true, wholeWord: true }]);
  const protectedText = compiled.protect('APIKey API');
  assert.equal(protectedText.tokens.length, 1);
  assert.equal(compiled.restore(protectedText.text, protectedText.tokens), 'APIKey API');
});

await check('терпит лишние пробелы внутри плейсхолдера после MT', () => {
  const compiled = Glossary.compile([{ source: 'Docker', mode: 'keep', caseSensitive: true }]);
  const protectedText = compiled.protect('Docker и Docker');
  const broken = protectedText.text.replace('\uE0001\uE001', '\uE000 1 \uE001');
  assert.equal(compiled.restore(broken, protectedText.tokens), 'Docker и Docker');
});

/* ------------------------------------------------------- 3. оффлайн-движок */
console.log('\nОффлайн-словарь (движок по умолчанию в тестах):');

await check('переводит базовую фразу', async () => {
  const [out] = await Engines.offline.translate(['Use the API to create a commit.']);
  assert.ok(/коммит/.test(out), 'в переводе нет «коммит»: ' + out);
  assert.ok(!/the\s/.test(out), 'артикль не убран: ' + out);
});

await check('сохраняет плейсхолдеры инлайн-кода', async () => {
  const source = 'Click \uE0020\uE003 to run the tests.';
  const [out] = await Engines.offline.translate([source]);
  assert.ok(out.includes('\uE0020\uE003'), 'плейсхолдер потерян: ' + out);
});

await check('не переводит идентификаторы и пути', async () => {
  const [out] = await Engines.offline.translate(['Call getUserName() from src/utils/helpers.js']);
  assert.ok(out.includes('getUserName()'), out);
  assert.ok(out.includes('src/utils/helpers.js'), out);
});

await check('знает словосочетания', async () => {
  const [out] = await Engines.offline.translate(['Make sure the tests pass.']);
  assert.ok(/убедитесь/i.test(out), out);
});

await check('не трогает строки без английских слов', async () => {
  const [out] = await Engines.offline.translate(['Привет, мир! 42']);
  assert.equal(out, 'Привет, мир! 42');
});

/* --------------------------------------------------- 4. цепочка движков */
console.log('\nОркестрация движков:');

await check('chunkTexts делит по лимитам', () => {
  const chunks = Engines.chunkTexts(['a', 'b', 'c', 'd', 'e'], 2, 1000);
  // Массивы приходят из другого realm (vm), поэтому сравниваем по значению.
  assert.equal(JSON.stringify(chunks), JSON.stringify([['a', 'b'], ['c', 'd'], ['e']]));
});

await check('режим «авто» доходит до оффлайн-словаря', async () => {
  const result = await Engines.run(
    'auto',
    ['Clone the repository and run the tests.'],
    { settings: { libreUrl: 'http://127.0.0.1:5000', ollamaUrl: 'http://127.0.0.1:11434' }, source: 'en', target: 'ru' }
  );
  assert.equal(result.engine, 'offline');
  assert.equal(result.translations.length, 1);
  console.log('    движок: ' + result.engine + ', пример: «' + result.translations[0] + '»');
});

/* ------------------------------------------------------- 5. полнота словаря */
console.log('\nПолный конвейер (словарь + движок):');

await check('термины словаря остаются на месте после перевода', async () => {
  const compiled = Glossary.compile(Glossary.DEFAULT_GLOSSARY);
  const original = 'Run the API and update the README, then check the commit.';
  const protectedText = compiled.protect(original);
  const [translated] = await Engines.offline.translate([protectedText.text]);
  const restored = compiled.restore(translated, protectedText.tokens);
  assert.ok(restored.includes('API'), restored);
  assert.ok(restored.includes('README'), restored);
  assert.ok(restored.includes('коммит'), restored);
});

/* ------------------------------------------ 6. Только словарь (Chrome-режим) */
console.log('\nВыбор движка (Chrome-режим, без browser.*):');

await check('в Chrome доступен ровно один движок — словарь', () => {
  assert.equal(Engines.isFirefox, false);
  assert.equal(JSON.stringify(Engines.availableEngineIds()), JSON.stringify(['offline']));
  assert.equal(Engines.defaultEngineId(), 'offline');
});

await check('устаревшие id движков приводятся к словарю', () => {
  ['auto', 'ollama', 'libre', 'libretranslate', 'builtin', 'AUTO', ''].forEach((id) => {
    assert.equal(Engines.normalizeEngineId(id), 'offline', 'id=' + id);
  });
});

await check('run() никогда не бросает исключение', async () => {
  const result = await Engines.run('builtin', ['Create a new branch.'], {});
  assert.equal(result.engine, 'offline');
  assert.equal(result.degraded, false);
  assert.ok(/ветк/i.test(result.translations[0]), result.translations[0]);
});

/* ------------------------------------------------ 7. Режим Firefox --------- */
console.log('\nРежим Firefox (typeof browser !== "undefined"):');

const fxSandbox = {
  console,
  browser: { runtime: { getBrowserInfo: async () => ({ name: 'Firefox' }) } },
  fetch: async () => { throw new Error('сеть запрещена'); }
};
const fxContext = vm.createContext(fxSandbox);
for (const file of ['shared/glossary.js', 'shared/engines.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), fxContext, { filename: 'fx:' + file });
}
const FX = fxContext.GHRU.Engines;

await check('Firefox определён, других движков нет', () => {
  assert.equal(FX.isFirefox, true);
  assert.equal(JSON.stringify(FX.availableEngineIds()), JSON.stringify(['offline']));
  assert.equal(FX.defaultEngineId(), 'offline');
  assert.equal(FX.catalog().length, 1);
  assert.equal(FX.catalog()[0].id, 'offline');
});

await check('в Firefox любой запрошенный движок становится словарём', () => {
  ['auto', 'ollama', 'libre', 'builtin', 'offline', 'что-угодно'].forEach((id) => {
    assert.equal(FX.normalizeEngineId(id), 'offline', 'id=' + id);
  });
});

await check('в Firefox перевод работает и не падает', async () => {
  const result = await FX.run('ollama', ['Clone the repository and run the tests.'], {});
  assert.equal(result.engine, 'offline');
  assert.equal(result.degraded, false);
  assert.ok(/репозиторий/.test(result.translations[0]), result.translations[0]);
});

await check('в Firefox незнакомые слова остаются как есть', async () => {
  const result = await FX.run('offline', ['Zzqqx wwvvuu'], {});
  assert.equal(result.translations[0], 'Zzqqx wwvvuu');
});

await check('в коде нет сообщения «Ни один движок»', () => {
  const code = fs.readFileSync(path.join(root, 'shared/engines.js'), 'utf8');
  assert.ok(!/Ни один движок/.test(code), 'строка ошибки всё ещё в коде');
});

/* ------------------------------------------- 8. Словарь разработчика ------ */
console.log('\nСловарь IT и игровой разработки:');

await check('запрошенные термины переводятся', async () => {
  const expected = {
    commit: /коммит/i,
    push: /отправ/i,
    pull: /подтян/i,
    branch: /ветк/i,
    merge: /слияни/i,
    node: /узел/i,
    asset: /ресурс/i,
    sprite: /спрайт/i,
    rigidbody: /твёрдое тело|твердое тело/i,
    signal: /сигнал/i,
    slot: /слот/i
  };
  for (const term of Object.keys(expected)) {
    const [out] = await Engines.offline.translate(['the ' + term]);
    assert.ok(expected[term].test(out), term + ' → ' + JSON.stringify(out));
  }
});

await check('термины Godot/Python/Git не ломаются', async () => {
  const [out] = await Engines.offline.translate(['Godot uses GDScript and Node.js.']);
  assert.ok(out.includes('Godot'), out);
  assert.ok(out.includes('GDScript'), out);
  assert.ok(out.includes('Node.js'), 'Node.js не должен превращаться в «узел.js»: ' + out);
});

await check('словарь вырос: больше 600 слов', () => {
  const size = Engines.dictionarySize();
  assert.ok(size.words > 600, 'слов: ' + size.words);
  assert.ok(size.phrases > 80, 'фраз: ' + size.phrases);
  console.log('    словарь: ' + size.words + ' слов, ' + size.phrases + ' словосочетаний');
});

console.log('\nПройдено проверок: ' + passed);
if (process.exitCode) {
  console.error('Есть падающие проверки.');
} else {
  console.log('Все проверки пройдены.');
}
