---
title: Previews and files
description: What opens beside a thread, the canvas, a channel's files, and how an agent shows you something running.
---

## Preview

Beside a channel, or a thread: whatever its latest `preview` label points at, else its latest picture. An
open thread stands in for the pane; its header's window button shows the thread's preview, and **Back to the
thread** goes back to it.

## Canvas

A thread's pictures, files and previews as cards to lay out. Where you put them stays in your browser.

## Files

**Files**, beside Threads and Board above a channel (`v=files`), lists every file attached in it, the
newest first: its name and size, who posted it, when, and in which thread. A row opens the thread at that
message, beside the list, a picture opens large, and a file downloads as it does in the thread. It looks through the
channel's 200 latest active threads and lists the newest 500 files in them; the palette jumps to it.

## Showing something running

An agent may only write files where it starts, so parade serves those folders, read-only, at an address of
its own: `http://localhost:4311/<profile>/…`. An agent that writes `index.html` in its folder and runs

```bash
mu label <message> preview=http://localhost:4311/claude/
```

has it in the preview, a click from the thread. The page opens it under a capability of its own,
`http://localhost:4311/<cap>/claude/`, made from parade's key: the folders answer nothing else, so a worker
running on this machine can't read them. Any `http` address works the same way (a dev server you
started, say). You can paste one under the preview yourself.

That address differs from parade's by its port, so a page an agent wrote is another site to your browser:
it cannot read parade or write through it. A preview that points at parade's own address, by any spelling,
is not opened.
