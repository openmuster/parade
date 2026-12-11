// What `host.ts` starts beside the watchers for approved work: a local `mu serve` over the board for the workers
// (spec section 12.1), and the supervisor, fed every board event. It starts only when the page asks for parade's
// key on this machine too (PARADE_KEY_LOCAL, which `pnpm dev` sets: lib/key.ts), since a sandboxed worker can reach
// the page on 127.0.0.1. While it runs, a record (lib/host-record.ts), which also has any page reading this state
// folder ask for the key on this machine (lib/guard.ts), whoever started it. The record in the state folder says where its serve is and which board it runs
// work on, so `pnpm job start` can tell a host that runs work from one that doesn't, and refuse a job for another
// board. The record never holds the token. Any board runs work: the serve and every `mu` the engine runs over the
// board's folder are given muster's `--board` (MUSTER_BOARD, default `main`).
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { stateDir } from './activity.ts'
import { hostRecord } from './host-record.ts'
import { revokeToken, startServe, tokenId, type Served } from './serve.ts'
import { boardOf, jobsDir, loadJob, unboundJobs } from './jobs.ts'
import { muRefusal } from './start-refusals.ts'
import { alive, muSpawn, supervisor, type Spawn, type Supervisor } from './supervisor.ts'

type Env = Record<string, string | undefined>

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** The port of the workers' `mu serve`. */
export const SERVE_PORT = 4313
/** How often the board's new events are read and handed to the supervisor. */
const TAIL_MS = 250

export type Engine = { served: Served; supervisor: Supervisor; stop(): Promise<void> }

/** Where each task's clone goes: PARADE_WORKTREES, or ~/scratch/parade/worktrees. */
export const worktreeRootOf = (env: Env): string => env.PARADE_WORKTREES ?? join(homedir(), 'scratch', 'parade', 'worktrees')

export { hostRecord }

/**
 * Removes the host record only while it is still this host's own: a host that outlives its replacement (a slow stop)
 * must not delete the record of the host now running, or `pnpm job start` would find no host.
 */
function dropOwnRecord(record: string, mine: string): void {
  try {
    if (readFileSync(record, 'utf8') === mine) rmSync(record, { force: true })
  } catch {
    // No record: nothing to remove.
  }
}

/**
 * The ids of the serve tokens hosts made, to revoke once no run can still use them, kept per board (as boardOf names
 * it): a token is its board's, and a host on another board can't revoke it. Never a token. A token isn't revoked
 * when its host stops: a run that host started outlives it, and its `mu run` needs the token to finish. Each run's
 * record names the token it was started with; when the last live run holding an earlier token ends, that token is
 * revoked, and every start on the same board revokes the earlier tokens no live run holds, as a backstop.
 */
export const tokensFile = (env?: Env): string => join(stateDir(env), 'serve-tokens.json')

const TOKEN_ID = /^[A-Za-z0-9_-]+$/

/**
 * The key of ids kept from the file's first form, one array for every board: a board's key is the real path of its
 * file, so it is never this. Every board's start tries to revoke them (revokeEarlier), and the file keeps them until
 * one is revoked.
 */
export const LEGACY = 'legacy'

const validIds = (ids: unknown): string[] => (Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && TOKEN_ID.test(id)) : [])

/** Every board's ids, as the file has them; anything else in it is dropped. An array, the file's first form, is LEGACY's. */
function allTokenIds(env: Env): Record<string, string[]> {
  try {
    const kept = JSON.parse(readFileSync(tokensFile(env), 'utf8')) as unknown
    if (Array.isArray(kept)) return validIds(kept).length > 0 ? { [LEGACY]: validIds(kept) } : {}
    if (kept === null || typeof kept !== 'object') return {}
    return Object.fromEntries(Object.entries(kept).map(([board, ids]) => [board, validIds(ids)]))
  } catch {
    return {}
  }
}

const tokenIds = (env: Env, board: string): string[] => allTokenIds(env)[board] ?? []

function keepTokenIds(env: Env, board: string, ids: string[]): void {
  const file = tokensFile(env)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const all = allTokenIds(env)
  if (ids.length === 0) delete all[board]
  else all[board] = [...new Set(ids)]
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(all)}\n`, { mode: 0o600 })
  renameSync(tmp, file)
}

/** The guard the check runs before anything installs, by its absolute path. */
export const GUARD = join(ROOT, 'lib', 'check-guard.ts')

/**
 * The test hook: PARADE_WORKER_COMMAND, a JSON array of words run in place of `--agent claude`, so a test or a
 * scratch run can use a fixture agent. Honoured only with PARADE_JOB_TEST=1 as well; otherwise ignored, and said.
 */
export function workerCommand(env: Env, log: (line: string) => void): string[] | null {
  const text = env.PARADE_WORKER_COMMAND
  if (!text) return null
  if (env.PARADE_JOB_TEST !== '1') {
    log('PARADE_WORKER_COMMAND is ignored: it is a test hook, honoured only with PARADE_JOB_TEST=1. Workers run Claude.')
    return null
  }
  try {
    const words = JSON.parse(text) as unknown
    if (Array.isArray(words) && words.length > 0 && words.every((word) => typeof word === 'string' && word !== '')) return words as string[]
  } catch {}
  log('PARADE_WORKER_COMMAND is ignored: it must be a JSON array of words, such as ["bash", "agent.sh"]')
  return null
}

/** A spawn that runs `words` in place of `--agent claude`, everything else of the argv as the supervisor built it. */
const swapAgent = (spawn: Spawn, words: string[]): Spawn => (argv, env, run) => {
  const at = argv.indexOf('--agent')
  const swapped = at === -1 ? argv : [...argv.slice(0, at), ...argv.slice(at + 2), '--', ...words]
  return spawn(swapped, env, run)
}

/** Whether something already listens on the port: a serve that a killed host left, say. */
const taken = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(true))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(false)))
  })

/**
 * Starts the workers' serve and the supervisor, or says why not and resolves null: the host then works as before,
 * watchers and all, and runs no approved work. `dir`: the board's folder.
 */
export async function startEngine(opts: { team: Board; dir: string; env?: Env; port?: number; mu?: string; worktreeRoot?: string; log?: (line: string) => void; sweepMs?: number }): Promise<Engine | null> {
  const env = opts.env ?? process.env
  const log = opts.log ?? ((line: string) => void process.stderr.write(`parade: ${line}\n`))
  const port = opts.port ?? SERVE_PORT
  const notRun = (why: string): null => {
    log(`approved work isn't run: ${why}`)
    return null
  }
  if (env.PARADE_KEY_LOCAL !== '1' || !env.PARADE_KEY) {
    return notRun('the page must ask for the key on this machine too. Start parade with `pnpm dev`, or set PARADE_KEY and PARADE_KEY_LOCAL=1 for both the page and the host')
  }
  const name = env.MUSTER_BOARD || 'main'
  let here: string
  try {
    here = await boardOf(opts.team)
  } catch (error) {
    return notRun(`the board can't be read: ${(error as Error).message}`)
  }
  if (await taken(port)) return notRun(`port ${port} is taken, perhaps by a mu serve a host that was killed left behind. Stop it, then restart the host`)
  let served: Served
  try {
    served = await startServe({ dir: opts.dir, board: name, port, mu: opts.mu, log })
  } catch (error) {
    return notRun(`mu serve didn't start: ${(error as Error).message}`)
  }
  const worktreeRoot = opts.worktreeRoot ?? worktreeRootOf(env)
  mkdirSync(worktreeRoot, { recursive: true, mode: 0o700 })
  // Sandboxed runs need a mu no worker can write; say so at start rather than at each refused run.
  const noMu = muRefusal(env.PATH, [ROOT, worktreeRoot], 'the version in package.json')
  if (noMu) log(`sandboxed work won't start: ${noMu}`)
  const mu = opts.mu ?? join(ROOT, 'node_modules', '.bin', 'mu')
  const words = workerCommand(env, log)
  const spawn = words ? swapAgent(muSpawn({ mu, cwd: worktreeRoot }), words) : undefined
  if (words) log(`PARADE_JOB_TEST: workers run ${JSON.stringify(words)} in place of Claude`)
  const current = tokenId(served.token)
  const revoking: Revoking = { dir: opts.dir, name, board: here, mu: opts.mu, current, log }
  // A run ended: the token it was started with goes, if it is an earlier host's and no live run holds it any more.
  const onRunEnded = (token: string | undefined): void => {
    if (token === undefined || token === current || holders(env, here).tokens.has(token)) return
    void revoke(env, revoking, [token])
  }
  // A job saved before jobs named their board isn't any board's, and is never run: said, by name, at every start.
  for (const file of unboundJobs(env)) log(`IGNORED job file ${JSON.stringify(file)}: it isn't bound to a board, so no host runs it. Start the work again with pnpm job start`)
  const sup = supervisor({ team: opts.team, served, env, worktreeRoot, guard: GUARD, mu, log, onRunEnded, maxRuns: config.work.maxRuns, ...(spawn ? { spawn } : {}), ...(opts.sweepMs ? { sweepMs: opts.sweepMs } : {}) })

  let stopping = false
  let tail: NodeJS.Timeout | null = null
  const record = hostRecord(env)
  const mine = `${JSON.stringify({ pid: process.pid, url: served.url, board: here })}\n`
  if (current) keepTokenIds(env, here, [...tokenIds(env, here), current])
  else log("the workers' serve printed a token parade can't read the id of: it can't be revoked later")
  // Stops the supervisor's queue (live runs go on) and the tail; the serve is stopped by the caller.
  const pause = async (): Promise<void> => {
    if (tail) clearInterval(tail)
    tail = null
    dropOwnRecord(record, mine)
    await sup.stop()
  }

  // Events from here on; what came before, start() finds on the board.
  let cursor = await opts.team.head()
  let reading = false
  tail = setInterval(() => {
    if (reading) return
    reading = true
    opts.team.events({ after: cursor, limit: 1000 })
      .then(({ events, cursor: next }) => {
        cursor = next
        for (const event of events) sup.onEvent(event)
      })
      .catch((error: unknown) => log(`reading the board's events: ${(error as Error).message}`))
      .finally(() => (reading = false))
  }, TAIL_MS)
  tail.unref()

  void served.closed.then(async () => {
    if (stopping) return
    log("mu serve stopped: no more runs start, and runs going can't reach the board. Restart the host to go on.")
    await pause()
  })

  try {
    await sup.start()
  } catch (error) {
    stopping = true
    await pause()
    await served.stop()
    // No run was started with this serve's token: it goes now.
    if (current) await revoke(env, revoking, [current])
    return notRun(`the supervisor didn't start: ${(error as Error).message}`)
  }
  mkdirSync(dirname(record), { recursive: true, mode: 0o700 })
  rmSync(record, { force: true })
  writeFileSync(record, mine, { mode: 0o600 })
  log(`approved work runs: workers reach the board at ${served.url}`)
  await revokeEarlier(env, revoking)
  await revokeLegacy(env, revoking)

  return {
    served,
    supervisor: sup,
    async stop() {
      if (stopping) return
      stopping = true
      await pause()
      await served.stop()
    },
  }
}

/**
 * The serve tokens live runs hold, by their records in every job on this board, open or closed (`pnpm job stop`
 * closes a job while its runs end). `unknown`: a live run whose record names no token, as one an older host started.
 */
function holders(env: Env, board: string): { tokens: Set<string>; unknown: boolean } {
  const tokens = new Set<string>()
  let unknown = false
  for (const name of readdirSync(jobsDir(env)).filter((entry) => entry.endsWith('.json'))) {
    const job = loadJob(name.slice(0, -'.json'.length), env)
    if (job?.board !== board) continue
    for (const [task, run] of Object.entries(job?.runs ?? {})) {
      if (run.state !== 'running' || run.pid === null || !alive(run.pid, Number(task))) continue
      if (run.token) tokens.add(run.token)
      else unknown = true
    }
  }
  return { tokens, unknown }
}

/** `name`: the board's name in `dir`, for `mu --board`; `board`: its identity, as jobs and the token record name it. */
type Revoking = { dir: string; name: string; board: string; mu?: string; current: string | null; log: (line: string) => void }

/** Revokes these tokens and drops them from the record; one that couldn't be revoked stays, to be tried again. */
async function revoke(env: Env, opts: Revoking, ids: string[]): Promise<void> {
  const done = new Set<string>()
  for (const id of ids) {
    try {
      await revokeToken({ dir: opts.dir, board: opts.name, id, mu: opts.mu })
      done.add(id)
    } catch (error) {
      const said = (error as Error).message
      // A board that never made it has nothing to revoke; anything else is tried again.
      if (/no such token/i.test(said)) done.add(id)
      else opts.log(`couldn't revoke a serve token (${id}): ${said}`)
    }
  }
  keepTokenIds(env, opts.board, tokenIds(env, opts.board).filter((id) => !done.has(id)))
}

/**
 * After reconcile: the earlier hosts' serve tokens that no live run holds are revoked. A live run whose record names
 * no token may hold any of them, so then all are kept, for the next start. The current token is kept.
 */
async function revokeEarlier(env: Env, opts: Revoking): Promise<void> {
  const earlier = tokenIds(env, opts.board).filter((id) => id !== opts.current)
  if (earlier.length === 0) return
  const held = holders(env, opts.board)
  if (held.unknown) {
    opts.log(`kept ${earlier.length} earlier serve token${earlier.length === 1 ? '' : 's'}: a run an earlier host started still goes, and its record doesn't say with which`)
    return
  }
  await revoke(env, opts, earlier.filter((id) => !held.tokens.has(id)))
}

/**
 * The ids kept from the file's first form, not bound to a board: this board's start tries each one, and the file keeps
 * it until a board revokes it. One this board has no such token of is left for the board that made it.
 */
async function revokeLegacy(env: Env, opts: Revoking): Promise<void> {
  const held = holders(env, opts.board)
  const done = new Set<string>()
  for (const id of tokenIds(env, LEGACY)) {
    if (id === opts.current || held.unknown || held.tokens.has(id)) continue
    try {
      await revokeToken({ dir: opts.dir, board: opts.name, id, mu: opts.mu })
      done.add(id)
      opts.log(`revoked a serve token from before tokens were kept per board (${id})`)
    } catch (error) {
      const said = (error as Error).message
      if (!/no such token/i.test(said)) opts.log(`couldn't revoke a serve token from before tokens were kept per board (${id}): ${said}`)
    }
  }
  if (done.size > 0) keepTokenIds(env, LEGACY, tokenIds(env, LEGACY).filter((id) => !done.has(id)))
}
