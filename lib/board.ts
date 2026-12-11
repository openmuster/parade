// parade's board module: the board, and one watcher per agent in parade.config.ts. Importing it opens, reads
// and starts nothing, so the pages and `host.ts` share it; only `host.ts` runs the watchers (`team.start()`).
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { board, command, env, http, linear, type Board, type Duration, type Watch } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { LEAD, leadWatchers, type LeadOptions } from './lead.ts'

/** What a wake gets of the host's environment, beside PATH, HOME and the board's own. Nothing else is passed. */
export const PASS = ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'PARADE_AGENT', 'PARADE_WORK', 'PARADE_WORK_PORT', 'PARADE_ROOT', 'PARADE_STATE']
// Never the sync's own: a wake, and the agent it starts, get no Linear credential.

/** `lib/wake.ts` by its full path: worked out when a watcher runs, in `host.ts`, never in a page. */
const wakeScript = () => join(process.env.PARADE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..'), 'lib', 'wake.ts')

/**
 * One watcher per agent: a message that is for it (it is mentioned, or someone replied in a thread it wrote
 * in) starts `lib/wake.ts` on that thread, as the agent. Only posted messages: a task made or assigned
 * wakes nothing here. No `coalesce`: it would hold the first wake back, and `wake.ts` reads the whole
 * thread anyway. The timeout is long because muster's default of a minute would stop a session and try it
 * again, five times.
 *
 * Lead's own watcher takes only what is no hop from a person (`hopLimit: 0`): the host's writes on lead's behalf
 * (an answer applied, a question sent up) are made by a watcher's run, one hop on, so lead isn't woken by its own
 * decision. Then lead's two watchers in lib/lead.ts. `options.team`: the host's own board, which lead's 10-minute
 * timer writes through once the run that set it is over.
 */
/** An agent's watcher: `parade-<profile>`, and a profile that starts `parade-` already (lead's) by that name. */
export const watcherName = (profile: string): string => (profile.startsWith('parade-') ? profile : `parade-${profile}`)

export const watchers = (options: LeadOptions = {}): Record<string, Watch> => ({
  ...Object.fromEntries(
    config.agents.map((agent) => [
      watcherName(agent.profile),
      {
        tail: { for: agent.profile, types: ['message.posted'] },
        as: agent.profile,
        timeout: config.wakeTimeout as Duration,
        ...(agent.profile === LEAD ? { hopLimit: 0 } : {}),
        run: command(({ event }) => [process.execPath, wakeScript(), String(event.thread)], { env: PASS }),
      } satisfies Watch,
    ]),
  ),
  ...leadWatchers({ ...options, wake: { script: wakeScript, pass: PASS } }),
})

/** `ENG=eng,SEC=security` as Linear team keys to channels. */
export const teamsOf = (text: string | undefined): Record<string, string> =>
  Object.fromEntries((text ?? '').split(',').map((pair) => pair.split('=').map((part) => part.trim())).filter((pair): pair is [string, string] => pair.length === 2 && !!pair[0] && !!pair[1]))

/**
 * Linear, through muster's own sync: a team's issues arrive as threads in a channel, and the board's replies
 * go back to the issue as comments. parade itself never talks to Linear, and holds none of its credentials:
 * they are named here and read by muster when it first needs them. Declared only when the webhook's secret
 * and the teams are set, so a parade without Linear starts as before.
 *
 * - LINEAR_WEBHOOK_SECRET: the signing secret of the workspace webhook that Linear sends to `host.ts`.
 * - PARADE_LINEAR_TEAMS: which teams, to which channels: `ENG=eng`.
 * - LINEAR_CLIENT_ID and LINEAR_CLIENT_SECRET (an OAuth application, so comments are the app's), or
 *   LINEAR_API_KEY (a personal key, so they are yours).
 * - PARADE_LINEAR_MIRROR=1: send what is written on the board in those threads back to the issue.
 *
 * One way unless PARADE_LINEAR_MIRROR says otherwise. An agent in a synced thread reads words its owner
 * didn't write, and with mirroring on, what it then replies leaves this machine for a place others read:
 * a way for a crafted comment to carry something out. So going back is a choice, made knowing that.
 */
/** Each team's channel, and whether the board's replies there go back: only when PARADE_LINEAR_MIRROR is `1`. */
export const linearTeams = (from: Record<string, string | undefined>): Record<string, { channel: string; mirror: boolean }> =>
  Object.fromEntries(Object.entries(teamsOf(from.PARADE_LINEAR_TEAMS)).map(([key, channel]) => [key, { channel, mirror: from.PARADE_LINEAR_MIRROR === '1' }]))

export function linearSync(from: Record<string, string | undefined> = process.env) {
  const teams = linearTeams(from)
  if (!from.LINEAR_WEBHOOK_SECRET || Object.keys(teams).length === 0) return undefined
  const sender = from.LINEAR_CLIENT_ID && from.LINEAR_CLIENT_SECRET ? { clientId: env('LINEAR_CLIENT_ID'), clientSecret: env('LINEAR_CLIENT_SECRET') } : from.LINEAR_API_KEY ? { token: env('LINEAR_API_KEY') } : {}
  return { lin: linear({ secret: env('LINEAR_WEBHOOK_SECRET'), ...sender, teams }) }
}

const url = process.env.MUSTER_URL
const sync = linearSync()
// The names Linear's webhooks may arrive under, besides this machine's own: the tunnel's or the server's.
const hosts = (process.env.PARADE_HOOK_HOSTS ?? '').split(',').map((name) => name.trim()).filter(Boolean)

/** The default board on this machine (MUSTER_DIR, MUSTER_BOARD), or the one at MUSTER_URL: there, no agent is woken and nothing is synced. */
export const team: Board = board(url ? { backend: http({ url, token: process.env.MUSTER_TOKEN ?? '' }) } : { watch: watchers({ team: () => team }), ...(sync ? { sync, serve: { hosts } } : {}) })

/** Whether this board syncs with anything: whether `host.ts` has webhooks to listen for. */
export const synced = !url && sync !== undefined
