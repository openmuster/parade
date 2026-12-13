// A question an agent asks you, as muster's convention has it: the agent blocks its task with kind `needs_input`
// and asks in the thread; you answer with `answer` (a reply and the unblock, in one write). Only an agent's block
// asks you something: one of a person's (yours, as parade's own drag to Blocked is, or anyone else's) holds the
// task, and asks nothing. Who blocked decides, read from the board's log, since a hold doesn't say whose it is.
import { actorKind, type Board, type By, type Task } from '@openmuster/muster'
import { plain, settled } from './text.ts'
import { titleOf } from './brief.ts'
import { redact } from './redact.ts'
import { boardOf, openJobsIfAny, type Job } from './jobs.ts'
import { APPROVAL, routeOf } from './routing.ts'

export const ASKED = 'needs_input'

/** Whether a task is held for an answer: blocked with kind `needs_input`, by whoever. */
export const heldForAnswer = (task: Pick<Task, 'state' | 'hold'> | null | undefined): boolean => !!task && task.state === 'blocked' && task.hold?.kind === ASKED

/**
 * Whether a task asks the person something: held for an answer by an agent (anyone writing under a profile, the
 * person's own or another principal's). A person's block, the person's own or another's, is a task on hold.
 */
export const asks = (task: Pick<Task, 'state' | 'hold'>, blockedBy: By | null): boolean => heldForAnswer(task) && blockedBy !== null && actorKind(blockedBy) === 'agent'

/** The latest block of a task that may ask the owner (`needs_input`, or an approval hold): who put it on, where it is in the log, and when. */
export type Ask = { by: By; seq: number; at: string; kind: string }

/**
 * Every task's latest `needs_input` block, kept in memory per board and read on from where it stopped, so a
 * snapshot or Activity reads only what the log gained since the last look, never a task's history again.
 * `open`: the tasks whose latest state change was that block, as far as the log says: what may still be asking.
 */
type AskIndex = { cursor: number; claimed: Map<number, string>; asked: Map<number, Ask>; open: Set<number>; reading: Promise<void> }

/** The state changes that end a `needs_input` hold, besides another block. */
const MOVES = ['task.ready', 'task.waiting', 'task.claimed', 'task.completed', 'task.failed', 'task.canceled', 'task.released', 'task.expired', 'task.reopened', 'task.verifying', 'task.verified']
/** How many events one read of the log takes. */
const PAGE = 1000

const indexes = new WeakMap<Board, AskIndex>()

/** The board's asks, read up to where the log stands now. One read of the log at a time per board. */
export async function askIndex(team: Board): Promise<AskIndex> {
  let index = indexes.get(team)
  if (!index) {
    index = { cursor: 0, claimed: new Map(), asked: new Map(), open: new Set(), reading: Promise.resolve() }
    indexes.set(team, index)
  }
  const at = index
  at.reading = at.reading.catch(() => {}).then(async () => {
    for (;;) {
      const page = await team.events({ after: at.cursor, filter: { types: ['task.blocked', ...MOVES] }, limit: PAGE })
      for (const event of page.events) {
        const id = (event.data as { id?: unknown }).id
        if (typeof id !== 'number') continue
        if (event.type === 'task.claimed') at.claimed.set(id, event.at)
        else at.claimed.delete(id)
        const kind = (event.data as { kind?: unknown }).kind
        if (event.type === 'task.blocked' && (kind === ASKED || kind === APPROVAL)) {
          at.asked.set(id, { by: event.by, seq: event.seq, at: event.at, kind })
          at.open.add(id)
        } else at.open.delete(id)
      }
      at.cursor = page.cursor
      if (page.events.length < PAGE) return
    }
  })
  await at.reading
  return at
}

/** Who last blocked a task for an answer, from the board's log: null when the log has no such block. */
export async function blockedBy(team: Board, id: number): Promise<By | null> {
  return (await askIndex(team)).asked.get(id)?.by ?? null
}

/**
 * The jobs open now on this board, read once per call and only when a hold needs one, so a board with nothing held
 * reads no file, and an unreadable state folder means no job: the owner is asked, which fails toward being seen. A
 * job on another board is never this board's: its task ids name that board's tasks.
 */
const jobsOf = (board: string, env: Record<string, string | undefined>): (() => Job[]) => {
  let jobs: Job[] | null = null
  return () => (jobs ??= (() => { try { return openJobsIfAny(board, env) } catch { return [] } })())
}

/**
 * Whether a held task is a question for the owner, and not for lead. A `needs_input` block by an agent is one
 * wherever it is, once routed to the owner. An approval hold is one only for a task in a job, once routed to the
 * owner: boards carry many approval holds outside any job, and those have never been the owner's to answer.
 */
function forOwner(task: Pick<Task, 'id' | 'state' | 'hold'>, ask: Ask, jobs: () => Job[], now: number): boolean {
  if (task.state !== 'blocked' || task.hold?.kind !== ask.kind) return false
  if (ask.kind !== APPROVAL && !asks(task, ask.by)) return false
  const job = jobs().find((entry) => entry.tasks.some((held) => held.id === task.id)) ?? null
  if (ask.kind === APPROVAL && job === null) return false
  // A person's approval hold is the owner's own, never lead's: it shows at once, as it did before lead.
  if (actorKind(ask.by) !== 'agent') return true
  return routeOf({ kind: ask.kind, job, taskId: task.id, askedAt: ask.at, now }) === 'owner'
}

/** Whether a task is still held by the block the log says, whoever that is for: if not, it isn't read again. */
const stillHeld = (task: Pick<Task, 'state' | 'hold'> | null | undefined, ask: Ask): task is Pick<Task, 'state' | 'hold'> => !!task && task.state === 'blocked' && task.hold?.kind === ask.kind && (ask.kind === APPROVAL || actorKind(ask.by) === 'agent')

/** A task asking the person something, who asked (an actor's whole ID), and which block asked it (its place in the log). */
export type Asking = { id: number; by: string; seq: number }

export const actorOf = (by: By): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)

/** Of these tasks, those that ask the person something, and who asked each. No read of the log beyond what is new. */
export async function asking(team: Board, tasks: readonly (Pick<Task, 'id' | 'state' | 'hold'> | null | undefined)[], env: Record<string, string | undefined> = process.env, now: number = Date.now()): Promise<Asking[]> {
  const held = [...new Map(tasks.filter((task): task is Pick<Task, 'id' | 'state' | 'hold'> => !!task && task.state === 'blocked' && (task.hold?.kind === ASKED || task.hold?.kind === APPROVAL)).map((task) => [task.id, task])).values()]
  if (held.length === 0) return []
  const index = await askIndex(team)
  const jobs = jobsOf(await boardOf(team), env)
  const found: Asking[] = []
  for (const task of held) {
    const ask = index.asked.get(task.id)
    if (ask && forOwner(task, ask, jobs, now)) found.push({ id: task.id, by: actorOf(ask.by), seq: ask.seq })
  }
  return found
}

/** Whether `seq` is still the block a task is held by: an answer to an older question, replaced since, is not. */
export async function stillAsked(team: Board, id: number, seq: number): Promise<boolean> {
  return (await askIndex(team)).asked.get(id)?.seq === seq
}

/** A question waiting for the person, as Activity lists it. `at`: when it was asked. */
export type Question = { approval?: true; id: number; channel: string; title: string; question: string | null; by: string; at: string; seq: number }

/**
 * Every question on the board waiting for the person, the latest asked first: the tasks the log says may still be
 * held for an answer, each read as it is now. However many tasks are parked or blocked otherwise, none is left out.
 */
export async function questions(team: Board, env: Record<string, string | undefined> = process.env, now: number = Date.now()): Promise<Question[]> {
  const index = await askIndex(team)
  const jobs = jobsOf(index.open.size > 0 ? await boardOf(team) : '', env)
  const out: Question[] = []
  for (const id of [...index.open].sort((a, b) => index.asked.get(b)!.seq - index.asked.get(a)!.seq)) {
    const ask = index.asked.get(id)!
    // Approval holds count whoever blocked them, as the work supervisor places them; a `needs_input` needs an agent blocker.
    if (ask.kind === ASKED && actorKind(ask.by) !== 'agent') continue
    // A job-less approval is never listed, so it costs no read of its thread. It stays open: its task may join a job.
    if (ask.kind === APPROVAL && !jobs().some((job) => job.tasks.some((held) => held.id === id))) continue
    // Its first message and its task as they are now, without its replies: none comes after the last ID there is.
    const read = await team.readThread({ id, after: Number.MAX_SAFE_INTEGER }).catch(() => null)
    if (!read) continue
    const task = read.task
    if (!stillHeld(task, ask)) {
      // Read, and not asking: the log moved it some way the index doesn't follow. It isn't read again.
      index.open.delete(id)
      continue
    }
    // Held, but for lead: it stays open, to be listed once lead escalates it or the time runs out.
    if (!forOwner(task, ask, jobs, now)) continue
    const { message } = read
    out.push({ ...(ask.kind === APPROVAL ? { approval: true as const } : {}), id, channel: message.channel, title: titleOf(plain(settled(message.text, message.mentions), (actor) => actor.split('+').at(-1) ?? actor)), question: task.hold?.reason == null ? null : redact(task.hold.reason), by: actorOf(ask.by), at: ask.at, seq: ask.seq })
  }
  return out
}
