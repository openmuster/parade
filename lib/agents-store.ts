// What the Agents list is worked out from: the roster (parade.config.ts), the agents and people the board has seen, where
// each last wrote (the same pass over the log as Threads and Activity), each agent's activity file while it
// works, and the tasks claimed on the board.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { actorKind, type Board } from '@openmuster/muster'
import { activityDir } from './activity.ts'
import { agentRows, STALE, stillWorking, type AgentRow } from './agents.ts'
import { involvement } from './follow-store.ts'
import { refused } from './guard.ts'
import { readState } from './reads-store.ts'
import { failed, ok } from './respond.ts'
import { members } from './roster.ts'
import type { Activity } from './working.ts'

type Env = Record<string, string | undefined>

/** The most claimed tasks looked through: muster's own largest page of tasks. */
const TASKS = 200

const living = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * The thread an agent is working on now, if any: of its activity files written to within the time a wake may
 * run, the latest one still working. A file is `<thread>-<profile>.jsonl` (lib/activity.ts).
 */
export function workingOn(dir: string, profile: string, now: number = Date.now(), alive: (pid: number) => boolean = living): { thread: number; since: number } | null {
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(`-${profile}.jsonl`) && /^\d+-/.test(name))
  } catch {
    return null
  }
  let found: { thread: number; since: number } | null = null
  for (const name of names) {
    try {
      if (now - statSync(join(dir, name)).mtimeMs > STALE) continue
      const lines = readFileSync(join(dir, name), 'utf8').split('\n').flatMap((line): Activity[] => {
        try {
          return line ? [JSON.parse(line) as Activity] : []
        } catch {
          return []
        }
      })
      const working = stillWorking(lines, now, alive)
      if (working && (!found || working.since > found.since)) found = { thread: Number(name.slice(0, name.indexOf('-'))), since: working.since }
    } catch {
      // Gone between the listing and the read.
    }
  }
  return found
}

/** The roster's agents, the agents parade doesn't start, and the board's people: where each was last heard, whether one of the roster's is working, and the task each holds. */
export async function agentList(team: Board, env: Env = process.env): Promise<{ cursor: number; rows: AgentRow[] }> {
  const { principal } = await team.whoami()
  const state = await readState(team, env)
  const index = state ? await involvement(team, state.key, state.me) : null
  const { actors } = await team.actors()
  // Each agent's queue: the open tasks (held, or waiting for someone) and, apart, the last finished, so a busy
  // day of finished work never pushes an open task out of the page muster sends.
  const [open, done] = await Promise.all([team.taskList({ state: 'open', latest: true, limit: TASKS }), team.taskList({ state: 'completed', latest: true, limit: TASKS })])
  const tasks = [...open.tasks, ...done.tasks]
  const dir = activityDir(env)
  const rows = agentRows({
    members: members(principal, actors),
    people: peopleOf(actors),
    heard: (id) => index?.heard.get(id)?.at(-1) ?? null,
    working: (profile) => workingOn(dir, profile),
    seen: (id) => {
      const actor = actors.find((entry) => entry.id === id)
      return actor ? { seen: actor.seen, waiting: actor.waiting } : null
    },
    tasks,
    now: Date.now(),
  })
  return { cursor: state?.reads.cursor ?? 0, rows }
}

/** `/api/agents`: the Agents list, read like the rest of the board. */
export async function handle(team: Board, request: Request, env: Env = process.env): Promise<Response> {
  const no = refused(request, {}, env)
  if (no) return no
  try {
    return ok(await agentList(team, env))
  } catch (error) {
    return failed(error)
  }
}

/**
 * The people on the board, by muster's one rule for who is what (`actorKind`): not the board itself, not an
 * inbound webhook, and not an agent, though each of those writes as some principal too.
 */
export const peopleOf = (actors: readonly { id: string; handle: string; principal: string; profile: string | null }[]): { id: string; handle: string }[] =>
  actors.filter((actor) => actorKind(actor) === 'person').map((actor) => ({ id: actor.id, handle: actor.handle }))
