// Whether a person's message in a thread wakes one of the roster's agents: lib/wake.ts asks it of the thread a
// watcher woke on, and the question card asks it of the thread plus the answer you are about to send. Pure, and
// free of node and of parade.config.ts, so the page can ask it too: the page passes the roster from its members.
import type { Message } from '@openmuster/muster'

/** As much of a message as the decision reads. */
export type Wakeable = Pick<Message, 'by' | 'mentions' | 'deleted' | 'untrusted'>

export type Decision<M extends Wakeable = Message> = { wake: false; why: string } | { wake: true; on: M }

/**
 * Whether a thread calls for this agent, read from the whole thread and not from the one event that woke
 * the watcher: a person wrote after the agent's last message, and the agent is in the thread already or is
 * named in what they wrote. A person's message is one by the board's owner with no profile: what parade's
 * composer sends, and what `mu` writes without `--as`. Nothing else wakes anybody. Not a message under a
 * profile (another agent, a `mu run` worker, a watcher), so agents never wake each other. And not a message
 * by anyone else: one that came in by sync is written by `<platform>:user:<id>`, with no profile, and whoever
 * can comment on a Linear issue must not thereby start an agent with a shell on this machine. This guards against accidents, not against
 * someone who means it: agents write as the same OS user as the person, and a profile is its writer's word.
 *
 * `roster`: the profiles parade starts itself. Words under any other profile, such as an agent connected from
 * elsewhere (it writes under the owner's principal) or a `mu run` worker, count as from outside, as does
 * whatever muster marks untrusted: in such a thread the owner names the agent each time.
 */
export function decide<M extends Wakeable>(messages: M[], profile: string, id: string, roster: readonly string[]): Decision<M> {
  const live = messages.filter((message) => !message.deleted)
  let last = -1
  live.forEach((message, index) => {
    if (message.by.profile === profile) last = index
  })
  const owner = id.split('+')[0]
  const waiting = live.slice(last + 1).filter((message) => message.by.profile === null && message.by.principal === owner)
  if (waiting.length === 0) return { wake: false, why: 'no person wrote after its last message' }
  const named = waiting.some((message) => message.mentions.includes(id))
  if (last === -1 && !named) return { wake: false, why: 'it is not in the thread and was not named' }
  // A thread with anything in it from outside (an issue or a comment that came in by sync) is one the agent
  // will read words in that the owner didn't write. There, being in the thread is not enough: the owner
  // names the agent each time, so sending it in is a choice made with the thread in view.
  const outside = outsideIn(live, profile, id, roster)
  if (outside && !named) return { wake: false, why: 'the thread has words from outside in it, and the owner did not name it' }
  return { wake: true, on: waiting.at(-1)! }
}

/**
 * Whether a thread holds words from outside, by `decide`'s rule, for agent `profile` acting for `id`: a message not by
 * the board, nor by the owner as a person, as this agent or as one of the roster's; or one muster marks untrusted.
 * Every message given counts, a deleted one too: `decide` gives the live ones, and the provenance guards on a work
 * thread give them all, since an outsider's words read before they were deleted still shaped what came of them.
 */
export function outsideIn(messages: readonly Wakeable[], profile: string, id: string, roster: readonly string[]): boolean {
  const owner = id.split('+')[0]
  const ours = (by: Message['by']): boolean => by.principal === 'board' || (by.principal === owner && (by.profile === null || by.profile === profile || roster.includes(by.profile)))
  return messages.some((message) => !ours(message.by) || (message.untrusted ?? null) !== null)
}

/**
 * Whether an answer from the board's owner, naming no one, would wake one of the roster's agents in a thread:
 * what `decide` says of the thread with that answer at its end.
 */
export function answerWakes(messages: readonly Wakeable[], profile: string, id: string, roster: readonly string[]): boolean {
  const answer: Wakeable = { by: { principal: id.split('+')[0]!, profile: null }, mentions: [], deleted: false, untrusted: null }
  return decide([...messages, answer], profile, id, roster).wake
}
