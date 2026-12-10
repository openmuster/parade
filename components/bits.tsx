import { Atom, Bot, Brain, Compass, Cpu, Hammer, Rocket, Sparkle, Telescope, Wand, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import type { By } from '@openmuster/muster'
import type { Member } from '@/lib/roster'
import { glyph, tint, TINTS, type Glyph } from '@/lib/tint'

export { tint }

/** `via`: whose an agent is, when it isn't the board owner's own. `profile`: what an agent writes as, which picks its picture. */
export type Person = { id: string; name: string; via: string | null; colour: string | null; kind: 'person' | 'agent'; profile: string | null }

const GLYPH_ICONS: Record<Glyph, LucideIcon> = { sparkle: Sparkle, bot: Bot, cpu: Cpu, compass: Compass, wand: Wand, rocket: Rocket, atom: Atom, telescope: Telescope, hammer: Hammer, brain: Brain }

const lastPart = (principal: string): string => principal.split(':').at(-1) ?? principal

/**
 * Who wrote something, as the page says it: the roster's name for a profile it knows, the profile's own
 * otherwise. Anyone who writes with a profile is an agent here, the roster's or not: the board owner's own
 * agents (no `via`), or another principal's (`via` that principal).
 */
export function whoIs(by: By, members: Member[]): Person {
  const id = by.profile ? `${by.principal}+${by.profile}` : by.principal
  const known = members.find((member) => member.id === id)
  const owner = members.find((member) => member.kind === 'person')?.id
  const via = by.principal === owner ? null : lastPart(by.principal)
  if (known) return { id, name: known.name, via: known.kind === 'person' ? null : via, colour: known.colour, kind: known.kind === 'person' ? 'person' : 'agent', profile: known.profile }
  // Its colour and picture are its whole ID's: two principals' agents of the same name are told apart.
  if (by.profile) return { id, name: by.profile, via, colour: tint(id), kind: 'agent', profile: by.profile }
  return { id, name: lastPart(by.principal), via: null, colour: null, kind: 'person', profile: null }
}

/** Who an actor ID names: for a mention. */
export function whoIsId(id: string, members: Member[]): Person {
  const [principal, profile] = id.split('+') as [string, string | undefined]
  return whoIs({ principal, profile: profile ?? null }, members)
}

export function Face({ person, busy = false, title }: { person: Pick<Person, 'name' | 'colour'> & { kind: Member['kind']; profile?: string | null; id?: string }; busy?: boolean; title?: string }) {
  // Any agent, the roster's or one parade doesn't start: a picture of its own, from its whole ID (its principal
  // and profile). Only a person is a solid face.
  const agent = person.kind !== 'person'
  const picked = glyph(person.id ?? person.profile ?? person.name)
  const Picture = GLYPH_ICONS[picked]
  return (
    <Avatar
      className={cn('face size-(--avatar)', busy && 'before:absolute before:-inset-[3px] before:rounded-full before:border-[1.5px] before:border-(--tint) before:animate-pulse-ring')}
      data-busy={busy ? '' : undefined}
      style={agent ? ({ '--tint': person.colour ?? TINTS[0] } as React.CSSProperties) : undefined}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      {/* Who it is by colour and picture: a person is the one solid face, an agent its picture in its own tint. */}
      <AvatarFallback className={cn('text-xs font-semibold', agent ? 'bg-[color-mix(in_srgb,var(--tint)_16%,transparent)] text-(--tint)' : 'bg-person text-black')}>
        {agent ? <Picture size={15} strokeWidth={2.2} data-glyph={picked} /> : person.name.slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  )
}

/** How long ago, in a few characters. */
export function ago(at: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000))
  if (seconds < 45) return 'now'
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`
  return `${Math.round(seconds / 86_400)}d`
}

/** The reactions the page offers, and how it draws the names it knows. muster stores a reaction by name. */
export const REACTIONS: Record<string, string> = { '+1': '👍', heart: '❤️', tada: '🎉', rocket: '🚀', eyes: '👀', white_check_mark: '✅', thinking: '🤔', warning: '⚠️' }
export const OFFERED = ['+1', 'heart', 'tada', 'rocket', 'eyes', 'white_check_mark']

export const fileUrl = (message: number, id: string): string => `/api/files/${message}/${id}`

export const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
