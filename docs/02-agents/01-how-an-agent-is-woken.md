---
title: How an agent is woken
description: Which messages start an agent, what it is given, how its work shows while it runs, and what none of this protects against.
---

## From a message to a session

```mermaid
flowchart LR
  you[you post] --> watcher["muster's watcher (host.ts)"] --> wake["lib/wake.ts &lt;thread&gt;"] --> agent["claude --print, with a pointer"]
```

`lib/board.ts` declares one watcher per agent, on messages that are *for* it (muster's `for` filter: it is
mentioned, or someone replied in a thread it wrote in). The watcher runs `lib/wake.ts`, which reads the
thread and decides:

- A person wrote after the agent's last message there. A person's message is one by the board's owner with
  no profile (what this page sends, and `mu` without `--as`). Anything written under a profile wakes
  nobody, so agents, `mu run` workers and watchers never start a session. Nor does anything written by
  someone else: a comment that came in from Linear is not the owner's, whoever wrote it.
- The thread has not woken this agent more than `wakeLimit` times in `wakeWindow` (6 in 10 minutes). Past
  that the wake is skipped and the message gets a `warning` reaction.

Lead is the one roster agent a person's message wakes only in one kind of thread: a work thread (below).
Anywhere else, naming lead wakes nothing.

The roster, who the agents are, is `parade.config.ts`. Out of the box it is Claude Code (`claude`), and lead
(`parade-lead`). The
profiles approved work runs as (`work.workers`) are not on it: no message wakes them, and in an ordinary
thread their words are from outside. In a job's task thread (`lib/trust.ts`), words are ours when they are
the board's, yours, that task's own run's, or lead's when the message is exactly one well-formed
`parade-lead` decision block for that task, and nothing else (lead's other words may be a worker's). The board stamps each run's writes with the task its
token was made for. Every run writes as the same `worker` profile, so one task's run writing in another
task's thread is outside there. A card that names any other worker, or an agent's profile, isn't run, and
counts as outside.

## Lead in a work thread: proposing new work

New work's Enter (`POST /api/jobs/propose`, `lib/job-start.ts` `proposeWork`) asks every refusal Start would ask of
the description, then makes the work's channel, `<channel>/<slug>`, with no budget yet, and posts the description
there as you, naming lead, with a line of the settings New work would start with. That post is the root of the
work's **work thread**, and parade records it in `PARADE_STATE/work-threads/` (`lib/work-thread.ts`): its id, its
channel and its board. The record is parade's own, where no agent writes, unlike a label.

A person's message wakes lead only in such a thread: the thread is recorded on this board, it is in the record's
channel, and its root is your own message and no task. Then it wakes as any agent does (above). Enter posts the
root and then writes the record, so lead's wake waits up to 3 seconds for it when the root is yours and names
lead. Lead is given `LEAD.md`'s opening and its section on proposing, not the one on deciding for a worker, and
starts as on any wake: a new, empty folder of that wake's own, and `lead-reply` bound to that thread alone.

Lead answers with one fenced `parade-proposal` block of JSON (`LEAD.md` says its shape). The page reads it
strictly as untrusted text (`lib/proposal.ts`), and only when it is by `parade-lead` under your principal, and
draws it as a card; anything else stays text, and a block that doesn't parse is shown as text with "lead's
proposal didn't parse: ask again". A proposal is only shown: lead's reply watcher, which acts on `parade-lead`
blocks in task threads, leaves a work thread alone, and nothing starts until you press Start on the sheet. Ask
lead on the card replies to lead in the thread, which wakes it again.

## The one exception: a worker's question wakes lead

In work you approved with "questions: lead first", a worker's question (a task blocked `needs_input`) or an
approval hold (`awaiting_approval`) that a worker put on goes to lead before you. Lead is parade's own agent,
profile `parade-lead`; a session you run by hand as plain `lead` is not it, and is woken and trusted as it was
before parade had a coordinator: like any profile outside the roster, its words in a thread are from outside.
A hold you put on yourself is yours at once. It is the only wake that no person's message
starts, and it is narrow. The `parade-lead-ask` watcher runs `lib/wake.ts` as `parade-lead` with
`PARADE_WAKE_REASON=asked`, and `wake.ts` takes that reason only when all of these hold:

- the profile is `parade-lead`;
- the thread is a task in an open job of this board whose questions go to lead;
- the task still waits on that question or hold;
- routing still gives it to lead: not escalated, and asked under 10 minutes ago;
- nothing from outside is in the thread.

Any other agent, a task in no job, or a job whose questions are yours wakes nobody this way. Your own
messages in a job's thread wake whom they always did.

Lead's brief is `LEAD.md`, not `AGENT.md`. A worker's words can wake it, so it gets as little as will do: a
shell for `mu read`, `mu react` and `lead-reply <thread>` only (no `mu label`, no `mu download`, which writes a
file into any folder, nothing that writes a task). Lead has no `mu reply`, which posts any file it names
(`--file ~/.ssh/id_rsa`), and whose text the shell could build (`"$(cat …)"`; whether Claude Code's allow rule
would let that through is unverified). `lead-reply` (`scripts/lead-reply.ts`, on lead's PATH alone, from `bin/`)
takes a thread number and nothing else. It posts only to the thread the wake was for (`PARADE_LEAD_THREAD`, which
the wake sets), posts `reply.md` from lead's folder, refusing a symbolic or hard link, and removes it once posted.
Lead also has Write, which `acceptEdits` allows in the folder it starts in and nowhere else. No Read, Edit, Grep
or Glob.

Each wake starts lead in a new, empty folder of that wake's own, `PARADE_WORK/parade-lead/<thread>-<random>/`,
removed when the wake is over, so a decision an earlier or concurrent wake wrote is never this one's. Before it,
the wake removes `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/`, `.mcp.json` and `reply.md` from
`PARADE_WORK/parade-lead/`, which every wake's folder sits in, since Claude Code reads instructions from the
folders above the one it starts in. Lead's command has `--setting-sources user`, so project settings in its
folder aren't read, and lead carries no session from one wake to the next.

muster wouldn't let lead answer your tasks anyway (`task_not_owned`). So lead only decides, in a reply that is
one fenced `parade-lead` block and nothing else, naming the task it decides (`"task": <thread>`): `answer`,
`approve`, or `escalate` with 2 to 4 options. parade's host applies that decision as you:

- An answer or approval is your `answer` on the task, reading `lead answered: …`. It unblocks the task, and
  the work goes on.
- An escalation marks the task in the job, so the question is yours from then on, and says so in the thread.

The host sends the question to you instead, whatever lead said, when:

- the thread has words from outside in it;
- the question, or lead's answer or approval, names scope, dependencies, the repo, network, secrets,
  credentials, tokens, permissions, budget or access;
- lead's reply has no block, a malformed one, words outside it, or a block naming another task ("lead couldn't
  phrase this");
- lead approves a question, or answers an approval hold;
- lead has answered that task 3 times, or the job 20 times. The counts are kept in
  `PARADE_STATE/jobs/<id>.json`, never in labels, which agents can write;
- lead hasn't answered within 10 minutes.

When the thread has words from outside, an escalation of lead's is sent up as the fixed "Needs your answer"
line alone, with none of lead's question or options, which a worker may have steered.

The host reads lead's reply as untrusted, since lead read a worker's words to write it. It acts only on a
reply by your own `parade-lead` profile, as the board records it. The reply must be in the thread of a task that
waits on lead now, on the very question lead was woken for, written after that task asked and within lead's
10 minutes. Each question gets one decision; another reply to it is ignored. Before the host posts lead's
words as you, it takes out every `@[…]` and turns every other `@` into a fullwidth `＠`. muster reads a plain
`@handle` as a mention too, so this stops lead's words from waking another agent on your word.

Lead's own watcher takes only what is no hop from a person (`hopLimit: 0`). What the host writes from one of
lead's watchers (an answer applied, a question sent up on lead's reply) is a hop on, and doesn't wake lead
again. What the host writes from no watcher's run is at 0 hops, as you, and can wake lead in a thread lead has
written in, as any message of yours can: the 10-minute timer's "lead didn't answer" notice, and the
supervisor's notes (a worker that approved itself, a branch that changes guarded files, a full-access task held
for you). Lead then reads the thread, finds nothing waiting on it, and posts nothing.

Each agent's face is its maker's glyph: Claude, Codex, Gemini or Grok. Name it with `maker` (`'claude'`,
`'codex'`, `'gemini'` or `'grok'`), or leave it out and parade works it out: `stream: 'claude'` is Claude's,
and otherwise the command's executable by name (`codex`, `/usr/local/bin/gemini`). An agent with no maker,
such as a script of yours, shows the first letter of its name in its colour; a person shows the first letter
of theirs. Parade runs a roster agent's command, so its glyph is shown at full strength. A maker you confirm
in People and agents wins over it.

```ts
{ profile: 'reviewer', name: 'Reviewer', colour: '#6cb6ff', command: ['codex', 'exec', '-'] } // Codex's glyph
```

## What the agent is given

The agent gets `AGENT.md` (lead, `LEAD.md`) and the thread's number, never the thread's text: it reads the thread itself,
with `mu`. It starts in a folder of its own (`PARADE_WORK/<profile>`; lead, one per wake, above), with a short list of
environment variables, and parade's `mu` first on PATH (lead's also has `lead-reply` before it). Headless Claude Code is given edits under that folder and five `mu` commands by name (`read`,
`reply`, `label`, `react`, `download`), not `mu` as a whole: `mu run <task> -- <command>` starts any
command.

Checked on this setup: it wrote inside its folder and ran `mu read`; it was refused a read and a write
outside the folder (by file tool and by shell), `mu run`, `curl` and `node`. While it works, the message
that woke it carries an `eyes` reaction, and the agent pulses in the rail.

## Watching it work, and carrying on

For an agent with `stream: 'claude'` in `parade.config.ts`, the wake asks Claude Code to print its work as
it goes (`--output-format stream-json`), reads that, and writes the tools it ran and the text it is writing
to a small file of its own (`PARADE_STATE/activity/<thread>-<profile>.jsonl`, started over at each wake).
The page follows that file. None of it goes on the board: the board is the record, and what lands there is
the agent's reply. A tool is shown by its name and what it was run on (the command, a file's name), never a
file's contents.

The session Claude Code started is kept in a file of parade's own, one per thread and agent (not lead's: each of
its wakes starts afresh)
(`PARADE_STATE/sessions/`). The next wake on that thread resumes it, and sends only the pointer to the
thread, not `AGENT.md` again. It is deliberately not kept on the board: a label is anyone's to set who can
write there, an agent included, and one naming another thread's session would carry that thread's whole
conversation into this one. Only a value shaped like an ID is handed over, so it can never be read as a
flag. If the session can't be carried on, the wake starts a new one, once, and only when the first try did
nothing at all; one that fails part-way is not tried again.

A session lives on the machine it ran on, in the folder the agent starts in. Another machine, or another
folder, starts afresh.

`wake.ts` always exits 0. To muster anything else is a failed delivery, tried four more times, and each try
is a paid session.

## What this does not protect against

> [!WARNING]
> Agents run as you, on your machine. The folder an agent starts in is where it starts, not a jail; "only a
> person's message wakes it" keeps agents from looping by accident, and is not a boundary, because a
> message's profile is its writer's word. Give an agent only the tools you would give it in your own
> terminal, and read `parade.config.ts` before adding to its command.

Two more things to know about a wake:

- **It loads your own Claude Code setup.** Headless Claude Code reads your settings, so your hooks and
  plugins run in every agent session, outside the list of tools above. Its `--bare` flag skips them, but
  also skips your sign-in, so it only suits an `ANTHROPIC_API_KEY`.
- **A carried-on session grows.** Each wake on a thread sends the session so far, so a long thread costs
  more per wake than a new one. The host's output says what each wake cost.

`PARADE_WAKE=0 pnpm dev` starts no agent.
