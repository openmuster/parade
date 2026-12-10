import type { Attachment } from '@openmuster/muster'
import type { Snapshot } from './snapshot.ts'

/**
 * A write the page has sent and the board hasn't answered yet, or refused. `answer`: it answers the thread's task
 * and unblocks it (no files: muster's answer carries none), `asked` the question it answers (its block's place in
 * the log). `reason`: the board's word for a refusal (`not_asking`: no longer the question it was written for). `key` is also the send's
 * idempotency key on the board, and `body` the text exactly as sent: a retry sends the same request under
 * the same key, so it lands once even when the first try did land and only its answer was lost.
 */
export type Pending = { key: string; thread: number | null; channel: string; text: string; body: string; attachments: Attachment[]; error?: string; reason?: string; answer?: boolean; asked?: number }

/** What the page asks the board for a pending send, the first time and every time again: the same request under the same key. */
export const sendRequest = (entry: Pending) =>
  entry.answer && entry.thread
    ? { do: 'answer' as const, id: entry.thread, text: entry.body, ...(entry.asked === undefined ? {} : { asked: entry.asked }), idempotencyKey: entry.key }
    : entry.thread
    ? { do: 'reply' as const, to: entry.thread, text: entry.body, attachments: entry.attachments, idempotencyKey: entry.key }
    : { do: 'post' as const, channel: entry.channel, text: entry.body, attachments: entry.attachments, idempotencyKey: entry.key }

/**
 * A refused answer, sent instead as a plain reply: the same words, under a key of its own, since the board may
 * have written the answer's key already. Nothing is unblocked by it.
 */
export const asReply = (entry: Pending, key: string): Pending => {
  const { error: _, reason: __, answer: ___, asked: ____, ...reply } = entry
  return { ...reply, key }
}

/** Whether an answer to a thread's task is on its way, or refused and not yet let go: the composer leaves answering until then. */
export const answering = (pending: Pending[], thread: number): boolean => pending.some((entry) => entry.thread === thread && entry.answer)

/** A new send's key: random, since a page reloaded or open twice must never reuse one. Works without a secure context, unlike `randomUUID`. */
export const sendKey = (): string => `send-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`

export type State = {
  /** The view that was last asked for: a snapshot of any other view is dropped. */
  view: string
  snapshot: Snapshot | null
  live: boolean
  pending: Pending[]
  /** Why nothing can be read, in the board's words. `key` means: open the link that carries it. */
  blocked: { reason: string; message: string } | null
}

export type Action =
  | { type: 'view'; view: string }
  | { type: 'snapshot'; view: string; snapshot: Snapshot }
  | { type: 'blocked'; reason: string; message: string }
  | { type: 'live'; live: boolean }
  | { type: 'sending'; pending: Pending }
  | { type: 'sent'; key: string }
  | { type: 'refused'; key: string; error: string; reason?: string }
  | { type: 'retry'; key: string }
  | { type: 'dismiss'; key: string }

export const initial: State = { view: '', snapshot: null, live: false, pending: [], blocked: null }

/** One page of a channel's threads, the latest active first. Reading further back reads one more. */
export const THREAD_PAGE = 100

/** The most pages of a channel's threads the page reads back: each is read again on every change, so depth costs each time. */
export const MAX_PAGES = 20

/** How many pages of threads a view asks for, as a whole number from 1 to MAX_PAGES. */
export const pagesOf = (value: unknown): number => {
  const pages = Number(value)
  return Number.isInteger(pages) ? Math.min(Math.max(pages, 1), MAX_PAGES) : 1
}

/**
 * The view as a key: which channel and thread a snapshot is of, whether it is the channel's board, and how
 * far back its threads go. A read that went less far back is of another view, so it never replaces a deeper one.
 */
export const viewKey = (channel: string | null, thread: number | null, board = false, pages = 1): string => `${channel ?? ''}#${thread ?? ''}${board ? '#board' : ''}${pages > 1 ? `#${pages}` : ''}`

export const keyOf = (snapshot: Snapshot): string => viewKey(snapshot.channel, snapshot.open?.message.id ?? null, snapshot.tasks !== null, snapshot.pages)

/**
 * The page's state. Two rules keep it calm: a snapshot of a view the reader has left is dropped, and an
 * older snapshot of the same view never replaces a newer one (two reads can come back out of order).
 */
export function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'view':
      return { ...state, view: action.view }
    case 'snapshot': {
      if (action.view !== state.view) return state
      const same = state.snapshot && keyOf(state.snapshot) === keyOf(action.snapshot)
      if (same && state.snapshot && action.snapshot.cursor < state.snapshot.cursor) return state
      return { ...state, snapshot: action.snapshot, blocked: null }
    }
    case 'blocked':
      return { ...state, blocked: { reason: action.reason, message: action.message } }
    case 'live':
      return state.live === action.live ? state : { ...state, live: action.live }
    case 'sending':
      return { ...state, pending: [...state.pending, action.pending] }
    case 'sent':
    case 'dismiss':
      return { ...state, pending: state.pending.filter((entry) => entry.key !== action.key) }
    case 'refused':
      return { ...state, pending: state.pending.map((entry) => (entry.key === action.key ? { ...entry, error: action.error, ...(action.reason ? { reason: action.reason } : {}) } : entry)) }
    case 'retry':
      // Back to sending: the same entry, under the same key, without the reason it failed.
      return { ...state, pending: state.pending.map((entry) => {
        if (entry.key !== action.key) return entry
        const { error: _, reason: __, ...again } = entry
        return again
      }) }
  }
}
