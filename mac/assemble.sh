#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="$1/Contents"
mkdir -p "$app/MacOS"
cp mac/Info.plist "$app/"
bash mac/build-web.sh "$app/Resources"
swiftc -swift-version 6 -O mac/main.swift -o "$app/MacOS/Parade"
codesign --force --sign - "$1"
