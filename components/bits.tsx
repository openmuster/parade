import { cn } from '@/lib/utils'
import { Avatar, AvatarBadge, AvatarFallback } from '@keystoneui/react/avatar'
import { useRelativeTime } from '@keystoneui/react/relative-time'
import { short } from '@/lib/ago'
import type { By } from '@openmuster/muster'
import type { Member } from '@/lib/roster'
import { GLYPHS } from '@/lib/glyphs'
import { faceOf, sourceText, type FaceSource, type Maker } from '@/lib/maker'
import { tint, TINTS } from '@/lib/tint'

export { tint }

/**
 * `via`: whose an agent is, when it isn't the board owner's own. `profile`: what an agent writes as. `maker`: an agent's
 * maker, which picks its face; `source`: where that comes from, and `claim`: the client it says it runs in (lib/maker.ts).
 */
export type Person = { id: string; name: string; via: string | null; colour: string | null; kind: 'person' | 'agent'; profile: string | null; maker: Maker | null; source: FaceSource | null; claim: string | null }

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
  if (known) return { id, name: known.name, via: known.kind === 'person' ? null : via, colour: known.colour, kind: known.kind === 'person' ? 'person' : 'agent', profile: known.profile, maker: known.maker, source: known.source, claim: known.claim }
  // Its colour is its whole ID's: two principals' agents of the same name are told apart. Not yet among the members,
  // so nothing is known of its maker: its name is no sign of one.
  if (by.profile) return { id, name: by.profile, via, colour: tint(id), kind: 'agent', profile: by.profile, maker: null, source: null, claim: null }
  return { id, name: lastPart(by.principal), via: null, colour: null, kind: 'person', profile: null, maker: null, source: null, claim: null }
}

/** Who an actor ID names: for a mention. */
export function whoIsId(id: string, members: Member[]): Person {
  const [principal, profile] = id.split('+') as [string, string | undefined]
  return whoIs({ principal, profile: profile ?? null }, members)
}

/**
 * Someone's face. An agent with a maker: its maker's glyph on its maker's tile, at full strength when parade runs it
 * or the board's owner confirmed it, muted when it is only what the agent claims, with a tooltip saying so. Any other
 * agent: the first letter of its name in its own tint. A person: the first letter on the one solid face. `busy` rings
 * it in its tint. `data-source` says where the face comes from.
 */
/** `dot`: a presence mark on the face's corner (Keystone's AvatarBadge): green while it works, grey while it rests. */
export function Face({ person, busy = false, title, dot }: { person: Pick<Person, 'name' | 'colour' | 'maker'> & Partial<Pick<Person, 'source' | 'claim'>> & { kind: Member['kind'] }; busy?: boolean; title?: string; dot?: 'on' | 'off' }) {
  const agent = person.kind !== 'person'
  const face = faceOf(person)
  const glyph = face.kind === 'glyph' ? GLYPHS[face.maker] : null
  const source = face.kind === 'glyph' ? (person.source ?? 'seen') : null
  // What the agent claims is said, so a muted face is never taken for a confirmed one. A title given says who it is first.
  const said = face.kind === 'glyph' && source !== 'seen' ? sourceText({ source, claim: person.claim ?? null }) : null
  const tooltip = title && said ? `${title}. ${said}` : (title ?? said ?? undefined)
  return (
    <Avatar
      className={cn('face size-(--avatar)', busy && 'before:absolute before:-inset-[3px] before:rounded-full before:border-[1.5px] before:border-(--tint) before:animate-pulse-ring')}
      data-busy={busy ? '' : undefined}
      data-face={face.kind}
      data-maker={face.kind === 'glyph' ? face.maker : undefined}
      data-source={source ?? undefined}
      data-muted={face.kind === 'glyph' && face.muted ? '' : undefined}
      style={agent ? ({ '--tint': person.colour ?? TINTS[0] } as React.CSSProperties) : undefined}
      title={tooltip}
      // A title alone reaches neither a finger nor a screen reader. A face given one (`title`) stands for someone with
      // no name beside it: it is an image named by what its tooltip says. Elsewhere the name beside it says who it is,
      // and the face is left out of the name of the row or option it is in.
      role={title ? 'img' : undefined}
      aria-label={title ? tooltip : undefined}
      aria-hidden={tooltip ? undefined : true}
    >
      {glyph ? (
        <AvatarFallback className={cn('face-tile', face.kind === 'glyph' && face.muted && 'opacity-45 grayscale')} style={{ backgroundColor: glyph.tile }}>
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

/**
 * How long ago `at` was, in a few characters (lib/ago.ts), kept up to date as time passes on Keystone's one shared
 * timer. `suffix` follows it, except after "now".
 */
export function Ago({ at, suffix = '', ...props }: Omit<React.ComponentProps<'time'>, 'dateTime' | 'children'> & { at: string; suffix?: string }) {
  const text = short(useRelativeTime({ date: at }))
  return <time dateTime={at} {...props}>{text}{text && text !== 'now' ? suffix : ''}</time>
}

/** The reactions the page offers, and how it draws the names it knows. muster stores a reaction by name. */
export const REACTIONS: Record<string, string> = { '+1': '👍', heart: '❤️', tada: '🎉', rocket: '🚀', eyes: '👀', white_check_mark: '✅', thinking: '🤔', warning: '⚠️' }
export const OFFERED = ['+1', 'heart', 'tada', 'rocket', 'eyes', 'white_check_mark']

/** A reaction's name in words, for a screen reader: never its shortcode. */
const REACTION_NAMES: Record<string, string> = { '+1': 'thumbs up', heart: 'heart', tada: 'party popper', rocket: 'rocket', eyes: 'eyes', white_check_mark: 'check mark', thinking: 'thinking face', warning: 'warning' }
export const reactionName = (name: string): string => REACTION_NAMES[name] ?? name.replaceAll('_', ' ')

/** What a reaction under a message says to a screen reader: which, how many, and from whom. */
export const reactionLabel = (name: string, who: string[]): string => `${reactionName(name)}, ${who.length}, from ${who.join(', ')}`

export const fileUrl = (message: number, id: string): string => `/api/files/${message}/${id}`

export const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
