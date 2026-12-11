// What Start refuses before anything is made, from spec section 11: a job in a channel that is synced or has a
// connected agent, and a job whose repository has secrets in its tree at the base. Each answers with the reason, or
// null. Start asks both, from the terminal and the page (lib/job-start.ts). docs/02-agents/04-jobs.md says what is scanned and why.
import { execFileSync } from 'node:child_process'
import { accessSync, constants, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path'
import type { Board } from '@openmuster/muster'
import { linearTeams } from './board.ts'
import { fold, GIT, GIT_ENV } from './guard-match.ts'

type Env = Record<string, string | undefined>

/** Whether a channel is `channel` itself or under it. */
const within = (path: string, channel: string): boolean => path === channel || path.startsWith(`${channel}/`)

/** Whether a token's channel pattern reaches `channel`, as muster reads it: `*`, a channel, or `<channel>/` and all under it. */
export function covers(pattern: string, channel: string): boolean {
  const raw = pattern.startsWith('#') ? pattern.slice(1) : pattern
  if (raw === '*') return true
  return raw.endsWith('/') ? within(channel, raw.slice(0, -1)) : raw === channel
}

/**
 * Why a job may not run in `channel`, or null. Synced: a Linear team's channel (PARADE_LINEAR_TEAMS, lib/board.ts),
 * or one under it, whose threads carry an issue tracker's words and may send the board's back. Connected: a live token
 * that isn't a run's (`mu run` marks its own) and that can reach the channel, as `mu connect` makes one. The host's
 * own serve token, unscoped and held to no profile, is the owner's and doesn't count. Work threads must hold only the
 * owner's and parade's words (spec section 11), or every question skips lead and no check is trusted.
 */
export async function channelRefusal(team: Board, channel: string, env: Env = process.env, now: number = Date.now()): Promise<string | null> {
  const synced = Object.values(linearTeams(env)).find((team) => within(channel, team.channel))
  if (synced) return `the channel ${channel} is synced with Linear (as #${synced.channel}): a job's channel takes no sync. Pick another channel.`
  const { tokens } = await team.backend.tokens.list()
  const connected = tokens.find((token) =>
    !token.revoked && token.exp * 1000 > now && token.run === undefined && !(token.profile === null && token.can === null) &&
    (token.can === null || Object.keys(token.can).some((pattern) => covers(pattern, channel))),
  )
  if (connected) return `the channel ${channel} has a connected agent: token ${connected.id}${connected.profile ? ` (as ${connected.profile})` : ''} can reach it. A job's channel takes no connected agent: pick another channel, or revoke the token (mu token revoke ${connected.id}).`
  return null
}

/** The `.env*` names that are templates, with no secrets in them: a name exactly one of these, nothing after it. */
const ENV_TEMPLATES: ReadonlySet<string> = new Set(['.env.example', '.env.sample', '.env.template', '.env.dist'])

/**
 * Whether a file's name, wherever it is in the tree, is one that holds secrets: `.env*` but the templates
 * `.env.example`, `.env.sample`, `.env.template` and `.env.dist`, `*.pem`, `id_rsa*` and `*.key`, folded as a disk
 * that ignores case would. `.npmrc` counts only with `_authToken` in it, which secretsAtBase reads.
 */
export function secretName(path: string): boolean {
  const name = fold(path.split('/').at(-1) ?? '')
  return (name.startsWith('.env') && !ENV_TEMPLATES.has(name)) || name.endsWith('.pem') || name.startsWith('id_rsa') || name.endsWith('.key')
}

/** How many names a refusal lists. */
const SHOWN = 10

/**
 * Why a job may not start from the repository at `repo`, at the commit `sha`, or null: the names in its tree there
 * that hold secrets, by secretName, and any `.npmrc` with `_authToken` in it. A sandboxed worker reads its clone of the
 * tree, and the sandbox doesn't stop text leaving through the board. Git runs as the guard runs it: none of the host's
 * config. Only committed files are seen: an untracked `.env` in the owner's folder isn't in a task's clone.
 */
export function secretsAtBase(repo: string, sha: string): string | null {
  const git = (args: string[]): string => execFileSync(GIT, ['-C', repo, ...args], { env: GIT_ENV as NodeJS.ProcessEnv, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60_000 })
  const names = git(['ls-tree', '-r', '-z', '--name-only', '--full-tree', sha]).split('\0').filter(Boolean)
  const found = names.filter((path) => {
    if (secretName(path)) return true
    if (fold(path.split('/').at(-1) ?? '') !== '.npmrc') return false
    try {
      return git(['cat-file', 'blob', `${sha}:${path}`]).includes('_authToken')
    } catch {
      // Unreadable: it may hold one.
      return true
    }
  })
  if (found.length === 0) return null
  const shown = found.slice(0, SHOWN).map((path) => JSON.stringify(path)).join(', ')
  const more = found.length > SHOWN ? ` and ${found.length - SHOWN} more` : ''
  return `the repo has files that hold secrets at ${sha.slice(0, 12)}: ${shown}${more}. A worker's clone would have them. Remove them from the repository (an .env.example, .env.sample, .env.template or .env.dist is fine), or start from a base without them: see docs/02-agents/04-jobs.md, "Secrets in the repository".`
}

/**
 * Why a sandboxed job can't start for want of `mu`, or null. muster won't start a confined agent when the only `mu`
 * on PATH is one the agent could write (program_in_tree): in its repository, in its clone's folder, or in a project's
 * `node_modules/.bin`, which is where `pnpm job` finds parade's own. Without this, each run is refused at once and the
 * task is retried until it stalls. `writable`: the folders a run's agent may write (the repository, the worktree root).
 */
export function muRefusal(path: string | undefined, writable: readonly string[], version: string): string | null {
  const real = (p: string): string | null => {
    try {
      return realpathSync(p)
    } catch {
      return null
    }
  }
  const roots = writable.map((root) => real(root) ?? resolve(root))
  const inside = (file: string): boolean => roots.some((root) => file === root || file.startsWith(`${root}${sep}`))
  const inModules = (p: string): boolean => p.split(sep).includes('node_modules')
  for (const dir of (path ?? '').split(delimiter)) {
    if (!isAbsolute(dir) || inModules(dir)) continue
    const file = real(join(dir, 'mu'))
    if (!file || inModules(file) || inside(file) || inside(real(dir) ?? dir)) continue
    try {
      accessSync(file, constants.X_OK)
      return null
    } catch {
      // Not a program: look on.
    }
  }
  return `no mu is installed outside the folders a worker may write, so muster won't start a sandboxed run. Install it once: npm install -g @openmuster/muster@${version} (with mise, run mise reshim after).`
}
