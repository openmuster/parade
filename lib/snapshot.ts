import type { Board, Message, Task, TaskListing, ThreadSummary } from '@openmuster/muster'
import { hostRunsWork, workDefaults, type WorkDefaults } from './jobs.ts'
import { asking, type Asking } from './questions.ts'
import { redact } from './redact.ts'
import { members, type Member } from './roster.ts'
import { pagesOf, THREAD_PAGE } from './store.ts'

export { THREAD_PAGE }

/**
 * `pages`: how many pages of a channel's threads to read, the latest first. Default one. `keyed`: the page carries
 * parade's key, which Start always asks for: only then is New work offered (with the repo paths of its defaults).
 */
export type View = { channel?: string | null; thread?: number | null; board?: boolean; pages?: number; keyed?: boolean }

/**
 * A task as the page is sent it: the lines an agent writes about where it is (its result, why it failed, why it is held,
 * what it said done with while checked) redacted (spec section 11). Its text and the thread's messages stay as written.
 */
export function shownTask<T extends Pick<Task, 'result' | 'reason' | 'hold' | 'verifying'>>(task: T): T
export function shownTask<T extends Pick<Task, 'result' | 'reason' | 'hold' | 'verifying'>>(task: T | null): T | null
export function shownTask<T extends Pick<Task, 'result' | 'reason' | 'hold' | 'verifying'>>(task: T | null): T | null {
  if (!task) return task
  const line = (said: string | null | undefined) => (typeof said === 'string' ? redact(said) : said)
  return {
    ...task,
    result: line(task.result),
    reason: line(task.reason),
    hold: task.hold && { ...task.hold, kind: redact(task.hold.kind), reason: line(task.hold.reason) },
    verifying: task.verifying && { ...task.verifying, result: line(task.verifying.result) },
  }
}

/** The most of a task's brief a card is sent: it shows the start of it. */
const BRIEF = 400
/** How many tasks the board lists, the latest active: muster's own largest page. */
const TASKS = 200

export type Snapshot = {
  /** The board's place when this was read: an older snapshot never replaces a newer one. */
  cursor: number
  me: Member
  members: Member[]
  channels: { path: string; threads: number }[]
  channel: string | null
  threads: ThreadSummary[]
  /** How many pages of threads were read, and whether there are older threads than those. */
  pages: number
  older: boolean
  /**
   * Where the next page would start, when `older`: every thread not read was last active before this point on
   * the board, so its first message's ID is below it. Null when every thread was read.
   */
  before: number | null
  open: { message: Message; replies: Message[]; task: Task | null } | null
  /** Where each agent's folder is served, for previews, and the capability it is served under: null when nothing serves them. */
  work: { port: number; cap: string } | null
  /** The channel's tasks, the latest active last, when the board is asked for. `more`: some were left out. */
  tasks: { list: TaskListing[]; more: boolean } | null
  /** Of the tasks on screen (the open one, the board's, the channel's threads'), those asking you something: lib/questions.ts. */
  questions: Asking[]
  /** While a host runs approved work and the page has the key, the channel's defaults for New work; else null, and the Board's New task stays. */
  newWork: WorkDefaults | null
}

/**
 * What the page shows, read fresh: the cursor first, so nothing that lands during the read is missed (the
 * next look at the feed brings it). A thread that is gone, or a channel that isn't there, reads as empty
 * rather than as an error: a link may outlive what it pointed at.
 */
export async function snapshot(team: Board, view: View = {}, env: Record<string, string | undefined> = process.env): Promise<Snapshot> {
  const cursor = await team.head()
  const { principal } = await team.whoami()
  const all = members(principal, (await team.actors()).actors)
  const { channels } = await team.channels()
  let open: Snapshot['open'] = null
  if (view.thread) {
    try {
      const read = await team.readThread({ id: view.thread })
      open = { message: read.message, replies: read.replies, task: shownTask(read.task) }
    } catch {
      open = null
    }
  }
  const channel = open?.message.channel ?? view.channel ?? channels[0]?.path ?? null
  const pages = pagesOf(view.pages ?? 1)
  const { threads, older, before } = channel && channels.some((entry) => entry.path === channel) ? await threadsOf(team, channel, pages) : { threads: [], older: false, before: null }
  let tasks: Snapshot['tasks'] = null
  if (view.board && channel && channels.some((entry) => entry.path === channel)) {
    const listed = await team.taskList({ channel, state: 'all', latest: true, limit: TASKS })
    tasks = { list: listed.tasks.map((task) => shownTask(task.text.length > BRIEF ? { ...task, text: `${task.text.slice(0, BRIEF - 1)}…` } : task)), more: listed.more }
  } else if (view.board) tasks = { list: [], more: false }
  const port = Number(env.PARADE_WORK_PORT)
  const questions = await asking(team, [open?.task, ...(tasks?.list ?? []), ...threads.map((thread) => thread.task)], env)
  return { cursor, me: all[0]!, members: all, channels: channels.map(({ path, threads: count }) => ({ path, threads: count })), channel, threads, pages, older, before, open, work: Number.isInteger(port) && port > 0 && env.PARADE_WORK_CAP ? { port, cap: env.PARADE_WORK_CAP } : null, tasks, questions, newWork: view.keyed && channel && hostRunsWork(env) ? workDefaults(channel, env) : null }
}

/**
 * A channel's threads, the latest active first, a page at a time back to `pages`: each page starts where
 * the last one's oldest left off. Every read goes back as far, so the page reading again on news never
 * drops the older pages. No thread comes twice: activity only grows, so one that moved up between two
 * pages is left out of the later one, and the read its move sets off shows it on top.
 */
async function threadsOf(team: Board, channel: string, pages: number): Promise<{ threads: ThreadSummary[]; older: boolean; before: number | null }> {
  const threads: ThreadSummary[] = []
  let before: number | undefined
  for (let page = 0; page < pages; page++) {
    const read = await team.readChannel({ channel, limit: THREAD_PAGE, ...(before === undefined ? {} : { before }) })
    threads.push(...read.threads.map((thread) => (thread.task ? { ...thread, task: shownTask(thread.task) } : thread)))
    if (read.older === null) return { threads, older: false, before: null }
    before = read.older
  }
  return { threads, older: true, before: before ?? null }
}
