# GitHub RU Translator

**Read GitHub in Russian — instantly, locally, without the network.**

A Firefox and Chrome extension (Manifest V3) that translates GitHub READMEs,
issues, pull requests and comments into Russian using a built-in dictionary:
1191 words and 196 phrases, including IT and game-development vocabulary.

[![Tests](https://github.com/aether-st/github-ru-translator/actions/workflows/ci.yml/badge.svg)](https://github.com/aether-st/github-ru-translator/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea043.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-1f6feb.svg)](manifest.json)
[![Firefox](https://img.shields.io/badge/Firefox-140%2B-ff7139.svg)](manifest.firefox.json)

> Requires Firefox **140+** (the current ESR); Firefox for Android needs **142+**, where the required manifest field appeared later.

**Language:** [Русский](README.md) · **English**

---

## Contents

- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Sample output](#sample-output)
- [Install](#install)
- [Usage](#usage)
- [Glossary](#glossary)
- [Architecture](#architecture)
- [Development](#development)
- [Honest limitations](#honest-limitations)
- [License](#license)

---

## Quick start

**1. Grab a ready build** from [Releases](https://github.com/aether-st/github-ru-translator/releases/latest):
`firefox.zip` or `chrome.zip`. Prefer building yourself? Run `bash tools/pack.sh`.

**2. Install the extension.**

| Firefox | Chrome / Edge |
|---|---|
| `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → `dist/firefox/manifest.json` or the downloaded `firefox.zip` | `chrome://extensions` → **Developer mode** → **Load unpacked** → project root or unpacked `chrome.zip` |

**3. Open any GitHub repository** and press the **RU** button in the corner of a
text block.

> **Firefox:** after loading, open `about:addons` → **Permissions** and grant
> access to `github.com` — Firefox MV3 host permissions are opt-in.

---

## Why

GitHub is English-only, and online translators ship your page text to someone
else's servers. This extension translates in place, in the browser process:

- 🚀 **Instant** — a dictionary answers in milliseconds, no ML model;
- 🔒 **Private** — not a single network request (enforced by a test);
- 🧩 **Careful** — Markdown, code, links and tables stay intact;
- 🔁 **Reversible** — the original text never leaves the DOM.

---

## Features

| | Feature |
|---|---|
| 🌍 | **README, issues, PRs, comments, releases** — 14 GitHub container types |
| 🖱️ | **Three ways to translate**: `RU` button per block, floating button on selection, context menu |
| ⌨️ | **Shortcuts**: `Alt+Shift+R` — visible blocks, `Alt+Shift+T` — original/translation |
| 📐 | **Markdown preserved**: lists, tables, `<strong>`, links, images |
| 💻 | **Code untouched**: `<pre>`, `<code>`, `kbd`, file names, API identifiers |
| 🔄 | **Original ↔ translation** instantly, per block, per page, plus full revert |
| 📖 | **Custom glossary**: `commit = коммит` and `Docker !` rules |
| ⚡ | **Translation cache** for repeated strings |
| 🦊 | **One codebase for Firefox and Chrome** |

---

## Sample output

```text
EN  Getting started
RU  Начало работы

EN  The rigidbody collides with the tilemap; check the shader and the asset path.
RU  твёрдое тело сталкивается с карта тайлов; проверить шейдер и ресурс путь.

EN  Edit package.json and main.gd, then run the game loop at 60 frames per second.
RU  Изменить package.json и main.gd, затем запустить игровой цикл в 60 кадров в секунду.
```

The invisible original stays under every phrase, so the `EN` button switches
back without re-translating.

---

## Install

<details open>
<summary><b>Firefox</b></summary>

> The project root is the Chrome build: it uses `background.service_worker`,
> which Firefox rejects with
> `background.service_worker is currently disabled. Add background.scripts.`

```bash
bash tools/pack.sh            # builds dist/firefox/ and dist/firefox.zip
```

1. `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on** → `dist/firefox/manifest.json` (or `dist/firefox.zip`)
3. `about:addons` → **Permissions** → allow access to `github.com`

Permanent install: sign the package on AMO, or set
`xpinstall.signatures.required = false` in Developer Edition/Nightly.

</details>

<details>
<summary><b>Chrome / Chromium / Edge</b></summary>

1. `chrome://extensions`
2. Enable **Developer mode**
3. **Load unpacked** → project root or `dist/chrome`

</details>

---

## Usage

| Action | Result |
|---|---|
| **`RU`** button in the block corner (on hover) | translates the block; the button becomes `EN` |
| **Select text** | a `RU` button appears → popover with translation, "Copy" and "Translate whole block" |
| **Right click** | translate selection / block, toggle original ↔ translation |
| `Alt+Shift+R` | translate all visible blocks |
| `Alt+Shift+T` | toggle original / translation |
| Extension icon | translate page or everything, toggle mode, revert, edit glossary |

---

## Glossary

Open the **Glossary** tab in the popup. One rule per line:

```text
# lines starting with a hash are comments
Docker !                 # never translate, keep as is
commit = коммит          # always use this exact translation
push = отправить         # prefer latin? write: push !
```

Matching is whole-word: `API` never fires inside `APIKey`, `node` — inside
`node_modules`. File names (`package.json`, `main.gd`, `.gitignore`) are detected
by extension and never split into words.

---

## Architecture

![Architecture](docs/architecture.svg)

| Layer | File | Responsibility |
|---|---|---|
| Page | `content.js` | find blocks, split Markdown into translation units, render `src`/`dst`, buttons, selection, revert |
| Background | `background.js` | settings in `chrome.storage`, cache, glossary application, engine catalog, context menu, shortcuts |
| Engine | `shared/engines.js` | the only engine — a local dictionary; Firefox detection; never-throw guarantee |
| Terms | `shared/glossary.js` | user glossary, placeholders, case preservation |
| UI | `popup.html`, `popup.js`, `styles.css` | settings, glossary, diagnostics, dark theme |

---

## Development

```bash
npm install        # for tests only (jsdom)
npm test           # full suite: 25 + 17 + 73 + 29 = 144 checks
npm run test:unit
npm run test:firefox
npm run test:structure
npm run test:e2e
npm run serve      # manual check: http://127.0.0.1:8777/test/manual-test.html
```

CI runs the same suite on every push and pull request
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

---

## Honest limitations

- Translation is **word by word**: Russian case and gender agreement is not
  applied (`новый ветка`). That is the price of having no model.
- Unknown words **stay English** — a missing word beats a wrong translation.
- PR/issue titles are not translated (they are edited inline); headings
  **inside** Markdown (h1–h6) are.
- In-page search (Ctrl+F) only finds the visible variant.

---

## Privacy

The extension collects and transmits **no data**: the dictionary ships inside the
extension, there are no network requests, accounts or analytics. See
[PRIVACY.md](PRIVACY.md) for details.

## License

[MIT](LICENSE) © 2026 Aether Studio
