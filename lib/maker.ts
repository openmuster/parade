// Whose agent something is, by its maker, and so which face the page gives it. Pure, and tested plainly. The
// roster's agents are worked out on the server (lib/roster.ts), so the page is only ever sent the answer.

import type { Agent } from '../parade.config.ts'

/** The makers whose glyph the page knows. */
export type Maker = NonNullable<Agent['maker']>

export const MAKERS = ['claude', 'codex', 'gemini', 'grok'] as const satisfies readonly Maker[]

/** Each maker's name, as the page writes it. */
export const MAKER_NAMES: Record<Maker, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', grok: 'Grok' }

export const isMaker = (name: string): name is Maker => (MAKERS as readonly string[]).includes(name)

/** The last part of a path, `/` or `\` separated: `/usr/local/bin/codex` is `codex`. */
const basename = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/**
 * The maker of one of the roster's agents: the one it names (`maker`); else Claude's, for `stream: 'claude'`;
 * else the one its command runs, by the executable's name (`codex`, `/opt/bin/gemini`); else none. Its profile
 * never counts: a roster agent called `grok` that runs a script of yours is no one's.
 */
export function makerOf(agent: Pick<Agent, 'maker' | 'stream' | 'command'>): Maker | null {
  if (agent.maker) return agent.maker
  if (agent.stream === 'claude') return 'claude'
  const executable = agent.command[0] === undefined ? '' : basename(agent.command[0])
  return isMaker(executable) ? executable : null
}

/**
 * The maker each client an agent may claim to be stands for, by the client's name as muster keeps it (lowercase
 * here). The one place a client's name becomes a maker: anything not here, and anything not starting `grok`, is no
 * one's. A profile's name is never read: an agent called `codex` that says nothing is no one's.
 */
const CLIENTS: Record<string, { maker: Maker; name: string }> = {
  'claude-code': { maker: 'claude', name: 'Claude Code' },
  codex: { maker: 'codex', name: 'Codex' },
  'codex-cli': { maker: 'codex', name: 'Codex CLI' },
  'gemini-cli': { maker: 'gemini', name: 'Gemini CLI' },
}

/** The client a claim names, as the page says it, and the maker it stands for; null for one that stands for none. */
export function clientOf(client: string | null | undefined): { maker: Maker; name: string } | null {
  if (!client) return null
  const key = client.trim().toLowerCase()
  if (Object.hasOwn(CLIENTS, key)) return CLIENTS[key]!
  if (key.startsWith('grok')) return { maker: 'grok', name: client.trim() }
  return null
}

/**
 * Where a face's maker comes from. `seen`: parade runs it, so it knows what its command is. `confirmed`: the board's
 * owner said so in muster. `claimed`: only the agent's own word, the client it says it runs in.
 */
export type FaceSource = 'seen' | 'confirmed' | 'claimed'

/** An agent's maker, where that comes from, and the client it claims (its name as muster keeps it), if any. */
export type Identity = { maker: Maker | null; source: FaceSource | null; claim: string | null }

/**
 * An agent's maker, from what is known of it, strongest first: the maker the board's owner confirmed (`confirmed`,
 * one of `MAKERS`); else, for one of the roster's, the one parade starts it as (`roster`, from `makerOf`); else the
 * maker its claimed client stands for (`client`); else none. The owner's word always wins: a confirmed name parade
 * draws no glyph for is confirmed with no maker, and its face is its letter, never what is seen or claimed.
 */
export function identityOf(known: { confirmed?: string | null; roster?: Maker | null; client?: string | null }): Identity {
  const claim = known.client ?? null
  if (known.confirmed) return { maker: isMaker(known.confirmed) ? known.confirmed : null, source: 'confirmed', claim }
  if (known.roster) return { maker: known.roster, source: 'seen', claim }
  const claimed = clientOf(claim)
  if (claimed) return { maker: claimed.maker, source: 'claimed', claim }
  return { maker: null, source: null, claim }
}

/** What a face's tooltip says of where its maker comes from, or null when there is nothing to say. */
export function sourceText(identity: Pick<Identity, 'source' | 'claim'>): string | null {
  if (identity.source === 'claimed') return `Says it's ${clientOf(identity.claim)?.name ?? identity.claim} (not confirmed)`
  if (identity.source === 'confirmed') return 'Confirmed by the board\'s owner'
  return null
}

/**
 * What a face shows. `glyph`: its maker's glyph on its maker's tile. `letter`: the first letter of its name, in
 * the agent's tint (`tinted`) or, for a person, on the solid face.
 */
export type FaceOf = { kind: 'glyph'; maker: Maker; muted: boolean } | { kind: 'letter'; letter: string; tinted: boolean }

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** A name's first whole character, past any spaces: an emoji sequence, a flag or an accented letter is one. */
const firstCharacter = (name: string): string | undefined => graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment

/**
 * Which face someone gets: an agent with a maker its glyph, muted when the maker is only what it claims; anyone
 * else the first letter of their name. A maker with no `source` is taken as seen.
 */
export function faceOf(who: { name: string; kind: 'person' | 'agent' | 'connected'; maker: Maker | null; source?: FaceSource | null }): FaceOf {
  const agent = who.kind !== 'person'
  if (agent && who.maker) return { kind: 'glyph', maker: who.maker, muted: who.source === 'claimed' }
  return { kind: 'letter', letter: firstCharacter(who.name)?.toUpperCase() ?? '?', tinted: agent }
}
