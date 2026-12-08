import { isCardLang, specOf, type Spec } from './cards.ts'
import type { Member } from './roster.ts'

/** A piece of a message's text, as the page draws it. Nothing here is ever markup: every piece is drawn as text. */
export type Token =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; id: string }
  | { kind: 'link'; url: string }
  | { kind: 'code'; text: string }
  | { kind: 'block'; text: string; lang: string }
  /** A fenced json-render spec, drawn by parade's own pieces (lib/cards.ts). Its fence is kept, to draw as code instead. */
  | { kind: 'card'; spec: Spec; text: string; lang: string }

const INLINE = /`([^`\n]+)`|@\[([^\]\s]+)\]|(https?:\/\/[^\s<>"'`]+)/g

function inline(text: string, out: Token[], mentions?: readonly string[]): void {
  let at = 0
  for (const match of text.matchAll(INLINE)) {
    let whole = match[0]
    // A sentence's own punctuation after an address isn't part of it.
    if (match[3]) whole = whole.replace(/[.,;:!?)\]]+$/, '')
    if (match.index > at) out.push({ kind: 'text', text: text.slice(at, match.index) })
    if (match[1] !== undefined) out.push({ kind: 'code', text: match[1] })
    // One the board didn't settle is the text it is: drawn as written, never read again.
    else if (match[2] !== undefined) out.push(mentions && !mentions.includes(match[2]) ? { kind: 'text', text: whole } : { kind: 'mention', id: match[2] })
    else out.push({ kind: 'link', url: whole })
    at = match.index + whole.length
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) })
}

/**
 * A message's text as pieces: fenced code, code in a line, the people it names, and addresses. With `cards`,
 * a fence of `json-render` that holds a spec is a card; without, and for anything else, it is code. With
 * `mentions` (the actor IDs the board settled for the message), only those are people: any other `@[id]` is text.
 */
export function tokens(text: string, options: { cards?: boolean; mentions?: readonly string[] } = {}): Token[] {
  const out: Token[] = []
  let at = 0
  // A language may carry `#` and `@`: muster's typed blocks are fenced as `json#<schema>@<version>`.
  for (const match of text.matchAll(/```([\w+#@.-]*)[ \t]*\n([\s\S]*?)(?:\n```\n?|```\n?|$)/g)) {
    if (match.index > at) inline(text.slice(at, match.index), out, options.mentions)
    const lang = match[1] ?? ''
    const body = match[2] ?? ''
    const spec = options.cards && isCardLang(lang) ? specOf(body) : null
    out.push(spec ? { kind: 'card', spec, lang, text: body } : { kind: 'block', lang, text: body })
    at = match.index + match[0].length
  }
  if (at < text.length) inline(text.slice(at), out, options.mentions)
  return out
}

/**
 * Text with only the mentions the board settled still reading as mentions. muster settles each `@[id]` when a
 * person or agent on the board writes, and keeps the list with the message; text from outside (what sync
 * brings in, an inbound webhook, a schedule) can spell `@[id]` too and mentions nobody. Each `@[id]` not in
 * `mentions` has each `@[` in it written `@ [`, as muster writes it in an inbound webhook's text, and so has
 * every other `@[` outside a settled one. So the only `@[` left starts a settled mention, and reading the text
 * again finds no one else: not even in `@[@[local:user:ada]`, whose ID looks like it holds another.
 * For text that is read again (a list's row); the message itself is drawn by `tokens` with its `mentions`.
 */
export function settled(text: string, mentions: readonly string[]): string {
  const defuse = (part: string): string => part.replaceAll('@[', '@ [')
  let out = ''
  let at = 0
  for (const match of text.matchAll(/@\[([^\]\s]+)\]/g)) {
    if (!mentions.includes(match[1]!)) continue
    out += defuse(text.slice(at, match.index)) + match[0]
    at = match.index + match[0].length
  }
  return out + defuse(text.slice(at))
}

/** A message's text with nothing drawn: people by name, and each fenced block on lines of its own. */
export const plain = (text: string, nameOf: (id: string) => string): string =>
  tokens(text)
    .map((token) => (token.kind === 'mention' ? `@${nameOf(token.id)}` : token.kind === 'link' ? token.url : token.kind === 'block' || token.kind === 'card' ? `${token.text}\n` : token.text))
    .join('')

/**
 * What a person types to name someone: `@ada` for a person, `@ada/claude` for one of their agents, and for an
 * agent parade doesn't start the handle `members` gave it (`@helper`, as muster settles it).
 */
export const handle = (member: Member, person: Member): string =>
  member.kind === 'person' ? `@${member.name.toLowerCase()}` : member.kind === 'agent' ? `@${person.name.toLowerCase()}/${member.profile}` : (member.handle ?? `@[${member.id}]`)

/**
 * A message's text as a draft again, for editing: each `@[actor-id]` the roster knows back to the handle a
 * person types, which `toBoard` turns back on saving. One it doesn't know stays as it is, as `toBoard` leaves it.
 */
export function fromBoard(text: string, members: Member[]): string {
  const person = members.find((member) => member.kind === 'person')
  if (!person) return text
  return text.replace(/@\[([^\]\s]+)\]/g, (whole, id: string) => {
    const member = members.find((entry) => entry.id === id)
    return member ? handle(member, person) : whole
  })
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A draft as the board takes it: each handle becomes `@[actor-id]`, which muster records as a mention as
 * written. (Typed as `@ada/claude`, muster would read `@ada` and leave `/claude` behind; and a bare
 * `@claude` names nobody until claude has written something.) An agent's bare profile is taken too.
 */
export function toBoard(text: string, members: Member[]): string {
  const person = members.find((member) => member.kind === 'person')
  if (!person) return text
  const names = members
    .flatMap((member) => [[handle(member, person), member.id] as const, ...(member.kind === 'agent' ? [[`@${member.profile}`, member.id] as const] : [])])
    .sort((a, b) => b[0].length - a[0].length)
  let out = text
  for (const [name, id] of names) out = out.replace(new RegExp(`(^|[\\s(])${escape(name)}(?![\\w/.-]*[\\w/-])`, 'gi'), (_, before: string) => `${before}@[${id}]`)
  return out
}
