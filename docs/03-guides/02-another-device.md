---
title: From another device
description: Open parade on a phone or another computer, on your network with a key, or by name over HTTPS on a tailnet.
---

## On your network

```bash
PARADE_LAN=1 pnpm dev
```

prints two links with a key after `#`: one for this machine, one with its address on the network. Open the
second on the other device; **Share** copies it. In this mode parade answers nothing without the key, to
this machine either: once it listens on the network, a request that says it is for `127.0.0.1` could be
from anyone there.

> [!WARNING]
> Know what that link is: it travels over plain HTTP, and whoever has it can post to your board, which can
> start an agent with a shell on your machine. Use it on a network you trust, and stop parade when you are
> done; the key is new each time unless you set `PARADE_KEY`.

## By name, over HTTPS (a tailnet)

If the machine is on a Tailscale tailnet with HTTPS certificates turned on, Tailscale can take TLS on port
443 under the machine's tailnet name and hand the decrypted connection to parade unchanged:

```bash
tailscale serve --bg --tls-terminated-tcp=443 tcp://127.0.0.1:4310
ALLOW_HOSTS=<machine>.<tailnet>.ts.net pnpm dev
```

`pnpm dev` prints `https://<machine>.<tailnet>.ts.net/#k=<key>`; open it on another device on the tailnet.
parade still listens on 127.0.0.1 only, and the key is still asked for, from this machine too: the
passthrough connects from here, so a request that names 127.0.0.1 could come from anyone on the tailnet.
Any name in `ALLOW_HOSTS` turns that on.

Use the TCP form, not Tailscale's HTTP proxying, and don't add `--proxy-protocol`, which parade doesn't
speak. Never use Funnel: that puts the page on the internet. To stop:

```bash
tailscale serve --tls-terminated-tcp=443 tcp://127.0.0.1:4310 off
```

Agents' folders are not reachable this way: their port listens on this machine only, and an https page
won't open an http frame.

## The page's policy

Every page carries a Content-Security-Policy with a nonce per response (`lib/csp.ts`). A preview may still
be any http or https address; `next dev` (what `pnpm dev` and `pnpm demo` run) also allows
`'unsafe-eval'`, which the production build (`pnpm build`, then `pnpm start`) does not.
