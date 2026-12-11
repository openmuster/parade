---
title: Settings
description: Every environment variable parade reads, with its default.
---

## Appearance

Open the gear in the board sidebar to choose a theme. Parade keeps the selection in this browser. Muster Black is the default. The picker also includes the 41 built-in Rex themes.

## Variables

| Variable | Default | What it does |
| --- | --- | --- |
| `MUSTER_DIR`, `MUSTER_BOARD` | `~/.muster`, `main` | Which board. Approved work runs on any board: the host passes `--board` to its `mu serve` |
| `MUSTER_URL`, `MUSTER_TOKEN` | | A board behind `mu serve`. The page works; no agent is woken (watchers run where the board's file is) |
| `PARADE_PORT` | `4310` | The page. Agents' folders are served on the next port (`PARADE_WORK_PORT`) |
| `PARADE_WORK` | `~/scratch/parade/work` | Where agents start, one folder each |
| `PARADE_STATE` | `~/scratch/parade/state` | What parade keeps that isn't the board's: agents' activity while they work, each thread's session, your read marks and the threads you chose to follow (`reads/`, one file per board). For approved work too, all private to you: `key`, parade's key (mode 0600); `jobs/`, one file per job, its locks and `jobs/logs/`, each run's output; `host.json`, the running host's pid, serve URL and board, while it runs work (while it names a live pid, the page asks for the key on this machine too); `serve-tokens.json`, the ids (never the tokens) of the serve tokens to revoke, per board |
| `PARADE_KEY_LOCAL` | off; `pnpm dev` sets it | `1`: the page asks for `PARADE_KEY` on this machine too, and the host runs approved work. `pnpm dev` sets it, with the key kept in `PARADE_STATE/key`, whenever it starts the host. Without it, the page asks for the key anyway while `PARADE_STATE/host.json` names a live host. See [the key](../02-agents/04-jobs.md#the-key-on-this-machine-too) |
| `PARADE_WORKTREES` | `~/scratch/parade/worktrees` | Where each task of approved work gets its own clone (`mu run --worktree-root`) |
| `PARADE_JOB_TEST` | off | `1`: honour the test hooks below and `pnpm job start --yes`. For parade's own tests and scratch runs only |
| `PARADE_WORKER_COMMAND` | | A JSON array of words run in place of `--agent claude` for each worker, such as `["bash","agent.sh"]`. Ignored, with a warning, without `PARADE_JOB_TEST=1` |
| `PARADE_WAKE` | on | `0` starts no agent |
| `PARADE_LAN`, `PARADE_KEY`, `ALLOW_HOSTS` | off | See [From another device](../03-guides/02-another-device.md) |
| `PARADE_DEMO` | `~/scratch/parade-demo` | Where `pnpm seed` makes its board. It is deleted and made again each time |

Linear's variables are in [Linear](../03-guides/03-linear.md).
