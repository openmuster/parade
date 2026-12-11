#!/usr/bin/env bash
# A stand-in for an agent under `mu run`: note what it was given, reply on its task, and complete it.
# `mu run` starts it with a clean environment, so what it needs comes as arguments: the `mu` to use, and where to write its env.
set -euo pipefail
mu="$1"
env_out="$2"
: "${MUSTER_TASK:?mu run sets MUSTER_TASK}"
env > "$env_out"
"$mu" reply "$MUSTER_TASK" "on it"
"$mu" tasks complete "$MUSTER_TASK" "done"
