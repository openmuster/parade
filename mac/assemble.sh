#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="$1/Contents"
web="$app/Resources/web"
mkdir -p "$app/MacOS"
cp -R app components hooks lib scripts public bin *.ts *.json *.md *.mjs "$web/"
cp mac/Info.plist "$app/"
install -m 755 mac/mu "$app/Resources/mu"
cp "$(command -v node)" "$app/Resources/node"
# Use the installed executables from this Mac, including mise's resolved versions.
for tool in node pnpm mu claude; do
  bin=$(command -v "$tool" || true)
  if [[ "$bin" == */shims/* ]]; then bin=$(mise which "$tool" || true); fi
  if [[ "$bin" == /* ]]; then dirname "$bin"; fi
done | awk '!seen[$0]++' > "$app/Resources/paths"
for entry in next mu; do
  # The pnpm wrappers embed the checkout's absolute NODE_PATH.
  sed -i '' '/^if \[ -z "\$NODE_PATH" \]; then/,/^fi$/d' "$web/node_modules/.bin/$entry"
done
swiftc -swift-version 6 -O mac/main.swift -o "$app/MacOS/Parade"
(cd "$web"; NEXT_TELEMETRY_DISABLED=1 node_modules/.bin/next build --webpack)
codesign --force --sign - "$1"
