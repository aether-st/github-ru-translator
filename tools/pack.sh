#!/usr/bin/env bash
# tools/pack.sh — собирает готовые к установке архивы.
#
#   dist/chrome/  + dist/chrome.zip   (manifest.json)
#   dist/firefox/ + dist/firefox.zip  (manifest.firefox.json → manifest.json)
#
# Запуск: bash tools/pack.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ROOT/dist"
FILES=(background.js content.js popup.html popup.js styles.css manifest.json shared icons)

rm -rf "$DIST"
mkdir -p "$DIST/chrome" "$DIST/firefox"

copy_common() {
  local target="$1"
  for item in "${FILES[@]}"; do
    [ -e "$ROOT/$item" ] || { echo "нет файла: $item" >&2; exit 1; }
    cp -r "$ROOT/$item" "$target/"
  done
}

copy_common "$DIST/chrome"
copy_common "$DIST/firefox"

# Firefox: свой манифест вместо chrome-версии.
cp "$ROOT/manifest.firefox.json" "$DIST/firefox/manifest.json"

# Пояснительные файлы внутри сборок — чтобы нельзя было перепутать.
cat > "$DIST/chrome/КАК-УСТАНОВИТЬ.txt" <<'TXT'
GitHub RU Translator — сборка для Chrome / Chromium / Edge
==========================================================
1. Откройте chrome://extensions (в Edge: edge://extensions)
2. Включите «Режим разработчика»
3. «Загрузить распакованное расширение» → выберите ЭТУ папку
   (в ней manifest.json с background.service_worker — так требует Chrome MV3)

В Firefox эта папка НЕ загрузится: там нужен dist/firefox.
TXT

cat > "$DIST/firefox/КАК-УСТАНОВИТЬ.txt" <<'TXT'
GitHub RU Translator — сборка для Firefox
=========================================
1. about:debugging#/runtime/this-firefox
2. «Загрузить временное дополнение» → выберите manifest.json В ЭТОЙ папке
   (в ней background.scripts: Firefox не поддерживает background.service_worker
    и без этого падает с ошибкой «background.service_worker is currently disabled»)
3. about:addons → GitHub RU Translator → «Разрешения» → включите доступ
   к github.com и к 127.0.0.1 / localhost (в Firefox MV3 доступ к сайтам
   выдаётся пользователем; без него контент-скрипт не запустится)

Постоянная установка: подпись в AMO либо xpinstall.signatures.required=false
в Developer Edition/Nightly + установка dist/firefox.zip
TXT

( cd "$DIST/chrome"  && zip -qr "$DIST/chrome.zip"  . )
( cd "$DIST/firefox" && zip -qr "$DIST/firefox.zip" . )

echo "готово:"
echo "  $DIST/chrome.zip   (Chrome/Edge: chrome://extensions → Load unpacked / упаковать)"
echo "  $DIST/firefox.zip  (Firefox: about:debugging → Load Temporary Add-on, или AMO)"
