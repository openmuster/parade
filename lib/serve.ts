// The board stays a file for parade's host and its watchers. Workers don't get the file: a local `mu serve` over
// the same board lets them reach it only over HTTP, and each `mu run --as <worker>` has it make a token of the
// run's own from the owner's token this serve prints. The owner's token stays with parade.
import { execFile, spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * `closed` resolves once the server has exited, however it ended, and its output is read to the end. `pid`: the
 * server's, which leads its own process group.
 */
export type Served = { url: string; token: string; pid?: number; closed: Promise<void>; stop(): Promise<void> }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4313
// How long `mu serve` gets to print its address: a second, usually, but a loaded machine has taken over ten.
const WAIT_MS = 30_000
const KILL_AFTER_MS = 3_000

/** The variables that would name another board, or a module that names its own, beside `--dir` and `--board`. */
const BOARD_VARS = ['MUSTER_DIR', 'MUSTER_BOARD', 'MUSTER_URL', 'MUSTER_TOKEN', 'MUSTER_MODULE']

/** What muster takes as a board's name: no flag, no path. */
const BOARD_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

/**
 * The board in `dir` by its name, for `mu`: muster's global `--board`, so a host on a board other than `main`
 * (MUSTER_BOARD) serves and revokes on that board. Default `main`, muster's own.
 */
function boardArgs(opts: { dir: string; board?: string }): string[] {
  const name = opts.board ?? 'main'
  if (!BOARD_NAME.test(name)) throw new Error(`not a board name: ${JSON.stringify(name)}`)
  return ['--board', name, '--dir', opts.dir]
}

/**
 * Starts `mu serve` on 127.0.0.1 over the board in `dir`, and resolves with its URL and the token it prints for
 * the owner, from the lines `export MUSTER_URL=...` and `export MUSTER_TOKEN=...`. Rejects with what `mu`
 * said on stderr if it exits first, or after 30 s (WAIT_MS), stopping it.
 */
export function startServe(opts: { dir: string; board?: string; port?: number; mu?: string; log?: (line: string) => void }): Promise<Served> {
  const mu = opts.mu ?? join(ROOT, 'node_modules', '.bin', 'mu')
  const log = opts.log ?? ((line: string) => void process.stderr.write(`parade: ${line}\n`))
  const env = { ...process.env }
  for (const name of BOARD_VARS) delete env[name]
  // Its own process group, so stop() reaches whatever a wrapper that doesn't exec started, not only the wrapper.
  // stdio stays piped and the child isn't unref'd: parade waits on it, and kills the group when it exits itself.
  const child = spawn(mu, ['serve', '--port', String(opts.port ?? PORT), '--print-token', ...boardArgs(opts)], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  const signalGroup = (signal: NodeJS.Signals): void => {
    if (child.pid === undefined) return
    try {
      process.kill(-child.pid, signal)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      // ESRCH: the group is gone already. EPERM: macOS says so for a group that ended while its leader is a zombie
      // not yet reaped, which happens under load; nothing of ours is left in it to signal.
      if (code === 'EPERM') log(`mu serve: ${signal} to its process group answered EPERM; taken as the group being gone`)
      else if (code !== 'ESRCH') throw error
    }
  }
  // If parade exits, by process.exit or its signal handlers, the server goes with it. A SIGKILLed parade can't do this.
  // Nor does it reach a group member that closed its pipes but kept running: if parade exits without stop(), that one is orphaned.
  const onHostExit = (): void => signalGroup('SIGKILL')
  if (child.pid !== undefined) process.once('exit', onHostExit)
  // 'close' comes once the child has exited and every holder of its stdout and stderr, a grandchild included, has let go.
  // A child that failed to start emits 'error' and may never emit 'close'.
  // Once it has closed, the group's pid is no longer ours: it may come to lead an unrelated group, so nothing signals it.
  let done = false
  const closed = new Promise<void>((resolve) => {
    child.once('close', () => resolve())
    child.once('error', () => resolve())
  }).then(() => {
    done = true
    process.removeListener('exit', onHostExit)
  })
  const stop = async (): Promise<void> => {
    if (child.pid === undefined || done) return closed
    signalGroup('SIGTERM')
    // A stuck mu, or a process a wrapper started, may outlive SIGTERM and keep the port: the group gets SIGKILL.
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), KILL_AFTER_MS)))
    if ((await Promise.race([closed, late])) === 'late') signalGroup('SIGKILL')
    clearTimeout(timer)
    await closed
    // Whatever in the group let go of the pipes but lives on. Only this stop() sweeps, straight after the close it awaited.
    signalGroup('SIGKILL')
  }

  return new Promise<Served>((resolve, reject) => {
    let out = ''
    let err = ''
    let settled = false
    const settle = (result: Served | Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (result instanceof Error) {
        void stop().then(() => reject(result))
      } else resolve({ ...result, pid: child.pid, closed })
    }
    const timer = setTimeout(() => settle(new Error(`mu serve printed no token in ${WAIT_MS / 1000} s${err.trim() ? `: ${err.trim()}` : ''}`)), WAIT_MS)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    // Both streams stay read for the server's life, or a full pipe would stall it; only what comes before the token is kept.
    child.stdout.on('data', (chunk: string) => {
      if (settled) return
      out += chunk
      // Only whole lines: a chunk can end inside the token.
      const url = /^[ \t]*export MUSTER_URL=(\S+)[ \t]*\r?\n/m.exec(out)?.[1]
      const token = /^[ \t]*export MUSTER_TOKEN=(\S+)[ \t]*\r?\n/m.exec(out)?.[1]
      if (url && token) settle({ url, token, closed, stop })
    })
    child.stderr.on('data', (chunk: string) => {
      if (!settled) err += chunk
    })
    child.once('error', (error) => settle(error))
    // 'close', not 'exit': by then stderr has been read to its end.
    child.once('close', (code, signal) => settle(new Error(err.trim() || `mu serve exited (${signal ?? code}) before it printed a token`)))
  })
}

/** The id `mu token revoke` takes for a token: its `jti`. Null for anything that isn't one of muster's tokens. */
export function tokenId(token: string): string | null {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { jti?: unknown }
    return typeof claims.jti === 'string' && /^[A-Za-z0-9_-]+$/.test(claims.jti) ? claims.jti : null
  } catch {
    return null
  }
}

/**
 * Revokes a token by its id on the board named `board` in `dir`: the owner's token a serve printed, once parade is done with it, as
 * a later serve over the same board would take it (the board's key signed it). Already revoked is done. Rejects with
 * what `mu` said; `mu` answers "No such token." for an id the board never made.
 */
export function revokeToken(opts: { dir: string; board?: string; id: string; mu?: string }): Promise<void> {
  const { id } = opts
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return Promise.reject(new Error('not a token id'))
  let where: string[]
  try {
    where = boardArgs(opts)
  } catch (error) {
    return Promise.reject(error)
  }
  const env = { ...process.env }
  for (const name of BOARD_VARS) delete env[name]
  return new Promise((resolve, reject) => {
    execFile(opts.mu ?? join(ROOT, 'node_modules', '.bin', 'mu'), ['token', 'revoke', id, ...where], { env, encoding: 'utf8', timeout: 15_000 }, (error, _out, err) =>
      error ? reject(new Error(err.trim() || error.message)) : resolve(),
    )
  })
}

/** What a worker's `mu run` is given to reach the served board: its URL and the owner's token, from which `mu run` makes the run's own. */
export function workerEnv(served: Served): Record<string, string> {
  return { MUSTER_URL: served.url, MUSTER_TOKEN: served.token }
}
