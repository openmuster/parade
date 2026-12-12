// The start path for approved work, in one place: the card checked field by field, what Start refuses, the Start
// sheet, and the job made from the card. `pnpm job start` (scripts/job.ts) and the page's Start (app/api/jobs/sheet
// and app/api/jobs/start) both call it, so one set of rules decides what runs. The page's Start also takes a one-time
// nonce, issued with the sheet and bound to a hash of the card as it was shown: see issueNonce.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { stateDir } from './activity.ts'
import { GIT, GIT_ENV } from './guard-match.ts'
import { boardOf, canonical, cardHash, hostRecord, JOB_LABEL, newJobId, saveJob, worktreeRootOf, type Job } from './jobs.ts'
import { withBrief, CODEX_LAUNCHES, CONTROL, CONTROL_BUT_NEWLINE, DURATION, HOST } from './card-rules.ts'
import { allowedHosts, GUARDED, verifyCommand } from './run-args.ts'
import { updateJob } from './job-write.ts'
import { channelRefusal, muRefusal, secretsAtBase } from './start-refusals.ts'
import { LEAD, validWorker, workThreadOutside } from './trust.ts'
import { validCrew, seatBrief } from './roster-plan.ts'
import { compatible, devices } from './machines.ts'
import { crews } from './teams.ts'
import { inspectProvider } from './provider-status.ts'
import { latestProposal, SPLIT_ABOVE, stagesOf } from './proposal.ts'
import { SAFE } from './stages.ts'
import { claimWorkStart, releaseWorkStart, saveWorkThread, workThreadOf } from './work-thread.ts'
import { workspace } from './workspace.ts'
import { workSlug } from './work-type.ts'

type Env = Record<string, string | undefined>

/** Why Start won't go on, in words for the owner: the CLI prints it, the page shows it. */
export class Refused extends Error {}
export const refuse = (why: string): never => {
  throw new Refused(why)
}

/** The checks' attempts, as spec section 4 has it. */
const ATTEMPTS = 3
/** The hold a task is made under while its job is saved, so the host can't find it before its job. Not a question: lead and the owner leave it be. */
const STARTING = 'starting'
export const DOWN = "Starting agents needs parade's host running (pnpm dev)"

/** One task of a card. `waitsOn`: the indexes of earlier tasks it waits for, from 0; a card with any is a Plan run in stages. */
export type CardTask = { text: string; worker: string; check: string | null; waitsOn?: number[] }
/**
 * A card. `outside`: its task text came from outside parade (a question's Run it here, spec section 8), so it never
 * runs with full access, and every task of its job is marked outside: no run of it gets `--trust-check`.
 */
export type Card = Omit<Job, 'id' | 'board' | 'card' | 'approvedAt' | 'answers' | 'runs' | 'escalated' | 'closed' | 'outside' | 'guarded' | 'stages' | 'tasks'> & { proposalId?: number; title?: string; outside?: true; tasks: CardTask[] }

/** The most tasks in a stage another follows: muster's, as a task waits for at most this many. */
const STAGE_MAX = 20

/** Whether a card's tasks wait on each other: it is then a Plan, made with muster's stages. */
export const isPlan = (card: Pick<Card, 'tasks'>): boolean => card.tasks.some((task) => (task.waitsOn ?? []).length > 0)

/**
 * A Plan's task text as muster's stages hold it: a title of one line and, after a blank line, the rest. Null when the
 * text isn't that shape, as muster would then store other text than the sheet shows.
 */
function titled(text: string): { title: string; body?: string } | null {
  const [title] = text.split('\n')
  if (title!.trim() === '') return null
  if (title === text) return { title: title! }
  const body = text.slice(title!.length + 2)
  return text.startsWith(`${title}\n\n`) && body !== '' ? { title: title!, body } : null
}

const KEYS = ['brief', 'crew', 'proposalId', 'ownerApproval', 'provider', 'title', 'channel', 'thread', 'repo', 'base', 'access', 'hosts', 'budget', 'timeout', 'questions', 'outside', 'tasks']

/**
 * A card, checked field by field. A relative repo is read from `folder`. A card without a budget or a timeout takes
 * parade's (`config.work.budget` and `config.work.timeout`), shown on the sheet as any other.
 */
export function readCardValue(input: unknown, folder: string): Card {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) refuse('a card is a JSON object')
  // A copy: the defaults filled in here are the card's, never the caller's object.
  const value = structuredClone(input) as Record<string, unknown>
  const extra = Object.keys(value).filter((key) => !KEYS.includes(key))
  if (extra.length) refuse(`the card has fields parade doesn't know: ${extra.join(', ')}`)
  const text = (key: string): string => {
    const said = typeof value[key] === 'string' && (value[key] as string).trim() !== '' ? (value[key] as string) : refuse(`the card's ${key} must be text`)
    return CONTROL.test(said) ? refuse(`the card's ${key} has a control character or a line break: the Start sheet shows it as it is`) : said
  }
  if (value.proposalId !== undefined && (!Number.isSafeInteger(value.proposalId) || !value.thread)) refuse('Invalid proposal reference.')
  if (value.ownerApproval !== undefined && typeof value.ownerApproval !== 'boolean') refuse('Invalid approval policy.')
  if (value.title !== undefined) text('title')
  if (value.brief !== undefined && (typeof value.brief !== 'string' || !value.brief.trim() || CONTROL_BUT_NEWLINE.test(value.brief))) refuse('The shared brief must be nonempty text without control characters.')
  text('channel')
  if (value.thread !== undefined && !(typeof value.thread === 'number' && Number.isSafeInteger(value.thread) && value.thread > 0)) refuse("the card's thread must be a message id")
  text('repo')
  text('base')
  if (value.access !== 'sandboxed' && value.access !== 'full') refuse("the card's access must be sandboxed or full")
  if (value.questions !== 'lead' && value.questions !== 'owner') refuse("the card's questions must be lead or owner")
  if (value.outside !== undefined && value.outside !== true) refuse("the card's outside must be true, or left out")
  if (!Array.isArray(value.hosts) || !value.hosts.every((host) => typeof host === 'string' && HOST.test(host))) refuse("the card's hosts must be a list of host names")
  value.budget ??= config.work.budget
  value.timeout ??= config.work.timeout
  if (typeof value.budget !== 'number' || !(value.budget > 0) || !Number.isFinite(value.budget)) refuse("the card's budget must be a number of dollars above 0")
  if (typeof value.timeout !== 'string' || !DURATION.test(value.timeout)) refuse("the card's timeout must be a duration such as 45m")
  if (!Array.isArray(value.tasks) || value.tasks.length === 0) refuse('the card must have at least one task')
  for (const [at, task] of (value.tasks as unknown[]).entries()) {
    const entry = task as Record<string, unknown>
    if (entry === null || typeof entry !== 'object' || Object.keys(entry).some((key) => !['text', 'worker', 'check', 'waitsOn'].includes(key))) refuse(`task ${at + 1} must be { text, worker, check }, and waitsOn if it waits`)
    if (typeof entry.text !== 'string' || entry.text.trim() === '') refuse(`task ${at + 1} has no text`)
    if (CONTROL_BUT_NEWLINE.test(entry.text as string)) refuse(`task ${at + 1}'s text has a control character: the Start sheet shows it as it is`)
    if (typeof entry.worker !== 'string' || !validWorker(entry.worker)) refuse(`task ${at + 1} names "${String(entry.worker)}" as its worker: a worker must be one of config.work.workers in parade.config.ts, and no agent's profile`)
    if (entry.check !== null && (typeof entry.check !== 'string' || entry.check.trim() === '')) refuse(`task ${at + 1}'s check must be a command, or null`)
    if (typeof entry.check === 'string' && CONTROL.test(entry.check)) refuse(`task ${at + 1}'s check has a control character or a line break: the Start sheet shows it as it is`)
    if (entry.waitsOn !== undefined) {
      const waits = entry.waitsOn
      if (!Array.isArray(waits) || !waits.every((on) => typeof on === 'number' && Number.isInteger(on) && on >= 0 && on < at)) refuse(`task ${at + 1} may wait only on earlier tasks, by their index from 0`)
      const twice = (waits as number[]).find((on, i) => (waits as number[]).indexOf(on) !== i)
      if (twice !== undefined) refuse(`task ${at + 1} waits on task ${twice + 1} twice`)
    }
  }
  const tasks = value.tasks as CardTask[]
  if (value.crew !== undefined) {
    if (!validCrew(value.crew) || value.provider !== 'codex' || value.crew.seats.length !== tasks.length) refuse('Choose one valid role per task.')
    const crew = value.crew as import('./roster-plan.ts').Crew
    if (tasks.some((t,i)=>t.check && crew.seats[i]!.machine)) refuse('Remote edits require a task without a host command.')
    if (tasks.some((t,i)=>t.check && crew.seats[i]!.permission !== 'verify')) refuse('Enable host checks for the relevant team role or remove the check.')
  }
  if (value.provider !== undefined && (value.provider !== 'codex' || value.access !== 'sandboxed' || value.outside ||
    (!value.thread && !(tasks.length===1 && (value.crew as Card['crew'])?.seats[0]?.machine && value.ownerApproval===true)) || (value.hosts as string[]).length || (tasks.length < 2 && !(value.crew as Card['crew'])?.seats[0]?.machine) || tasks.length > SPLIT_ABOVE || isPlan({ tasks }))) {
    refuse(`Mixed swarms need 2–${SPLIT_ABOVE} independent sandboxed tasks from a work thread without extra hosts.`)
  }
  if (isPlan({ tasks })) {
    for (const [at, task] of tasks.entries()) {
      if (!titled(task.text)) refuse(`task ${at + 1}'s first line is its title on the board, so in a Plan its text is one line, or that line, a blank line, and the rest`)
    }
    const stages = stagesOf(tasks)
    for (const [index, stage] of stages.slice(0, -1).entries()) {
      if (stage.length > STAGE_MAX) refuse(`stage ${index + 1} has ${stage.length} tasks, and a stage another follows holds at most ${STAGE_MAX}: split the work`)
    }
  }
  const repo = resolve(folder, value.repo as string)
  return { ...(value as unknown as Card), repo }
}

/**
 * A card as the page sends it, checked as the CLI checks one, with the commit its base names now and the hash the
 * sheet's nonce is bound to (sheetHash). The page has no card file, so no folder to read a relative repo from: its
 * repo must be a path from the root.
 */
export function pageCard(value: unknown): { card: Card; sha: string; hash: string } {
  // Checked as the CLI checks it first, so a repo is only ever echoed once it is plain text.
  const card = readCardValue(value, '/')
  const defaults = workspace()
  if (!card.provider && defaults?.model) card.model = defaults.model
  if (defaults?.questions === 'owner') card.questions = 'owner'
  const repo = (value as { repo: string }).repo
  if (!isAbsolute(repo)) refuse(`the card's repo ${repo} must be a full path: the page has no folder to read it from`)
  const sha = baseCommit(card.repo, card.base)
  return { card, sha, hash: sheetHash(card, sha) }
}

/** The commit the card's base names in the owner's repository, by git as the guard runs it: none of the host's config or environment, and SAFE's settings over the repository's. */
export function baseCommit(repo: string, ref: string): string {
  if (!existsSync(repo) || !statSync(repo).isDirectory()) refuse(`the card's repo ${repo} is not a folder`)
  try {
    const sha = execFileSync(GIT, ['-C', repo, ...SAFE, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { env: GIT_ENV as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 30_000 }).trim()
    if (/^[0-9a-f]{40}$/.test(sha)) return sha
  } catch {}
  return refuse(`the card's base ${ref} names no commit in ${repo}`)
}

/**
 * parade's own folder, by this file's place. The caller names it: the CLI its own, the page PARADE_ROOT (which `pnpm
 * dev` gives it), as the page is bundled, where this file's place may not be its place on disk. Nothing here reads
 * PARADE_ROOT, so a stale one in the owner's shell can't move the guard the CLI writes into a check.
 */
const FILE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The guard a check runs before anything installs, by its absolute path. */
const guardPath = (root: string): string => join(root, 'lib', 'check-guard.ts')

/** The muster parade is built against, to install the same one outside the repository. */
const muVersion = (root: string): string => {
  try {
    return (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@openmuster/muster'] ?? 'latest'
  } catch {
    return 'latest'
  }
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
const NO_PNPM = "pnpm isn't on your PATH, and a check installs with it"
const noGuard = (root: string): string => `parade's check guard isn't at ${guardPath(root)}: set PARADE_ROOT to parade's folder`

/** The board the host runs approved work on, when it does now: its record names a live pid, and its serve answers. */
async function hostBoard(env: Env): Promise<string | null> {
  try {
    const record = JSON.parse(readFileSync(hostRecord(env), 'utf8')) as { pid?: unknown; url?: unknown; board?: unknown }
    if (typeof record.pid !== 'number' || !(record.pid > 0) || typeof record.url !== 'string' || !record.url.startsWith('http://127.0.0.1:') || typeof record.board !== 'string') return null
    // A busy local server can reset an idle connection. Retry only the read-only
    // probe, never the owner's Start request or a worker action.
    for (const timeout of [3_000, 6_000]) {
      process.kill(record.pid, 0)
      try {
        const response = await fetch(record.url, { signal: AbortSignal.timeout(timeout) })
        await response.body?.cancel().catch(() => {})
        return record.board
      } catch {
        // Check the process again before trying a fresh connection.
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Why Start won't make this card's job on `board` from the commit `sha`, or null. In order: secrets in the repository
 * at the base, no `mu` a sandboxed run can use, no pnpm for a check, the host not running work (DOWN), the host on
 * another board, a card from a proposal its work thread can't start (proposedRefusal), and a channel that is synced
 * or has a connected agent.
 */
export async function startRefusals(board: Board, card: Card, sha: string, env: Env = process.env, root: string = FILE_ROOT): Promise<string | null> {
  if (card.outside && card.access === 'full') return OUTSIDE_FULL
  const secrets = secretsAtBase(card.repo, sha)
  if (secrets) return secrets
  if (card.access === 'sandboxed') {
    const mu = muRefusal(env.PATH, [card.repo, worktreeRootOf(env)], muVersion(root))
    if (mu) return mu
  }
  if (card.tasks.some((task) => task.check)) {
    if (pnpmPath() === null) return NO_PNPM
    if (!existsSync(guardPath(root))) return noGuard(root)
  }
  const running = await hostBoard(env)
  if (running === null) return DOWN
  // Task ids are a board's own: a job saved for one board must be run by a host on that board.
  const here = await boardOf(board)
  if (here !== running) return `parade's host runs work on another board (${running}), and this would start on ${here}.${OTHER_BOARD_CLI}`
  if (card.thread && card.proposalId !== undefined) {
    const thread = await board.readThread({ id: card.thread })
    if (latestProposal(thread.replies, (await board.whoami()).principal) !== card.proposalId) return 'This proposal was superseded. Open the latest plan.'
  }
  for(const seat of card.crew?.seats??[])if(seat.machine){
    if(!devices().some(m=>(seat.machine==='auto'||seat.machine?.startsWith('pool-')||m.id===seat.machine)&&compatible(m,card.repo,seat.engine,seat)))return 'No available '+seat.engine+' machine for this project. Check Settings → Machines. Node and npm commands require Docker with node:24-bookworm-slim installed.'
  }
  if (env.PARADE_SERVICE === 'login' && !env.PARADE_JOB_TEST) {
    const required = card.provider && (!card.crew || card.crew.seats.some(s=>!s.machine && s.engine==='codex')) ? ['codex','claude'] as const : ['claude'] as const
    const problems = await Promise.all(required.map(async name => {
      const status = await inspectProvider(name)
      return status.ready ? '' : name + ' · ' + status.note + '. Check Agent settings.'
    }))
    if (problems.some(Boolean)) return problems.filter(Boolean).join(' ')
  }
  return proposedRefusal(here, card, env) ?? channelRefusal(board, card.channel, env)
}

/** What the CLI says to do about a host on another board; the page says OTHER_BOARD_PAGE instead (lib/job-respond.ts). */
export const OTHER_BOARD_CLI = " Run pnpm job with the host's MUSTER_DIR and MUSTER_BOARD."
export const OTHER_BOARD_PAGE = " Run parade's page and its host on one board: the same MUSTER_DIR and MUSTER_BOARD."

/** Why a card with text from outside parade doesn't start with full access. */
export const OUTSIDE_FULL = "this card's task text is from outside parade, and text from outside never runs with full access: start it Sandboxed"

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * The Start sheet of spec section 3, with the check's line of section 12.2 when a task has a check, a line at a time:
 * a task's further lines, and then what it runs as, are lines of their own, indented under its number, so none starts
 * where a sheet line does. The CLI prints them joined by line breaks; the page shows them as they are.
 */
export function sheetLines(card: Card, sha: string): string[] {
  const n = card.tasks.length
  const stages = isPlan(card) ? stagesOf(card.tasks) : null
  const kind = stages ? 'Plan' : n > 1 ? 'Tasks' : card.tasks[0]!.check ? 'Goal' : 'Task'
  const title = card.title ?? titleOf(card.tasks[0]!.text)
  const hosts = allowedHosts(card.hosts)
  const line = (at: number): string[] => {
    const task = card.tasks[at]!
    const [first, ...more] = task.text.split('\n')
    const seat = card.crew?.seats[at]
    const what = (seat ? seatBrief(seat) + ' · ' + seat.engine + ' ' + (seat.model || 'default') + ' · ' + seat.permission + (seat.machine?(seat.checkout?' · Send entire tracked checkout and brief to ':' · Send brief and up to 100 tracked text files (256 KB) to ')+(seat.machine.startsWith('pool-')?'a paired worker labelled '+seat.machine.slice(5):seat.machine==='auto'?'any paired worker allowed for this project':(devices().find(m=>m.id===seat.machine)?.name??'offline')+' ['+seat.machine+']')+(seat.after?' after '+new Date(seat.after).toISOString():'')+(seat.command?' · Run offline on worker → '+seat.command:' · No project command'):'') + ' ' : '') + `· as ${task.worker}` + (seat?.machine ? '' : ` · check: ${task.check ?? 'none'}`)
    return more.length === 0 ? [`  ${at + 1}. ${first} ${what}`] : [`  ${at + 1}. ${first}`, ...more.map((said) => `     ${said}`), `     ${what}`]
  }
  return [
    `Start "${title}" · ${kind} · ${plural(n, 'task')}${stages ? ` in ${plural(stages.length, 'stage')}` : ''}`,
    card.crew?.seats.some(s=>s.machine)?`  Coordinator · ${basename(card.repo)} at ${card.base} (${sha}). Paired workers receive committed files including hidden files for full checkouts. Standard workers run locally.`:
    `  Runs as you on this Mac, each task in its own clone of ${basename(card.repo)} at ${card.base} (${sha})`,
    ...(card.provider ? [card.crew ? '  Team ' + card.crew.name + ' · Claude review ' + (card.crew.reviewer || 'default') + ' · your approval' : '  Claude plan → parallel Codex workers → Claude review → your approval',
      '  Codex limits writes to the workspace and granted folders. It can read local files and reach any network host.',
      card.crew?.seats.some(s=>s.machine)?`  Reassign paired tasks manually. Claude budget $${card.budget} per task. Codex has no dollar cap.`:
      `  Up to ${CODEX_LAUNCHES} automatic launches per task. Further launches require Restart. Codex usage has no dollar cap.`,
      '  Combined Claude review covers up to 256 KiB of briefs and changes, with a $1 budget per request.'] : card.access === 'sandboxed'
      ? [`  Sandboxed: no home folder, no ~/.ssh, no gh; network: board + ${hosts.join(', ')}`, "  The sandbox doesn't stop: text leaving through the board; the repo's own .env"]
      : ['  FULL ACCESS: no sandbox. The agents can do whatever you can on this Mac: your files, keys and network']),
    ...(card.model ? ['  Claude worker model · ' + card.model] : []),
    `  Questions: ${card.questions === 'lead' ? 'lead first, then you' : 'you'}${card.provider ? '' : ' · Budget $' + card.budget} · Stops after ${card.timeout}${card.provider ? ' per launch' : ''}`,
    ...(card.ownerApproval ? ['  Final approval always goes to you.'] : []),
    ...(card.outside ? ['  Task text from outside parade: it runs sandboxed, and its check is never trusted.'] : []),
    ...(card.tasks.some((task) => task.check) ? ["  The check runs your repo's code, as the agent changed it, on this Mac outside the sandbox."] : []),
    ...(stages ? ['  Stages run in turn: once a stage is done, its branches are merged into parade/<work>/stage-<n>, and the next starts from that. A conflict stops the work and asks you.'] : []),
    ...(stages && stages.length > 1 ? [`  A stage before the last can't change guarded files (${GUARDED.join(', ')}): put such changes in the last stage.`] : []),
    '',
    `  Repo: ${card.repo}`,
    ...(card.brief ? ['  Shared brief for every task', ...card.brief.split('\n').map(line => '    ' + line)] : []),
    ...(stages
      ? stages.flatMap((stage, index) => [
          `  Stage ${index + 1} · ${stage.length === 1 ? '1 task' : `${stage.length} tasks side by side`}, from ${index === 0 ? card.base : `stage ${index} merged`}`,
          ...stage.flatMap(line),
        ])
      : card.tasks.flatMap((_, at) => line(at))),
  ]
}

/**
 * Makes the card's tasks on `board` as the owner, labelled with a new job's id and each with its guarded check, saves
 * the job, then lets the tasks go for the host to start. The tasks are made held until the job is saved; if anything
 * fails on the way, the tasks made so far are called off, so nothing half made is left to run.
 *
 * A Plan (a card whose tasks wait) is made in one write with muster's `taskPlanStages`, by stage (stagesOf): each task
 * of a stage needs every task of the stage before, and the job records each task's stage, so the host starts a later
 * stage from the one before's merged branch (lib/stages.ts). muster makes a plan's first stage ready at once, so those
 * tasks are held right after, until the job is saved; the later stages wait on them.
 */
export async function createJob(board: Board, card: Card, sha: string, env: Env = process.env, root: string = FILE_ROOT): Promise<{ id: string; tasks: number[] }> {
  const pnpm = card.tasks.some((task) => task.check) ? (pnpmPath() ?? refuse(NO_PNPM)) : null
  const guard = guardPath(root)
  if (pnpm && !existsSync(guard)) refuse(noGuard(root))
  const here = await boardOf(board)
  const id = newJobId()
  const made: { id: number; worker: string; check: string | null; verify: string | null; stage?: number }[] = []
  // The approved check, behind the guard: run on the host, in the task's clone, before anything installs. The job
  // keeps this exact command, and a run trusts the board's check only while it is still this (lib/run-args.ts).
  const verifyOf = (task: CardTask): string | null => (task.check ? verifyCommand(task.check, guard, card.repo, sha, { pnpm: pnpm! }) : null)
  const hold = { kind: STARTING, reason: 'parade is saving the approved job' }
  /** The tasks made held, to let go once the job is saved: a Plan's later stages wait on its first instead. */
  const held: number[] = []
  try {
    if (isPlan(card)) {
      const stages = stagesOf(card.tasks)
      const plan = await board.taskPlanStages({
        channel: card.channel,
        stages: stages.map((stage) => stage.map((at) => {
          const task = card.tasks[at]!
          const verify = verifyOf(task)
          return { ...titled(withBrief(task.text, card.brief))!, assignee: task.worker, labels: { [JOB_LABEL]: id }, ...(verify ? { check: { command: verify, attempts: ATTEMPTS } } : {}) }
        })),
      })
      // In the card's order, each with its stage, from 1.
      const byIndex = new Map<number, { id: number; stage: number }>()
      stages.forEach((stage, index) => stage.forEach((at, k) => byIndex.set(at, { id: plan.stages[index]![k]!.id, stage: index + 1 })))
      for (const [at, task] of card.tasks.entries()) {
        const { id: taskId, stage } = byIndex.get(at)!
        made.push({ id: taskId, worker: task.worker, check: task.check, verify: verifyOf(task), stage })
      }
      for (const task of made.filter((entry) => entry.stage === 1)) {
        await board.taskBlock({ id: task.id, ...hold })
        held.push(task.id)
      }
    } else {
      for (const [index, task] of card.tasks.entries()) {
        const seat = card.crew?.seats[index]
        const verify = verifyOf(task)
        const created = await board.taskCreate({
          channel: card.channel,
          text: seat ? withBrief(task.text, card.brief) + '\n\nRole · ' + seatBrief(seat) : withBrief(task.text, card.brief),
          labels: { [JOB_LABEL]: id },
          ...(verify ? { check: { command: verify, attempts: ATTEMPTS } } : {}),
          hold,
        })
        made.push({ id: created.task.id, worker: task.worker, check: task.check, verify })
        held.push(created.task.id)
      }
    }
    const approved = { ...(card.crew ? {crew:card.crew} : {}), ...(card.ownerApproval ? { ownerApproval: true } : {}), ...(card.provider ? { provider: card.provider } : {}), ...(card.model ? { model: card.model } : {}), board: here, ...(card.brief ? { brief: card.brief } : {}), channel: card.channel, ...(card.thread === undefined ? {} : { thread: card.thread }), repo: card.repo, base: sha, access: card.access, hosts: card.hosts, budget: card.budget, timeout: card.timeout, questions: card.questions, tasks: made }
    // Text from outside: every task is marked from the start, so the host never trusts its check (lib/run-args.ts).
    saveJob({ id, ...approved, ref: card.base, card: cardHash(approved), approvedAt: new Date().toISOString(), answers: {}, runs: {}, escalated: [], closed: false, ...(card.outside ? { outside: made.map((task) => task.id) } : {}) }, env)
  } catch (error) {
    for (const task of made) await board.taskCancel({ id: task.id }).catch(() => undefined)
    throw error
  }
  // Let go: each turns ready, which the host takes as its cue to start it. The job is saved by now: should this fail,
  // the job is closed and its tasks called off, so none of it runs, and the error names the job.
  try {
    for (const task of held) await board.taskUnblock({ id: task })
  } catch (error) {
    await updateJob(id, (job) => {
      job.closed = true
    }, env).catch(() => undefined)
    for (const task of made) await board.taskCancel({ id: task.id }).catch(() => undefined)
    if (!(error instanceof Refused)) process.stderr.write(`parade: ${(error as Error)?.stack ?? String(error)}\n`)
    const said = error instanceof Error ? error.message.replace(/[.\s]*$/, '') : String(error)
    throw new JobLeft(id, `${said}. Job ${id} was saved, then closed with its tasks called off: none of it runs.`, `${said}. The work was saved, then stopped with its tasks called off: none of it runs.`)
  }
  return { id, tasks: made.map((task) => task.id) }
}

/**
 * A Start that failed after its job was saved: the job is closed and its tasks called off, and `job` names it.
 * `page`: the same said in the page's words, which name no job.
 */
export class JobLeft extends Refused {
  readonly job: string
  readonly page: string
  constructor(job: string, message: string, page: string = message) {
    super(message)
    this.job = job
    this.page = page
  }
}

/** The most channels newWorkChannel tries before it gives up: `-2` to this. */
const SLUG_TRIES = 100

/**
 * Makes the channel one work runs in (spec section 12.6): `<current>/<slug>`, the slug from `title` (workSlug), with
 * `-2`, `-3` and on after it when the name is taken, as muster's createChannel says (`created: false`). Each name is
 * asked channelRefusal before it is made, so a channel a connected agent could reach is refused and never made. Sets
 * muster's budget on it to `usd`, before any task is in it; with null (New work's Enter), none yet. Its path.
 */
export async function newWorkChannel(board: Board, current: string, title: string, usd: number | null, env: Env = process.env): Promise<string> {
  const slug = workSlug(title)
  for (let n = 1; n <= SLUG_TRIES; n++) {
    const path = `${current}/${n === 1 ? slug : `${slug}-${n}`}`
    if ((await board.channels()).channels.some((entry) => entry.path === path)) continue
    const why = await channelRefusal(board, path, env)
    if (why) refuse(why)
    if (!(await board.createChannel({ path })).created) continue
    if (usd === null) return path
    try {
      await board.budgetSet({ channel: path, usd })
    } catch (error) {
      throw leftEmpty(error, path)
    }
    return path
  }
  return refuse(`${current} has ${SLUG_TRIES} channels named ${slug} already: give the work another title`)
}

/** A step after the work's channel was made failed: said in the owner's words, with the empty channel named. */
function leftEmpty(error: unknown, channel: string): Refused {
  if (!(error instanceof Refused)) process.stderr.write(`parade: ${(error as Error)?.stack ?? String(error)}\n`)
  const said = error instanceof Error ? error.message.replace(/[.\s]*$/, '') : String(error)
  return new Refused(`${said}. Nothing was started: #${channel} was made and is left empty, with no budget.`)
}

/**
 * Starts the card's work in a channel of its own (newWorkChannel), with muster's budget for the whole work: the card's
 * budget is each run's, so the channel's is that times the tasks. Every refusal is asked before (startRefusals, and
 * the channel's own); if a later step fails, the channel's budget is cleared and the error says the channel is left.
 */
export async function startWork(board: Board, card: Card, sha: string, env: Env = process.env, root: string = FILE_ROOT): Promise<{ id: string; tasks: number[]; channel: string }> {
  if (card.thread !== undefined) return startProposed(board, card, card.thread, sha, env, root)
  const channel = await newWorkChannel(board, card.channel, workTitle(card), card.budget * card.tasks.length, env)
  try {
    return { ...(await createJob(board, { ...card, channel }, sha, env, root)), channel }
  } catch (error) {
    if (error instanceof JobLeft) throw error
    await board.budgetSet({ channel, usd: null }).catch(() => undefined)
    throw leftEmpty(error, channel)
  }
}

/**
 * Why a card naming a work thread can't start from it, or null: the thread must be one New work's Enter made on this
 * board (lib/work-thread.ts), the card's channel must be that thread's, and nothing may have started from it yet.
 */
export function proposedRefusal(here: string, card: Card, env: Env = process.env): string | null {
  if (card.thread === undefined) return null
  const record = workThreadOf(here, card.thread, env)
  if (!record) return `#${card.thread} is not a work thread parade made on this board: start from lead's proposal in the work's own thread`
  if (record.channel !== card.channel) return `the card is for #${card.channel}, and work thread #${card.thread} is in #${record.channel}: the work starts in its work thread's channel`
  if (record.started) return `the work in #${record.channel} was started already, from work thread #${card.thread}: nothing more starts from it`
  return null
}

/**
 * Starts a card from lead's proposal in the channel its work thread is in, made at Enter: muster's budget is set on it
 * now, the card's budget times its tasks, and the job is made there. Once per work thread: the thread is marked
 * started before anything is made, and the mark is taken back if nothing was.
 */
async function startProposed(board: Board, card: Card, thread: number, sha: string, env: Env, root: string): Promise<{ id: string; tasks: number[]; channel: string }> {
  const here = await boardOf(board)
  const why = proposedRefusal(here, card, env)
  if (why) refuse(why)
  // Words from outside in the work thread may have shaped lead's proposal: as a card from outside, never full access,
  // and every task of it outside.
  const outside = await workThreadOutside(board, thread)
  if (outside && card.provider) refuse('Mixed swarms require an internal work thread.')
  if (outside && card.access === 'full') refuse(OUTSIDE_FULL)
  if (!claimWorkStart(here, thread, env)) refuse(proposedRefusal(here, card, env) ?? `the work in #${card.channel} was started already`)
  const channel = card.channel
  try {
    await board.budgetSet({ channel, usd: card.budget * card.tasks.length })
    return { ...(await createJob(board, outside ? { ...card, outside: true } : card, sha, env, root)), channel }
  } catch (error) {
    // A job was saved: its work thread has started it, and doesn't again. The job is closed, so nothing of it runs.
    if (error instanceof JobLeft) {
      const more = ` Work thread #${thread} has started its work and can't start it again: describe it again in New work.`
      throw new JobLeft(error.job, `${error.message}${more}`, `${error.page}${more}`)
    }
    releaseWorkStart(here, thread, env)
    await board.budgetSet({ channel, usd: null }).catch(() => undefined)
    if (!(error instanceof Refused)) process.stderr.write(`parade: ${(error as Error)?.stack ?? String(error)}\n`)
    const said = error instanceof Error ? error.message.replace(/[.\s]*$/, '') : String(error)
    throw new Refused(`${said}. Nothing was started: #${channel} has no budget, and its work thread can start it again.`)
  }
}

/** The most characters of a description New work sends to lead. */
export const DESCRIPTION_MAX = 20_000

/** What New work's Enter sends: the description, its type, and the defaults line as the composer shows them. */
export type ProposeInput = { channel: unknown; text: unknown; type: unknown; settings: unknown }

const TYPE_WORDS: Record<string, string> = { task: 'Task', goal: 'Goal', plan: 'Plan' }
const SETTINGS = ['crew', 'repo', 'base', 'access', 'hosts', 'budget', 'timeout', 'worker']

/**
 * New work's Enter (spec sections 1 and 12.6). First every refusal Start would ask that can be asked now, of the
 * description as a one-task card on the composer's settings (pageCard and startRefusals); only then the work's channel,
 * `<current>/<slug>`, with no budget until Start, and the description posted there by the owner as the root of its
 * work thread, naming lead, with the settings under it, since lead reads only the thread. The thread is recorded as a
 * work thread (lib/work-thread.ts), which lead's wake asks for. If the post fails, the error says the channel is left.
 */
export async function proposeWork(board: Board, input: ProposeInput, env: Env = process.env, root: string = FILE_ROOT): Promise<{ channel: string; thread: number }> {
  if (typeof input.channel !== 'string' || input.channel.trim() === '') refuse('New work needs the channel it was opened in')
  if (typeof input.text !== 'string' || input.text.trim() === '') refuse('Describe the work first')
  const text = (input.text as string).trim()
  if (text.length > DESCRIPTION_MAX) refuse(`A description is at most ${DESCRIPTION_MAX} characters: say the rest to lead in the thread`)
  if (DESCRIPTION_CONTROL.test(text)) refuse('The description has a control character: lead and the Start sheet read it as it is')
  if (typeof input.type !== 'string' || !Object.hasOwn(TYPE_WORDS, input.type)) refuse('The type is task, goal or plan')
  const settings = input.settings as Record<string, unknown> | null
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) refuse('New work needs its settings: repo, base, access, hosts, budget, time limit and worker')
  const extra = Object.keys(settings!).filter((key) => !SETTINGS.includes(key))
  if (extra.length) refuse(`The settings have fields parade doesn't know: ${extra.join(', ')}`)
  if (typeof settings!.repo !== 'string') refuse('Pick a repo: its full path')
  const selected = settings!.crew
  const crew = selected ? crews(env).find(c=>c.name===selected) : undefined
  if (selected && !crew) refuse('That team is no longer available.')
  const title = titleOf(text)
  const { repo, base, access, hosts, budget, timeout, worker } = settings!
  // Asked as a Start of the description alone would be: the repo at its base, the worker, the host, the channel. A
  // card's task text takes no tab (the sheet prints it as it is), so the asking card has spaces where it had tabs.
  const { card, sha } = pageCard({ title, channel: input.channel, repo, base, access, hosts, budget, timeout, questions: 'lead', tasks: [{ text: text.replaceAll('\t', ' '), worker, check: null }] })
  const why = await startRefusals(board, card, sha, env, root)
  if (why) refuse(why)
  const here = await boardOf(board)
  const owner = (await board.whoami()).principal
  const channel = await newWorkChannel(board, card.channel, title, null, env)
  const said = [
    text,
    '',
    `@[${owner}+${LEAD}] propose this as work.`,
    `Type: ${TYPE_WORDS[input.type as string]} · Repo: ${card.repo} at ${card.base} · ${card.access === 'full' ? 'Full access' : 'Sandboxed'} · Hosts: ${card.hosts.length ? card.hosts.join(', ') : 'none'} · Budget: $${card.budget} a task · Time limit: ${card.timeout} · Worker: ${card.tasks[0]!.worker}`,
  ].join('\n')
  let posted: { id: number }
  try {
    posted = await board.post({ channel, text: said })
  } catch (error) {
    throw leftEmpty(error, channel)
  }
  try {
    saveWorkThread({ crew, thread: posted.id, channel, board: here, at: new Date().toISOString() }, env)
  } catch (error) {
    process.stderr.write(`parade: ${(error as Error)?.stack ?? String(error)}\n`)
    const why = error instanceof Error ? error.message.replace(/[.\s]*$/, '') : String(error)
    refuse(`${why}. #${channel} was made and the description was posted there (#${posted.id}), but parade couldn't record it as a work thread: lead won't answer it, and nothing starts from it. Describe the work again.`)
  }
  return { channel, thread: posted.id }
}

/** What a description may not hold: control and format characters, but a line break or a tab. */
const DESCRIPTION_CONTROL = /(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029]/u

/** The most characters of a title taken from text: its first line, cut. */
const TITLE_MAX = 80

/** A title from text: its first line, a space for each tab (a title is one line, with no control character), at most
 * TITLE_MAX characters, cut between characters (code points), never inside one. */
export const titleOf = (text: string): string => [...text.split('\n')[0]!.replaceAll('\t', ' ')].slice(0, TITLE_MAX).join('')

/** The title a work's channel is named by: the card's, else its first task's first line, as the sheet's. */
export const workTitle = (card: Card): string => card.title ?? card.tasks[0]!.text.split('\n')[0]!

/** How long a nonce lasts: the time to read a sheet and press Start. */
export const NONCE_MS = 10 * 60_000
/** The most nonces live at once: sheets open and not yet started. */
export const NONCES_MAX = 32

/** Past NONCES_MAX: the page answers 429. */
export class TooManyNonces extends Error {}

/** Whether a nonce issued at `issuedAt` is still good at `now`: one clock for issuing, pruning and taking. */
const live = (issuedAt: unknown, now: number): boolean => typeof issuedAt === 'number' && issuedAt <= now && now - issuedAt < NONCE_MS
/** 32 random bytes, base64url: what a nonce looks like, checked before it becomes part of a path. */
const NONCE = /^[A-Za-z0-9_-]{43}$/

/** The hash of a card as the sheet shows it: checked, defaults filled in, the repo a path, and the commit its base named. */
export const sheetHash = (card: Card, sha: string): string => createHash('sha256').update(JSON.stringify(canonical({ card, sha }))).digest('hex')

type Bound = { hash: string; card: Card; sha: string; issuedAt: number }

/** Where nonces are kept, made if missing: private to the owner. */
const noncesDir = (env: Env): string => {
  const dir = join(stateDir(env), 'nonces')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/**
 * A one-time nonce for the page's Start, bound to this card and commit (sheetHash) and kept with them, so Start
 * makes the job from what the sheet showed and nothing the request says. One file per nonce, made only if new,
 * readable by the owner alone. Nonces past their time, by the clock they are taken by, are removed as a new one is
 * issued; with NONCES_MAX live it throws TooManyNonces. A nonce being taken (renamed aside) is left to its taker.
 */
export function issueNonce(card: Card, sha: string, env: Env = process.env, now: number = Date.now()): string {
  const dir = noncesDir(env)
  let kept = 0
  for (const name of readdirSync(dir)) {
    if (!NONCE.test(name)) continue
    try {
      const { issuedAt } = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { issuedAt?: unknown }
      if (live(issuedAt, now)) {
        kept++
        continue
      }
    } catch {
      // Unreadable, or taken meanwhile: not a live nonce.
    }
    rmSync(join(dir, name), { force: true })
  }
  if (kept >= NONCES_MAX) throw new TooManyNonces(`Too many Start sheets are open (${NONCES_MAX}): start one, or wait for one to run out (ten minutes), then open the sheet again.`)
  const nonce = randomBytes(32).toString('base64url')
  const bound: Bound = { hash: sheetHash(card, sha), card, sha, issuedAt: now }
  writeFileSync(join(dir, nonce), JSON.stringify(bound), { flag: 'wx', mode: 0o600 })
  return nonce
}

/**
 * Takes a nonce, once: what it was bound to when it is for `hash` and in time, else null. It is moved out of the way
 * before it is read, so of two Starts with one nonce only one finds it; it is spent by the try, right or wrong.
 */
export function claimNonce(nonce: unknown, hash: string, env: Env = process.env, now: number = Date.now()): { card: Card; sha: string } | null {
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) return null
  const dir = noncesDir(env)
  const taken = join(dir, `${nonce}.${process.pid}.${randomBytes(4).toString('hex')}.taken`)
  try {
    renameSync(join(dir, nonce), taken)
  } catch {
    return null
  }
  try {
    const bound = JSON.parse(readFileSync(taken, 'utf8')) as Bound
    if (!live(bound.issuedAt, now)) return null
    if (typeof bound.hash !== 'string' || bound.hash !== hash || sheetHash(bound.card, bound.sha) !== hash) return null
    return { card: bound.card, sha: bound.sha }
  } catch {
    return null
  } finally {
    rmSync(taken, { force: true })
  }
}

/** Whether a nonce was good for `hash`, taking it: true once, then never again. */
export const takeNonce = (nonce: unknown, hash: string, env: Env = process.env, now: number = Date.now()): boolean => claimNonce(nonce, hash, env, now) !== null
