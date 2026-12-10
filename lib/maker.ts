// Whose agent something is, by its maker, and so which face the page gives it. Pure, and tested plainly. The
// roster's agents are worked out on the server (lib/roster.ts), so the page is only ever sent the answer.

import type { Agent } from '../parade.config.ts'

/** The makers whose glyph the page knows. */
export type Maker = NonNullable<Agent['maker']>

export const MAKERS = ['claude', 'codex', 'gemini', 'grok'] as const satisfies readonly Maker[]

const isMaker = (name: string): name is Maker => (MAKERS as readonly string[]).includes(name)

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
 * The maker of an agent parade doesn't start, known only by its profile: that profile's, when it is exactly a
 * maker's name (`codex`, not `codex-2` or `Codex`); else none.
 */
export function makerOfProfile(profile: string | null): Maker | null {
  return profile !== null && isMaker(profile) ? profile : null
}

/**
 * What a face shows. `glyph`: its maker's glyph on its maker's tile. `letter`: the first letter of its name, in
 * the agent's tint (`tinted`) or, for a person, on the solid face.
 */
export type FaceOf = { kind: 'glyph'; maker: Maker } | { kind: 'letter'; letter: string; tinted: boolean }

/** Which face someone gets: an agent with a maker its glyph, anyone else the first letter of their name. */
export function faceOf(who: { name: string; kind: 'person' | 'agent' | 'connected'; maker: Maker | null }): FaceOf {
  const agent = who.kind !== 'person'
  if (agent && who.maker) return { kind: 'glyph', maker: who.maker }
  return { kind: 'letter', letter: Array.from(who.name)[0]?.toUpperCase() ?? '?', tinted: agent }
}
