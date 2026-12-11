#!/usr/bin/env bash
# A stand-in for Claude under `mu run`, after the relaunch spike's fake agent. On a task whose thread holds no
# answer yet, it asks a question and blocks the task, so its run ends; once a reply starting `ANSWER:` is in the
# thread (or `lead answered: ANSWER:`, as the host applies lead's answer), it completes the task quoting it. `mu run` starts it with a clean environment, so what it needs comes as
# arguments; the board comes from MUSTER_URL and the run's token, which `mu run` gives every agent.
#
#   $1  the `mu` to use
#   $2  seconds to wait: after it blocks (ask), or before it does anything (hold)
#   $3  ask (default) | hold (wait first, holding the claim) | leave (give the claim back and exit 0: the task is ready again)
#   $4  the sha256 of the board owner's token, and $5 a file: if the agent was given the owner's token in place of a
#       token made for its run, it writes that file and fails
#   $6  a file it appends a line to as it starts, so a test can tell the agent is running
set -euo pipefail
mu="$1"
linger="${2:-0}"
mode="${3:-ask}"
owner_hash="${4:-}"
marker="${5:-}"
started="${6:-}"
: "${MUSTER_TASK:?mu run sets MUSTER_TASK}"
echo "ask-then-complete: run on task $MUSTER_TASK as ${MUSTER_PROFILE:-?} ($mode)"
if [ -n "$started" ]; then echo "$MUSTER_TASK" >> "$started"; fi
if [ -n "$owner_hash" ] && [ -n "${MUSTER_TOKEN:-}" ]; then
  seen=$(printf %s "$MUSTER_TOKEN" | node -e '
    let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => process.stdout.write(require("node:crypto").createHash("sha256").update(s).digest("hex")))')
  if [ "$seen" = "$owner_hash" ]; then
    echo "the agent holds the owner's token" > "$marker"
    exit 2
  fi
fi
if [ "$mode" = leave ]; then
  "$mu" tasks release "$MUSTER_TASK"
  echo "ask-then-complete: gave the task back"
  exit 0
fi
if [ "$mode" = hold ]; then sleep "$linger"; fi
answer=$("$mu" read "$MUSTER_TASK" --json | node -e '
  let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => {
    const found = JSON.parse(s).replies.filter((r) => r.text.replace(/^lead answered: /, "").startsWith("ANSWER:")).at(-1)
    process.stdout.write(found ? found.text : "")
  })')
if [ -z "$answer" ]; then
  "$mu" reply "$MUSTER_TASK" "Question: option A or B? I'd pick A."
  "$mu" tasks block "$MUSTER_TASK" "option A or B?" --kind needs_input
  echo "ask-then-complete: blocked with a question"
  if [ "$mode" = ask ]; then sleep "$linger"; fi
else
  "$mu" tasks complete "$MUSTER_TASK" "done with: $answer"
  echo "ask-then-complete: completed"
fi
