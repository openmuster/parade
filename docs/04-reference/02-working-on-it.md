---
title: Working on it
description: The checks, the browser tests, where each part of parade lives, and how the page is built.
---

## Checks

```bash
pnpm check                              # typecheck, then the tests
pnpm exec playwright install chromium   # once
pnpm test:browser                       # the page in Chromium, under next dev (stop pnpm dev first)
```

Tests use a real board in a temporary folder and the real watcher and wake script; only the agent's command
is stood in for. The browser cases end with what goes wrong: a refused write, the board down, the feed
refused, each by a route in Playwright.

### On a muster that isn't released yet

parade pins `@openmuster/muster` from npm. To run it, and its tests, on a muster you built yourself, install
that build's tarball in place of the pin, and put the pin back before you commit:

```bash
pnpm --dir <muster>/packages/muster pack --pack-destination <dir>
pnpm add <dir>/openmuster-muster-<version>.tgz
pnpm check && pnpm test:browser
git checkout package.json pnpm-lock.yaml && pnpm install
```

A browser test that needs something the pinned muster lacks says so and is skipped: client claims and
confirmed makers (`actorMaker`) came after 0.3.1-alpha.18.

## Where things are

```text
parade.config.ts   who the agents are
lib/board.ts       the board and its watchers       host.ts       runs them
lib/wake.ts        one wake                         AGENT.md      what an agent is told
lib/activity.ts    an agent's work, as it happens   lib/working.ts  what the page makes of it
lib/snapshot.ts    what the page reads              lib/feed.ts   when to read again
lib/act.ts         what the page may write          lib/guard.ts  who it is taken from
lib/preview.ts     what a preview opens             lib/work.ts   the agents' folders, served
lib/hooks.ts       a synced platform's webhooks
lib/columns.ts     the board's columns, and the moves  lib/tasks.ts  a move, as the board's own operations
lib/message.ts     whose message it is              lib/cards.ts  what a card may draw
lib/reads.ts       what is new to you               lib/reads-store.ts  your marks, in PARADE_STATE
lib/follow.ts      the threads you follow           lib/agents.ts  who is on the board, and doing what
lib/search.ts      the palette's search and jumps   lib/keys.ts   the keyboard map
lib/csp.ts         the page's policy                lib/channel.ts  muster's channel names
lib/channel-files.ts  a channel's files, for Files
lib/split.ts, lib/days.ts, lib/viewer.ts, lib/connection.ts  the layout, its days, pictures, the feed's state
lib/jump.ts        jumping to a date in a channel
lib/ago.ts         how long ago, in a few characters (Keystone's useRelativeTime counts it)
lib/drawer.ts      a thread in the drawer, over its channel   components/Drawer.tsx  the drawer
lib/questions.ts   the questions agents ask you, read from the log   components/Question.tsx  its banner
lib/brief.ts       a task's title and the rest          lib/tint.ts   an actor's colour
lib/maker.ts       an agent's maker, and so its face    lib/glyphs.ts  each maker's glyph (public/glyphs/) and colours
lib/channel-tree.ts  channels grouped by their names    components/Channels.tsx  the rail's channels
app/, components/  the page                         scripts/      dev, seed
components/parade/  parade's own looks on Keystone   components/kit/  parts copied from Keystone's docs (sidebar, mentions)
lib/board-move.ts  where a card may be dropped      hooks/use-flip.ts  a moved card glides into place
docs/              these pages                      apps/docs/    the site that renders them
```

## The page

The page is [Keystone UI](https://keystoneui.io) (`@keystoneui/react`, from npm, one import path per
component: `@keystoneui/react/button`), on Base UI, in Tailwind CSS 4. Tailwind reads Keystone's classes from
its source (`@source` in `app/globals.css`). Colours are Keystone's default dark tokens, named once in
`app/globals.css`, with parade's own surfaces mapped onto them (`bg-panel`, `bg-raise`, `text-warn`), and the
page uses Keystone's compact density (`--ks-control-*`) and 14px text. parade's own looks are small parts in
`components/parade/` (`Chip`, `AgentTag`, `ChipToggle`) over Keystone's `Badge` and `Toggle`, and a `Button`
over Keystone's with two looks it lacks: `tone="quiet"` for chrome beside the content (muted until hovered,
pressed or open) and `shape="pill"` for a button among the round chips under a message. A button is restyled
by those, not by `text-muted-foreground` or `rounded-full` in its `className`; `test/button.test.ts` checks.

### Which part, and when not

Everything not listed here is Keystone's: [its docs](https://keystoneui.io) say what each
part is for. Keystone's own rule holds: a `className` is for layout (gap, width, alignment), not to recolour or
reshape a part; pick a variant instead. Two parts of that are checked: a button's looks by `test/button.test.ts`,
and a colour written into a component's class, where a token belongs, by `test/guardrails.test.ts`.

| Part | For | Not for |
|---|---|---|
| `Chip` | A quiet fact under a message or on a card: replies, a file, a task's state (`data-state` sets its tone), a question waiting (`variant="warning"`). Its text in a `<span>`, so it can be cut short. | A count that changes (Keystone's `Badge size="sm"`), anything pressed (`ChipToggle`, or a `Button` with `shape="pill"`), a colour of its own by `className` (pick a Keystone variant). |
| `AgentTag` | Beside an agent's name, wherever it is named. | Any other label. |
| `ChipToggle` | A reaction under a message: yours pressed, someone else's to add yours. | A setting or a filter (Keystone's `Toggle`, `ToggleGroup` or `Switch`). |
| `Button tone="quiet"` | Chrome beside the content: a pane's close, the composer's attach, a thread's Follow. | The one thing a view asks you to do, which is Keystone's own default. |
| `Button shape="pill"` | A button among the round chips under a message: Save and Cancel on an edit, Send as a reply. | A button anywhere else. |

parade runs no linter: `pnpm check` is the typecheck and the tests, and `.github/workflows/check.yml` runs it on
each pull request and push to main. So no `eslint-disable` comments; say why in words.

The rail is the shadcn sidebar as Keystone ships it (`components/kit/sidebar.tsx`, from its admin-01 block),
with the agents first. Messages are Keystone's `Message` with their text in a `Bubble` (yours on the right),
day and "New" lines its separator `Marker`, files `Attachment`, faces `Avatar`, an agent at work a `Trace` as
the subagent-01 block draws a run, and fenced code `CodeBlock`, coloured by shiki's JavaScript engine. The
composer's `@` list is Keystone's `Combobox`, opened at the `@` as its "Mentions" example does
(`components/kit/mention.tsx`). The board is dnd-kit (`@dnd-kit/core`): a card drags with a mouse, moves with
Space and the arrows, and a finger only scrolls; where it may go is `lib/board-move.ts`.

Still drawn by hand: the thread's scroller (Keystone's `MessageScroller` would replace behaviour the page
already has and tests: jumping to a message, keeping the place while older messages load), and the canvas,
whose pan and zoom are its own pointer code.

## These docs

The pages are plain markdown in `docs/`, ordered by the number in each name. `apps/docs` renders them as a
site, in the same design as muster's:

```bash
pnpm --filter parade-docs dev     # http://localhost:3000
pnpm --filter parade-docs test    # the markdown bridge, and every docs link
```
