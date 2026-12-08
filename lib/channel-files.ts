// A channel's files: every file attached in its threads, the newest first, with who posted it, when, and in
// which thread. Read from the board each time, as far back as a bound: the latest active threads, then the
// newest files among them.
import type { Attachment, Board, Message } from '@openmuster/muster'
import { channelPath } from './channel.ts'
import { refused } from './guard.ts'
import { Refusal } from './act.ts'
import { failed, ok } from './respond.ts'
import { settled } from './text.ts'

/** How many of a channel's threads are looked through, the latest active first: two of the page's pages. */
export const MAX_THREADS = 200
/** The most files listed, the newest kept. */
export const MAX_FILES = 500
/** How much of a thread's first message a row is sent: the start of it, to say which thread. */
const TOPIC = 200
const PAGE = 100

/** One file in the list. `by`: the writer's whole actor ID. `topic`: the start of its thread's first message. */
export type ChannelFile = { message: number; thread: number; by: string; at: string; file: Attachment; topic: string }

export type ChannelFiles = { cursor: number; channel: string; files: ChannelFile[]; more: boolean }

const actor = (by: Message['by']): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)

/** The files in some threads, the newest message first and a message's files in the order attached; at most `most`. */
export function filesOf(threads: { message: Message; replies: Message[] }[], most: number = MAX_FILES): { files: ChannelFile[]; more: boolean } {
  const files: ChannelFile[] = []
  for (const { message: root, replies } of threads) {
    const text = settled(root.text, root.mentions)
    const topic = root.deleted ? '' : text.length > TOPIC ? `${text.slice(0, TOPIC - 1)}…` : text
    for (const message of [root, ...replies]) {
      if (message.deleted) continue
      for (const file of message.attachments) files.push({ message: message.id, thread: root.id, by: actor(message.by), at: message.at, file, topic })
    }
  }
  files.sort((a, b) => b.message - a.message)
  return { files: files.slice(0, most), more: files.length > most }
}

/**
 * A channel's files, read fresh: its latest active threads, and the replies of each that has more than the one
 * the channel's list carries. `more` says the list was cut: older threads weren't looked through, or there
 * were more files than are sent.
 */
export async function channelFiles(team: Board, channel: string): Promise<ChannelFiles> {
  const cursor = await team.head()
  const { channels } = await team.channels()
  if (!channels.some((entry) => entry.path === channel)) return { cursor, channel, files: [], more: false }
  const threads: { message: Message; replies: Message[] }[] = []
  let before: number | undefined
  let older = false
  while (threads.length < MAX_THREADS) {
    const read = await team.readChannel({ channel, limit: Math.min(PAGE, MAX_THREADS - threads.length), ...(before === undefined ? {} : { before }) })
    for (const summary of read.threads) {
      // The list carries a thread's first message and its latest reply: with one reply or none that is all of it.
      if (summary.replies <= 1) threads.push({ message: summary.message, replies: summary.last && summary.last.id !== summary.message.id ? [summary.last] : [] })
      else {
        const thread = await team.readThread({ id: summary.message.id }).catch(() => null)
        threads.push(thread ? { message: thread.message, replies: thread.replies } : { message: summary.message, replies: summary.last ? [summary.last] : [] })
      }
    }
    if (read.older === null) break
    before = read.older
    older = threads.length >= MAX_THREADS
  }
  const { files, more } = filesOf(threads)
  return { cursor, channel, files, more: more || older }
}

/** `/api/channel-files?c=<channel>`: a channel's files, read like the rest of the board. */
export async function handle(team: Board, request: Request, env: Record<string, string | undefined> = process.env): Promise<Response> {
  const no = refused(request, {}, env)
  if (no) return no
  try {
    const given = new URL(request.url).searchParams.get('c') ?? ''
    const channel = given.length <= 256 ? channelPath(given) : null
    if (!channel) throw new Refusal('invalid', 'Which channel? ?c=dev')
    return ok(await channelFiles(team, channel))
  } catch (error) {
    return failed(error)
  }
}
