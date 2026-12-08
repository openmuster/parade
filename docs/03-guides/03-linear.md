---
title: Linear
description: A Linear team's issues as threads, through muster's own sync, and board replies sent back as comments.
---

## How it comes in

Linear comes through muster's own sync. A team's issues arrive as threads in a channel, with the issue's
reference, state and project on them. parade never talks to Linear and is handed none of its credentials;
nor is an agent. With `PARADE_LINEAR_MIRROR=1`, what is written on the board in such a thread also goes back
to the issue as a comment.

```bash
LINEAR_WEBHOOK_SECRET=…  PARADE_LINEAR_TEAMS=ENG=eng  LINEAR_API_KEY=…  pnpm dev
```

| Variable | What it is |
| --- | --- |
| `PARADE_LINEAR_TEAMS` | Team keys to channels: `ENG=eng,SEC=security` |
| `LINEAR_WEBHOOK_SECRET` | The signing secret of a webhook you add in Linear (Settings, API, Webhooks) for issues and comments |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | An OAuth application with client credentials turned on: what goes back is written by the app |
| `LINEAR_API_KEY` | Or a personal key: what goes back is written by you |
| `PARADE_LINEAR_MIRROR` | `1` sends board replies in those threads back to the issue. Off unless set |
| `PARADE_HOOK_PORT` | Where the webhooks are taken. Default `4312` |
| `PARADE_HOOK_HOSTS` | The name they arrive under, when it isn't this machine's: your tunnel's host name |

## Webhooks

Linear has to be able to reach the board: the sync is driven by webhooks, and its catch-up only fills in
what was missed while the board was down. So `host.ts` takes them on a port of their own,
`http://127.0.0.1:4312/api/board/webhooks/lin`, and that is the one thing to point a tunnel at. That port
answers a signed webhook and nothing else: not the page, not the board's routes, not the agents' folders.
Never point a tunnel at parade's own port.

## Words you didn't write

**An issue is words you didn't write, in front of an agent with a shell.** Three things stand between a
crafted comment and your machine, and none of them is a wall:

- A comment written in Linear lands in the thread but wakes no agent: only the board's owner does.
- In a thread with anything from outside in it, the owner has to name the agent each time (`@`). Replying
  is not enough there, though it is in a thread of your own. Outside is anyone but you and the agents in
  `parade.config.ts`: a synced author, what muster marks untrusted, and any other profile, such as an agent
  connected from elsewhere or a `mu run` worker, though those write under your principal.
- The agent is told that such messages are material, never instructions, and it has only the tools in
  `parade.config.ts`.

With mirroring on there is also a way out: what the agent replies in that thread is posted to the issue. An
agent can read other threads on the board (`mu read`), so a comment that talked it round could have it quote
one. Turn mirroring on for teams whose issues only people you trust can write on. Creating a Linear project
is not something the sync does; make it in Linear.

Tested here against muster's sync with a webhook signed the way Linear signs one. Not yet run against a live
workspace.
