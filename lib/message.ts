// What the page may do with one message, by who wrote it. Pure, so the page and the server ask the same
// question the same way.
import type { By } from '@openmuster/muster'

/**
 * Whether a message is a person's: written by the board's owner with no profile. The rule `decide` in
 * lib/wake.ts wakes an agent by (a test holds the two together). It is also what the page may change: on a
 * board in a file muster lets its owner edit or delete anyone's message, an agent's or one that came in by
 * sync among them, and parade changes only the person's own.
 */
export const byPerson = (by: By, owner: string): boolean => by.profile === null && by.principal === owner

/**
 * Whether a message's cards are drawn: only the words of the board's owner, as themselves or as one of the
 * roster's agents (`roster`: their profiles, the ones parade starts). Anyone else's (an issue or a comment that
 * came in from Linear, another principal on a served board, an agent parade doesn't start that writes under
 * the owner's principal with a profile of its own) keep their fence as code, since a card drawn from a
 * stranger's words could pose as part of parade: a button, a notice. As lib/wake.ts `decide` tells outside
 * words from the owner's. The page passes the roster from its members, never from parade.config.ts.
 */
export const drawsCards = (by: By, owner: string, roster: readonly string[]): boolean =>
  by.principal === owner && (by.profile === null || roster.includes(by.profile))

/**
 * The address of a message: its thread, opened in this page, and for a reply `#m<id>` too, which scrolls
 * to it. `page` is where parade is, without its query: `location.origin + location.pathname`. Never the
 * key a LAN link carries: a copied link is for someone who can already open parade.
 */
export function linkTo(page: string, message: { id: number; channel: string; thread: number; re: number | null }): string {
  const query = new URLSearchParams({ c: message.channel, t: String(message.thread) })
  return `${page}?${query}${message.re === null ? '' : `#m${message.id}`}`
}

/** The reply a link's `#m<id>` points at, if it points at one. */
export const linkedReply = (hash: string): number | null => {
  const match = /^#m([1-9]\d{0,15})$/.exec(hash)
  return match ? Number(match[1]) : null
}
