import type { Attachment, Board, Message } from '@openmuster/muster'
import { channelPath } from './channel.ts'
import { isMaker, type Maker } from './maker.ts'
import { isColumn, type Column } from './columns.ts'
import { byPerson } from './message.ts'
import { boardOf, jobOfTask } from './jobs.ts'
import { workAct } from './job-act.ts'
import { questions, stillAsked } from './questions.ts'
import { APPROVAL } from './routing.ts'
import { moveTask } from './tasks.ts'

/** A write the page may ask for. Anything else, or a field of the wrong kind, is refused before the board sees it. */
export type Act =
  | { do: 'post'; channel: string; text: string; attachments?: Attachment[]; idempotencyKey?: string }
  | { do: 'reply'; to: number; text: string; attachments?: Attachment[]; idempotencyKey?: string }
  | { do: 'answerSelected'; selected: { id: number; seq: number }[]; text: string }
  | { do: 'answer'; id: number; text: string; asked?: number; idempotencyKey?: string }
  | { do: 'react'; id: number; emoji: string; remove?: boolean }
  | { do: 'preview'; id: number; url: string | null }
  | { do: 'task'; id: number; to: Column }
  | { do: 'task-create'; channel: string; text: string; backlog?: boolean }
  | { do: 'task-cancel'; id: number }
  | { do: 'channel-create'; path: string }
  | { do: 'edit'; id: number; text: string; revision?: number }
  | { do: 'delete'; id: number }
  | { do: 'maker'; actor: string; maker: Maker | null }
  // Work: each changes running work, so app/api/act takes them only with the key (lib/job-act.ts).
  | { do: 'jobAdd'; job: string; text: string; count: number }
  | { do: 'jobRestart'; job: string; task: number; run: number }
  | { do: 'jobPause' | 'jobResume'; job: string }
  | { do: 'jobStop'; job: string }
  | { do: 'jobRetry'; job: string; task: number }
  | { do: 'checkAccept'; job: string; task: number }
  | { do: 'takeOver'; job: string; task: number }

export class Refusal extends Error {
  reason: string
  constructor(reason: string, message: string) {
    super(message)
    this.reason = reason
  }
}

const text = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new Refusal('invalid', `${name} is missing.`)
  return value
}
const id = (value: unknown, name: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Refusal('invalid', `${name} isn't a message.`)
  return value
}
const files = (value: unknown): Attachment[] => {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Refusal('invalid', 'attachments is not a list.')
  return value.map((entry) => {
    const file = entry as Partial<Attachment>
    if (typeof file?.id !== 'string' || !/^[0-9a-f]{64}$/.test(file.id) || typeof file.name !== 'string' || typeof file.type !== 'string' || typeof file.size !== 'number') throw new Refusal('invalid', 'An attachment is not a stored file.')
    return { id: file.id, name: file.name, type: file.type, size: file.size }
  })
}

/**
 * The page's own name for one send, kept while it is pending and sent again with a retry, so the board
 * writes it once however many times it is asked. Short and plain: muster takes up to 200 characters, and
 * scopes the key to whoever writes.
 */
const sendKey = (value: unknown): { idempotencyKey?: string } => {
  if (value === undefined) return {}
  if (typeof value !== 'string' || !/^[\w-]{8,64}$/.test(value)) throw new Refusal('invalid', 'idempotencyKey is not a send\'s key.')
  return { idempotencyKey: value }
}

/** A new channel's path: lowercase segments joined by `/`, as muster takes it. */
const channel = (value: unknown): string => {
  const path = typeof value === 'string' ? channelPath(value) : null
  if (!path) throw new Refusal('invalid_channel', 'A channel is lowercase letters, numbers, ".", "_" and "-", in parts joined by "/": design/posters.')
  return path
}

/** An address a preview may point at: http or https, short enough for a label. */
export function previewUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Refusal('invalid_preview', 'A preview is an address: http://localhost:3001')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Refusal('invalid_preview', 'A preview is an http or https address.')
  if (url.href.length > 256) throw new Refusal('invalid_preview', 'A preview address is at most 256 characters.')
  return url.href
}

/**
 * A message the person may change: one they wrote, as `byPerson` says. Read first, since muster would let
 * the board's owner change any message here, an agent's or a Linear comment's among them.
 */
async function own(team: Board, message: number): Promise<Message> {
  // A deleted reply is left out of its thread, and a message that isn't there is muster's not_found.
  const read = await team.readThread({ id: message }).catch(() => null)
  const found = read ? [read.message, ...read.replies].find((entry) => entry.id === message) : undefined
  if (!found || found.deleted) throw new Refusal('not_found', `No message ${message}.`)
  if (!byPerson(found.by, (await team.whoami()).principal)) throw new Refusal('not_yours', 'Only a message you wrote can be changed here.')
  return found
}

/**
 * An edit, at the revision the page drew: text someone changed meanwhile is not written over. Without one,
 * at the revision just read, so the message checked is the message changed.
 */
async function editOwn(team: Board, message: number, text: string, revision: unknown): Promise<Message> {
  const found = await own(team, message)
  if (revision === undefined) return team.edit({ id: message, text, ifRevision: found.revision })
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) throw new Refusal('invalid', 'revision isn\'t a revision.')
  return team.edit({ id: message, text, ifRevision: revision })
}

/** A delete, at the revision just read. A task's first message calls the task off with it: muster's rule. */
async function deleteOwn(team: Board, message: number): Promise<Message> {
  const found = await own(team, message)
  return team.remove({ id: message, ifRevision: found.revision })
}

/**
 * Answers a task held for an answer: the reply and the unblock in one write (muster's `answer`). One that is no
 * longer held that way is refused, so the words aren't lost as a reply nobody unblocked for: send them as one.
 * `asked`: the block it answers, by its place in the log. When a newer question has replaced that one, the answer
 * is refused too, so a late try can't release a question it was never written for. A task of approved work held for
 * approval (a worker's "ready to merge", sent up to the owner) is answered as that: muster answers `needs_input` unless
 * told the kind. Outside a job, only `needs_input` is answered here, as before.
 */
async function answer(team: Board, task: number, text: string, asked: number | undefined, key: { idempotencyKey?: string }, env: Record<string, string | undefined>) {
  if (asked !== undefined && !(await stillAsked(team, task, asked))) throw new Refusal('not_asking', `#${task} asks something new since. Send it as a reply instead.`)
  const held = await team.task(task)
  const approval = held?.state === 'blocked' && held.hold?.kind === APPROVAL && jobOfTask(await boardOf(team), task, env) !== null
  const answered = await team.taskAnswer({ ids: [task], text, ...key, ...(approval ? { kind: APPROVAL } : {}) })
  const skipped = answered.skipped.find((entry) => entry.id === task)
  if (skipped) throw new Refusal('not_asking', `#${task} isn't waiting for an answer any more. Send it as a reply instead.`)
  return answered
}

/**
 * Confirms an agent's maker in muster, or clears it with null, as the board's owner: muster refuses anyone else. Only
 * the makers the page draws a glyph for. A muster from before confirmed makers has no `actorMaker`: refused, saying so.
 */
async function confirmMaker(team: Board, actor: unknown, maker: unknown): Promise<unknown> {
  if (typeof actor !== 'string' || !/^[^\s+]+\+[^\s+]+$/.test(actor)) throw new Refusal('invalid', 'actor isn\'t an agent\'s whole ID.')
  if (maker !== null && (typeof maker !== 'string' || !isMaker(maker))) throw new Refusal('invalid', 'maker isn\'t one the page knows.')
  const confirm = (team as Board & { actorMaker?: (request: { actor: string; maker: string | null }) => Promise<unknown> }).actorMaker
  if (typeof confirm !== 'function') throw new Refusal('unsupported', 'This muster can\'t confirm a maker: update it.')
  return confirm.call(team, { actor, maker })
}

/** Does one write as the person, and returns what the board answered. `env`: where parade's state is, for the jobs. */
export async function act(team: Board, body: unknown, env: Record<string, string | undefined> = process.env): Promise<unknown> {
  const ask = (body ?? {}) as Record<string, unknown>
  switch (ask.do) {
    case 'post':
      return team.post({ channel: text(ask.channel, 'channel'), text: text(ask.text, 'text'), attachments: files(ask.attachments), ...sendKey(ask.idempotencyKey) })
    case 'reply':
      return team.reply({ to: id(ask.to, 'to'), text: text(ask.text, 'text'), attachments: files(ask.attachments), ...sendKey(ask.idempotencyKey) })
    case 'answerSelected': {
      if (!Array.isArray(ask.selected) || ask.selected.length < 2) throw new Refusal('invalid', 'Select at least two questions.')
      const current = new Map((await questions(team, env)).filter(q => !q.approval).map(q => [q.id, q.seq]))
      const ids = ask.selected.map(entry => {
        const task = id(entry?.id, 'id')
        if (current.get(task) !== id(entry?.seq, 'seq')) throw new Refusal('not_asking', `Question #${task} changed. Review the selection before sending.`)
        return task
      })
      if (new Set(ids).size !== ids.length) throw new Refusal('invalid', 'Select each question only once.')
      const result = await team.taskAnswer({ ids, text: text(ask.text, 'text') })
      return { answered: result.answered.map(entry => entry.task.id), skipped: result.skipped.map(entry => entry.id) }
    }
    case 'answer':
      return answer(team, id(ask.id, 'id'), text(ask.text, 'text'), ask.asked === undefined ? undefined : id(ask.asked, 'asked'), sendKey(ask.idempotencyKey), env)
    case 'react':
      return team.react({ id: id(ask.id, 'id'), emoji: text(ask.emoji, 'emoji'), ...(ask.remove === true ? { remove: true } : {}) })
    case 'preview':
      return ask.url === null ? team.label({ id: id(ask.id, 'id'), unset: ['preview'] }) : team.label({ id: id(ask.id, 'id'), set: { preview: previewUrl(text(ask.url, 'url')) } })
    case 'task':
      if (!isColumn(ask.to)) throw new Refusal('invalid', 'to is not a column of the board.')
      return moveTask(team, id(ask.id, 'id'), ask.to)
    case 'task-create':
      return team.taskCreate({ channel: text(ask.channel, 'channel'), text: text(ask.text, 'text'), ...(ask.backlog === true ? { hold: { kind: 'backlog' } } : {}) })
    case 'task-cancel':
      return team.taskCancel({ id: id(ask.id, 'id') })
    case 'channel-create':
      // Not private: in muster that only narrows what a scoped token reaches, and the page hands out no tokens.
      return team.createChannel({ path: channel(ask.path) })
    case 'edit':
      return editOwn(team, id(ask.id, 'id'), text(ask.text, 'text'), ask.revision)
    case 'delete':
      return deleteOwn(team, id(ask.id, 'id'))
    case 'maker':
      return confirmMaker(team, ask.actor, ask.maker)
    case 'jobRestart':
    case 'jobAdd':
    case 'jobPause':
    case 'jobResume':
    case 'jobStop':
    case 'jobRetry':
    case 'checkAccept':
    case 'takeOver':
      return workAct(team, ask, env)
    default:
      throw new Refusal('invalid', 'Not something this page does.')
  }
}
