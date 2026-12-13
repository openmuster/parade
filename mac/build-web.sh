#!/bin/bash
# Shared runtime for a standalone service or the optional menu bar launcher.
set -euo pipefail
cd "$(dirname "$0")/.."
resources="${1:?Pass an absolute runtime directory}"
[[ "$resources" = /* ]] || exit 1
web="$resources/web"
if [[ ! -d "$web/node_modules" ]]; then
  mkdir -p "$web"
  cp -cR node_modules "$web/"
fi
# Until the worker ships on npm, bundle the matching local build in the runtime only.
muster="$web/node_modules/@openmuster/muster/dist"
if [[ -n "${MUSTER_DIST:-}" ]]; then
  for entry in worker.mjs index.js cli.js; do
    [[ -f "$MUSTER_DIST/$entry" ]] || { echo "Missing $MUSTER_DIST/$entry. Build Muster first." >&2; exit 1; }
  done
  cp -R "$MUSTER_DIST/" "$muster/"
elif [[ ! -f "$muster/worker.mjs" ]]; then
  echo "Paired workers unavailable. Set MUSTER_DIST to the matching built Muster dist directory." >&2
fi
cp -R app components hooks lib scripts public bin *.ts *.json *.md *.mjs "$web/"
install -m 755 mac/mu "$resources/mu"
cp "$(command -v node)" "$resources/node"
# Use the installed executables from this Mac, including mise's resolved versions.
for tool in node pnpm mu claude; do
  bin=$(command -v "$tool" || true)
  if [[ "$bin" == */shims/* ]]; then bin=$(mise which "$tool" || true); fi
  if [[ "$bin" == /* ]]; then dirname "$bin"; fi
done | awk '!seen[$0]++' > "$resources/paths"
for entry in next mu; do
  # The pnpm wrappers embed the checkout's absolute NODE_PATH.
  sed -i '' '/^if \[ -z "\$NODE_PATH" \]; then/,/^fi$/d' "$web/node_modules/.bin/$entry"
done
(cd "$web"; NEXT_TELEMETRY_DISABLED=1 node_modules/.bin/next build --webpack)
