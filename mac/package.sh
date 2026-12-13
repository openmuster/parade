#!/bin/bash
# Build outside the checkout. The release includes the web server and host source.
set -euo pipefail
cd "$(dirname "$0")/.."
dest="${1:?Pass a new destination ending in .app}"
[[ "$dest" == /*.app && ! -e "$dest" ]] || { echo "Choose a new absolute .app path"; exit 1; }
web="$dest/Contents/Resources/web"
mkdir -p "$web" "$dest/Contents/MacOS"
cp -cR node_modules "$web/"
bash mac/assemble.sh "$dest"
