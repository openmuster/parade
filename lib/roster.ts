import { config, type Agent } from '../parade.config.ts'
import { identityOf, makerOf, type FaceSource, type Maker } from './maker.ts'
import { tint } from './tint.ts'

export type { Agent }

/** An actor's whole ID on the board: the principal, and the profile after `+` when there is one. */
export const actorId = (principal: string, profile: string | null): string => (profile ? `${principal}+${profile}` : principal)

export const agents = (): Agent[] => config.agents

export const agentFor = (profile: string | null | undefined): Agent | undefined => config.agents.find((agent) => agent.profile === profile)

/** Whether a message was written under one of the roster's profiles. Anything else counts as a person. */
export const byAgent = (by: { profile: string | null }): boolean => agentFor(by.profile) !== undefined

/**
 * What the page needs of someone it can name: never an agent's command or where it runs. `kind`: `person`, the
 * board's owner; `agent`, one of the roster's, which parade starts; `connected`, an agent parade doesn't start
 * (one joined through `mu connect`, or another principal's) that has written on the board. Only `agent` is
 * the roster's: what parade runs, wakes or trusts asks for that kind and no other. `handle`, for `connected`
 * only: what a person types to name it. `maker`: an agent's maker, for its face (lib/maker.ts); a person's is null.
 * `source`: where that maker comes from (seen, confirmed or claimed), and `claim`: the client it says it runs in.
 */
export type Member = { id: string; profile: string | null; name: string; colour: string | null; kind: 'person' | 'agent' | 'connected'; maker: Maker | null; source: FaceSource | null; claim: string | null; handle?: string }

/**
 * An actor as muster's `actors()` lists it. `client`: what it says it is; `maker`: what the board's owner confirmed.
 * A muster from before them lists neither: both read as null.
 */
export type Actor = { id: string; handle: string; principal: string; profile: string | null; client?: { name: string } | null; maker?: { value: string } | null }

/** What is known of an actor's maker: what the owner confirmed and what it claims, from `actors()`. */
const said = (actor: Actor | undefined) => ({ confirmed: actor?.maker?.value ?? null, client: actor?.client?.name ?? null })

const tail = (principal: string): string => principal.split(':').at(-1) ?? principal

/**
 * Who the page can name: the person, the roster's agents, then every other agent the board has seen write
 * (`actors`, from muster), in muster's order. Such an agent is named as muster settles it, `@<handle>` (its
 * profile), when nobody else answers to that; else as `@<whose>/<profile>`; and when even that is someone
 * else's too, by its whole ID, which muster records as written.
 */
export function members(principal: string, actors: readonly Actor[] = []): Member[] {
  const person: Member = { id: principal, profile: null, name: tail(principal), colour: null, kind: 'person', maker: null, source: null, claim: null }
  const byId = new Map(actors.map((actor) => [actor.id, actor]))
  const roster = config.agents.map((agent): Member => {
    const id = actorId(principal, agent.profile)
    return { id, profile: agent.profile, name: agent.name, colour: agent.colour, kind: 'agent', ...identityOf({ ...said(byId.get(id)), roster: makerOf(agent) }) }
  })
  const known = new Set([person.id, ...roster.map((member) => member.id)])
  const others = actors.filter((actor): actor is Actor & { profile: string } => actor.profile !== null && !known.has(actor.id))
  // Every handle the person types today, as toBoard reads them (letter case aside).
  const taken = [`@${person.name}`, ...config.agents.flatMap((agent) => [`@${person.name}/${agent.profile}`, `@${agent.profile}`])].map((name) => name.toLowerCase())
  const count = (names: string[]) => (name: string) => names.filter((other) => other === name).length
  const bare = others.map((actor) => `@${actor.handle}`.toLowerCase())
  const bareCount = count([...taken, ...bare])
  const whose = others.map((actor, index) => (bareCount(bare[index]!) === 1 ? null : `@${tail(actor.principal)}/${actor.profile}`.toLowerCase()))
  const whoseCount = count([...taken, ...whose.filter((name): name is string => name !== null)])
  const connected = others.map((actor, index): Member => {
    const qualified = whose[index] ?? null
    const handle = qualified === null ? bare[index]! : whoseCount(qualified) === 1 ? qualified : `@[${actor.id}]`
    return { id: actor.id, profile: actor.profile, name: actor.profile, colour: tint(actor.id), kind: 'connected', ...identityOf(said(actor)), handle }
  })
  return [person, ...roster, ...connected]
}
