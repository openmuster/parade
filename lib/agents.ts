// Who is on the board, for the Agents list: the roster's agents (parade.config.ts, never a guess from who has
// written), the agents parade doesn't start that have written (lib/roster.ts `members`), and the people. For
// each, when and where they were last heard, whether one of the roster's is working now (its activity file, as
// the thread shows it: lib/working.ts), and the task it holds. Pure, and tested plainly.

import type { FaceSource, Maker } from './maker.ts'
import type { Member } from './roster.ts'
import { show, type Activity, type Working } from './working.ts'

/** Where someone last wrote. */
export type Heard = { id: number; channel: string; thread: number; at: string }

/**
 * One row in the People and agents list. `kind`: `agent` for the roster's, `connected` for an agent parade doesn't
 * start; the page shows both as agents. `profile`: what an agent writes as. `maker`: an agent's maker, for its face. `mention`:
 * whether the composer can name them (a member of this page, not you). `working`: only ever for the roster's,
 * whose wakes parade runs. `presence`: what muster's `actors()` says of anyone: `listening` while they have a
 * wait open, else when they last called the board; null for someone muster hasn't heard from since it started
 * keeping track.
 */
export type AgentRow = {
  id: string
  name: string
  profile: string | null
  kind: 'agent' | 'connected' | 'person'
  colour: string | null
  maker: Maker | null
  /** Where its maker comes from: `seen` (parade runs it), `confirmed` (the board's owner said), `claimed` (its own word), or null. */
  source: FaceSource | null
  /** The client it says it runs in, as muster keeps the name, or null. */
  claim: string | null
  you: boolean
  mention: boolean
  last: Heard | null
  working: { thread: number; since: number } | null
  presence: Presence | null
  task: { id: number; channel: string; text: string } | null
  /** Its tasks as a queue: what it holds, what waits for it, what it finished last. */
  queue: QueueItem[]
}

/** A task in an agent's queue, queue-01's way: being done, waiting to be, or done. */
export type QueueItem = { id: number; channel: string; text: string; status: 'in_progress' | 'pending' | 'completed' }

/** Whether an agent parade doesn't start is there: a wait open now, or when it last called the board. */
export type Presence = { listening: boolean; seen: string | null }

/** How long after someone last called the board they still count as here. */
export const HERE_FOR = 5 * 60_000

/**
 * Whether someone is here now, for the dot beside them: working (a wake parade runs), listening (a wait open on
 * the board), or heard from in the last few minutes. You are always here: you are looking.
 */
export function isHere(row: Pick<AgentRow, 'you' | 'working' | 'presence'>, now: number): boolean {
  if (row.you || row.working || row.presence?.listening) return true
  const seen = row.presence?.seen ? Date.parse(row.presence.seen) : Number.NaN
  return Number.isFinite(seen) && now - seen < HERE_FOR
}

/** How long after someone last called the board an answer to their question still counts as heard. */
export const RESUMES_FOR = 2 * 60_000

/**
 * Who will receive an answer to someone's question: they `resume` on it when they have a wait open on the board
 * now, or called it in the last two minutes; else the answer waits on the board, and `seen` says when they last
 * called it (null: muster hasn't heard from them since it started keeping track).
 */
export type Receiver = { resumes: true } | { resumes: false; seen: string | null }

export function receiverOf(presence: Presence | null, now: number): Receiver {
  if (presence?.listening) return { resumes: true }
  const seen = presence?.seen ? Date.parse(presence.seen) : Number.NaN
  if (Number.isFinite(seen) && now - seen < RESUMES_FOR) return { resumes: true }
  return { resumes: false, seen: Number.isFinite(seen) ? presence!.seen : null }
}

/** What muster's `actors()` says of one actor's presence. */
export type Seen = { seen: string | null; waiting: boolean }

/** A task as the board lists it: as much as the list needs. */
export type Held = { id: number; channel: string; text: string; state: string; for?: string | null; claim: { by: { principal: string; profile: string | null }; until: string } | null }

/** How long a wake may run before what it left is taken as stale (parade.config.ts's timeout, and some). */
export const STALE = 35 * 60_000
/** How much of a task's text a row is sent. */
const TASK_TEXT = 200

const actor = (by: { principal: string; profile: string | null }): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)

/**
 * Whether one wake is still working, from its activity file's lines: the same fold the thread's own card makes.
 * Not when it said `done`, started longer ago than a wake may run, or its process is gone without saying so.
 */
export function stillWorking(lines: Activity[], now: number, alive: (pid: number) => boolean): Working | null {
  let working: Working | null = null
  let pid: number | undefined
  for (const line of lines) {
    if (line.kind === 'start') pid = line.pid
    working = show(working, '', line)
  }
  if (!working || now - working.since > STALE) return null
  return pid === undefined || alive(pid) ? working : null
}

/** The task someone holds now: claimed by them, and the claim not yet run out. The latest active, if more than one. */
export function heldBy(tasks: Held[], id: string, now: number): AgentRow['task'] {
  const held = tasks.filter((task) => task.state === 'claimed' && task.claim && actor(task.claim.by) === id && Date.parse(task.claim.until) > now).at(-1)
  return held ? { id: held.id, channel: held.channel, text: held.text.length > TASK_TEXT ? `${held.text.slice(0, TASK_TEXT - 1)}…` : held.text } : null
}

/** How many finished tasks a queue keeps: the last few, enough to see what it just did. */
export const QUEUE_DONE = 3

/**
 * An agent's tasks as a queue: the ones it holds now (being done), the open ones that wait for it by its whole ID
 * or its bare profile and nobody holds (to be done), and the last few done that were for it. In the board's order:
 * the latest active last.
 */
export function queueOf(tasks: Held[], id: string, profile: string | null, now: number): QueueItem[] {
  const held = (task: Held) => task.state === 'claimed' && task.claim !== null && Date.parse(task.claim.until) > now
  const mine = (task: Held) => task.for != null && (task.for === id || (profile !== null && task.for === profile))
  const item = (task: Held, status: QueueItem['status']): QueueItem => ({ id: task.id, channel: task.channel, text: short(task.text), status })
  const doing = tasks.filter((task) => held(task) && actor(task.claim!.by) === id).map((task) => item(task, 'in_progress'))
  const waiting = tasks.filter((task) => mine(task) && !held(task) && OPEN.has(task.state)).map((task) => item(task, 'pending'))
  const done = tasks.filter((task) => mine(task) && task.state === 'completed').slice(-QUEUE_DONE).map((task) => item(task, 'completed'))
  return [...doing, ...waiting, ...done]
}

/** The states a task waits in for someone to take it up. */
const OPEN = new Set(['waiting', 'ready', 'blocked', 'claimed'])

const short = (text: string): string => (text.length > TASK_TEXT ? `${text.slice(0, TASK_TEXT - 1)}…` : text)

/**
 * The list: the roster's agents in its order, then the agents parade doesn't start (each `connected` member, in
 * muster's order), then the people, you first. People are the board's actors with no profile; an agent that
 * isn't the roster's, yours or another principal's, is never put among the roster's.
 */
export function agentRows(given: {
  members: Member[]
  people: { id: string; handle: string }[]
  heard: (id: string) => Heard | null
  working: (profile: string) => { thread: number; since: number } | null
  /** muster's word on an actor's presence, by ID. */
  seen?: (id: string) => Seen | null
  tasks: Held[]
  now: number
}): AgentRow[] {
  const me = given.members.find((member) => member.kind === 'person')!
  const presenceOf = (id: string): Presence | null => {
    const seen = given.seen?.(id)
    return seen && (seen.waiting || seen.seen) ? { listening: seen.waiting, seen: seen.seen } : null
  }
  type Face = Pick<AgentRow, 'maker' | 'source' | 'claim'>
  const none: Face = { maker: null, source: null, claim: null }
  const row = (id: string, name: string, profile: string | null, kind: AgentRow['kind'], colour: string | null, face: Face, working: AgentRow['working'], mention: boolean): AgentRow => ({
    id, name, profile, kind, colour, maker: face.maker, source: face.source, claim: face.claim, you: id === me.id, mention, last: given.heard(id), working, presence: presenceOf(id), task: heldBy(given.tasks, id, given.now), queue: kind === 'person' ? [] : queueOf(given.tasks, id, profile, given.now),
  })
  const agents = given.members.filter((member) => member.kind === 'agent').map((member) => row(member.id, member.name, member.profile, 'agent', member.colour, member, given.working(member.profile!), true))
  // Parade doesn't run these, so it never asks whether they are working.
  const connected = given.members.filter((member) => member.kind === 'connected').map((member) => row(member.id, member.name, member.profile, 'connected', member.colour, member, null, true))
  const people = [{ id: me.id, handle: me.name }, ...given.people.filter((person) => person.id !== me.id)].map((person) => row(person.id, person.id === me.id ? me.name : person.handle, null, 'person', null, none, null, false))
  return [...agents, ...connected, ...people]
}
