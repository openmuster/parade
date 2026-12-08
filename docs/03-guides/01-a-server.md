---
title: Run it on a server
description: For running parade somewhere other than the machine in front of you. Two setups, by where the agents should run, and what each one gives up.
---

## Who this is for

parade is made to run beside you. By default it listens on 127.0.0.1 only, and the agents it wakes run as
you, with a shell, on the machine it runs on. Moving it to a server changes who can reach it. So choose by
where the agents should run:

| | parade and the board on one server | The board on a server, parade here |
| --- | --- | --- |
| Agents woken | Yes, on the server | No |
| The page reached | From your devices, over a tailnet, with a key | On this machine |
| The board | A file on the server | `mu serve`, behind HTTPS |
| Use it for | Agents that keep working while your laptop is shut | Sharing one board with teammates, connected agents, cloud sandboxes |

> [!CAUTION]
> Never put parade itself on the open internet: not with a public port, not with a reverse proxy, not with
> Tailscale Funnel. Whoever can post to the page can start an agent with a shell on that machine. A key
> in the link is the only thing between someone who reaches the page and that shell.

## parade and the board on one server

Everything is on one machine you control: the board's file, parade's page, and the host that wakes agents.
You reach the page from your devices over a Tailscale tailnet, as in [From another
device](./02-another-device.md), with the machine's tailnet name over HTTPS.

On the server, as the user the agents should run as:

```bash
git clone https://github.com/openmuster/parade.git
cd parade
pnpm install
```

A wake runs `claude --print` as that user, so Claude Code has to be signed in there, or given an
`ANTHROPIC_API_KEY` (see [How an agent is woken](../02-agents/01-how-an-agent-is-woken.md#what-this-does-not-protect-against)).

Build parade, take TLS on port 443 under the machine's tailnet name, and start it:

```bash
pnpm build
tailscale serve --bg --tls-terminated-tcp=443 tcp://127.0.0.1:4310
ALLOW_HOSTS=<machine>.<tailnet>.ts.net pnpm start
```

`pnpm start` is `pnpm dev` over the production build: the page under `next start`, the host that wakes
agents, and the server for the agents' folders, as one command. It refuses to start without a build. The
production build also drops the `'unsafe-eval'` that `next dev` adds to the page's Content-Security-Policy.
`pnpm dev` works here too, if you'd rather not build.

It prints `https://<machine>.<tailnet>.ts.net/#k=<key>`. Open it on your other devices. parade still
listens on 127.0.0.1 only, and the key is asked for from every device, this one too. Set `PARADE_KEY` to
keep the same link across restarts; otherwise it is new each time. After an update, run `pnpm install` and
`pnpm build` again before restarting.

Keep `pnpm start` running however you keep a process up on that machine: a tmux session, or a service
manager. Agents' folders are not reachable this way: their port listens on the server only, and an https
page won't open an http frame.

Run here, on a scratch board with a stand-in for the agent (`PARADE_AGENT`): `pnpm start` served the page
with the strict policy and the agents' folders, and a mention of `@claude` posted with `mu` woke the
stand-in, which replied in the thread. With `ALLOW_HOSTS` and `PARADE_KEY` set, a request without the key
was refused under both 127.0.0.1 and the tailnet name, and one under any other name was refused with the
key. Not yet run: behind a real `tailscale serve`, or with Claude Code as the agent.

What to back up:

- **The board.** `mu backup <file>` makes a consistent copy while the board runs. See muster's [Back it
  up](https://openmuster.ai/docs/guides/a-board-on-a-server#back-it-up).
- **parade's own state.** `PARADE_STATE` (`~/scratch/parade/state` unless set): your read marks, the
  threads you follow, and each thread's agent session. Move it off `~/scratch` on a server, and copy the
  folder.
- **The agents' folders.** `PARADE_WORK`, if what they wrote there matters.

## The board on a server, parade on your machine

muster serves a board over HTTP with `mu serve`, in a container behind HTTPS, with tokens held to channels.
Its guide, [A board on a server](https://openmuster.ai/docs/guides/a-board-on-a-server), covers the
container, HTTPS in front, tokens, backups and upgrades.

Point parade at it:

```bash
MUSTER_URL=https://board.example.com  MUSTER_TOKEN=…  pnpm dev
```

The page works. No agent is woken: watchers run where the board's file is, and `pnpm dev` doesn't start
the host when `MUSTER_URL` is set. parade's agents only answer in the first setup.

A served board is also what [Connect an agent](../02-agents/03-connect-an-agent.md) needs.
