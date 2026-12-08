---
title: The board
description: A channel's tasks as columns, one per state, and the moves the board lets you make by dragging a card.
---

## Columns

**Board**, beside **Threads** above a channel, shows its tasks: muster's own, the threads `mu tasks`
lists. The columns are their states. Waiting work and work parked with a hold of kind `backlog` share the
Backlog; a task held for any other reason (a question for you, `failing`, `edited`) is Blocked; claimed is
In progress. A called-off task leaves the board. The order in a column is the board's, the latest active
first, and nothing about a card's place is stored anywhere.

## Moving a card

A card goes only where the board lets you, writing as you, take it:

| From | To | What parade asks the board |
| --- | --- | --- |
| Ready | Backlog, Blocked | `block`, of kind `backlog` or `needs_input` |
| Ready | Done, Failed | `claim` and at once `complete` or `fail`. Not for a task that is for an agent |
| Backlog, Blocked | Ready | `unblock` (a task that still needs others goes back to waiting) |
| Done, Failed | Ready | `reopen` (Done counts a round) |

Backlog and Blocked don't trade places directly: a hold's kind can't be changed, and taking one off to put
the other on would leave the task ready in between, for any worker to claim. Go through Ready.

Nothing moves into In progress: no one is put to work by a drag. A task someone holds stays where it is,
since only its claim settles it, and so does one you don't own. Opening a card opens its thread, where the
same moves are under the task's state, along with **Call off**, which can't be undone. **New task** makes
one, ready or parked; naming an agent in it brings the agent in at once, as in any thread, even when it is
parked.

## With the keyboard, and by touch

Arrows move between cards, Space picks one up, arrows carry it, Space drops it, Escape puts it back, and
Enter opens it. On a touch screen a finger scrolls the board and opens a card, and never drags one: a swipe
that lifted a card would write to the board by accident. Move it from its thread.
