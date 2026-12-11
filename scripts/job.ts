// `pnpm job`: approved work from the terminal, until the page has its own Start sheet (plan 2).
//
//   pnpm job start <card.json>     show the Start sheet, ask, then create the tasks and record the job
//   pnpm job status [<job>]        every job, or one job's tasks: state, run, pid, lead's answers
//   pnpm job stop <job>            close the job and end its live runs (their clones are kept)
//   pnpm job retry <job> <task>    clear a stalled task's stall, for the host to run it again
//
// The card is the job as the owner approves it (lib/jobs.ts), less what parade fills in: see test/fixtures/cards.
// What runs, and how, is read from the job this saves and never from the thread (lib/run-args.ts). `--yes` skips
// the question, for parade's own tests only: it is refused unless PARADE_JOB_TEST=1.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import type { Board } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { hostRecord, GUARD, worktreeRootOf } from '../lib/engine.ts'
import { GIT, GIT_ENV } from '../lib/guard-match.ts'
import { updateJob } from '../lib/job-write.ts'
import { boardOf, cardHash, JOB_LABEL, jobsDir, loadJob, newJobId, saveJob, type Job } from '../lib/jobs.ts'
import { JOB_CAP, TASK_CAP } from '../lib/lead.ts'
import { allowedHosts, verifyCommand } from '../lib/run-args.ts'
import { channelRefusal, muRefusal, secretsAtBase } from '../lib/start-refusals.ts'
import { alive } from '../lib/supervisor.ts'
import { validWorker } from '../lib/trust.ts'

const env = process.env
/** The checks' attempts, as spec section 4 has it. */
const ATTEMPTS = 3
/** The hold a task is made under while its job is saved, so the host can't find it before its job. Not a question: lead and the owner leave it be. */
const STARTING = 'starting'
const DOWN = "Starting agents needs parade's host running (pnpm dev)"

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why)
}

type CardTask = { text: string; worker: string; check: string | null }
type Card = Omit<Job, 'id' | 'board' | 'card' | 'approvedAt' | 'answers' | 'runs' | 'escalated' | 'closed' | 'outside' | 'guarded' | 'tasks'> & { title?: string; tasks: CardTask[] }

const KEYS = ['title', 'channel', 'repo', 'base', 'access', 'hosts', 'budget', 'timeout', 'questions', 'tasks']
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i

/**
 * Control and format characters (Unicode Cc and Cf: C0, DEL, C1, the bidi embeddings, overrides and isolates,
 * zero-width characters, the BOM) and the line and paragraph separators: what a terminal acts on, or reorders, rather
 * than prints as it is. The Start sheet is what the owner approves, so a card's text may not move the cursor, clear a line or start
 * a new one to hide the sheet's lines or fake them. Only a task's text may have lines (`\n`), printed indented.
 */
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const CONTROL_BUT_NEWLINE = /(?!\n)[\p{Cc}\p{Cf}\u2028\u2029]/u

/**
 * The card at `path`, checked field by field. A relative repo is read from the card's folder. A card without a
 * budget or a timeout takes parade's (`config.work.budget` and `config.work.timeout`), shown on the sheet as any other.
 */
function readCard(path: string): Card {
  let value: Record<string, unknown>
  try {
    value = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch (error) {
    return refuse(`can't read the card ${path}: ${(error as Error).message}`)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) refuse('a card is a JSON object')
  const extra = Object.keys(value).filter((key) => !KEYS.includes(key))
  if (extra.length) refuse(`the card has fields parade doesn't know: ${extra.join(', ')}`)
  const text = (key: string): string => {
    const said = typeof value[key] === 'string' && (value[key] as string).trim() !== '' ? (value[key] as string) : refuse(`the card's ${key} must be text`)
    return CONTROL.test(said) ? refuse(`the card's ${key} has a control character or a line break: the Start sheet shows it as it is`) : said
  }
  if (value.title !== undefined) text('title')
  text('channel')
  text('repo')
  text('base')
  if (value.access !== 'sandboxed' && value.access !== 'full') refuse("the card's access must be sandboxed or full")
  if (value.questions !== 'lead' && value.questions !== 'owner') refuse("the card's questions must be lead or owner")
  if (!Array.isArray(value.hosts) || !value.hosts.every((host) => typeof host === 'string' && HOST.test(host))) refuse("the card's hosts must be a list of host names")
  value.budget ??= config.work.budget
  value.timeout ??= config.work.timeout
  if (typeof value.budget !== 'number' || !(value.budget > 0) || !Number.isFinite(value.budget)) refuse("the card's budget must be a number of dollars above 0")
  if (typeof value.timeout !== 'string' || !/^\d+[smhd]$/.test(value.timeout)) refuse("the card's timeout must be a duration such as 45m")
  if (!Array.isArray(value.tasks) || value.tasks.length === 0) refuse('the card must have at least one task')
  for (const [at, task] of (value.tasks as unknown[]).entries()) {
    const entry = task as Record<string, unknown>
    if (entry === null || typeof entry !== 'object' || Object.keys(entry).some((key) => !['text', 'worker', 'check'].includes(key))) refuse(`task ${at + 1} must be { text, worker, check }`)
    if (typeof entry.text !== 'string' || entry.text.trim() === '') refuse(`task ${at + 1} has no text`)
    if (CONTROL_BUT_NEWLINE.test(entry.text as string)) refuse(`task ${at + 1}'s text has a control character: the Start sheet shows it as it is`)
    if (typeof entry.worker !== 'string' || !validWorker(entry.worker)) refuse(`task ${at + 1} names "${String(entry.worker)}" as its worker: a worker must be one of config.work.workers in parade.config.ts, and no agent's profile`)
    if (entry.check !== null && (typeof entry.check !== 'string' || entry.check.trim() === '')) refuse(`task ${at + 1}'s check must be a command, or null`)
    if (typeof entry.check === 'string' && CONTROL.test(entry.check)) refuse(`task ${at + 1}'s check has a control character or a line break: the Start sheet shows it as it is`)
  }
  const repo = resolve(dirname(path), value.repo as string)
  return { ...(value as unknown as Card), repo }
}

/** The commit the card's base names in the owner's repository, by git as the guard runs it: none of the host's config or environment. */
function baseCommit(repo: string, ref: string): string {
  if (!existsSync(repo) || !statSync(repo).isDirectory()) refuse(`the card's repo ${repo} is not a folder`)
  try {
    const sha = execFileSync(GIT, ['-C', repo, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { env: GIT_ENV as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 30_000 }).trim()
    if (/^[0-9a-f]{40}$/.test(sha)) return sha
  } catch {}
  return refuse(`the card's base ${ref} names no commit in ${repo}`)
}

/** pnpm by its absolute path: the real program, where mise would hand out a shim. */
function pnpmPath(): string | null {
  const run = (cmd: string, args: string[]): string => {
    try {
      return execFileSync(cmd, args, { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return ''
    }
  }
  const found = run('/usr/bin/which', ['pnpm'])
  const real = found.includes('/shims/') ? run('mise', ['which', 'pnpm']) || found : found
  return isAbsolute(real) && existsSync(real) ? real : null
}

/** The board the host runs approved work on, when it does now: its record names a live pid, and its serve answers. */
async function hostBoard(): Promise<string | null> {
  try {
    const record = JSON.parse(readFileSync(hostRecord(env), 'utf8')) as { pid?: unknown; url?: unknown; board?: unknown }
    if (typeof record.pid !== 'number' || !(record.pid > 0) || typeof record.url !== 'string' || !record.url.startsWith('http://127.0.0.1:') || typeof record.board !== 'string') return null
    process.kill(record.pid, 0)
    await fetch(record.url, { signal: AbortSignal.timeout(3_000) })
    return record.board
  } catch {
    return null
  }
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** The Start sheet of spec section 3, with the check's line of section 12.2 when a task has a check. */
function sheet(card: Card, sha: string): string {
  const n = card.tasks.length
  const kind = n > 1 ? 'Tasks' : card.tasks[0]!.check ? 'Goal' : 'Task'
  const title = card.title ?? card.tasks[0]!.text.split('\n')[0]!.slice(0, 80)
  const hosts = allowedHosts(card.hosts)
  const lines = [
    `Start "${title}" · ${kind} · ${plural(n, 'task')}`,
    `  Runs as you on this Mac, each task in its own clone of ${basename(card.repo)} at ${card.base} (${sha})`,
    ...(card.access === 'sandboxed'
      ? [`  Sandboxed: no home folder, no ~/.ssh, no gh; network: board + ${hosts.join(', ')}`, "  The sandbox doesn't stop: text leaving through the board; the repo's own .env"]
      : ['  FULL ACCESS: no sandbox. The agents can do whatever you can on this Mac: your files, keys and network']),
    `  Questions: ${card.questions === 'lead' ? 'lead first, then you' : 'you'} · Budget $${card.budget} · Stops after ${card.timeout}`,
    ...(card.tasks.some((task) => task.check) ? ["  The check runs your repo's code, as the agent changed it, on this Mac outside the sandbox."] : []),
    '',
    `  Repo: ${card.repo}`,
    // A task's further lines, and then what it runs as, indented under its number: none starts where a sheet line does.
    ...card.tasks.map((task, at) => {
      const [first, ...more] = task.text.split('\n')
      const what = `· as ${task.worker} · check: ${task.check ?? 'none'}`
      return more.length === 0 ? `  ${at + 1}. ${first} ${what}` : [`  ${at + 1}. ${first}`, ...more.map((line) => `     ${line}`), `     ${what}`].join('\n')
    }),
  ]
  return `${lines.join('\n')}\n`
}

async function ask(question: string): Promise<boolean> {
  const line = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await line.question(question)).trim())
  } finally {
    line.close()
  }
}

async function team(): Promise<Board> {
  return (await import('../lib/board.ts')).team
}

/** The muster parade is built against, to install the same one outside the repository. */
const muVersion = (): string => (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@openmuster/muster'] ?? 'latest'

async function start(args: string[]): Promise<void> {
  const path = args.find((arg) => !arg.startsWith('--')) ?? refuse('usage: pnpm job start <card.json>')
  const yes = args.includes('--yes')
  if (yes && env.PARADE_JOB_TEST !== '1') refuse('--yes is for parade\'s own tests, and is refused unless PARADE_JOB_TEST=1. Start a job at a terminal, and answer its question.')
  if (!yes && !process.stdin.isTTY) refuse('starting work needs you at a terminal, to read the Start sheet and answer it.')
  const card = readCard(path)
  const sha = baseCommit(card.repo, card.base)
  const secrets = secretsAtBase(card.repo, sha)
  if (secrets) refuse(secrets)
  if (card.access === 'sandboxed') {
    const mu = muRefusal(env.PATH, [card.repo, worktreeRootOf(env)], muVersion())
    if (mu) refuse(mu)
  }
  const pnpm = card.tasks.some((task) => task.check) ? (pnpmPath() ?? refuse("pnpm isn't on your PATH, and a check installs with it")) : null
  const running = await hostBoard()
  if (running === null) refuse(DOWN)
  const board = await team()
  // Task ids are a board's own: a job saved for one board must be run by a host on that board.
  const here = await boardOf(board)
  if (here !== running) refuse(`parade's host runs work on another board (${running}), and this would start on ${here}. Run pnpm job with the host's MUSTER_DIR and MUSTER_BOARD.`)
  const channel = await channelRefusal(board, card.channel, env)
  if (channel) refuse(channel)

  process.stdout.write(sheet(card, sha))
  if (!yes) {
    if (card.access === 'full' && !(await ask('Full access: no sandbox. Allow it for this job? [y/N] '))) refuse('not started.')
    if (!(await ask(`Start ${plural(card.tasks.length, 'task')}? [y/N] `))) refuse('not started.')
  }

  const id = newJobId()
  const made: { id: number; worker: string; check: string | null; verify: string | null }[] = []
  try {
    for (const task of card.tasks) {
      // The approved check, behind the guard: run on the host, in the task's clone, before anything installs. The job
      // keeps this exact command, and a run trusts the board's check only while it is still this (lib/run-args.ts).
      const verify = task.check ? verifyCommand(task.check, GUARD, card.repo, sha, { pnpm: pnpm! }) : null
      const created = await board.taskCreate({
        channel: card.channel,
        text: task.text,
        labels: { [JOB_LABEL]: id },
        ...(verify ? { check: { command: verify, attempts: ATTEMPTS } } : {}),
        hold: { kind: STARTING, reason: 'parade is saving the approved job' },
      })
      made.push({ id: created.task.id, worker: task.worker, check: task.check, verify })
    }
    const approved = { board: here, channel: card.channel, repo: card.repo, base: sha, access: card.access, hosts: card.hosts, budget: card.budget, timeout: card.timeout, questions: card.questions, tasks: made }
    saveJob({ id, ...approved, card: cardHash(approved), approvedAt: new Date().toISOString(), answers: {}, runs: {}, escalated: [], closed: false }, env)
  } catch (error) {
    // Nothing half made is left to run: the tasks made so far are called off.
    for (const task of made) await board.taskCancel({ id: task.id }).catch(() => undefined)
    throw error
  }
  // Let go: each turns ready, which the host takes as its cue to start it.
  for (const task of made) await board.taskUnblock({ id: task.id })
  board.close()
  process.stdout.write(`\nStarted ${id}: ${made.map((task) => `#${task.id}`).join(', ')}. See it with: pnpm job status ${id}\n`)
}

function jobArg(args: string[]): Job {
  const id = args[0] ?? refuse('name the job: pnpm job status lists them')
  return loadJob(id, env) ?? refuse(`no job ${id}`)
}

async function stop(args: string[]): Promise<void> {
  const job = jobArg(args)
  await updateJob(job.id, (fresh) => {
    fresh.closed = true
  }, env)
  process.stdout.write(`${job.id} closed: the host starts nothing more for it.\n`)
  for (const [task, run] of Object.entries(loadJob(job.id, env)?.runs ?? {})) {
    if (run.state !== 'running' || run.pid === null || !alive(run.pid, Number(task))) continue
    try {
      // Its process group: `mu run` and the agent it started. `mu` gives the claim back on SIGTERM.
      process.kill(-run.pid, 'SIGTERM')
      process.stdout.write(`#${task}: run ${run.run} (pid ${run.pid}) stopped\n`)
    } catch (error) {
      process.stdout.write(`#${task}: run ${run.pid} couldn't be stopped: ${(error as Error).message}\n`)
    }
  }
}

async function retry(args: string[]): Promise<void> {
  const job = jobArg(args)
  const task = Number(args[1])
  if (!job.tasks.some((entry) => entry.id === task)) refuse(`#${args[1] ?? '?'} is not a task of ${job.id}`)
  if (!job.runs[task]?.stalled) refuse(`#${task} is not stalled`)
  await updateJob(job.id, (fresh) => {
    delete fresh.runs[task]?.stalled
  }, env)
  process.stdout.write(`#${task}: its stall is cleared. The host runs it again within two minutes, if it is ready.\n`)
}

async function status(args: string[]): Promise<void> {
  if (args.length === 0) {
    const names = readdirSync(jobsDir(env)).filter((name) => name.endsWith('.json')).sort()
    if (names.length === 0) process.stdout.write('no jobs\n')
    for (const name of names) {
      const job = loadJob(name.slice(0, -'.json'.length), env)
      if (job) process.stdout.write(`${job.id}  ${job.closed ? 'closed' : 'open'}  ${job.channel}  ${plural(job.tasks.length, 'task')}  approved ${job.approvedAt}  on ${job.board}\n`)
    }
    return
  }
  const job = jobArg(args)
  const board = await team()
  // Its task ids are its board's: read on another board, they would name other tasks.
  const elsewhere = (await boardOf(board)) !== job.board
  const total = Object.values(job.answers).reduce((sum, n) => sum + n, 0)
  process.stdout.write(`${job.id}  ${job.closed ? 'closed' : 'open'}  ${job.channel}  ${job.repo} at ${job.base}  ${job.access}  questions: ${job.questions}  lead answers ${total}/${JOB_CAP}\n`)
  for (const { id } of job.tasks) {
    const state = elsewhere ? `on ${job.board}` : ((await board.task(id).catch(() => null))?.state ?? 'not on the board')
    const run = job.runs[id]
    const runText = run ? `run ${run.run} ${run.state}${run.exit !== undefined ? ` (exit ${run.exit})` : ''}  pid ${run.pid ?? '-'}` : 'not run yet'
    const notes = [
      ...(run?.stalled ? [`stalled: pnpm job retry ${job.id} ${id}`] : []),
      ...(job.escalated.includes(id) ? ['asked you'] : []),
      ...((job.outside ?? []).includes(id) ? ['outside text: its check is not trusted'] : []),
    ]
    process.stdout.write(`  #${id}  ${state}  ${runText}  lead answers ${job.answers[id] ?? 0}/${TASK_CAP}${notes.length ? `  ${notes.join('  ')}` : ''}\n`)
  }
  board.close()
}

const [command, ...rest] = process.argv.slice(2)
const commands: Record<string, (args: string[]) => Promise<void>> = { start, status, stop, retry }
try {
  const run = commands[command ?? ''] ?? refuse('usage: pnpm job start <card.json> | status [<job>] | stop <job> | retry <job> <task>')
  await run(rest)
} catch (error) {
  process.stderr.write(`parade: ${(error as Error).message}\n`)
  process.exit(error instanceof Refused ? 1 : 2)
}
