// A thread opens in a drawer beside its channel, as in Slack: the channel stays where it was in the middle, and
// the thread is on the right. Pure, so the page and its tests ask the same questions of the address.

import { LIST_NAMES, type List } from './follow.ts'

/**
 * What the address names. `pages`: how far back a channel's threads go. `list`: a list beside the channels
 * (`v=threads`). `files`: the channel's files (`v=files`). `board`: the channel's board. `thread`: the thread open
 * in the drawer, over whichever of those the channel shows. `work`: a work's view (`v=work&w=<job>`), its work thread
 * (`thread`) beside its tasks, in its channel.
 */
export type View = { channel: string | null; thread: number | null; board: boolean; pages?: number; list?: List | null; files?: boolean; work?: string | null }

/**
 * The view with `thread` open in the drawer, over `channel`. Over the channel on screen (`here`: the one the
 * page shows, which the address may leave unnamed), what is under it stays as it is: its board, its files, how
 * far back its list goes. From a list (Activity, Threads, People and agents) or another channel, the drawer opens
 * over that channel's threads.
 */
export function withThread(view: View | null, here: string | null, channel: string, thread: number): View {
  if (view && !view.list && !view.work && (view.channel ?? here) === channel) return { ...view, channel, thread }
  return { channel, thread, board: false }
}

/**
 * The view with the drawer closed: what was under it, as it was. A thread opened by a link names no channel:
 * closed, it is the thread's channel (`here`), not the board's first.
 */
export const withoutThread = (view: View, here: string | null): View => ({ ...view, channel: view.channel ?? here, thread: null })

/** Whether two views show the same channel the same way, whatever thread is open over it, and however far back it reads. */
export const sameUnder = (a: View | null, b: View): boolean => !!a && a.channel === b.channel && a.board === b.board && (a.list ?? null) === (b.list ?? null) && !!a.files === !!b.files && (a.work ?? null) === (b.work ?? null)

/**
 * Where the focus goes when the drawer opens: into its composer, to write the reply, or onto its header on a
 * touch screen or a phone, where a focused text box would bring the keyboard up over the thread.
 */
export const focusOnOpen = (touch: boolean, narrow: boolean): 'composer' | 'header' => (touch || narrow ? 'header' : 'composer')

/**
 * The tab's title for what is on screen, so tabs and history tell views apart: a list by its name, a channel as
 * `#name`, with its files or its board named first. The page's own name ends it; lib/reads.ts' `titled` puts
 * what is new before it.
 */
export function tabTitle(on: { channel: string | null; list: List | null; files: boolean; board: boolean }): string {
  if (on.list) return `${LIST_NAMES[on.list]} · parade`
  if (!on.channel) return 'parade'
  const where = `#${on.channel}`
  return `${on.files ? `Files · ${where}` : on.board ? `Board · ${where}` : where} · parade`
}
