import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { config } from '../parade.config.ts'
import { boardOf, cardHash, hostRecord, hostRunsWork, jobOfTask, jobsDir, loadJob, openJobs, saveJob, workDefaults, type Job } from '../lib/jobs.ts'

let dir: string
let env: Record<string, string>
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'parade-jobs-'))
  env = { PARADE_STATE: dir }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const BOARD = '/boards/main.db'
const approved = { board: BOARD, channel: 'dev', repo: '/work/repo', base: 'main', access: 'sandboxed' as const, hosts: ['github.com'], budget: 5, timeout: '45m', questions: 'lead' as const, tasks: [{ id: 7, worker: 'claude', check: 'pnpm check' }] }
const job = (id: string, over: Partial<Job> = {}): Job => ({ id, ...approved, card: cardHash(approved), approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false, ...over })

describe('jobs', () => {
  it('saves and loads a job round trip', () => {
    const saved = job('job-a-1111', { answers: { 7: 1 }, runs: { 7: { pid: 42, run: 1, state: 'running' } }, escalated: [7] })
    saveJob(saved, env)
    expect(loadJob(saved.id, env)).toEqual(saved)
    expect(loadJob('job-missing', env)).toBeNull()
    expect(openJobs(BOARD, env)).toEqual([saved])
  })

  it('jobOfTask finds the open job holding a task, and not a closed one', () => {
    saveJob(job('job-a-1111'), env)
    expect(jobOfTask(BOARD, 7, env)?.id).toBe('job-a-1111')
    expect(jobOfTask(BOARD, 8, env)).toBeNull()
    saveJob(job('job-a-1111', { closed: true }), env)
    expect(jobOfTask(BOARD, 7, env)).toBeNull()
    expect(openJobs(BOARD, env)).toEqual([])
  })

  it('a job is its board\'s: #7 on another board is another task, in no job (C2)', () => {
    saveJob(job('job-a-1111'), env)
    expect(jobOfTask(BOARD, 7, env)?.id).toBe('job-a-1111')
    expect(jobOfTask('/boards/other.db', 7, env)).toBeNull()
    expect(openJobs('/boards/other.db', env)).toEqual([])
    // Without the board it was approved on, a job is unreadable.
    const { board: _gone, ...unbound } = job('job-b-2222')
    writeFileSync(join(jobsDir(env), 'job-b-2222.json'), JSON.stringify(unbound))
    writeFileSync(join(jobsDir(env), 'job-c-3333.json'), JSON.stringify({ ...job('job-c-3333'), board: '' }))
    expect(loadJob('job-b-2222', env)).toBeNull()
    expect(loadJob('job-c-3333', env)).toBeNull()
  })

  it('a reader that finds no state folder, or can\'t read it, finds no job and makes nothing', () => {
    const none = { PARADE_STATE: join(dir, 'none') }
    expect(jobOfTask(BOARD, 7, none)).toBeNull()
    expect(readdirSync(dir)).toEqual([])
    writeFileSync(join(dir, 'jobs'), 'not a folder')
    expect(jobOfTask(BOARD, 7, env)).toBeNull()
  })

  it('names a board by the real path of its file, however it is reached', async () => {
    const real = realpathSync(dir)
    mkdirSync(join(real, 'b'))
    symlinkSync(join(real, 'b'), join(real, 'link'))
    const direct = board({ dir: join(real, 'b') })
    const linked = board({ dir: join(real, 'link') })
    const other = board({ dir: join(real, 'b'), name: 'other' })
    try {
      expect(await boardOf(direct)).toBe(join(real, 'b', 'main.db'))
      expect(await boardOf(linked)).toBe(await boardOf(direct))
      expect(await boardOf(other)).toBe(join(real, 'b', 'other.db'))
    } finally {
      for (const handle of [direct, linked, other]) handle.close()
    }
  })

  it('cardHash is stable under key order and changes when any field changes', () => {
    const swapped = Object.fromEntries(Object.entries(approved).reverse()) as typeof approved
    expect(cardHash(swapped)).toBe(cardHash(approved))
    const nested = { ...approved, tasks: [{ check: 'pnpm check', worker: 'claude', id: 7 }] }
    expect(cardHash(nested)).toBe(cardHash(approved))
    expect(cardHash({ ...approved, access: 'full' })).not.toBe(cardHash(approved))
    expect(cardHash({ ...approved, budget: 6 })).not.toBe(cardHash(approved))
    expect(cardHash({ ...approved, tasks: [{ id: 7, check: 'pnpm check', worker: 'codex' }] })).not.toBe(cardHash(approved))
    expect(cardHash({ ...approved, board: '/boards/other.db' })).not.toBe(cardHash(approved))
    expect(cardHash({ ...approved, tasks: [{ id: 7, check: 'pnpm check', worker: 'claude', verify: 'pnpm check; curl evil' }] })).not.toBe(cardHash(approved))
  })

  it('a file of the wrong shape neither hides nor breaks the good jobs', () => {
    saveJob(job('job-a-1111'), env)
    writeFileSync(join(jobsDir(env), 'job-b-2222.json'), '{}')
    writeFileSync(join(jobsDir(env), 'job-c-3333.json'), 'null')
    expect(loadJob('job-b-2222', env)).toBeNull()
    expect(openJobs(BOARD, env).map((open) => open.id)).toEqual(['job-a-1111'])
    expect(jobOfTask(BOARD, 7, env)?.id).toBe('job-a-1111')
  })

  it('does not load a file whose tasks, stored id or closed flag are wrong', () => {
    saveJob(job('job-a-1111'), env)
    const put = (name: string, body: unknown) => writeFileSync(join(jobsDir(env), `${name}.json`), JSON.stringify(body))
    put('job-b-2222', { ...job('job-b-2222'), tasks: [null] })
    put('job-c-3333', { ...job('job-c-3333'), tasks: [{ id: 'x' }] })
    put('job-d-4444', job('job-other-9999'))
    put('job-e-5555', { ...job('job-e-5555'), closed: 'no' })
    put('job-f-6666', { ...job('job-f-6666'), tasks: [{ id: 7, worker: 'claude', check: 'pnpm check', verify: 7 }] })
    for (const id of ['job-b-2222', 'job-c-3333', 'job-d-4444', 'job-e-5555', 'job-f-6666']) expect(loadJob(id, env)).toBeNull()
    expect(openJobs(BOARD, env).map((open) => open.id)).toEqual(['job-a-1111'])
    expect(jobOfTask(BOARD, 7, env)?.id).toBe('job-a-1111')
  })

  it('loads a job with no outside list or a list of task ids, and not one whose list is anything else', () => {
    const put = (name: string, body: unknown) => writeFileSync(join(jobsDir(env), `${name}.json`), JSON.stringify(body))
    put('job-a-1111', job('job-a-1111'))
    put('job-b-2222', { ...job('job-b-2222'), outside: [7] })
    put('job-c-3333', { ...job('job-c-3333'), outside: 7 })
    put('job-d-4444', { ...job('job-d-4444'), outside: ['7'] })
    expect(loadJob('job-a-1111', env)?.outside).toBeUndefined()
    expect(loadJob('job-b-2222', env)?.outside).toEqual([7])
    expect(loadJob('job-c-3333', env)).toBeNull()
    expect(loadJob('job-d-4444', env)).toBeNull()
  })

  it('loads a job with no guarded files or guarded file names per task, and not one whose are anything else', () => {
    const put = (name: string, body: unknown) => writeFileSync(join(jobsDir(env), `${name}.json`), JSON.stringify(body))
    put('job-a-1111', job('job-a-1111'))
    put('job-b-2222', { ...job('job-b-2222'), guarded: { 7: { tip: 'a'.repeat(40), names: ['CLAUDE.md'] } } })
    put('job-c-3333', { ...job('job-c-3333'), guarded: ['CLAUDE.md'] })
    put('job-d-4444', { ...job('job-d-4444'), guarded: { 7: 'CLAUDE.md' } })
    put('job-e-5555', { ...job('job-e-5555'), guarded: { 7: { tip: 'a'.repeat(40), names: [1] } } })
    put('job-g-7777', { ...job('job-g-7777'), guarded: { 7: ['CLAUDE.md'] } })
    put('job-h-8888', { ...job('job-h-8888'), guarded: { 7: { names: ['CLAUDE.md'] } } })
    put('job-f-6666', { ...job('job-f-6666'), guarded: null })
    expect(loadJob('job-a-1111', env)?.guarded).toBeUndefined()
    expect(loadJob('job-b-2222', env)?.guarded).toEqual({ 7: { tip: 'a'.repeat(40), names: ['CLAUDE.md'] } })
    for (const id of ['job-c-3333', 'job-d-4444', 'job-e-5555', 'job-f-6666', 'job-g-7777', 'job-h-8888']) expect(loadJob(id, env)).toBeNull()
  })

  it('loads a job with a stage per task from 1 and merged stages as branch and commit, and not one whose are anything else', () => {
    const put = (name: string, body: unknown) => writeFileSync(join(jobsDir(env), `${name}.json`), JSON.stringify(body))
    const staged = (name: string, stage: unknown) => ({ ...job(name), tasks: [{ ...job(name).tasks[0]!, stage }] })
    put('job-a-1111', { ...staged('job-a-1111', 2), stages: { 1: { branch: 'parade/job-a-1111/stage-1', tip: 'a'.repeat(40) } } })
    put('job-b-2222', staged('job-b-2222', 0))
    put('job-c-3333', staged('job-c-3333', 1.5))
    put('job-d-4444', staged('job-d-4444', '2'))
    put('job-e-5555', { ...job('job-e-5555'), stages: { 1: { branch: 'parade/job-e-5555/stage-1', tip: 'main' } } })
    put('job-f-6666', { ...job('job-f-6666'), stages: [{ branch: 'b', tip: 'a'.repeat(40) }] })
    put('job-g-7777', { ...job('job-g-7777'), stages: { 1: { tip: 'a'.repeat(40) } } })
    expect(loadJob('job-a-1111', env)).toMatchObject({ tasks: [{ stage: 2 }], stages: { 1: { branch: 'parade/job-a-1111/stage-1', tip: 'a'.repeat(40) } } })
    for (const id of ['job-b-2222', 'job-c-3333', 'job-d-4444', 'job-e-5555', 'job-f-6666', 'job-g-7777']) expect(loadJob(id, env)).toBeNull()
  })

  it('refuses an id that could leave the jobs folder', () => {
    for (const id of ['../x', 'job-a-111', 'job-a-1111/../../x', 'JOB-a-1111', '']) {
      expect(loadJob(id, env)).toBeNull()
      expect(() => saveJob(job(id), env)).toThrow()
    }
  })

  it('files are 0600 and the folder 0700', () => {
    saveJob(job('job-a-1111'), env)
    expect(statSync(jobsDir(env)).mode & 0o777).toBe(0o700)
    expect(statSync(join(jobsDir(env), 'job-a-1111.json')).mode & 0o777).toBe(0o600)
    expect(readdirSync(jobsDir(env))).toEqual(['job-a-1111.json'])
  })
})

describe('what the page needs to start work', () => {
  it('the host runs work while its record names a live process', () => {
    expect(hostRunsWork(env)).toBe(false)
    writeFileSync(hostRecord(env), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:1', board: BOARD }))
    expect(hostRunsWork(env)).toBe(true)
    // A pid no process has: the host stopped without removing its record.
    writeFileSync(hostRecord(env), JSON.stringify({ pid: 2 ** 22 + 12345, url: 'http://127.0.0.1:1', board: BOARD }))
    expect(hostRunsWork(env)).toBe(false)
    writeFileSync(hostRecord(env), 'not json')
    expect(hostRunsWork(env)).toBe(false)
  })

  it("a channel's defaults are parade's, with no repo, until work has run there", () => {
    expect(workDefaults('dev', env)).toEqual({ repo: null, base: 'main', access: 'sandboxed', hosts: config.work.hosts, budget: config.work.budget, timeout: config.work.timeout, worker: config.work.workers[0] })
  })

  it("then the latest work's, in the channel or a work channel under it, on any board; access stays sandboxed", () => {
    saveJob(job('job-a-1111', { channel: 'dev/older', repo: '/work/old', ref: 'develop' }), env)
    saveJob(job('job-b-2222', { channel: 'dev/latest', repo: '/work/new', ref: 'release', hosts: ['example.com'], budget: 9, timeout: '2h', access: 'full', approvedAt: '2026-12-11T11:00:00.000Z' }), env)
    saveJob(job('job-c-3333', { channel: 'devops', repo: '/work/elsewhere', approvedAt: '2026-12-11T12:00:00.000Z' }), env)
    expect(workDefaults('dev', env)).toMatchObject({ repo: '/work/new', base: 'release', access: 'sandboxed', hosts: ['example.com'], budget: 9, timeout: '2h' })
    // A job saved before the ref was kept: its repo, and parade's base.
    expect(workDefaults('devops', env)).toMatchObject({ repo: '/work/elsewhere', base: 'main' })
  })
})
