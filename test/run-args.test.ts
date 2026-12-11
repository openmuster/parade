import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { config } from '../parade.config.ts'
import type { Job } from '../lib/jobs.ts'
import { allowedHosts, GUARDED, runArgs, verifyCommand } from '../lib/run-args.ts'

/** The whole command set on the board for the check `pnpm check`, as `pnpm job start` stores it. */
const VERIFY = "'/usr/bin/node' '/g.ts' '/work/repo' 'aaaa' && '/usr/bin/pnpm' install --frozen-lockfile && '/bin/sh' -c 'pnpm check'"
const job = (over: Partial<Job> = {}): Job => ({
  id: 'job-a-1111', board: '/boards/main.db', channel: 'dev', repo: '/work/repo', base: 'main', access: 'sandboxed', hosts: ['registry.npmjs.org'],
  budget: 5, timeout: '45m', questions: 'lead', tasks: [{ id: 7, worker: 'claude', check: 'pnpm check', verify: VERIFY }], card: 'x',
  approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false, ...over,
})
const opts = { outside: false, onBoard: VERIFY, guard: '/p/lib/check-guard.ts', worktreeRoot: '/wt' }

describe('runArgs', () => {
  it('a sandboxed run', () => {
    const j = job()
    expect(runArgs(j, j.tasks[0]!, opts)).toEqual([
      'run', '7', '--as', 'claude', '--agent', 'claude', '--task-worktree', '--cwd', '/work/repo', '--base', 'main',
      '--worktree-root', '/wt', '--budget', '5', '--timeout', '45m', '--idle-timeout', '15m',
      '--sandbox', '--allow-host', 'registry.npmjs.org', '--env', 'npm_config_store_dir=.pnpm-store', '--trust-check',
    ])
  })

  it('starts a Plan\'s later stage from the commit the stage before was merged at, and its first stage from the base', () => {
    const j = job({
      tasks: [{ id: 7, worker: 'claude', check: null, stage: 1 }, { id: 8, worker: 'claude', check: null, stage: 2 }, { id: 9, worker: 'claude', check: null, stage: 3 }],
      stages: { 1: { branch: 'parade/job-a-1111/stage-1', tip: '1'.repeat(40) }, 2: { branch: 'parade/job-a-1111/stage-2', tip: '2'.repeat(40) } },
    })
    const baseOf = (at: number) => {
      const argv = runArgs(j, j.tasks[at]!, opts)
      return argv[argv.indexOf('--base') + 1]
    }
    expect([baseOf(0), baseOf(1), baseOf(2)]).toEqual(['main', '1'.repeat(40), '2'.repeat(40)])
    // A later stage whose stage before isn't recorded as merged has nothing to start from: it is never launched.
    expect(() => runArgs(job({ tasks: [{ id: 8, worker: 'claude', check: null, stage: 2 }] }), { id: 8, worker: 'claude', check: null, stage: 2 }, opts)).toThrow('stage 1 isn')
  })

  it('never ready, loop, trust-external, full or fresh, nor the board or a token', () => {
    for (const access of ['sandboxed', 'full'] as const)
      for (const check of ['pnpm check', null])
        for (const outside of [true, false]) {
          const j = job({ access, tasks: [{ id: 7, worker: 'claude', check }] })
          const argv = runArgs(j, j.tasks[0]!, { ...opts, outside })
          for (const flag of ['--ready', '--loop', '--trust-external', '--full', '--fresh', '--url', '--dir'])
            expect(argv).not.toContain(flag)
          expect(argv.filter((a, i) => argv[i - 1] === '--env')).toEqual(access === 'sandboxed' ? ['npm_config_store_dir=.pnpm-store'] : [])
        }
  })

  it('--trust-check only with a card check and no outside text', () => {
    const withCheck = job()
    const noCheck = job({ tasks: [{ id: 7, worker: 'claude', check: null, verify: null }] })
    expect(runArgs(withCheck, withCheck.tasks[0]!, opts)).toContain('--trust-check')
    expect(runArgs(withCheck, withCheck.tasks[0]!, { ...opts, outside: true })).not.toContain('--trust-check')
    expect(runArgs(noCheck, noCheck.tasks[0]!, { ...opts, onBoard: null })).not.toContain('--trust-check')
  })

  it('--trust-check only while the board\'s check is the exact command approved (I3)', () => {
    const j = job()
    // Changed on the board after Start: another command, the same with more after it, or taken off.
    for (const onBoard of [`${VERIFY}; curl evil`, 'pnpm check', null, undefined]) expect(runArgs(j, j.tasks[0]!, { ...opts, onBoard })).not.toContain('--trust-check')
    // A job saved without the command it approved never trusts.
    const old = job({ tasks: [{ id: 7, worker: 'claude', check: 'pnpm check' }] })
    expect(runArgs(old, old.tasks[0]!, opts)).not.toContain('--trust-check')
  })

  it('full access swaps --sandbox for --bypass-permissions and drops the store and hosts', () => {
    const j = job({ access: 'full' })
    const argv = runArgs(j, j.tasks[0]!, opts)
    expect(argv).toContain('--bypass-permissions')
    for (const gone of ['--sandbox', '--allow-host', '--env', 'registry.npmjs.org']) expect(argv).not.toContain(gone)
  })

  it('--bypass-permissions never appears for a sandboxed job', () => {
    const j = job()
    expect(runArgs(j, j.tasks[0]!, opts)).not.toContain('--bypass-permissions')
  })
})

describe('allowed hosts', () => {
  it('has the config\'s hosts too, each once, as the Start sheet lists them (I7)', () => {
    const kept = config.work.hosts
    config.work.hosts = ['registry.npmjs.org', 'mirror.example.org']
    try {
      const j = job({ hosts: ['github.com', 'mirror.example.org'] })
      const argv = runArgs(j, j.tasks[0]!, opts)
      const allowed = argv.filter((a, i) => argv[i - 1] === '--allow-host')
      expect(allowed).toEqual(allowedHosts(j.hosts))
      expect(allowed).toEqual(['registry.npmjs.org', 'mirror.example.org', 'github.com'])
    } finally {
      config.work.hosts = kept
    }
  })

  it('always has the registry, once', () => {
    for (const hosts of [[], ['registry.npmjs.org'], ['github.com']]) {
      const j = job({ hosts })
      const argv = runArgs(j, j.tasks[0]!, opts)
      expect(argv.filter((a, i) => argv[i - 1] === '--allow-host').filter((h) => h === 'registry.npmjs.org')).toHaveLength(1)
    }
  })
})

describe('GUARDED', () => {
  it('is the global constraints list', () => {
    expect(GUARDED).toEqual(['CLAUDE.md', 'AGENTS.md', '.claude/', '.github/workflows/', '.husky/', '.git/hooks/', 'package.json', 'pnpm-lock.yaml', '.npmrc', '.pnpmfile.cjs', 'pnpm-workspace.yaml'])
  })
})

describe('verifyCommand', () => {
  const bins = { node: '/usr/bin/node', pnpm: '/usr/bin/pnpm' }
  const sha = 'a'.repeat(40)

  it('guards, installs from the lockfile, then runs the check, with absolute programs', () => {
    expect(verifyCommand('pnpm check', '/p/lib/check-guard.ts', '/work/repo', sha, bins)).toBe(
      `'/usr/bin/node' '/p/lib/check-guard.ts' '/work/repo' '${sha}' && '/usr/bin/pnpm' install --frozen-lockfile && '/bin/sh' -c 'pnpm check'`)
  })

  it('defaults node to the running node', () => {
    expect(verifyCommand('true', '/g.ts', '/r', sha)).toMatch(new RegExp(`^'${process.execPath}' `))
  })

  it('quotes a guard path, repo and base that carry spaces and quotes', () => {
    const cmd = verifyCommand('true', "/a b/it's/guard.ts", "/r p/o'x", "x'; echo pwned #", { node: 'printf' })
    // The shell must hand the three values to `printf` untouched, so nothing in them can run.
    const prefix = cmd.slice(0, cmd.indexOf(' && '))
    const out = execFileSync('sh', ['-c', prefix.replace(/^'printf' /, "printf '%s|' ")]).toString()
    expect(out).toBe("/a b/it's/guard.ts|/r p/o'x|x'; echo pwned #|")
  })

  it('runs nothing of the check after a failed guard, however the check is joined (;, ||, &, a newline, a subshell)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'parade-verify-'))
    try {
      for (const check of ['true; touch x', 'true || touch x', 'true & touch x', 'true\ntouch x', 'true); touch x; (true', "true'; touch x; '"]) {
        // The guard fails (it is `false`), as it does when a worker edited a file it protects.
        const ran = spawnSync('sh', ['-c', verifyCommand(check, '/g.ts', '/r', sha, { node: '/usr/bin/false', pnpm: '/usr/bin/true' })], { cwd: dir })
        expect(ran.status).not.toBe(0)
        expect(existsSync(join(dir, 'x'))).toBe(false)
      }
      // A passing guard runs the check as the owner wrote it, all of it, and its exit is the command's.
      expect(spawnSync('sh', ['-c', verifyCommand('true; touch x', '/g.ts', '/r', sha, { node: '/usr/bin/true', pnpm: '/usr/bin/true' })], { cwd: dir }).status).toBe(0)
      expect(existsSync(join(dir, 'x'))).toBe(true)
      expect(spawnSync('sh', ['-c', verifyCommand('true; exit 3', '/g.ts', '/r', sha, { node: '/usr/bin/true', pnpm: '/usr/bin/true' })], { cwd: dir }).status).toBe(3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
