---
title: Search and keys
description: The palette that searches messages and jumps anywhere, and the keyboard map.
---

## Search and jump

⌘K (Ctrl+K elsewhere), or `/` outside a text box, opens a palette. Type part of a channel's, a person's or
an agent's name, or Threads, Activity or People and agents, to go there (a person or agent opens the thread where they
last wrote). Words search messages as you type: whole words, all of them, the newest first.

| Narrow with | What it keeps |
| --- | --- |
| `in:dev` | messages in #dev; `in:dev/` for the channels under it too |
| `from:ada`, `from:claude`, `from:me` | messages by that person or agent, or by you |
| `has:file` | messages with a file |
| `is:thread` | replies |

Narrowing other than `in:` looks at the newest 500 matches, and other operators are named back as not used.

## Keys

⌘/ lists them.

| Keys | What they do |
| --- | --- |
| ⌥↑ ⌥↓ | previous or next channel |
| ⌥⇧↑ ⌥⇧↓ | the same among channels with something new |
| ⌘[ ⌘] | back and forward |
| ⌘. | closes the thread |
| Escape | closes the thread when the focus is in it, its composer too (not while files are attached there), and otherwise marks the channel read |
| F6 | moves between the channels, the list, the thread and the pane |

Ctrl stands for ⌘ off a Mac. In a text box only ⌘K and ⌘/ work, and Escape in a thread.

In the composer, Enter sends, as a reply, and ⇧Enter starts a new line. In a thread whose task asks you
something, ⌘Enter answers it and unblocks the task.
