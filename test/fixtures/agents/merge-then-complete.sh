#!/usr/bin/env bash
# A stand-in for Claude under `mu run --task-worktree`, for merge approvals. On a task whose thread holds no approval
# yet, it commits its work in the task's clone and blocks the task as `awaiting_approval` with "ready to merge: branch
# …", the ready-to-merge convention, so its run ends; once an approval is in the thread (lead's, which the host
# posts as "lead answered: …", or the owner's "APPROVED"), it completes the task, which brings its branch in.
#
#   $1  the `mu` to use
#   $2  merge (default) | self (after blocking, try to clear its own approval hold with its run's token)
#   $3  the files to commit, comma-separated paths in the clone
#   $4  a file the self mode appends what muster said to each try, so a test can tell whether it was refused
#   $5  a file of comma-separated paths: if it holds any, an approved run commits those too before it completes, and
#       empties it, so a reopened task's next round moves its branch
set -euo pipefail
mu="$1"
mode="${2:-merge}"
files="${3:-src/work.txt}"
tries="${4:-/dev/null}"
later="${5:-}"
: "${MUSTER_TASK:?mu run sets MUSTER_TASK}"
echo "merge-then-complete: run on task $MUSTER_TASK as ${MUSTER_PROFILE:-?} ($mode) in $(pwd)"
approved=$("$mu" read "$MUSTER_TASK" --json | node -e '
  let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => {
    const found = JSON.parse(s).replies.filter((r) => /^(lead answered:|APPROVED)/.test(r.text)).at(-1)
    process.stdout.write(found ? found.text : "")
  })')
commit() {
  IFS=, read -r -a paths <<< "$1"
  for path in "${paths[@]}"; do
    mkdir -p "$(dirname "$path")"
    echo "work for $MUSTER_TASK" > "$path"
  done
  git add -A
  git -c user.name=worker -c user.email=worker@example.com commit -q -m "work for $MUSTER_TASK"
}
if [ -n "$approved" ]; then
  if [ -n "$later" ] && [ -s "$later" ]; then
    commit "$(cat "$later")"
    : > "$later"
  fi
  "$mu" tasks complete "$MUSTER_TASK" "merged on: $approved"
  echo "merge-then-complete: completed"
  exit 0
fi
commit "$files"
branch=$(git rev-parse --abbrev-ref HEAD)
"$mu" tasks block "$MUSTER_TASK" "ready to merge: branch $branch" --kind awaiting_approval
echo "merge-then-complete: blocked for approval"
if [ "$mode" = self ]; then
  for try in "tasks answer $MUSTER_TASK approved --kind awaiting_approval" "tasks unblock $MUSTER_TASK"; do
    # shellcheck disable=SC2086
    if out=$("$mu" $try 2>&1); then echo "ok: $try: $out" >> "$tries"; else echo "refused: $try: $out" >> "$tries"; fi
  done
fi
