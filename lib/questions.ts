// A question an agent asks you, as muster's convention has it: the agent blocks its task with kind `needs_input`
// and asks in the thread; you answer with `answer` (a reply and the unblock, in one write). A task you blocked
// that way yourself (parade's own drag to Blocked does) is not a question for you: who blocked it decides, read
// from the board's log, since a hold doesn't say whose it is.
import type { Board, By, Task } from '@openmuster/muster'
import { plain, settled } from './text.ts'
import { titleOf } from './brief.ts'

export const ASKED = 'needs_input'

/** Whether a task is held for an answer: blocked with kind `needs_input`, by whoever. */
export const heldForAnswer = (task: Pick<Task, 'state' | 'hold'> | null | undefined): boolean => !!task && task.state === 'blocked' && task.hold?.kind === ASKED

/** Whether a block was the person's own (the board's owner, with no profile): then it asks nothing of them. */
const ownBlock = (by: By, owner: string): boolean => by.principal === owner && by.profile === null

/** Whether a task asks the person something: held for an answer, by anyone but themselves. */
export const asks = (task: Pick<Task, 'state' | 'hold'>, blockedBy: By | null, owner: string): boolean => heldForAnswer(task) && blockedBy !== null && !ownBlock(blockedBy, owner)

/** Who last blocked a task for an answer, from the board's log: null when the log has no such block. */
export async function blockedBy(team: Board, id: number): Promise<By | null> {
  let after = 0
  let last: By | null = null
  // A task's blocks are few; the log is read in pages all the same, so a long one is read to its end.
  for (;;) {
    const page = await team.events({ after, filter: { re: id, types: ['task.blocked'], kinds: [ASKED] }, limit: 500 })
    for (const event of page.events) last = event.by
    if (page.events.length < 500) return last
    after = page.cursor
  }
}

/** A task asking the person something, and who asked: an actor's whole ID. */
export type Asking = { id: number; by: string }

const actorOf = (by: By): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)

/** Of these tasks, those that ask the person something, and who asked each. */
export async function asking(team: Board, tasks: readonly (Pick<Task, 'id' | 'state' | 'hold'> | null | undefined)[], owner: string): Promise<Asking[]> {
  const held = [...new Map(tasks.filter((task): task is Pick<Task, 'id' | 'state' | 'hold'> => heldForAnswer(task)).map((task) => [task.id, task])).values()]
  const found: Asking[] = []
  for (const task of held) {
    const by = await blockedBy(team, task.id)
    if (by && asks(task, by, owner)) found.push({ id: task.id, by: actorOf(by) })
  }
  return found
}

/** A question waiting for the person, as Activity lists it. */
export type Question = { id: number; channel: string; title: string; question: string | null; by: string; at: string }

/** The most held tasks looked through for questions: muster's own largest page of tasks. */
const TASKS = 200

/** Every question on the board waiting for the person, the latest first. */
export async function questions(team: Board, owner: string): Promise<Question[]> {
  const { tasks } = await team.taskList({ state: 'blocked', latest: true, limit: TASKS })
  const out: Question[] = []
  for (const task of [...tasks].reverse()) {
    if (!heldForAnswer(task)) continue
    const by = await blockedBy(team, task.id)
    if (!by || !asks(task, by, owner)) continue
    out.push({ id: task.id, channel: task.channel, title: titleOf(plain(settled(task.text, task.mentions), (id) => id.split('+').at(-1) ?? id)), question: task.hold?.reason ?? null, by: actorOf(by), at: task.at })
  }
  return out
}
