// What an agent is doing right now, for the page to show while it works: the text it is writing and the
// tools it runs. This never goes on the board. The board is the record, and a record of every keystroke
// would bury it; what lands there is the agent's reply. So a wake writes its activity to a small file of
// its own, one per thread and agent, started over at each wake, and the page follows that file.
import { appendFileSync, mkdirSync, openSync, closeSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { redact } from './redact.ts'
import type { Activity } from './working.ts'

export { show, type Activity, type Working } from './working.ts'

type Happened = Activity extends infer A ? (A extends { at: number } ? Omit<A, 'at'> : never) : never

/** Where parade keeps what isn't the board's: PARADE_STATE, or ~/scratch/parade/state, beside the agents' folders. */
export const stateDir = (env: Record<string, string | undefined> = process.env): string => env.PARADE_STATE ?? join(homedir(), 'scratch', 'parade', 'state')

export const activityDir = (env?: Record<string, string | undefined>): string => join(stateDir(env), 'activity')

/** The file one agent's activity on one thread is written to. A profile is a muster profile name, so it is safe in a file's name. */
export const activityFile = (dir: string, thread: number, profile: string): string => join(dir, `${thread}-${profile.replace(/[^a-z0-9_.-]/gi, '_')}.jsonl`)

const MAX = 512 * 1024

/** A wake's writer: starts the file over, then adds a line per thing that happened. Never fails the wake. */
export function recorder(file: string, now: () => number = Date.now): (happened: Happened) => void {
  let written = 0
  try {
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
    writeFileSync(file, '', { mode: 0o600 })
  } catch {
    return () => {}
  }
  return (happened) => {
    const line = `${JSON.stringify({ ...happened, at: now() })}\n`
    // A session that writes on and on stops being followed, but still ends: its last lines always fit.
    if (written + line.length > MAX && happened.kind !== 'done' && happened.kind !== 'tool-done') return
    written += line.length
    try {
      appendFileSync(file, line)
    } catch {
      // Not worth a failed wake.
    }
  }
}

const short = (text: string, most = 160): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > most ? `${line.slice(0, most - 1)}…` : line
}

/** A tool call in a few words: the command, the file by its name, or the pattern. Never a file's contents. */
export function toolSummary(name: string, input: unknown): string {
  const given = (input ?? {}) as Record<string, unknown>
  // Redacted before it is cut short: a token the cut splits would no longer be found.
  const text = (key: string): string => (typeof given[key] === 'string' ? redact(given[key] as string) : '')
  if (name === 'Bash') return short(text('command'))
  if (text('file_path')) return basename(text('file_path'))
  if (text('pattern')) return short(text('pattern'))
  return ''
}

export type Parsed = { happened: Happened[]; session?: string; result?: { ok: boolean; cost: number | null } }

/**
 * Reads Claude Code's `--output-format stream-json` a line at a time. The shapes are the ones a recorded
 * run has (test/fixtures/claude-stream.jsonl): `system/init` names the session, `stream_event` carries the
 * text as it is written, a whole `assistant` message carries each tool call with its input, a `user`
 * message carries the tool's result, and `result` ends the run. A line that isn't one of these is ignored:
 * the format has more in it than the page shows, and may grow.
 */
export function claudeReader(): (line: string) => Parsed | null {
  // Messages whose text already came piece by piece, so the whole message doesn't say it twice.
  const streamed = new Set<string>()
  let current = ''
  return (line) => {
    let event: Record<string, any>
    try {
      event = JSON.parse(line) as Record<string, any>
    } catch {
      return null
    }
    if (event === null || typeof event !== 'object') return null
    const out: Parsed = { happened: [] }
    // A subagent's own events would read as the agent's: only the top level is shown.
    if (event.parent_tool_use_id) return out
    if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') out.session = event.session_id
    else if (event.type === 'stream_event') {
      const inner = event.event ?? {}
      if (inner.type === 'message_start') {
        current = String(inner.message?.id ?? '')
        out.happened.push({ kind: 'turn' })
      } else if (inner.type === 'content_block_delta' && inner.delta?.type === 'text_delta' && typeof inner.delta.text === 'string') {
        streamed.add(current)
        out.happened.push({ kind: 'text', text: inner.delta.text })
      }
    } else if (event.type === 'assistant') {
      const id = String(event.message?.id ?? '')
      for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
        if (block?.type === 'tool_use') out.happened.push({ kind: 'tool', name: String(block.name ?? 'tool'), what: toolSummary(String(block.name ?? ''), block.input) })
        else if (block?.type === 'text' && typeof block.text === 'string' && !streamed.has(id)) out.happened.push({ kind: 'turn' }, { kind: 'text', text: block.text })
      }
    } else if (event.type === 'user') {
      for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
        if (block?.type === 'tool_result') out.happened.push({ kind: 'tool-done', ok: block.is_error !== true })
      }
    } else if (event.type === 'result') {
      out.result = { ok: event.is_error !== true, cost: typeof event.total_cost_usd === 'number' ? event.total_cost_usd : null }
      if (typeof event.session_id === 'string') out.session = event.session_id
    }
    return out
  }
}

/**
 * One file's message as the page is sent it: its text redacted as a whole (spec section 11), never piece by piece, as
 * a token mostly comes split over several pieces. The last word stays back until a space, a line break or the next
 * step ends it, so the start of a token is never sent before it can be seen whole. What was sent is only ever added
 * to, or, when redacting more of the text changes what was sent (a PEM block's first line, say), sent again whole
 * after a `turn`, which starts the page's text over.
 */
/** `upto`: how much of `raw` a step has released whole already, which a later look never takes back. */
type Turn = { raw: string; shown: string; at: number; upto: number }

/** What to send for `turn`'s text: all of it with `whole`, else up to its last space or line break. */
function settle(turn: Turn, whole: boolean): Activity[] {
  const end = whole ? turn.raw.length : Math.max(turn.raw.lastIndexOf(' ') + 1, turn.raw.lastIndexOf('\n') + 1, turn.raw.lastIndexOf('\t') + 1, turn.upto)
  if (whole) turn.upto = end
  const shown = redact(turn.raw.slice(0, end))
  if (shown === turn.shown) return []
  const was = turn.shown
  turn.shown = shown
  if (shown.startsWith(was)) return [{ kind: 'text', text: shown.slice(was.length), at: turn.at }]
  return [{ kind: 'turn', at: turn.at }, ...(shown ? [{ kind: 'text' as const, text: shown, at: turn.at }] : [])]
}

/** A line of activity as the page may see it: text held for `settle`, a step's words redacted, the rest as it is. */
function redacted(activity: Activity, turn: Turn): Activity[] {
  if (activity.kind === 'text') {
    turn.raw += activity.text
    turn.at = activity.at
    return []
  }
  // Whatever comes next ends the text: what is left of it goes first, whole. A new message, a start or the end starts it over.
  const before = activity.kind === 'tool' || activity.kind === 'tool-done' ? settle(turn, true) : []
  if (activity.kind === 'start' || activity.kind === 'turn' || activity.kind === 'done') Object.assign(turn, { raw: '', shown: '', upto: 0 })
  if (activity.kind === 'tool') return [...before, { ...activity, name: redact(activity.name), what: redact(activity.what) }]
  return [...before, activity]
}

/**
 * A thread's activity as server-sent events: every line of every agent's file for that thread, from the
 * start, then new lines as they are written. A file that got shorter was started over by a new wake, and
 * is read again from its start. The page works out what to show (`show`); a file that ends in `done`
 * shows nothing.
 */
export function follow(dir: string, thread: number, options: { signal?: AbortSignal; once?: boolean; every?: number; alive?: (pid: number) => boolean } = {}): ReadableStream<Uint8Array> {
  const encode = new TextEncoder()
  const every = options.every ?? 250
  const read = new Map<string, number>()
  // Each file's message so far, for redacting it whole (`settle`).
  const turns = new Map<string, Turn>()
  // Each file's wake, while it hasn't said `done`: a wake that was killed never will, so it is said for it.
  const open = new Map<string, number>()
  const alive = options.alive ?? ((pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM'
    }
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  let over = false
  let idle = 0
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const end = () => {
        if (over) return
        over = true
        clearTimeout(timer)
        try {
          controller.close()
        } catch {
          // Already closed by the reader.
        }
      }
      if (options.signal?.aborted) return end()
      options.signal?.addEventListener('abort', end, { once: true })
      controller.enqueue(encode.encode('retry: 1000\n\n'))
      const look = () => {
        if (over) return
        let sent = false
        let names: string[] = []
        try {
          names = readdirSync(dir).filter((name) => name.startsWith(`${thread}-`) && name.endsWith('.jsonl'))
        } catch {
          // No agent has worked yet.
        }
        for (const name of names) {
          const profile = name.slice(String(thread).length + 1, -'.jsonl'.length)
          try {
            const size = statSync(join(dir, name)).size
            let from = read.get(name) ?? 0
            if (size < from) {
              from = 0
              turns.delete(name)
            }
            if (size === from) continue
            const bytes = Buffer.alloc(size - from)
            const handle = openSync(join(dir, name), 'r')
            try {
              readSync(handle, bytes, 0, bytes.length, from)
            } finally {
              closeSync(handle)
            }
            // Only whole lines: the writer may be in the middle of one.
            const whole = bytes.lastIndexOf(0x0a) + 1
            read.set(name, from + whole)
            const turn = turns.get(name) ?? { raw: '', shown: '', at: 0, upto: 0 }
            turns.set(name, turn)
            const out: Activity[] = []
            for (const line of bytes.subarray(0, whole).toString('utf8').split('\n')) {
              if (!line) continue
              const activity = JSON.parse(line) as Activity
              if (activity.kind === 'start' && typeof activity.pid === 'number') open.set(name, activity.pid)
              else if (activity.kind === 'done') open.delete(name)
              out.push(...redacted(activity, turn))
            }
            out.push(...settle(turn, false))
            // A completed wake needs only its final event on a short read.
            if (options.once && out.at(-1)?.kind === 'done') out.splice(0, out.length - 1)
            for (const activity of out) controller.enqueue(encode.encode(`data: ${JSON.stringify({ profile, activity })}\n\n`))
            if (out.length) sent = true
          } catch {
            // Gone, or a line that isn't whole yet: the next look takes it.
          }
        }
        for (const [name, pid] of open) {
          if (alive(pid)) continue
          open.delete(name)
          const profile = name.slice(String(thread).length + 1, -'.jsonl'.length)
          controller.enqueue(encode.encode(`data: ${JSON.stringify({ profile, activity: { kind: 'done', ok: false, at: Date.now() } })}\n\n`))
          sent = true
        }
        if (options.once) return end()
        if (sent) idle = 0
        else if (++idle >= 60) {
          idle = 0
          controller.enqueue(encode.encode(': quiet\n\n'))
        }
        timer = setTimeout(look, every)
      }
      look()
    },
    cancel() {
      over = true
      clearTimeout(timer)
    },
  })
}
