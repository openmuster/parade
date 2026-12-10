import { cn } from '@/lib/utils'
import { Avatar, AvatarBadge, AvatarFallback } from '@keystoneui/react/avatar'
import type { By } from '@openmuster/muster'
import type { Member } from '@/lib/roster'
import { GLYPHS } from '@/lib/glyphs'
import { faceOf, makerOfProfile, type Maker } from '@/lib/maker'
import { tint, TINTS } from '@/lib/tint'

export { tint }

/** `via`: whose an agent is, when it isn't the board owner's own. `profile`: what an agent writes as. `maker`: an agent's maker, which picks its face. */
export type Person = { id: string; name: string; via: string | null; colour: string | null; kind: 'person' | 'agent'; profile: string | null; maker: Maker | null }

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
  if (known) return { id, name: known.name, via: known.kind === 'person' ? null : via, colour: known.colour, kind: known.kind === 'person' ? 'person' : 'agent', profile: known.profile, maker: known.maker }
  // Its colour is its whole ID's: two principals' agents of the same name are told apart. Its maker, as for any
  // agent parade doesn't start, only from a profile that is exactly a maker's name.
  if (by.profile) return { id, name: by.profile, via, colour: tint(id), kind: 'agent', profile: by.profile, maker: makerOfProfile(by.profile) }
  return { id, name: lastPart(by.principal), via: null, colour: null, kind: 'person', profile: null, maker: null }
}

/** Who an actor ID names: for a mention. */
export function whoIsId(id: string, members: Member[]): Person {
  const [principal, profile] = id.split('+') as [string, string | undefined]
  return whoIs({ principal, profile: profile ?? null }, members)
}

/**
 * Someone's face. An agent with a maker: its maker's glyph on its maker's tile. Any other agent: the first letter
 * of its name in its own tint. A person: the first letter on the one solid face. `busy` rings it in its tint.
 */
/** `dot`: a presence mark on the face's corner (Keystone's AvatarBadge): green while it works, grey while it rests. */
export function Face({ person, busy = false, title, dot }: { person: Pick<Person, 'name' | 'colour' | 'maker'> & { kind: Member['kind'] }; busy?: boolean; title?: string; dot?: 'on' | 'off' }) {
  const agent = person.kind !== 'person'
  const face = faceOf(person)
  const glyph = face.kind === 'glyph' ? GLYPHS[face.maker] : null
  return (
    <Avatar
      className={cn('face size-(--avatar)', busy && 'before:absolute before:-inset-[3px] before:rounded-full before:border-[1.5px] before:border-(--tint) before:animate-pulse-ring')}
      data-busy={busy ? '' : undefined}
      data-face={face.kind}
      data-maker={face.kind === 'glyph' ? face.maker : undefined}
      style={agent ? ({ '--tint': person.colour ?? TINTS[0] } as React.CSSProperties) : undefined}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      {glyph ? (
        <AvatarFallback style={{ backgroundColor: glyph.tile }}>
          {/* The glyph is a mask, so it takes the maker's colour whatever the file paints it. */}
          <span className="glyph size-full" style={{ backgroundColor: glyph.glyph, maskImage: `url(${glyph.file})`, maskSize: glyph.size, maskPosition: 'center', maskRepeat: 'no-repeat' }} />
        </AvatarFallback>
      ) : (
        <AvatarFallback className={cn('text-xs font-semibold', agent ? 'bg-[color-mix(in_srgb,var(--tint)_16%,transparent)] text-(--tint)' : 'bg-person text-black')}>
          {face.kind === 'letter' ? face.letter : null}
        </AvatarFallback>
      )}
      {dot && <AvatarBadge className={cn('ring-sidebar', dot === 'on' ? 'bg-success' : 'bg-faint')} data-dot={dot} />}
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
