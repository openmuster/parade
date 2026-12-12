// The exact arguments of `mu run`, built in one place so the rules about what a worker may be given are
// read in one place and tested as a whole. Only the stored job decides anything here, never the thread.
import { config } from '../parade.config.ts'
import type { Job, JobTask } from './jobs.ts'

/**
 * Paths a worker must not change, because they persist after merge and steer later agents or the install:
 * instruction files, CI, git hooks, and the registry and package config `pnpm install` reads. The guard
 * (check-guard.ts) matches them at any depth and ignoring case; see there for what it does not stop.
 */
export const GUARDED: readonly string[] = [
  'CLAUDE.md', 'AGENTS.md', '.claude/', '.github/workflows/', '.husky/', '.git/hooks/',
  'package.json', 'pnpm-lock.yaml', '.npmrc', '.pnpmfile.cjs', 'pnpm-workspace.yaml',
]

/**
 * What a sandboxed run may reach, besides the board: the registry `pnpm install` needs (always), the hosts parade's
 * config allows every job (`config.work.hosts`) and the card's own, each once. The Start sheet shows this same list.
 */
export const allowedHosts = (hosts: readonly string[]): string[] => [...new Set(['registry.npmjs.org', ...config.work.hosts, ...hosts])]

/**
 * Whether a run may have `--trust-check`: the task has an approved check, the job kept the exact command set on the
 * board at Start (`verify`), the board's check is that command now (`onBoard`: the task's `check.command` as the board
 * has it at launch), and its thread has no words from outside. A check changed on the board since, a judge, or none
 * at all runs without trust: its check then waits for the owner (`check_needs_trust`).
 */
export const trusted = (task: JobTask, opts: { outside: boolean; onBoard: string | null | undefined }): boolean =>
  !!task.check && typeof task.verify === 'string' && opts.onBoard === task.verify && !opts.outside

/**
 * The argv after `mu`. The board and its token reach the worker through the env of `mu run` itself (set by the
 * supervisor), so nothing about them is here, and `--env` carries only the store folder. `--trust-check` only as
 * `trusted` says. A task of a Plan's stage n > 1 starts from the commit the stage before was merged at into its
 * integration branch, as the job records it (the supervisor merges it, and checks the branch is still there, before
 * it launches one: lib/stages.ts), never from the branch by name, which could move before the run reads it. Any other
 * starts from the job's base commit. A later stage with no stage before recorded throws: it has nothing to start from.
 */
export function runArgs(job: Job, task: JobTask, opts: { outside: boolean; onBoard: string | null | undefined; guard: string; worktreeRoot: string }): string[] {
  const seat = job.crew?.seats[job.tasks.findIndex(t=>t.id===task.id)]
  if (job.crew && (!seat || (task.check && seat.permission!=='verify'))) throw new Error('Invalid worker role')
  const engine = seat?.engine ?? job.provider ?? 'claude'
  const model = seat?.model ?? (job.provider ? undefined : job.model)
  const sandboxed = job.access === 'sandboxed'
  if (job.provider && (!sandboxed || opts.outside || job.hosts.length)) throw new Error('Invalid mixed swarm access')
  const stage = task.stage ?? 1
  const before = stage > 1 ? job.stages?.[stage - 1] : undefined
  if (stage > 1 && !before) throw new Error(`stage ${stage - 1} isn't merged, so #${task.id} of stage ${stage} has nothing to start from`)
  return [
    'run', String(task.id), '--as', task.worker, '--agent', engine, ...(model ? ['--model', model] : []), '--task-worktree', '--cwd', job.repo, '--base', before ? before.tip : job.base,
    '--worktree-root', opts.worktreeRoot, '--budget', String(job.budget), '--timeout', job.timeout, '--idle-timeout', '15m',
    ...(engine === 'codex' ? ['--sandbox'] : sandboxed
      ? ['--sandbox', ...allowedHosts(job.hosts).flatMap((h) => ['--allow-host', h]), '--env', 'npm_config_store_dir=.pnpm-store']
      : ['--bypass-permissions']),
    ...(trusted(task, opts) ? ['--trust-check'] : []),
  ]
}

/** One word for a POSIX shell, whatever it holds. */
const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

/**
 * What the host runs in the task's clone: the guard first, so a worker that edited the files it protects fails
 * before anything installs. The guard reads the base from the owner's repository, so it is given that path and
 * the base as a full commit SHA (the host resolves the ref when the job starts). Node and pnpm are absolute
 * paths so a `PATH` or a shim in the clone cannot pick the program. Every interpolated value is quoted, the
 * check too: it is the card's own command text, run whole by `/bin/sh -c` as one word, so a `;`, `||`, `&` or
 * newline in it can never run anything after a guard or an install that failed. The guard does not stop the check
 * itself from running code the agent wrote, which spec section 12.2 accepts.
 */
export function verifyCommand(check: string, guard: string, repo: string, base: string, bins: { node?: string; pnpm?: string } = {}): string {
  const node = bins.node ?? process.execPath
  return `${quote(node)} ${quote(guard)} ${quote(repo)} ${quote(base)} && ${quote(bins.pnpm ?? 'pnpm')} install --frozen-lockfile && ${quote('/bin/sh')} -c ${quote(check)}`
}
