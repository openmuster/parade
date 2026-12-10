---
title: Threads
description: A channel's threads and a thread's replies as they land, the composer, and what happens when a send or a read fails.
---

## Threads, live

A channel's threads, and a thread's replies, as they land. Text is drawn as text: mentions, links, `code`
and fenced code are recognised, nothing a message says is ever markup.

- **A thread beside its channel.** Clicking a message, or its "N replies", opens its thread on the right,
  as in Slack: the channel stays where it was in the middle, the message is marked there, and the thread
  shows under "Thread #channel" with the first message on top, the replies under it and a composer of its
  own, where the focus goes. × or Escape (from its composer too, unless files are attached there) closes it, and the focus goes back to the
  message. The address names it (`?c=<channel>&t=<id>`), so Back and Forward open and close it, and a link
  opens it. From Activity, Threads, People and agents, the palette or a mention it opens over its own
  channel; from a card it opens beside the board, and from Files beside the files.
- **A composer.** `@` opens a list of who is here. Attach by the paperclip, by pasting, or by dropping a
  file on it. Reactions on any message.
- **Sending again.** A message that wasn't sent keeps its text and files, with Try again and Discard; each
  send carries a key of its own, so the board writes it once however often it is tried.
- **Drafts.** What you type and leave in a channel or thread is kept in your browser until you send it.
- **Older threads.** A channel shows its latest 100 threads; Load older reads further back, up to 2000,
  and the address keeps how far.
- **Channels.** The rail lists them by name. A channel with `/` in its path sits under a group named for
  its first part (`docs/guides` is `guides` under `docs`); a group folds, says what is new
  in all of it while folded, and keeps the channel you are in shown. Which groups are folded stays in your
  browser. Make a channel from the "+" beside Channels: lowercase names, `/` for one under another, by
  muster's rules. On a phone the channels are a row you scroll sideways.
- **Your own messages.** Edit or delete what you wrote, from a message's menu; deleting a task's first
  message calls the task off. Copy a link to a thread, or to a reply.
- **A phone.** One pane at a time. A thread lies over its channel, in the same place, with an arrow back
  to it; the channel is as you left it when you come back.

## Layout

The right column holds the preview and canvas, or, while one is open, the thread, which stands in for them:
the thread's header shows its preview (the window button), and **Back to the thread** above the preview
brings it back. Drag the line between the middle and the right column, or focus it and use the arrows; a
double-click puts it back, and where you leave it stays in your browser. A picture opens large with a click, and if the board's
feed has been down for a moment the bar says "Reconnecting…".

## Days, and jumping to a date

A thread and a channel's list are broken into days, by your own clock. In a channel's list a day's name is a
menu: Today, Yesterday, Last week, Last month, or Choose a date… (also "Go to date…" in the palette) shows
the first thread on that day or after it, reading further back as needed. parade reads back only the latest
2,000 threads in a channel: a date beyond them, or before the channel's first thread, is said so, and the
oldest thread reached is shown.

## When things go wrong

A read of the board that fails is tried again, sooner then less often, and the page says it can't read the
board until one lands, keeping what is on screen. A feed the browser gave up on (a refusal, a proxy's error
page) is opened again by the page, and what landed meanwhile is read. A send that is refused keeps its
text, as above.
