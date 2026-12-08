// What someone has typed and not sent, kept in this browser per channel and thread, so leaving a thread and
// coming back finds it where it was. It never goes to the board: a draft is nobody's business but the writer's.

/** The part of `localStorage` a draft needs: a stand-in in tests. */
export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * Where one draft is kept. By who is writing (the board's person, so two boards on one address keep theirs
 * apart), then the channel, then the thread, if any: a channel's composer starts a thread, a thread's replies.
 */
export const draftKey = (me: string, channel: string | null, thread: number | null): string => `parade:draft:${me}:${channel ?? ''}#${thread ?? ''}`

/** The browser's store, or null where there is none or it may not be used (a private window, storage turned off). */
export function browserStore(): DraftStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The draft kept under a key, or nothing. */
export function readDraft(store: DraftStore | null, key: string): string {
  try {
    return store?.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/** Keeps a draft, or lets it go once there is nothing in it. A store that is full or refuses loses the draft, never the text on screen. */
export function keepDraft(store: DraftStore | null, key: string, text: string): void {
  try {
    if (text.trim() === '') store?.removeItem(key)
    else store?.setItem(key, text)
  } catch {
    // Nowhere to keep it: the composer still holds it for as long as it is open.
  }
}
