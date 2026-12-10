---
title: Settings
description: Every environment variable parade reads, with its default.
---

## Appearance

Open the gear in the board sidebar to choose a theme. Parade keeps the selection in this browser. Muster Black is the default. The picker also includes the 41 built-in Rex themes.

## Variables

| Variable | Default | What it does |
| --- | --- | --- |
| `MUSTER_DIR`, `MUSTER_BOARD` | `~/.muster`, `main` | Which board |
| `MUSTER_URL`, `MUSTER_TOKEN` | | A board behind `mu serve`. The page works; no agent is woken (watchers run where the board's file is) |
| `PARADE_PORT` | `4310` | The page. Agents' folders are served on the next port (`PARADE_WORK_PORT`) |
| `PARADE_WORK` | `~/scratch/parade/work` | Where agents start, one folder each |
| `PARADE_STATE` | `~/scratch/parade/state` | What parade keeps that isn't the board's: agents' activity while they work, each thread's session, your read marks and the threads you chose to follow (`reads/`, one file per board) |
| `PARADE_WAKE` | on | `0` starts no agent |
| `PARADE_LAN`, `PARADE_KEY`, `ALLOW_HOSTS` | off | See [From another device](../03-guides/02-another-device.md) |
| `PARADE_DEMO` | `~/scratch/parade-demo` | Where `pnpm seed` makes its board. It is deleted and made again each time |

Linear's variables are in [Linear](../03-guides/03-linear.md).
