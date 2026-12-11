import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { updateJob } from '../lib/job-write.ts'
import { loadJob, saveJob, type Job } from '../lib/jobs.ts'

let dir: string
let env: Record<string, string>
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'parade-job-write-'))
  env = { PARADE_STATE: dir }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const job: Job = {
  id: 'job-a-1111', board: '/boards/main.db', channel: 'dev', repo: '/work/repo', base: 'a'.repeat(40), access: 'sandboxed', hosts: [], budget: 5, timeout: '45m',
  questions: 'lead', tasks: [{ id: 7, worker: 'claude', check: null }, { id: 8, worker: 'claude', check: null }], card: 'x',
  approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false,
}

describe('updateJob', () => {
  it('applies overlapping updates one after another, each to the file as the last one left it', async () => {
    saveJob(job, env)
    const slow = updateJob(job.id, async (j) => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      j.answers[7] = (j.answers[7] ?? 0) + 1
    }, env)
    const fast = updateJob(job.id, (j) => {
      j.escalated.push(8)
    }, env)
    const third = updateJob(job.id, (j) => {
      j.answers[7] = (j.answers[7] ?? 0) + 1
    }, env)
    await Promise.all([slow, fast, third])
    expect(loadJob(job.id, env)).toMatchObject({ answers: { 7: 2 }, escalated: [8] })
  })

  it('a failed update writes nothing and does not hold up the next', async () => {
    saveJob(job, env)
    await expect(updateJob(job.id, (j) => {
      j.closed = true
      throw new Error('no')
    }, env)).rejects.toThrow('no')
    await updateJob(job.id, (j) => { j.escalated.push(7) }, env)
    expect(loadJob(job.id, env)).toMatchObject({ closed: false, escalated: [7] })
  })

  it('resolves null for a job that is not there', async () => {
    expect(await updateJob('job-b-2222', () => {}, env)).toBeNull()
  })

  describe('across processes (R25)', () => {
    const BUMP = join(import.meta.dirname, 'fixtures', 'bump-job.ts')
    const bump = (n: number) => new Promise<number>((resolve) => spawn(process.execPath, [BUMP, dir, job.id, String(n)], { stdio: 'inherit' }).once('exit', (code) => resolve(code ?? -1)))

    it('two processes each add 1 fifty times, and no update is lost', async () => {
      saveJob(job, env)
      expect(await Promise.all([bump(50), bump(50)])).toEqual([0, 0])
      expect(loadJob(job.id, env)!.answers[7]).toBe(100)
      expect(existsSync(join(dir, 'jobs', `${job.id}.lock`))).toBe(false)
    }, 60_000)

    it('leaves a lock another writer took over: release removes only a lock that is still its own (fix round 2)', async () => {
      saveJob(job, env)
      const lock = join(dir, 'jobs', `${job.id}.lock`)
      const other = String(process.pid + 1)
      await updateJob(job.id, (fresh) => {
        // This writer stalled past 30 s and another took the lock over, as its own.
        rmSync(lock)
        writeFileSync(lock, other)
        fresh.answers[7] = 1
      }, env)
      expect(readFileSync(lock, 'utf8')).toBe(other)
    })

    it('two processes taking over the same stale lock lose no update (fix round 2)', async () => {
      saveJob(job, env)
      writeFileSync(join(dir, 'jobs', `${job.id}.lock`), String(spawnSync('true').pid))
      expect(await Promise.all([bump(50), bump(50), bump(50)])).toEqual([0, 0, 0])
      expect(loadJob(job.id, env)!.answers[7]).toBe(150)
      expect(readdirSync(join(dir, 'jobs')).filter((name) => !name.endsWith('.json') && name !== 'logs')).toEqual([])
    }, 60_000)

    it('takes over a lock whose process is gone, or that is older than 30 s', async () => {
      saveJob(job, env)
      const lock = join(dir, 'jobs', `${job.id}.lock`)
      writeFileSync(lock, String(spawnSync('true').pid))
      await updateJob(job.id, (fresh) => void (fresh.answers[7] = 1), env)
      expect(loadJob(job.id, env)!.answers[7]).toBe(1)
      writeFileSync(lock, String(process.pid))
      const old = new Date(Date.now() - 31_000)
      utimesSync(lock, old, old)
      await updateJob(job.id, (fresh) => void (fresh.answers[7] = 2), env)
      expect(loadJob(job.id, env)!.answers[7]).toBe(2)
      expect(existsSync(lock)).toBe(false)
    })
  })
})
