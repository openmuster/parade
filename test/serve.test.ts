import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startServe, workerEnv, type Served } from '../lib/serve.ts'

const MU = join(import.meta.dirname, '..', 'node_modules', '.bin', 'mu')
const AGENT = join(import.meta.dirname, 'fixtures', 'agents', 'reply-complete.sh')

/** A port nothing listens on now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
}

let root: string
let board: string
let config: string
let served: Served | null = null
let holder: Server | null = null

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parade-serve-'))
  board = join(root, 'board')
  config = join(root, 'config')
  mkdirSync(board)
  mkdirSync(config)
  // muster's keys, claims and run logs go here, never to the user's config folder. startServe inherits it.
  vi.stubEnv('MUSTER_CONFIG', config)
  vi.stubEnv('MUSTER_DIR', undefined)
  vi.stubEnv('MUSTER_URL', undefined)
  vi.stubEnv('MUSTER_TOKEN', undefined)
})

afterEach(async () => {
  await served?.stop()
  served = null
  await new Promise<void>((resolve) => (holder ? holder.close(() => resolve()) : resolve()))
  holder = null
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

/** The environment a `mu` the test runs gets: enough to start node, and muster's config in the temp folder. No board. */
const base = (): Record<string, string> => ({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', MUSTER_CONFIG: config })

const mu = (args: string[], env: Record<string, string>): string => execFileSync(MU, args, { env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 30_000 })

describe('startServe', () => {
  it('a worker run over the served board writes as its profile, and can\'t write the board file', async () => {
    const port = await freePort()
    served = await startServe({ dir: board, port, mu: MU })
    expect(served.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/board$/)

    const owner = { ...base(), MUSTER_TOKEN: served.token }
    const created = JSON.parse(mu(['tasks', 'create', 'work', 'say hello', '--url', served.url, '--json'], owner))
    const id = String(created.task.id)

    const envOut = join(root, 'agent-env.txt')
    const cwd = join(root, 'work')
    mkdirSync(cwd)
    const env = { ...base(), ...workerEnv(served) }
    expect(env).not.toHaveProperty('MUSTER_DIR')
    mu(['run', id, '--as', 'worker', '--url', served.url, '--cwd', cwd, '--', 'bash', AGENT, MU, envOut], env)

    const thread = JSON.parse(mu(['read', id, '--url', served.url, '--json'], owner))
    expect(thread.task.state).toBe('completed')
    expect(thread.replies.find((reply: { text: string }) => reply.text === 'on it')?.by.profile).toBe('worker')

    const seen = Object.fromEntries(readFileSync(envOut, 'utf8').split('\n').filter((line) => line.includes('=')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    expect(seen).not.toHaveProperty('MUSTER_DIR')
    expect(seen.MUSTER_URL).toBe(served.url)
    expect(seen.MUSTER_TOKEN).toBeTruthy()
    expect(seen.MUSTER_TOKEN).not.toBe(served.token)
    expect(readFileSync(envOut, 'utf8')).not.toContain(served.token)

    // stop() waits for the server to let go of its port.
    await served.stop()
    served = null
    holder = createServer()
    await new Promise<void>((resolve, reject) => holder!.once('error', reject).listen(port, '127.0.0.1', resolve))
  }, 60_000)

  it('rejects with the server\'s error when the port is taken', async () => {
    const port = await freePort()
    holder = createServer()
    await new Promise<void>((resolve) => holder!.listen(port, '127.0.0.1', resolve))
    await expect(startServe({ dir: board, port, mu: MU })).rejects.toThrow(/Port \d+ is taken/)
  })

  it('stop() kills a server that ignores SIGTERM, and frees its port', async () => {
    const port = await freePort()
    served = await startServe({ dir: board, port, mu: join(import.meta.dirname, 'fixtures', 'stubborn-mu.mjs') })
    const started = Date.now()
    await served.stop()
    served = null
    expect(Date.now() - started).toBeLessThan(5_000)
    holder = createServer()
    await new Promise<void>((resolve, reject) => holder!.once('error', reject).listen(port, '127.0.0.1', resolve))
  }, 15_000)

  it('stop() reaches the server a wrapper started without exec, and frees its port', async () => {
    const port = await freePort()
    served = await startServe({ dir: board, port, mu: join(import.meta.dirname, 'fixtures', 'wrapper-mu.sh') })
    const started = Date.now()
    await served.stop()
    served = null
    expect(Date.now() - started).toBeLessThan(5_000)
    holder = createServer()
    await new Promise<void>((resolve, reject) => holder!.once('error', reject).listen(port, '127.0.0.1', resolve))
  }, 15_000)

  it('stop() sends no group signal once the server is gone, whether it died on its own or was stopped already', async () => {
    // The seam: a spy on process.kill, put on only once the server has closed. A negative pid is a process group;
    // none may be signalled after close, as that pid may by then lead an unrelated group. The spy swallows them.
    const groupSignals = (spy: { mock: { calls: unknown[][] } }): unknown[][] => spy.mock.calls.filter(([pid]) => typeof pid === 'number' && pid < 0)
    const real = process.kill.bind(process)
    const spyOnGroupSignals = () => vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => (pid < 0 ? true : real(pid, signal)))

    // Died on its own: the stand-in exits right after its token. Wait for it to be gone, then stop.
    served = await startServe({ dir: board, port: await freePort(), mu: join(import.meta.dirname, 'fixtures', 'exiting-mu.mjs') })
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    let kill = spyOnGroupSignals()
    await served.stop()
    expect(groupSignals(kill)).toEqual([])
    kill.mockRestore()

    // Stopped twice: a live server's first stop() signals and sweeps for real; the second must send nothing.
    served = await startServe({ dir: board, port: await freePort(), mu: MU })
    await served.stop()
    kill = spyOnGroupSignals()
    await served.stop()
    expect(groupSignals(kill)).toEqual([])
    served = null
  })

  it('stop() takes EPERM from a group signal as the group being gone, says so, and still frees the port', async () => {
    // macOS answers EPERM, not ESRCH, for a group that ends while its leader is a zombie; seen under load in
    // `pnpm check`. The seam: the first group SIGTERM answers EPERM, every other signal is real.
    const real = process.kill.bind(process)
    let refusedOnce = false
    const kill = vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
      if (pid < 0 && signal === 'SIGTERM' && !refusedOnce) {
        refusedOnce = true
        throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
      }
      return real(pid, signal)
    })
    const said: string[] = []
    const port = await freePort()
    served = await startServe({ dir: board, port, mu: MU, log: (line) => said.push(line) })
    await expect(served.stop()).resolves.toBeUndefined()
    served = null
    kill.mockRestore()
    expect(refusedOnce).toBe(true)
    expect(said.join('\n')).toContain('EPERM')
    holder = createServer()
    await new Promise<void>((resolve, reject) => holder!.once('error', reject).listen(port, '127.0.0.1', resolve))
  }, 15_000)

  it('closed resolves when the server exits, however it ends', async () => {
    served = await startServe({ dir: board, port: await freePort(), mu: join(import.meta.dirname, 'fixtures', 'exiting-mu.mjs') })
    await expect(Promise.race([served.closed.then(() => 'closed'), new Promise((resolve) => setTimeout(() => resolve('open'), 5_000))])).resolves.toBe('closed')
  }, 15_000)

  it('rejects when there is no mu to start', async () => {
    await expect(startServe({ dir: board, port: await freePort(), mu: join(root, 'no-mu') })).rejects.toThrow(/ENOENT/)
  })
})

describe('workerEnv', () => {
  it('is the served board\'s URL and token, and nothing else', () => {
    const fake: Served = { url: 'http://127.0.0.1:4313/api/board', token: 'mu1.x', closed: Promise.resolve(), stop: async () => {} }
    expect(workerEnv(fake)).toEqual({ MUSTER_URL: 'http://127.0.0.1:4313/api/board', MUSTER_TOKEN: 'mu1.x' })
  })
})
