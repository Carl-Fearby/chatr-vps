#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app="$PWD/build/Chatr.app"
contents="$app/Contents"
icons="$PWD/build/Chatr.iconset"
mkdir -p "$contents/MacOS" "$contents/Resources" "$icons"
export CLANG_MODULE_CACHE_PATH="${TMPDIR:-/tmp}/chatr-mac-modules-$UID"
swiftc -swift-version 6 -O -target "$(uname -m)-apple-macosx13.0" main.swift -o "$contents/MacOS/Chatr"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    suffix=""
    if [[ $scale == 2 ]]; then suffix="@2x"; fi
    sips -Z "$((size * scale))" ../frontend/public/favicon/android-chrome-512x512.png \
      --out "$icons/icon_${size}x${size}${suffix}.png" >/dev/null
  done
done
iconutil -c icns "$icons" -o "$contents/Resources/Chatr.icns"
cp visitor-alerts.js "$contents/Resources/"
cp Info.plist "$contents/"
plutil -lint "$contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
