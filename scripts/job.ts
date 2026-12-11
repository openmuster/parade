// `pnpm job`: approved work from the terminal. The page's Start sheet runs the same start path (lib/job-start.ts).
//
//   pnpm job start <card.json>     show the Start sheet, ask, then create the tasks and record the job
//   pnpm job status [<job>]        every job, or one job's tasks: state, run, pid, lead's answers
//   pnpm job stop <job>            close the job and end its live runs (their clones are kept)
//   pnpm job retry <job> <task>    clear a stalled task's stall, for the host to run it again
//
// The card is the job as the owner approves it (lib/jobs.ts), less what parade fills in: see test/fixtures/cards.
// What runs, and how, is read from the job this saves and never from the thread (lib/run-args.ts). `--yes` skips
// the question, for parade's own tests only: it is refused unless PARADE_JOB_TEST=1.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline/promises'
import type { Board } from '@openmuster/muster'
import { updateJob } from '../lib/job-write.ts'
import { baseCommit, createJob, readCardValue, Refused, refuse, sheetLines, startRefusals, type Card } from '../lib/job-start.ts'
import { boardOf, jobsDir, loadJob, type Job } from '../lib/jobs.ts'
import { JOB_CAP, TASK_CAP } from '../lib/lead.ts'
import { alive } from '../lib/supervisor.ts'

const env = process.env
/** parade's folder, by this script's place: never PARADE_ROOT, which a shell may hold from another checkout. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The card at `path`, checked field by field (lib/job-start.ts). A relative repo is read from the card's folder. */
function readCard(path: string): Card {
  let value: unknown
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    return refuse(`can't read the card ${path}: ${(error as Error).message}`)
  }
  return readCardValue(value, dirname(path))
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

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

async function start(args: string[]): Promise<void> {
  const path = args.find((arg) => !arg.startsWith('--')) ?? refuse('usage: pnpm job start <card.json>')
  const yes = args.includes('--yes')
  if (yes && env.PARADE_JOB_TEST !== '1') refuse('--yes is for parade\'s own tests, and is refused unless PARADE_JOB_TEST=1. Start a job at a terminal, and answer its question.')
  if (!yes && !process.stdin.isTTY) refuse('starting work needs you at a terminal, to read the Start sheet and answer it.')
  const card = readCard(path)
  // A card from lead's proposal starts in its work thread's channel, once, with that channel's budget: the page's Start.
  if (card.thread !== undefined) refuse(`the card names work thread #${card.thread}: start a proposal from the page, where its work thread is claimed once and its channel gets its budget.`)
  const sha = baseCommit(card.repo, card.base)
  const board = await team()
  const why = await startRefusals(board, card, sha, env, ROOT)
  if (why) refuse(why)

  process.stdout.write(`${sheetLines(card, sha).join('\n')}\n`)
  if (!yes) {
    if (card.access === 'full' && !(await ask('Full access: no sandbox. Allow it for this job? [y/N] '))) refuse('not started.')
    if (!(await ask(`Start ${plural(card.tasks.length, 'task')}? [y/N] `))) refuse('not started.')
  }

  const { id, tasks } = await createJob(board, card, sha, env, ROOT)
  board.close()
  process.stdout.write(`\nStarted ${id}: ${tasks.map((task) => `#${task}`).join(', ')}. See it with: pnpm job status ${id}\n`)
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
