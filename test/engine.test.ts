import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, http, type Board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '../parade.config.ts'
import { hostRecord, LEGACY, startEngine, tokensFile, workerCommand, type Engine } from '../lib/engine.ts'
import { ownerKey, pageEnv } from '../lib/key.ts'
import { refused } from '../lib/guard.ts'
import { boardOf, loadJob, saveJob } from '../lib/jobs.ts'
import { tokenId } from '../lib/serve.ts'

const MU = join(import.meta.dirname, '..', 'node_modules', '.bin', 'mu')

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
let env: Record<string, string>
let team: Board
let engine: Engine | null
let holder: Server | null
let logs: string[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parade-engine-'))
  for (const dir of ['config', 'board', 'state', 'worktrees']) mkdirSync(join(root, dir))
  vi.stubEnv('MUSTER_CONFIG', join(root, 'config'))
  vi.stubEnv('MUSTER_DIR', undefined)
  vi.stubEnv('MUSTER_URL', undefined)
  vi.stubEnv('MUSTER_TOKEN', undefined)
  env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', MUSTER_CONFIG: join(root, 'config'), PARADE_STATE: join(root, 'state'), PARADE_KEY_LOCAL: '1', PARADE_KEY: 'k'.repeat(24) }
  team = board({ dir: join(root, 'board') })
  engine = null
  holder = null
  logs = []
})

afterEach(async () => {
  await engine?.stop()
  await new Promise<void>((resolve) => (holder ? holder.close(() => resolve()) : resolve()))
  team.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const start = async (over: Record<string, string | undefined> = {}, port?: number): Promise<Engine | null> => {
  engine = await startEngine({ team, dir: join(root, 'board'), env: { ...env, ...over }, port: port ?? (await freePort()), mu: MU, worktreeRoot: join(root, 'worktrees'), log: (line) => logs.push(line) })
  return engine
}

const tokens = (): { id: string; revoked: boolean }[] =>
  (JSON.parse(execFileSync(MU, ['token', 'list', '--dir', join(root, 'board'), '--json'], { env: { PATH: env.PATH, HOME: env.HOME, MUSTER_CONFIG: env.MUSTER_CONFIG } as unknown as NodeJS.ProcessEnv, encoding: 'utf8' })) as { tokens: { id: string; revoked: boolean }[] }).tokens

describe('the key (R4)', () => {
  it('is made once, kept private in the state folder, and the same on the next start', () => {
    const key = ownerKey(env)
    expect(key).toMatch(/^[A-Za-z0-9_-]{24,}$/)
    expect(statSync(join(root, 'state', 'key')).mode & 0o777).toBe(0o600)
    expect(ownerKey(env)).toBe(key)
  })

  it('a loopback write without the key is refused while the supervisor runs', async () => {
    // What `pnpm dev` hands the page and the host when the host will run approved work.
    const page = pageEnv({ PARADE_STATE: join(root, 'state') })
    expect(page.PARADE_KEY_LOCAL).toBe('1')
    expect(page.PARADE_KEY).toBe(ownerKey(env))
    const write = (cookie?: string) => new Request('http://127.0.0.1:4310/api/act', { method: 'POST', headers: { host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310', ...(cookie ? { cookie } : {}) } })
    expect(refused(write(), { write: true }, page)?.status).toBe(401)
    expect(refused(write('parade_key=wrong'), { write: true }, page)?.status).toBe(401)
    expect(refused(write(`parade_key=${page.PARADE_KEY}`), { write: true }, page)).toBeNull()
    // Without the host's work, this machine stays keyless, as before.
    expect(refused(write(), { write: true }, { PARADE_STATE: join(root, 'state') })).toBeNull()

    // And the supervisor runs only when the page asks for the key.
    expect(await start({ PARADE_KEY_LOCAL: undefined })).toBeNull()
    expect(logs.join('\n')).toContain('PARADE_KEY_LOCAL')
    expect(existsSync(hostRecord(env))).toBe(false)
    expect(await start({ PARADE_KEY: undefined })).toBeNull()
  })

  it('asks for the key on loopback while a live host runs work, however the page was started (I5)', async () => {
    // A page started on its own (`pnpm dev:web`, any port): no PARADE_KEY_LOCAL, and perhaps no key at all.
    const page = { PARADE_STATE: join(root, 'state') }
    const at = (port: number, method = 'POST') => new Request(`http://127.0.0.1:${port}/api/act`, { method, headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` } })
    expect(refused(at(4310), { write: true }, page)).toBeNull()
    // The host's record, naming a live pid: every request needs the key, reads too, on any port.
    writeFileSync(hostRecord(env), `${JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:4313', board: 'b' })}\n`)
    for (const port of [4310, 3000]) {
      expect(refused(at(port), { write: true }, page)?.status).toBe(401)
      expect(refused(at(port, 'GET'), {}, page)?.status).toBe(401)
    }
    const keyed = { ...page, PARADE_KEY: 'k'.repeat(24) }
    expect(refused(new Request('http://127.0.0.1:4310/api/act', { method: 'POST', headers: { host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310', cookie: `parade_key=${'k'.repeat(24)}` } }), { write: true }, keyed)).toBeNull()
    // A record a dead host left, or one that names no pid: as before.
    const gone = spawn(process.execPath, ['-e', ''])
    await new Promise((done) => gone.once('exit', done))
    writeFileSync(hostRecord(env), `${JSON.stringify({ pid: gone.pid, url: 'x', board: 'b' })}\n`)
    expect(refused(at(4310), { write: true }, page)).toBeNull()
    writeFileSync(hostRecord(env), '{"pid":"1"}\n')
    expect(refused(at(4310), { write: true }, page)).toBeNull()
  })
})

describe('the engine', () => {
  it("on stop leaves a newer host's record alone: only its own is removed", async () => {
    const started = await start({}, await freePort())
    expect(started).not.toBeNull()
    // A newer host took over the state folder while this one was still stopping.
    const newer = `${JSON.stringify({ pid: process.pid + 1, url: 'http://127.0.0.1:1/api/board', board: 'x' })}\n`
    writeFileSync(hostRecord(env), newer)
    await started!.stop()
    engine = null
    expect(readFileSync(hostRecord(env), 'utf8')).toBe(newer)
  })

  it('starts mu serve and the supervisor, says so in its record, and on stop removes it and keeps the token (R24)', async () => {
    const port = await freePort()
    const started = await start({}, port)
    expect(started).not.toBeNull()
    const record = JSON.parse(readFileSync(hostRecord(env), 'utf8')) as { pid: number; url: string; board: string }
    // The board it runs work on, as jobs name it: `pnpm job start` refuses a job for any other.
    expect(record).toEqual({ pid: process.pid, url: `http://127.0.0.1:${port}/api/board`, board: await boardOf(team) })
    expect(statSync(hostRecord(env)).mode & 0o777).toBe(0o600)
    expect(readFileSync(hostRecord(env), 'utf8')).not.toContain('mu1.')
    expect(tokens().filter((token) => !token.revoked)).toHaveLength(1)

    await started!.stop()
    engine = null
    expect(existsSync(hostRecord(env))).toBe(false)
    // A run that outlives the host may still use it: it is revoked by the next start, once nothing can.
    expect(tokens().filter((token) => !token.revoked)).toHaveLength(1)
    // The port is free again.
    await new Promise<void>((resolve, reject) => {
      const probe = createServer().once('error', reject).listen(port, '127.0.0.1', () => probe.close(() => resolve()))
    })
  }, 60_000)

  it('revokes the earlier host\'s token at the next start when no run of it lives on, and keeps the new one (R24)', async () => {
    const first = await start()
    const old = tokenId(first!.served.token)
    await first!.stop()
    const second = await start()
    const now = tokenId(second!.served.token)
    const listed = tokens()
    expect(listed.find((token) => token.id === old)?.revoked).toBe(true)
    expect(listed.find((token) => token.id === now)?.revoked).toBe(false)
    // What is recorded is ids to revoke, never a token, and private.
    expect(readFileSync(join(root, 'state', 'serve-tokens.json'), 'utf8')).not.toContain('mu1.')
    // Kept per board: a host on another board can't revoke them, and doesn't drop them.
    expect(Object.keys(JSON.parse(readFileSync(join(root, 'state', 'serve-tokens.json'), 'utf8')) as object)).toEqual([await boardOf(team)])
    expect(statSync(join(root, 'state', 'serve-tokens.json')).mode & 0o777).toBe(0o600)
  }, 60_000)

  it('keeps the earlier host\'s token while a run it started lives on, adopted by the next host (R24)', async () => {
    const first = await start()
    const old = tokenId(first!.served.token)
    await first!.stop()
    // A run the first host started, still going: what the supervisor checks a pid against is its command line. Its
    // task is on the board, with nothing from outside in its thread, so a full-access run is left to go on.
    const id = (await team.taskCreate({ channel: 'work', text: 'outlives its host' })).task.id
    const standIn = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'run', String(id)], { detached: true, stdio: 'ignore' })
    try {
      saveJob({ id: 'job-t1-abcd', board: await boardOf(team), channel: 'work', repo: root, base: 'x', access: 'full', hosts: [], budget: 1, timeout: '5m', questions: 'owner', tasks: [{ id, worker: 'worker', check: null }], card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: { [id]: { pid: standIn.pid!, run: 1, state: 'running' } }, escalated: [], closed: false }, env)
      await start()
      expect(logs.join('\n')).toContain('is still going')
      expect(tokens().find((token) => token.id === old)?.revoked).toBe(false)
    } finally {
      try { process.kill(-standIn.pid!, 'SIGKILL') } catch {}
    }
  }, 60_000)

  it('revokes an earlier host\'s token when the last run holding it ends, and not before (security review)', async () => {
    // The `mu` the engine runs, wrapped so the test sees each command it was given.
    const said = join(root, 'mu.log')
    const wrapped = join(root, 'mu')
    writeFileSync(wrapped, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${said}'\nexec '${MU}' "$@"\n`)
    chmodSync(wrapped, 0o755)
    const revoked = () => (existsSync(said) ? readFileSync(said, 'utf8') : '').split('\n').filter((line) => line.startsWith('token revoke ')).map((line) => line.split(' ')[2])
    // The task is ready once its run ends, and is started again: by the fixture, which gives its claim straight back.
    const hook = { PARADE_JOB_TEST: '1', PARADE_WORKER_COMMAND: JSON.stringify(['bash', join(import.meta.dirname, 'fixtures', 'agents', 'ask-then-complete.sh'), MU, '0', 'leave']) }
    const begin = async () => (engine = await startEngine({ team, dir: join(root, 'board'), env: { ...env, ...hook }, port: await freePort(), mu: wrapped, worktreeRoot: join(root, 'worktrees'), log: (line) => logs.push(line) }))
    const first = await begin()
    const old = tokenId(first!.served.token)!
    await first!.stop()
    // A run the first host started with its token, still going: the supervisor knows a run's pid by its command line.
    const id = (await team.taskCreate({ channel: 'work', text: 'outlives its host' })).task.id
    const standIn = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'run', String(id)], { detached: true, stdio: 'ignore' })
    try {
      saveJob({ id: 'job-t2-abcd', board: await boardOf(team), channel: 'work', repo: root, base: 'x', access: 'full', hosts: [], budget: 1, timeout: '5m', questions: 'owner', tasks: [{ id, worker: 'worker', check: null }], card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: { [id]: { pid: standIn.pid!, run: 1, state: 'running', token: old } }, escalated: [], closed: false }, env)
      const second = await begin()
      // Adopted, and still holding the token: kept.
      expect(logs.join('\n')).toContain('is still going')
      expect(revoked()).not.toContain(old)
      process.kill(-standIn.pid!, 'SIGKILL')
      const end = Date.now() + 20_000
      // Until the board has it revoked, not only until `mu token revoke` was started: under load the two differ.
      while (!(revoked().includes(old) && tokens().find((token) => token.id === old)?.revoked) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 200))
      expect(logs.join('\n')).toContain(`#${id} run 1 exited with a code nobody saw`)
      expect(revoked()).toEqual([old])
      expect(tokens().find((token) => token.id === old)?.revoked).toBe(true)
      expect(tokens().find((token) => token.id === tokenId(second!.served.token))?.revoked).toBe(false)
    } finally {
      try { process.kill(-standIn.pid!, 'SIGKILL') } catch {}
    }
  }, 60_000)

  it('revokes the ids of the token file\'s first form, one array for every board, and keeps them until revoked (security review)', async () => {
    // The file as it was before tokens were kept per board: one array. Its ids are this board's, or another's.
    const made = await team.backend.tokens.create({ ttl: 3600 })
    mkdirSync(join(root, 'state'), { recursive: true })
    writeFileSync(tokensFile(env), `${JSON.stringify([made.record.id, 'elsewhere1'])}\n`)
    const running = await start()
    expect(running).not.toBeNull()
    expect(tokens().find((token) => token.id === made.record.id)?.revoked).toBe(true)
    expect(logs.join('\n')).toContain(`revoked a serve token from before tokens were kept per board (${made.record.id})`)
    // The one this board never made stays, for the board that did; the current host's is this board's.
    const kept = JSON.parse(readFileSync(tokensFile(env), 'utf8')) as Record<string, string[]>
    expect(kept[LEGACY]).toEqual(['elsewhere1'])
    expect(kept[await boardOf(team)]).toEqual([tokenId(running!.served.token)])
  }, 60_000)

  it('names, at start, a job file bound to no board, and runs nothing of it (security review)', async () => {
    const id = (await team.taskCreate({ channel: 'work', text: 'from before boards' })).task.id
    mkdirSync(join(root, 'state', 'jobs'), { recursive: true })
    const old = { id: 'job-t9-abcd', channel: 'work', repo: root, base: 'x', access: 'full', hosts: [], budget: 1, timeout: '5m', questions: 'owner', tasks: [{ id, worker: 'worker', check: null }], card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false }
    writeFileSync(join(root, 'state', 'jobs', 'job-t9-abcd.json'), JSON.stringify(old))
    expect(await start()).not.toBeNull()
    expect(logs.join('\n')).toContain('IGNORED job file "job-t9-abcd.json": it isn\'t bound to a board')
    // Not migrated, and not run.
    expect(JSON.parse(readFileSync(join(root, 'state', 'jobs', 'job-t9-abcd.json'), 'utf8'))).toEqual(old)
    expect(loadJob('job-t9-abcd', env)).toBeNull()
    expect(logs.join('\n')).not.toContain(`#${id} run 1 started`)
  }, 60_000)

  it('runs no more at once than config.work.maxRuns (I7)', async () => {
    const id = (await team.taskCreate({ channel: 'work', text: 'waits for a slot' })).task.id
    saveJob({ id: 'job-t8-abcd', board: await boardOf(team), channel: 'work', repo: root, base: 'x', access: 'full', hosts: [], budget: 1, timeout: '5m', questions: 'owner', tasks: [{ id, worker: 'worker', check: null }], card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false }, env)
    const was = config.work.maxRuns
    config.work.maxRuns = 0
    try {
      // A fixture in place of Claude, should anything start.
      expect(await start({ PARADE_JOB_TEST: '1', PARADE_WORKER_COMMAND: JSON.stringify(['true']) })).not.toBeNull()
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(logs.join('\n')).not.toContain(`#${id} run 1 started`)
      expect((await team.task(id))?.state).toBe('ready')
    } finally {
      config.work.maxRuns = was
    }
  }, 60_000)

  it('revokes its token at once when the supervisor fails to start (security review)', async () => {
    // A file where the jobs folder should be: the supervisor can't read its jobs.
    writeFileSync(join(root, 'state', 'jobs'), 'not a folder')
    expect(await start()).toBeNull()
    expect(logs.join('\n')).toContain("the supervisor didn't start")
    expect(tokens().every((token) => token.revoked)).toBe(true)
    expect(tokens()).toHaveLength(1)
  }, 60_000)

  it('starts no supervisor when the port is taken, say by a serve a killed host left', async () => {
    const port = await freePort()
    holder = createServer()
    await new Promise<void>((resolve) => holder!.listen(port, '127.0.0.1', resolve))
    expect(await start({}, port)).toBeNull()
    expect(logs.join('\n')).toContain(String(port))
    expect(existsSync(hostRecord(env))).toBe(false)
  }, 60_000)

  it('runs work on a board other than main: its serve serves that board, and every mu over the folder names it (I4, R28)', async () => {
    const said = join(root, 'mu.log')
    const wrapped = join(root, 'mu')
    writeFileSync(wrapped, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${said}'\nexec '${MU}' "$@"\n`)
    chmodSync(wrapped, 0o755)
    const other = board({ dir: join(root, 'board'), name: 'other' })
    try {
      const made = (await other.taskCreate({ channel: 'work', text: 'on the other board' })).task.id
      const begin = async () => (engine = await startEngine({ team: other, dir: join(root, 'board'), env: { ...env, MUSTER_BOARD: 'other' }, port: await freePort(), mu: wrapped, worktreeRoot: join(root, 'worktrees'), log: (line) => logs.push(line) }))
      const first = await begin()
      expect(first).not.toBeNull()
      expect((JSON.parse(readFileSync(hostRecord(env), 'utf8')) as { board: string }).board).toBe(await boardOf(other))
      // What workers reach is the other board: its task is there.
      const served = board({ backend: http({ url: first!.served.url, token: first!.served.token }) })
      try {
        expect((await served.task(made))?.channel).toBe('work')
      } finally {
        served.close()
      }
      // The next start revokes the first one's token on the same board.
      await first!.stop()
      await begin()
      const lines = readFileSync(said, 'utf8').split('\n').filter(Boolean)
      expect(lines.filter((line) => line.startsWith('serve ')).every((line) => line.includes('--board other --dir '))).toBe(true)
      expect(lines.filter((line) => line.startsWith('token revoke ')).length).toBeGreaterThan(0)
      expect(lines.filter((line) => line.startsWith('token revoke ')).every((line) => line.includes('--board other --dir '))).toBe(true)
    } finally {
      await engine?.stop()
      engine = null
      other.close()
    }
  }, 60_000)

  it('pauses launches and drops its record when mu serve dies', async () => {
    const started = await start()
    expect(existsSync(hostRecord(env))).toBe(true)
    // Its own process group, as startServe starts it.
    process.kill(-started!.served.pid!, 'SIGKILL')
    const end = Date.now() + 15_000
    while (existsSync(hostRecord(env)) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100))
    expect(existsSync(hostRecord(env))).toBe(false)
    expect(logs.join('\n')).toMatch(/mu serve stopped/)
  }, 60_000)
})

describe('workerCommand (the test hook)', () => {
  it('is honoured only with PARADE_JOB_TEST=1, and ignored with a warning otherwise', () => {
    const said: string[] = []
    const words = JSON.stringify(['bash', '/fixture.sh', 'x'])
    expect(workerCommand({ PARADE_WORKER_COMMAND: words, PARADE_JOB_TEST: '1' }, (line) => said.push(line))).toEqual(['bash', '/fixture.sh', 'x'])
    expect(said).toEqual([])
    expect(workerCommand({ PARADE_WORKER_COMMAND: words }, (line) => said.push(line))).toBeNull()
    expect(said.join('\n')).toContain('ignored')
    expect(workerCommand({}, (line) => said.push(line))).toBeNull()
    expect(workerCommand({ PARADE_WORKER_COMMAND: 'not json', PARADE_JOB_TEST: '1' }, (line) => said.push(line))).toBeNull()
  })
})
