// Connecting an agent parade doesn't start: one open in another repository, a teammate's, or one in the cloud.
// muster makes both halves with `mu connect`: a token held to one channel, and a prompt to paste into the agent's
// session that tells it to check in, listen and answer. Parade asks for it and shows the prompt, nothing more.
//
// The token is in the prompt. It goes to the page once, in the answer to the request that made it, and parade
// keeps it nowhere: not on the board, not in its state, not in a log.
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { Board } from '@openmuster/muster'
import { Refusal } from './act.ts'
import { channelPath } from './channel.ts'
import { refused } from './guard.ts'
import { failed, ok } from './respond.ts'

type Env = Record<string, string | undefined>

/** What a connected agent may do in its channel. Not `label`: parade keeps its own marks in labels, such as when it last woke an agent. */
export const GRANT = ['read', 'post', 'react'] as const

/** muster's own rule for a profile's name. */
const PROFILE = /^[a-z0-9][a-z0-9_.-]{0,63}$/
/** A token's ID is base64url. `mu` reads a word starting `--` as a flag, so no such word is passed to it. */
const TOKEN_ID = /^(?!--)[A-Za-z0-9_-]{6,64}$/

export type ConnectAsk = { do: 'connect'; channel: string; name: string; url: string | null } | { do: 'revoke'; id: string }

/** What the page is given: the prompt to paste, and enough to say what it grants and to revoke it. */
export type Connected = { id: string; profile: string; channel: string; url: string; can: Record<string, string[]>; exp: number; prompt: string }

/** What the dialog starts from: the board's URL when parade reaches it over HTTP, and the names parade's own agents use. */
export type ConnectSetup = { url: string | null; taken: string[] }

export const setupOf = (agents: string[], env: Env = process.env): ConnectSetup => ({ url: env.MUSTER_URL || null, taken: agents })

/** An address the agent can be given: http or https, nothing else, and not too long to be one. */
function urlOf(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || value.length > 2048 || /\s/.test(value)) throw new Refusal('invalid_url', 'The board URL is an http or https address.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Refusal('invalid_url', 'The board URL is an http or https address.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Refusal('invalid_url', 'The board URL is an http or https address.')
  if (url.username || url.password) throw new Refusal('invalid_url', 'The board URL carries no name or password: the token in the prompt is how the agent gets in.')
  return value
}

/** A request from the page as something to do, or a refusal saying what is wrong with it. `taken`: parade's own agents' names. */
export function askOf(body: unknown, taken: readonly string[]): ConnectAsk {
  const given = (body ?? {}) as Record<string, unknown>
  if (given.do === 'revoke') {
    if (typeof given.id !== 'string' || !TOKEN_ID.test(given.id)) throw new Refusal('invalid', 'Which token? Its ID, as connecting gave it.')
    return { do: 'revoke', id: given.id }
  }
  if (given.do !== 'connect') throw new Refusal('invalid', 'Connect an agent, or revoke what connected one.')
  const channel = typeof given.channel === 'string' ? channelPath(given.channel) : null
  if (!channel) throw new Refusal('invalid', 'Which channel?')
  const name = typeof given.name === 'string' ? given.name.trim().toLowerCase() : ''
  if (!PROFILE.test(name)) throw new Refusal('invalid_profile', 'A name is lowercase letters, numbers, ".", "_" and "-", starting with a letter or number.')
  // Parade starts these itself, by this name: a session elsewhere writing as one would read as parade's own agent.
  if (taken.includes(name)) throw new Refusal('taken', `"${name}" is an agent parade starts itself. Give this one a name of its own.`)
  return { do: 'connect', channel, name, url: urlOf(given.url) }
}

/** `mu`, as installed with parade: the same one its agents run. */
const cli = (env: Env): string => join(env.PARADE_ROOT ?? process.cwd(), 'node_modules', '@openmuster', 'muster', 'dist', 'cli.js')

/** What `mu` is given of parade's environment: where the board is, and how to reach it. Never a profile: it makes the token as you. */
const PASS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'MUSTER_DIR', 'MUSTER_BOARD', 'MUSTER_URL', 'MUSTER_TOKEN', 'MUSTER_INSECURE_HTTP']

/** A refusal of muster's own, in its words, or nothing. */
const refusalOf = (answer: unknown): Refusal | null => {
  const error = (answer as { error?: { reason?: unknown; message?: unknown } } | null)?.error
  return error && typeof error.reason === 'string' ? new Refusal(error.reason, typeof error.message === 'string' ? error.message : error.reason) : null
}

/** Runs `mu` and reads the one JSON document it prints, an answer or its refusal. */
export type Run = (words: string[], env: Env) => Promise<unknown>

export const runMu: Run = (words, env) =>
  new Promise((resolve, reject) => {
    const kept = Object.fromEntries(PASS.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]))
    execFile(process.execPath, [cli(env), ...words, '--json'], { env: kept as NodeJS.ProcessEnv, timeout: 30_000, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      const parsed = (text: string): unknown => {
        try {
          return JSON.parse(text)
        } catch {
          return undefined
        }
      }
      // An answer is on stdout; a refusal, `{ error }`, on stderr, from the line that opens it (Node may warn
      // first). Nothing else from stderr is taken.
      const refused = parsed(stderr.slice(Math.max(0, stderr.search(/^\{/m))))
      const answer = parsed(stdout) ?? (refusalOf(refused) ? refused : undefined)
      if (answer !== undefined) return resolve(answer)
      // It didn't get as far as answering. What it said is not passed on: it may hold a token.
      reject(new Error(`mu ${words.slice(0, 2).join(' ')} gave no answer${error ? ` (exit ${String(error.code ?? error.signal)})` : ''}`))
    })
  })

export async function connect(team: Board, ask: Extract<ConnectAsk, { do: 'connect' }>, run: Run = runMu, env: Env = process.env): Promise<Connected> {
  // muster takes a channel that isn't there yet on a board in a file; parade connects only to one you can see.
  const { channels } = await team.channels()
  if (!channels.some((entry) => entry.path === ask.channel)) throw new Refusal('not_found', `There is no #${ask.channel} on this board.`)
  const url = ask.url ?? env.MUSTER_URL ?? null
  const answer = await run(['connect', ask.channel, '--as', ask.name, ...(url ? ['--url', url] : []), '--can', `${ask.channel}=${GRANT.join(',')}`], env)
  const refusal = refusalOf(answer)
  if (refusal) throw refusal
  const made = answer as Partial<Connected>
  if (typeof made.id !== 'string' || typeof made.prompt !== 'string' || typeof made.url !== 'string' || typeof made.exp !== 'number') throw new Error('mu connect answered with something that is not a connection')
  // Only what the page shows. Not `env`: its token is already in the prompt, and the page needs it once.
  return { id: made.id, profile: made.profile ?? ask.name, channel: made.channel ?? ask.channel, url: made.url, can: made.can ?? {}, exp: made.exp, prompt: made.prompt }
}

export async function revoke(id: string, run: Run = runMu, env: Env = process.env): Promise<{ revoked: string }> {
  const answer = await run(['token', 'revoke', id], env)
  const refusal = refusalOf(answer)
  if (refusal) throw refusal
  return { revoked: id }
}

/** `/api/connect`: GET what the dialog starts from; POST to connect an agent, or to revoke what connected one. */
export async function handle(team: Board, request: Request, agents: string[], run: Run = runMu, env: Env = process.env): Promise<Response> {
  if (request.method === 'GET') {
    const no = refused(request, {}, env)
    return no ?? ok(setupOf(agents, env))
  }
  const no = refused(request, { write: true }, env)
  if (no) return no
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return Response.json({ error: { reason: 'invalid', message: 'A write is JSON.' } }, { status: 415 })
  try {
    const ask = askOf(await request.json(), agents)
    return ok(ask.do === 'revoke' ? await revoke(ask.id, run, env) : await connect(team, ask, run, env))
  } catch (error) {
    return failed(error)
  }
}
