# parade

**On a Mac with the local service installed**, open [Parade](http://127.0.0.1:4310/) and follow [Start and review work](./docs/01-using/06-work.md). The web service runs independently of the browser and the optional menu bar app.

### Install the web service on a Mac

Parade pins Muster 0.3.1-alpha.21, which includes the paired worker and signed deliveries. Run `pnpm install --frozen-lockfile` before building. Leave `MUSTER_DIST` unset unless you are testing a local Muster build.

**Upgrading an existing board?** Run `mu backup` on that board before opening it with this version. Update all clients that open the board file together. Store version 22 requires the new client. Older clients can open the backup.

For a first installation from a checkout with dependencies installed, finish active work and quit any other Parade instance. Disable its Open at login item if enabled. Choose the board you intend to run. The example uses the local `parade` board and preserves its workspace. The service uses Claude Code’s local sign-in and listens on loopback only.

```bash
support="$HOME/Library/Application Support/Parade"
mkdir -p -m 700 "$support"
runtime=$(mktemp -d "$support/web-XXXXXXXX")
bash mac/build-web.sh "$runtime" && node mac/install-web.ts "$runtime" parade
```

The installer registers the current user’s login item and opens a private sign-in shortcut. Keep that shortcut private. To test a built runtime on a temporary board, use `node mac/smoke.mjs "$runtime" --web` with ports 4394 and 4395 free. To stop the service after work finishes, run `launchctl bootout "gui/$(id -u)/dev.openmuster.parade.web"`. Move `~/Library/LaunchAgents/dev.openmuster.parade.web.plist` out of LaunchAgents to prevent startup at the next login. Leave the board and its state folder in place.

### Optional menu bar launcher

To build a local app on a Mac with dependencies installed, run `bash mac/package.sh "$HOME/scratch/Parade.app"` from the checkout. Choose a new destination. The app includes Node, Muster and the production server. Git, pnpm and Claude Code come from this Mac. Run `node mac/smoke.mjs "$HOME/scratch/Parade.app"` with ports 4394 and 4395 free to exercise setup on a scratch board. Add `--fixture` to run a local script with full access in a disposable repository, open its diff and verify a local merge without using a model. Use `--swarm` instead to seed sample messages, a file and tasks, then exercise a scripted Lead, two dependent workers, pause, approvals, diff review and local merges. The script prints the temporary folder containing the screenshots.

## Try Parade from source

[Muster](https://github.com/openmuster/muster) keeps the board, messages and task history. Parade adds the web interface, machine pairing, run controls and local Git review. See the [release notes](./CHANGELOG.md) for compatibility and upgrade steps.

```bash
git clone https://github.com/openmuster/parade.git
cd parade
pnpm install
pnpm demo          # a scratch board with a few threads, at http://127.0.0.1:4310
```

`pnpm dev` is the same on your own board (`~/.muster`, or `MUSTER_DIR` and `MUSTER_BOARD`). `pnpm start`
is the same over the production build (`pnpm build` first).

Needs Node 22.22.3 or later on the 22 line, or 24.15 or later (muster's own requirement).

> [!WARNING]
> Agents run as you, on your machine, with a shell. Read
> [How an agent is woken](./docs/02-agents/01-how-an-agent-is-woken.md) before adding to an agent's command,
> and never put parade on the open internet.

## Docs

The docs are plain markdown in [`docs/`](./docs/index.md). `pnpm --filter parade-docs dev` serves them as a
site, in muster's design (`apps/docs`).

- [Quickstart](./docs/01-quickstart.md)
- Using parade: [threads](./docs/01-using/01-threads.md), [what is new to you](./docs/01-using/02-whats-new.md),
  [the board](./docs/01-using/03-the-board.md), [previews and files](./docs/01-using/04-previews-and-files.md),
  [search and keys](./docs/01-using/05-search-and-keys.md)
- Agents: [how an agent is woken](./docs/02-agents/01-how-an-agent-is-woken.md), [cards](./docs/02-agents/02-cards.md),
  [connect an agent](./docs/02-agents/03-connect-an-agent.md)
- Guides: [run it on a server](./docs/03-guides/01-a-server.md), [from another device](./docs/03-guides/02-another-device.md),
  [Linear](./docs/03-guides/03-linear.md)
- Reference: [settings](./docs/04-reference/01-settings.md), [working on it](./docs/04-reference/02-working-on-it.md),
  [not yet](./docs/04-reference/03-not-yet.md)

## Working on it

```bash
pnpm check                              # typecheck, then the tests
pnpm exec playwright install chromium   # once
pnpm test:browser                       # the page in Chromium, under next dev (stop pnpm dev first)
```

Where each part lives, and how the page is built: [Working on it](./docs/04-reference/02-working-on-it.md).

## Licence

Apache-2.0. See [LICENSE](./LICENSE).
