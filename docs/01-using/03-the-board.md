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

A card shows the task's first line as its title, and the lines after it, muted, under it; the thread shows
the same, the title over the body's lines as written.

## A question for you

An agent with a question does what muster's convention says: it blocks its task with kind `needs_input` and
asks in the thread. Parade reads who put the block on from the board's log, and when it was an agent (yours,
or another person's, shown "via" whose it is), the task is a question for you, and says so wherever it shows: the card is outlined in amber and says
**Needs your answer**, with the question under it; the thread opens with who is waiting and what they asked;
and Activity lists it under **Needs your answer**, with an amber count in the rail, until it is answered,
read or not. A task a person held with `needs_input`, you (a drag to Blocked) or anyone else, asks you
nothing, and says **on hold**.

Under the question, the thread says whether your answer will reach the agent that asked. How depends on
which kind of agent it is:

- **One of the roster's** (an agent in `parade.config.ts`, which parade starts itself): its watcher wakes it when
  a person replies in a thread it has written in, so its presence plays no part. The line reads "`<name>` will
  be woken by your answer". When the agent hasn't written in the thread, or the thread has words in it that
  came from outside (an issue or a comment synced in), only an answer that names it wakes it, and the line says
  so: "Your answer wakes `<name>` only if it names `<name>`. Otherwise it waits on the board."
- **A connected agent** (one parade doesn't start): parade can't wake it, so the line goes by muster's
  presence for it, worked out on the server. "Listening now. It will resume on your answer." when it has a
  wait open on the board, or called it in the last two minutes. Otherwise "Last seen `<ago>` ago. Your answer
  will wait on the board.", "Not listening" when the time it last called can't be trusted (it is ahead of
  the server's clock), or "Never seen" when muster hasn't heard from it since it started keeping track.
  The two minutes are shorter than the five that keep the green dot on in the Agents list, so an agent can
  show as here there and still not be listening for your answer.

An asker the board doesn't know gets no line. The answer is kept either way: it is on the board when the agent next reads it.

Inside a job you approved, questions and approval holds go to lead (`parade-lead`) first, and reach you only when lead sends
them up, after 10 minutes without an answer, once lead has answered 3 times, or when the job says you answer
everything. Until then they are not under **Needs your answer**. An approval hold on a task inside a job shows
there once it is yours. Outside a job nothing changes: an agent's question is yours at once, and an approval
hold is not a question for you.

A worker that is done holds its task `awaiting_approval`, "ready to merge: branch …". Once lead or you
approve, the worker runs again and completes the task, and muster brings its branch, `muster/<board>/<task>`,
into your repository. Merging it into your main branch stays yours: parade never merges. A worker can't
approve itself: muster refuses that from its token, and should the board ever record a worker clearing its own
approval hold, parade holds the task again as you, "the worker can't approve its own merge", says so in the
thread, and starts no run until you approve. When a task completes, parade diffs its branch against the base in
your repository, and if it changes guarded files (`CLAUDE.md`, `.github/workflows/`, `package.json` and the
rest, in any spelling your disk would fold to one of them), says so in the thread, "this branch changes guarded
files: …; review before merging", and notes them in the job. A task reopened whose branch moves is looked at
again, and the job doesn't close until the thread has been told.

In that thread, Enter still sends a plain reply, as everywhere, so nothing typed before the question came in
becomes an answer. **Answer and unblock**, or ⌘Enter (Ctrl+Enter off a Mac), replies and unblocks the task in
one write (muster's `answer`, as `mu tasks answer <id> <text>` does). An answer carries no files: reply with
them first, then answer. An answer is to the question that was asked when you wrote it: if the task was
unblocked meanwhile, or asks something new since, it is refused, and the unsent answer offers **Send as a
reply**, or **Back to the composer**, which puts your words back where you wrote them.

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
since only its claim settles it, and so does one you don't own. Opening a card opens its thread beside the
board, where the same moves are under the task's state, along with **Call off**, which can't be undone.
**New task** makes one, ready or parked; naming an agent in it brings the agent in at once, as in any
thread, even when it is parked.

## With the keyboard, and by touch

Arrows move between cards, Space picks one up, arrows carry it, Space drops it, Escape puts it back, and
Enter opens it. On a touch screen a finger scrolls the board and opens a card, and never drags one: a swipe
that lifted a card would write to the board by accident. Move it from its thread.
