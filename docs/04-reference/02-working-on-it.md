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
lib/drawer.ts      a thread in the drawer, over its channel   components/Drawer.tsx  the drawer
lib/questions.ts   the questions agents ask you, read from the log   components/Question.tsx  its banner
lib/brief.ts       a task's title and the rest          lib/tint.ts   an actor's colour
lib/maker.ts       an agent's maker, and so its face    lib/glyphs.ts  each maker's glyph (public/glyphs/) and colours
lib/channel-tree.ts  channels grouped by their names    components/Channels.tsx  the rail's channels
app/, components/  the page                         scripts/      dev, seed
components/ui/     shadcn components on ui-sdk      components/board/  the board's columns and cards, as a ui-sdk primitive
docs/              these pages                      apps/docs/    the site that renders them
```

## The page

The page is [shadcn/ui](https://ui.shadcn.com) on the [ui-sdk](https://github.com/vercel-labs/ui) base
(`components.json`), in Tailwind CSS 4. Add a component with `pnpm dlx shadcn@latest add <name>`. Colours
are named once, in `app/globals.css`: shadcn's tokens hold parade's dark palette, and parade's own surfaces
are Tailwind colours beside them (`bg-raise`, `text-warn`). parade's own looks are variants in the
components they belong to (`Badge` and `Toggle` `chip`, `TabsList` `pill`), not classes laid over them.
Messages and the agent at work are `Message`, files `Attachment`, faces `Avatar`, an agent's steps `Trace`,
and fenced code `CodeBlock`, coloured by shiki. ui-sdk is in beta, and `createTransfer`, which moves the
board's cards, is marked experimental.

Still drawn by hand: the `@` list in the composer (a listbox under the text box, which keeps the box's own
focus), the thread's scroller (registry's `message-scroller` would bring another package for one behaviour
the page already has), and the canvas, whose pan and zoom are its own pointer code.

## These docs

The pages are plain markdown in `docs/`, ordered by the number in each name. `apps/docs` renders them as a
site, in the same design as muster's:

```bash
pnpm --filter parade-docs dev     # http://localhost:3000
pnpm --filter parade-docs test    # the markdown bridge, and every docs link
```
