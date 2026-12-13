// Work threads (spec sections 1, 2 and 12.6): New work's Enter makes the work's channel and posts the description as
// the root of its work thread there, naming lead, and records the thread here, in parade's own folder, where no agent
// writes (a label is anyone's to set who can write on the board). The record is what makes a thread a work thread:
// lib/wake.ts wakes lead to propose only in one, and Start from lead's proposal makes the job in its channel, once.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from './activity.ts'

type Env = Record<string, string | undefined>

export type WorkThread = {
  /** The root's id. */
  thread: number
  crew?: import('./roster-plan.ts').Crew
  /** The work's channel, `<current>/<slug>`, made for it at Enter. */
  channel: string
  /** The board it is on, as boardOf() names it: a thread id is a board's own. */
  board: string
  /** ISO. */
  at: string
  /** Whether Start has made its job: then never again. */
  started: boolean
}

/** Where work threads are kept, made if missing: private to the owner. */
const dir = (env?: Env): string => {
  const path = join(stateDir(env), 'work-threads')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  return path
}

/** One file per thread and board: the board's name may hold anything, so it is hashed. */
const name = (board: string, thread: number): string => `${createHash('sha256').update(board).digest('hex').slice(0, 16)}-${thread}`

/** Records a new work thread. */
export function saveWorkThread(record: Omit<WorkThread, 'started'>, env?: Env): void {
  const path = join(dir(env), `${name(record.board, record.thread)}.json`)
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`
  writeFileSync(tmp, `${JSON.stringify({ thread: record.thread, crew: record.crew, channel: record.channel, board: record.board, at: record.at })}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

/** The work thread `thread` on `board`, if parade made it one; null for any other thread, or a record of the wrong shape. */
export function workThreadOf(board: string, thread: number, env?: Env): WorkThread | null {
  if (!Number.isSafeInteger(thread) || thread < 1) return null
  const base = join(dir(env), name(board, thread))
  try {
    const record = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as Partial<WorkThread> | null
    if (record === null || typeof record !== 'object' || record.thread !== thread || record.board !== board || typeof record.channel !== 'string' || typeof record.at !== 'string') return null
    let started = true
    try {
      readFileSync(`${base}.started`)
    } catch {
      started = false
    }
    return { thread, crew: record.crew, channel: record.channel, board, at: record.at, started }
  } catch {
    return null
  }
}

/**
 * Marks the work thread started, once: true for the one caller that made the mark, false for every other, at the
 * same time or later. The mark is a file made only if new.
 */
export function claimWorkStart(board: string, thread: number, env?: Env): boolean {
  try {
    writeFileSync(join(dir(env), `${name(board, thread)}.started`), `${new Date().toISOString()}\n`, { flag: 'wx', mode: 0o600 })
    return true
  } catch {
    return false
  }
}

/** Takes the mark back: the Start that made it made nothing after all, and may be tried again. */
export function releaseWorkStart(board: string, thread: number, env?: Env): void {
  rmSync(join(dir(env), `${name(board, thread)}.started`), { force: true })
}
