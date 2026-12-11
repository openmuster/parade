#!/usr/bin/env bash
# A stand-in for a `mu` wrapper that doesn't exec: it starts the stubborn stand-in as its child and waits for it.
node "$(dirname "$0")/stubborn-mu.mjs" "$@"
