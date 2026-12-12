---
title: Approved work (jobs)
description: How to start work you approved, from the terminal or the page's endpoints, what runs and with which flags, who answers what, and what the sandbox doesn't stop.
---

## What a job is

A job is the record of work you approved: which tasks, in which repository at which commit, with what
access, budget and time. It is one small file, `PARADE_STATE/jobs/<id>.json`, private to you. Everything
that later starts a worker reads that record, never the thread, so a worker gets only what was on the card
you saw. The page calls it "work"; the code calls it a job.

The host runs it. Beside the watchers, `host.ts` starts a local `mu serve` for the workers on
`127.0.0.1:4313`, and the supervisor (`lib/supervisor.ts`), which starts one `mu run` per ready task of an
open job and starts it again when the task turns ready after a question is answered. Runs are started
detached: they outlive a host that stops, and the next host picks them up.

A job belongs to one board: task ids are a board's own, so `#5` on another board is another task. The job
records its board (the real path of its file, `<MUSTER_DIR>/<MUSTER_BOARD>.db`), and the host, lead, the
questions you see and the supervisor only ever read the jobs of the board they are on. A job file saved before jobs
named their board is no board's: it is never run, and each host start names it in its log ("IGNORED job file
…"). Start that work again with `pnpm job start`. Any board runs work:
the host passes muster's `--board` (`MUSTER_BOARD`, default `main`) to its serve and to every `mu` it runs
over the board's folder.

The host runs approved work only when the page asks for parade's key on this machine too. `pnpm dev` sees to
that: see [the key](#the-key-on-this-machine-too).

## Starting one

With parade running (`pnpm dev`):

```sh
pnpm job start my-card.json
```

It prints the Start sheet and asks `Start N tasks? [y/N]`. Full access asks once more, every time. It runs
only at a terminal: with no terminal to answer at, it refuses. Before the sheet, it refuses, saying why:

- while the host isn't running work: "Starting agents needs parade's host running (pnpm dev)";
- when the host runs work on another board than the one `pnpm job` opens (run it with the host's
  `MUSTER_DIR` and `MUSTER_BOARD`);
- a channel that is synced (a Linear team's channel in `PARADE_LINEAR_TEAMS`, or one under it), or that a
  connected agent can reach (a live token from `mu connect`, or any token held to a profile with no channel
  limit; `mu token revoke <id>` ends one). A job's thread must hold only your words and parade's;
- a repository with secrets in its tree at the base: see [secrets in the repository](#secrets-in-the-repository).
- a sandboxed job when the only `mu` on your PATH is one a worker could write (in `node_modules/.bin`, the repository or
  the clones' folder): muster won't start a confined agent then. Install it once with
  `npm install -g @openmuster/muster@<parade's version>` (with mise, `mise reshim` after). The host's log says the same when
  it starts.

```
Start "Say hello" · Task · 1 task
  Runs as you on this Mac, each task in its own clone of repo at main (3fc3addd2243169c25802a7e12f51c9f9052bcf6)
  Sandboxed: no home folder, no ~/.ssh, no gh; network: board + registry.npmjs.org
  The sandbox doesn't stop: text leaving through the board; the repo's own .env
  Questions: lead first, then you · Budget $2 · Stops after 10m

  Repo: /Users/you/code/repo
  1. Write hello.txt with the word hello in it. · as worker · check: none
```

A task with a check is a Goal, and the sheet adds "The check runs your repo's code, as the agent changed it,
on this Mac outside the sandbox." A task's text may have lines; each is printed indented under its number. Any
other control character, or a line break in the title, channel, repo, base or check, and the card is refused:
what the sheet shows is what you approve.

The sheet says nothing of where a task's words came from: the card is a file, and `pnpm job` can't tell
who wrote it. Read the tasks on the sheet as what will run.

On yes, it makes each task in the channel as you, labelled `parade.job=<id>`, with its check, and saves the
job. The base you named is stored as the commit it named then, so the job doesn't move if the branch does.
The tasks are made held, kind `starting`, until the job is saved, then let go: the host starts them at once.

The rest:

- `pnpm job status [<job>]`: every job, or one job's tasks: state, run number, pid, exit, and lead's answers
  used (of 3 per task and 20 per job).
- `pnpm job stop <job>` and `retry` write the job's file beside the host; a lockfile, `jobs/<id>.lock`, keeps
  each change whole.
- `pnpm job stop <job>`: closes the job, so nothing more starts, and ends its live runs (SIGTERM to each run's
  process group: `mu` gives the claim back). Clones and logs are kept.
- `pnpm job retry <job> <task>`: a task whose runs end three times in a row without blocking or completing it
  is marked `stalled` and not started again. This clears the mark, and nothing else; the host's sweep, every
  two minutes, starts it if it is ready.

## Starting one from the page

The page's Start runs the same start path as `pnpm job start` (`lib/job-start.ts`): the same card checks, the
same refusals in the same words, the same sheet, line for line, and the same job. Two routes:

- `POST /api/jobs/sheet {card}` answers `{lines, full, nonce, hash}`: the sheet's lines, whether it is full
  access, and a one-time nonce bound to `hash`, a hash of the card as shown (checked, defaults filled in) and
  of the commit its base named then. A card it refuses gets no nonce.
- `POST /api/jobs/start {nonce, card, fullAccepted}` answers `{id, tasks, channel}`. The card posted must hash to the
  one the nonce was issued for: a card changed since the sheet, or a base that moved, is refused (409). What is
  made is read from the card kept with the nonce, never from the request: a body with anything but those three
  fields is refused. Full access needs `fullAccepted: true`, every time. While the host isn't running work, it
  answers 503 with "Starting agents needs parade's host running (pnpm dev)".

Both always ask for parade's key, on this machine too, and take a write only from the page itself. A nonce is
kept in `PARADE_STATE/nonces/`, one file each (mode 0600), and lasts ten minutes. At most 32 are live at once:
past that a sheet is refused (429) until one is used or runs out. A body over 1 MB is refused (413) unread. It is taken once: moved out
of the way before it is read, so of two Starts with one nonce only one makes anything, and a try with the
wrong card spends it. The page has no card file to read a relative repo from, so its card names the repo by
its full path.

Work started from the page gets a channel of its own, under the one the sheet was opened in:
`<channel>/<slug>`, the slug made from the card's title (or its first task's first line), at most 40
characters, with `-2`, `-3` and on when the name is taken. Its tasks go there, and muster's budget for that
channel is set to the card's budget times its tasks, before any task is made. The CLI's `pnpm job start` still
makes its tasks in the card's own channel.

In a channel’s Threads view, choose **Work** beside the attachment button, click **New work**, or press
`N` outside a text field. The work controls replace the message box. Press Escape or choose **Back to chat**
to return to your message draft. Board and Files open the same controls in a dialog.

Choose **Task** to add a card to Ready, **Agent** for one isolated run, **Swarm** for a plan to review,
or **Goal** to work toward a check. You can also send `/task`, `/agent`, `/swarm` (or `/plan`), or `/goal`
with a description in channel chat. With no attachments, the command opens work with the type selected.
Remove the prefix to change the type. A board task works even when the agent host is offline.

For agent work, pick a project and base branch under the description. **Advanced** includes access,
hosts, per-task budget and time limit. Access starts sandboxed. **Review and start** opens the Start sheet,
where you can check the settings before starting. Full access requires a separate confirmation.
⌘Enter (Ctrl+Enter off a Mac) activates the primary button. Enter alone adds a line to the description.

## Starting from lead's proposal

**Create plan** or **Ask lead to plan** sends the description to lead (see [lead in a work
thread](./01-how-an-agent-is-woken.md#lead-in-a-work-thread-proposing-new-work)). `POST /api/jobs/propose
{channel, text, type, settings}` answers `{channel, thread}`. It asks first, with the description as a one-task card on
the composer's settings, everything Start would: the card's fields, the repo at its base, secrets there, a `mu` a
sandbox can use, the host running work on this board, and the channel. Only then does it make the work's channel,
`<channel>/<slug>`, with no budget, post the description there as you, naming lead, and record the thread in
`PARADE_STATE/work-threads/`. It always asks for the key, as Start does. A description has no control character
but a line break or a tab, and is at most 20,000 characters.

Lead's proposal is drawn as a card in that thread: one row per task with its check as written or "no check", who
answers questions, access, hosts, repo and base, budget and time limit, and lead's estimate, marked as one. More
than 4 tasks are grouped into stages by what they wait on; more than 8 suggest splitting the work. A proposal is
refused past 50 tasks, a title over 200 characters, a task's text over 20,000, a check over 2,000, 20 hosts, or
$10,000. Edit changes values on the card only. Start opens the Start sheet for the card as shown, which names the
work thread (`thread`): the sheet and Start refuse a thread parade didn't record on this board, a card for
another channel than its thread's, and a thread whose work has started. Start makes no new channel: it sets the
work channel's budget (the card's budget times its tasks) and makes the job there, which records its `thread`.
The thread is marked started (a file made only if new) before anything is made, so of two Starts only one makes
anything. If a Start fails before its job is saved, the mark is taken back and the budget cleared; if it fails
after (letting the tasks go), the job is closed, its tasks called off, and the thread stays started.

A proposal whose tasks wait on each other starts as a Plan: the card carries each task's `waitsOn`, and the sheet
shows the stages they run in (see [a Plan, stage by stage](#a-plan-stage-by-stage)). `pnpm job start` refuses a card
that names a work thread: start a proposal from the page.

## The card

The job as you approve it, less what parade fills in. `test/fixtures/cards/one-task.json`:

```json
{
  "title": "Say hello",
  "channel": "work",
  "repo": "repo",
  "base": "main",
  "access": "sandboxed",
  "hosts": [],
  "budget": 2,
  "timeout": "10m",
  "questions": "lead",
  "tasks": [{ "text": "Write hello.txt with the word hello in it.", "worker": "worker", "check": null }]
}
```

- `repo`: the repository, absolute or relative to the card's folder. `base`: a branch, tag or commit in it.
- `access`: `sandboxed`, or `full` (no sandbox).
- `hosts`: what a sandboxed run may reach besides the board. `registry.npmjs.org` and the hosts in
  `work.hosts` (`parade.config.ts`) always, each once; the sheet lists them all.
- `budget` in dollars and `timeout` (`45m`) per run. Left out, they are `work.budget` and `work.timeout`
  from `parade.config.ts` ($5 and 45m), shown on the sheet. `questions`: `lead` (lead first, then you) or
  `owner`.
- Each task: its `text`, the `worker` profile it runs as (one of `work.workers` in `parade.config.ts`, never
  an agent's profile such as `claude` or `parade-lead`), and a `check` command or `null`. Optionally `waitsOn`:
  the indexes, from 0, of earlier tasks it waits for. A card with any is a Plan.

Fields parade doesn't know are refused. Tasks with no `waitsOn` run side by side.

## A Plan, stage by stage

A card whose tasks wait on each other is a Plan. `waitsOn` names earlier tasks only, each once. Each task goes in a
stage by how deep it waits: stage 1 waits on nothing, and a task that waits goes one stage after the deepest task it
names. A stage starts once the whole stage before it is done, so a task may wait on more than it named; the sheet
shows the stages as they will run:

```
Start "Show who signed" · Plan · 4 tasks in 3 stages
  …
  Stages run in turn: once a stage is done, its branches are merged into parade/<work>/stage-<n>, and the next starts from that. A conflict stops the work and asks you.
  A stage before the last can't change guarded files (CLAUDE.md, AGENTS.md, .claude/, …): put such changes in the last stage.

  Repo: /src/app
  Stage 1 · 1 task, from main
  1. Read the keys · as worker · check: none
  Stage 2 · 2 tasks side by side, from stage 1 merged
  …
```

Start makes the tasks in one write with muster's `taskPlanStages`, each for its worker: each task of a stage needs
every task of the stage before. The job records each task's `stage`. In a Plan a task's first line becomes its title on the board, so
its text is one line, or that line, a blank line and the rest; anything else is refused, as the board would store
other text than the sheet showed. A stage that another follows holds at most 20 tasks, as muster's does.

When stage n is done, muster makes stage n+1 ready. Before the host launches any task of stage n+1, it merges stage
n's branches (`muster/<board>/<task>`, as completing each task brought it in) into `parade/<job>/stage-<n>`:

- The merge runs in a scratch clone under `PARADE_WORKTREES` that borrows your repository's objects, never in your
  working tree, with git as the guard runs it: none of your global or system config, no hooks, no signing.
- The only change to your repository is the one new branch `parade/<job>/stage-<n>`: the merge is fetched in from
  the clone to a ref of parade's own (`refs/parade/merging/…`, removed after), with hooks off and no transport but a
  local folder, and the branch is made from it only if no branch of that name exists. No branch of yours is merged
  into or moved.
- The job records the branch and its commit (`stages`), and stage n+1's tasks run with `--base` at that
  commit, never the branch by name. Before each launch the host checks the branch is still at it; a branch
  moved or deleted since holds the task for you, as below.

The merge stops, and every ready task of stage n+1 is held for you as `needs_input`, when:

- stage n's branches conflict: the reason lists the files;
- the merged branch changes guarded files (the list in [the check, and its guard](#the-check-and-its-guard)),
  which would otherwise reach the next stage's workers. A stage before the last can't change them: put such changes
  in the last stage. The reason lists the files and the tasks whose branches change them: cancel the work, or take
  those changes out of those tasks' branches and answer;
- a task's branch isn't in your repository, or a task of stage n isn't completed;
- `parade/<job>/stage-<n>` is already in your repository and doesn't hold every branch of the stage.

The held tasks are escalated first, so lead never takes the question, whatever the card's `questions`. No agent
resolves a conflict. To go on, merge the stage's branches into `parade/<job>/stage-<n>` yourself (or fix the task's
branch), then answer one of the held tasks: the host merges again, takes a stage branch that holds every branch of
the stage as it is, and lets the rest of the stage go. Or cancel the rest of the work.

When a task of a stage fails or is canceled, the later stages would wait on it for ever: the host cancels every task
of the later stages and says so once in the work thread ("Stages 2–3 won't run: #12 failed. Its later tasks were
canceled."). The job then closes when the rest settles. The last stage is not merged:
its branches are yours to review and merge, as a Task's are.

## What runs

For each ready task, the host runs (`lib/run-args.ts`):

```
mu run <id> --as <worker> --agent claude --task-worktree --cwd <repo> --base <commit>
  --worktree-root <PARADE_WORKTREES> --budget <usd> --timeout <t> --idle-timeout 15m
  --sandbox --allow-host registry.npmjs.org [--allow-host <work.hosts and the card's hosts> …]
  --env npm_config_store_dir=.pnpm-store [--trust-check]
```

- `--base` is the commit the card's base named at Start, or for a Plan's stage n > 1 the commit the stage
  before was merged at, as the job records it for `parade/<job>/stage-<n-1>`.
- Full access swaps `--sandbox …` for `--bypass-permissions`, only when the stored job says `full`.
- Never `--ready`, `--loop`, `--trust-external`, `--full` or `--fresh`.
- The board reaches the run through the env of `mu run` itself (`MUSTER_URL`, the serve's URL, and
  `MUSTER_TOKEN`, your serve token), never `--env`; `mu run` makes the run a token of its own, and the agent
  never holds yours. Of the host's environment a run gets only these, when the host has them: `PATH`,
  `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG`, `LC_ALL`, `TERM`, `ANTHROPIC_API_KEY`,
  `ANTHROPIC_BASE_URL` and `MUSTER_CONFIG` (`RUN_ENV` in `lib/supervisor.ts`). Nothing else of the host's
  reaches a worker.
- Each task works in its own clone under `PARADE_WORKTREES` (default `~/scratch/parade/worktrees`), on the
  branch `muster/<board>/<task>`. Completing the task brings that branch into your repository. Parade never
  merges it.
- At most `work.maxRuns` runs at once (3). Each run's output goes to `PARADE_STATE/jobs/logs/`. When a job
  closes, its logs older than 7 days are deleted; `pnpm job stop` deletes nothing.

## The check, and its guard

A task's check is set as its `--verify`, with 3 attempts. The host runs it in the task's clone, outside the
sandbox, as:

```
<node> <parade>/lib/check-guard.ts <repo> <base commit> && <pnpm> install --frozen-lockfile && /bin/sh -c '<your check>'
```

`node`, `pnpm` and the guard are absolute paths (pnpm is the real program, not mise's shim), so nothing in
the clone picks them. Your check is quoted as one word for `/bin/sh -c`, so a `;`, `||`, `&` or newline in it
never runs anything after a guard or install that failed. A job started before this change keeps the command
it stored, check unquoted. The job keeps that whole command as the task's `verify`. `--trust-check` is passed only
while the task's check on the board is exactly that command, and never for a task whose thread has words
from outside. A check changed on the board since Start (or a job saved without the command) runs without
trust: the host says so in its log, and the check waits for your click as `check_needs_trust`. The host reads the
check again just after a trusted run starts, on any change to its task while it runs, and when it adopts a run
an earlier host started: a check that no longer matches ends the run, which starts again without trust.

The guard fails the check before anything installs when the worker changed, at any depth and in any case:
`CLAUDE.md`, `AGENTS.md`, `.claude/`, `.github/workflows/`, `.husky/`, `.git/hooks/`, `package.json`,
`pnpm-lock.yaml`, `.npmrc`, `.pnpmfile.cjs`, `pnpm-workspace.yaml`, and the tooling files `.tool-versions`,
`.node-version`, `.nvmrc`, `mise.toml`, `.mise.toml` and `.mise/`. A directory symlink in the clone fails it
too. Once a task completes, its branch is diffed against the base in your repository, and a guarded file it
changes is noted in the task's thread, for you to review before you merge.

## Who answers what

A worker's question (`needs_input`) or approval hold goes to lead first when the card says
`questions: lead`, and to you otherwise. Lead is parade's own agent, profile `parade-lead`: a session you run
by hand as plain `lead` is not it, and is woken and trusted as before parade had a coordinator (see [how an agent is woken](./01-how-an-agent-is-woken.md)). Lead
only decides; the host applies its answer as you, `lead answered: …`. It goes to you instead when the thread
has words from outside, lead has answered that task 3 times or the job 20 times, or lead hasn't answered in
10 minutes. A question, or an answer of lead's, that names scope, dependencies, the repo, the network, secrets,
credentials, tokens, permissions, budget or access is yours too. Lead's reply must be one `parade-lead` block and
nothing else, naming the task it decides; any other reply, or one naming another task, comes to you. Each of
lead's wakes runs in an empty folder of its own, and its `lead-reply` posts only in the thread that wake was for.
In a thread with words from outside, lead's escalation reaches you as a fixed line, without its question or
options. Lead's words in a task's thread count as yours only when they are such a block for that task.

When a run ends, `mu run` itself posts, as the worker, where the task's clone is ("The worktree of muster/… is
kept on the runner's machine…", or the branch's diff stat). That post carries no run stamp, as muster makes it
with your serve token, not the run's. It counts as neither yours nor outside only when it is written under your
principal and the task's own worker profile, unstamped, never edited, and in the shape of one of muster's notes
for that task's own branch (`lib/trust.ts`). Anything else unstamped under a worker profile is outside. Its
check's report ("check passed (attempt 1 of 3): exited 0" and the end of the check's output) is the task's own on
the same terms: the check ran in the task's own clone. So are muster's note that it refused to start a run, word
for word, and its note that a run changed refs in your repository ("This task's run changed refs in the
repository: refs/heads/main. muster changed nothing back: look at them."), with up to 10 ref names and nothing
else. muster posts that one whenever any worktree of the same repository moves a branch during a run. A judge's
report, or a check that couldn't run, is outside.

What guards this is who can write such a post, not its words: the shape only narrows it, and prose still fits
in a diff-stat line's file name or in a check's output. Besides the host's `mu run`, an unstamped post under
your principal and a worker profile can come from an agent woken on the file board (`claude`, `parade-lead`), which
writes as you and can name any profile, or from a full-access worker that read your token. muster's own docs
say that keeping the agent from your token in `mu run`'s environment "on macOS hasn't been verified"
(`docs/03-guides/05-running-agents.md` in muster). If a muster upgrade changes the
words, its note counts as outside: questions come to you, and its check isn't trusted, until parade's template
follows.

- Naming another agent, `claude` say, in a job task's thread makes that thread outside for good: its questions
  go to you, and its check is no longer trusted (it waits for your click as `check_needs_trust`). In a
  sandboxed job, a run going with `--trust-check` is ended and started again without it.
- Full access never runs beside words from outside. A full-access task whose thread has any is not started,
  nor started again: the host marks it for good, holds it for you (an approval hold of yours, with the
  reason) and says so in its thread. Every full-access run is watched, check or no check: when words from
  outside land mid-run, the run is ended and the task is held for you in place of a relaunch. Approving the
  hold only brings it back to the same refusal; cancel the task, or start the work again sandboxed.
- An approval sent up to you is answered from the page as an approval: the page's answer releases the
  `awaiting_approval` hold of a task in a job of this board.
- The 10-minute timer lives in the host. A host restart loses it: the question still shows to you once the 10
  minutes are up, only the notice in the thread is missing.
- A worker can't approve its own merge. If the board ever shows it did, the host holds the task again for you.

## The key on this machine too

A sandboxed worker can reach every port on `127.0.0.1`, parade's page among them, and it can send any Host
and Origin it likes. So while the host runs approved work, the page asks for parade's key from this machine
too (`PARADE_KEY_LOCAL=1`). `pnpm dev` keeps the key in `PARADE_STATE/key` (mode 0600), the same from one
start to the next, and prints the link with it, `http://127.0.0.1:4310/#k=…`: open it once and the cookie
keeps it.

The agents' folders on port 4311 need no cookie, as a preview is a frame of another site, which a cookie never
reaches. Instead they are served only under a capability, `http://localhost:4311/<cap>/<profile>/`, where `cap`
is an HMAC of parade's key. The page adds it to a preview's address itself; labels, agents and workers never see
it, so a worker can't read the agents' folders. Anything else on that port answers 404, the label's bare address
included.

Started on its own, `pnpm host` runs approved work only with `PARADE_KEY_LOCAL=1`, and then prints the link
with the key it keeps. Start the page with that `PARADE_KEY` and `PARADE_KEY_LOCAL=1` too: `pnpm dev:web` on its
own doesn't ask for the key on this machine. It does once a host runs work, however it was started and on whatever
port: while `PARADE_STATE/host.json` exists and names a live pid, the page asks every request for the key, from
this machine too. A page started without `PARADE_KEY` then refuses everything, and says so, until it is restarted
with the host's key, or through `pnpm dev`. The page and the host must share the state folder (`PARADE_STATE`).

## The workers' serve

The host starts `mu serve` on port 4313. If the port is taken, by a serve that a killed host left behind say,
the host says so and runs no approved work, and `pnpm job start` refuses; stop that serve and restart the
host. If the serve dies while the host runs, the host says so, starts no more runs, and needs a restart.

Each serve prints a token of yours, which its runs are started with. A run outlives the host that started it,
and its `mu run` needs that token to finish, so stopping the host revokes nothing. Stopping the host does stop
the workers' serve, though: a run that outlives it can't reach the board until the next host start serves it
again on port 4313. The host keeps the tokens'
ids (never the tokens) in `PARADE_STATE/serve-tokens.json`, per board, and each run's record names the token it
started with. Only a host on the same board revokes them. Ids kept in the file's first form, one list for every
board, are kept under `legacy` until a board's start revokes them. When the last live run holding an earlier host's token ends, the host revokes it (`mu token revoke`), as a
later serve over the board would take it. Each start also revokes the earlier tokens no live run holds; a live
run whose record names no token keeps them all until a later start. A host whose supervisor fails to start
revokes its own token at once. A token nobody revokes lapses after 30 days; `mu token list` and
`mu token revoke <id>` do it by hand.

## Secrets in the repository

`pnpm job start` refuses a repository whose tree at the base holds a file that holds secrets, and names
them. It looks at the committed tree only (`git ls-tree` at the base commit, with none of your git config),
at any depth, ignoring case:

- `.env`, `.env.local`, `.env.production` and every other `.env*`, except the templates `.env.example`,
  `.env.sample`, `.env.template` and `.env.dist`;
- `*.pem`, `id_rsa*` and `*.key`;
- `.npmrc` with `_authToken` in it.

A worker's clone has every committed file, and the sandbox doesn't stop text leaving through the board. Take
the file out of the repository (an `.env.example`, `.env.sample`, `.env.template` or `.env.dist` is fine), or
start from a base without it. A file you never committed, such as an untracked `.env` in your folder, isn't in
a task's clone. A harmless file the scan names (a `*.key` that is no key) is refused too: rename it, or move it
out.

## What the sandbox doesn't stop

- Text leaving through the board: whatever the worker reads, it can write into a thread.
- Anything in the clone that the scan above doesn't name.
- The approved check: it runs your repo's code, the worker's tests included, as the worker changed it, on
  this Mac outside the sandbox. The guard stops changes to the files above, not the code a test runs.
- Full access stops nothing: the worker runs as you. The host only ends it when words from outside land in its
  thread.

## For tests: a fixture in place of Claude

`PARADE_WORKER_COMMAND`, a JSON array of words, runs in place of `--agent claude`, so a scratch run can use a
fixture agent. It is honoured only with `PARADE_JOB_TEST=1` set as well, and ignored, with a warning,
otherwise. The same goes for `pnpm job start --yes`. `mu run --sandbox` takes only an agent muster can
sandbox, so a fixture needs a card with `"access": "full"`.

Lead's wake starts the `parade-lead` agent, Claude, on a question in a `questions: lead` job. For a scratch run, put
a stub in its place with `PARADE_AGENT`, and keep the agents' folders in a temp folder too:

```sh
printf '#!/bin/sh\nexit 0\n' > /tmp/no-claude && chmod +x /tmp/no-claude
export MUSTER_DIR=$(mktemp -d) MUSTER_CONFIG=$(mktemp -d) PARADE_STATE=$(mktemp -d) PARADE_WORKTREES=$(mktemp -d) PARADE_WORK=$(mktemp -d)
export PARADE_KEY_LOCAL=1 PARADE_JOB_TEST=1 PARADE_AGENT=/tmp/no-claude
export PARADE_WORKER_COMMAND='["bash","'$PWD'/test/fixtures/agents/ask-then-complete.sh","'$PWD'/node_modules/.bin/mu"]'
pnpm host
```

## Not yet

On the page, New work starts a one-task Task or Goal through the Start sheet (see [starting one from the
page](#starting-one-from-the-page)), or asks lead for a proposal (see [starting from lead's
proposal](#starting-from-leads-proposal)), which may be a Plan run in stages. The work view with live state is not
done yet. Budget and deadline pauses, and cleaning up clones (`mu worktrees prune`) are not done either.
