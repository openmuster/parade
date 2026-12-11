// The page's keyboard, as a pure function from a key press and where it happened to what it does, so the
// mapping is tested plainly and components/Keys.tsx only carries it out. The sheet of shortcuts is drawn from
// SHORTCUTS below, and a test holds each of its rows to what the mapping does.

/** A key press, as much of a KeyboardEvent as the mapping reads. */
export type Press = { key: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }

/**
 * Where it happened. `typing`: in a text box, where a key is the writer's. `covered`: a dialog or a menu is
 * open, and has the keys. `mac`: ⌘ is the command key; elsewhere Ctrl is, and ⌘ (the Windows key) is nobody's.
 * `inThread`: a thread is open in the drawer and the focus is in it, its composer included. `work`: New work is
 * offered (a host runs work and the page has the key); without it N is not the page's.
 */
export type Where = { mac: boolean; typing: boolean; covered: boolean; inThread: boolean; work?: boolean }

export type Command =
  | 'palette'
  | 'sheet'
  | 'channel-back'
  | 'channel-next'
  | 'close'
  | 'back'
  | 'forward'
  | 'close-thread'
  | 'area-next'
  | 'area-back'
  | 'unread-back'
  | 'unread-next'
  | 'mark-read'
  | 'new-work'

/** Whether the command key is held, and only it: Ctrl on a Mac is the text box's own (Ctrl+K cuts a line). */
const command = (press: Press, mac: boolean): boolean => (mac ? press.meta && !press.ctrl : press.ctrl && !press.meta) && !press.alt
const bare = (press: Press): boolean => !press.meta && !press.ctrl && !press.alt

/**
 * What a key press does, or null when it is not the page's. Nothing fires over a dialog or a menu, and in a
 * text box only the palette and the sheet do: every other key there is the writer's.
 */
export function commandFor(press: Press, where: Where): Command | null {
  if (where.covered) return null
  const mod = command(press, where.mac)
  if (mod && !press.shift && press.key.toLowerCase() === 'k') return 'palette'
  // `/` with or without Shift: some layouts need it to type one, and with it a US one types `?`.
  if (mod && (press.key === '/' || press.key === '?')) return 'sheet'
  // Escape closes the drawer from anywhere in it, its composer too: the focus goes there when it opens. A box
  // that takes Escape itself (the `@` list, an edit) has handled it before this is asked.
  if (press.key === 'Escape' && bare(press) && !press.shift && where.inThread) return 'close-thread'
  if (where.typing) return null
  if (press.key === '/' && bare(press)) return 'palette'
  if (mod && !press.shift) {
    if (press.key === '.') return 'close'
    if (press.key === '[') return 'back'
    if (press.key === ']') return 'forward'
  }
  if (press.alt && !press.meta && !press.ctrl && (press.key === 'ArrowUp' || press.key === 'ArrowDown')) {
    if (press.shift) return press.key === 'ArrowUp' ? 'unread-back' : 'unread-next'
    return press.key === 'ArrowUp' ? 'channel-back' : 'channel-next'
  }
  if (press.key === 'F6' && bare(press)) return press.shift ? 'area-back' : 'area-next'
  if (press.key === 'Escape' && bare(press) && !press.shift) return 'mark-read'
  if (press.key.toLowerCase() === 'n' && bare(press) && where.work) return 'new-work'
  return null
}

/**
 * Whether this is a phone: a finger, on a phone's width (the page's own phone layout, under 48rem). Its keyboard
 * has no Shift for a new line, so Enter writes one and the send button sends, as in ChatGPT's and Claude's
 * apps. A tablet sends with Enter, as a desktop does: it is often typed on with a keyboard.
 */
export const phone = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (width < 48rem)').matches

/**
 * Whether a key belongs to an input method that is still composing a word (Japanese, Chinese, Korean): then
 * Enter picks the word and Escape drops it, and neither is the page's. Safari sends the key that ends the word
 * with `isComposing` already false, but with keyCode 229, so both are read.
 */
export const composing = (event: { isComposing: boolean; keyCode: number }): boolean => event.isComposing || event.keyCode === 229

/** The one `by` places from `at` in a list that goes round: the channel before or after the one you are in. */
export function step<T>(list: T[], at: T | null, by: 1 | -1): T | null {
  if (list.length === 0) return null
  const here = at === null ? -1 : list.indexOf(at)
  if (here === -1) return by === 1 ? list[0]! : list.at(-1)!
  return list[(here + by + list.length) % list.length]!
}

/** The channels ⌥⇧↑ and ⌥⇧↓ step through: those with news, and the one you are in, to step from. */
export const withNews = (channels: string[], here: string | null, news: (channel: string) => boolean): string[] => channels.filter((channel) => channel === here || news(channel))

/** A key as the sheet shows it, and as a press. `mod`: the command key. */
export type Stroke = { key: string; label: string; mod?: boolean; alt?: boolean; shift?: boolean }

/** One row of the sheet: what it does, the keys, and the command each key maps to, in a given place. */
export type Shortcut = { what: string; strokes: Stroke[]; commands: Command[]; where?: Partial<Where> }

const up: Stroke = { key: 'ArrowUp', label: '↑', alt: true }
const down: Stroke = { key: 'ArrowDown', label: '↓', alt: true }

export const SHORTCUTS: { title: string; rows: Shortcut[] }[] = [
  {
    title: 'Getting around',
    rows: [
      { what: 'Search or jump to', strokes: [{ key: 'k', label: 'K', mod: true }, { key: '/', label: '/' }], commands: ['palette', 'palette'] },
      { what: 'Previous or next channel', strokes: [up, down], commands: ['channel-back', 'channel-next'] },
      { what: 'Previous or next channel with something new', strokes: [{ ...up, shift: true }, { ...down, shift: true }], commands: ['unread-back', 'unread-next'] },
      { what: 'Back or forward', strokes: [{ key: '[', label: '[', mod: true }, { key: ']', label: ']', mod: true }], commands: ['back', 'forward'] },
      { what: 'Move between the channels, the list, the thread and the pane', strokes: [{ key: 'F6', label: 'F6' }, { key: 'F6', label: 'F6', shift: true }], commands: ['area-next', 'area-back'] },
    ],
  },
  {
    title: 'Threads',
    rows: [
      { what: 'Close the thread, or the pane on a phone', strokes: [{ key: '.', label: '.', mod: true }], commands: ['close'] },
      { what: 'Close the thread you are in, from its composer too', strokes: [{ key: 'Escape', label: 'Esc' }], commands: ['close-thread'], where: { inThread: true } },
      { what: 'Mark this channel read, outside a thread', strokes: [{ key: 'Escape', label: 'Esc' }], commands: ['mark-read'] },
    ],
  },
  {
    title: 'Work',
    rows: [{ what: 'New work, while parade runs work', strokes: [{ key: 'n', label: 'N' }], commands: ['new-work'], where: { work: true } }],
  },
  {
    title: 'This sheet',
    rows: [{ what: 'Keyboard shortcuts', strokes: [{ key: '/', label: '/', mod: true }], commands: ['sheet'] }],
  },
]

/**
 * The composer's own keys, for the sheet: the composer reads them itself, so they map to no page command.
 * Enter only ever replies; answering a question takes the command key with it, or the button.
 */
export const WRITING: { title: string; rows: Pick<Shortcut, 'what' | 'strokes'>[] } = {
  title: 'Writing',
  rows: [
    { what: 'Send, as a reply', strokes: [{ key: 'Enter', label: '↵' }] },
    { what: 'A new line', strokes: [{ key: 'Enter', label: '↵', shift: true }] },
    { what: 'Answer the question and unblock the task', strokes: [{ key: 'Enter', label: '↵', mod: true }] },
  ],
}

/** A stroke as a press, on a Mac or not. */
export const pressOf = (stroke: Stroke, mac: boolean): Press => ({ key: stroke.key, meta: !!stroke.mod && mac, ctrl: !!stroke.mod && !mac, alt: !!stroke.alt, shift: !!stroke.shift })

/** A stroke as the sheet writes it: `⌘K` and `⌥↑` on a Mac, `Ctrl+K` and `Alt+↑` elsewhere. */
export const strokeLabel = (stroke: Stroke, mac: boolean): string =>
  mac
    ? `${stroke.mod ? '⌘' : ''}${stroke.alt ? '⌥' : ''}${stroke.shift ? '⇧' : ''}${stroke.label}`
    : `${stroke.mod ? 'Ctrl+' : ''}${stroke.alt ? 'Alt+' : ''}${stroke.shift ? 'Shift+' : ''}${stroke.label}`

/**
 * Whether a popup found on the page still has the keys. One that is closing stays in the page for its exit
 * animation, marked `data-ending-style` and inert (ui-sdk's presence): it has let go of them already, so a key
 * pressed then (`/` straight after choosing in the palette) is the page's again.
 */
export const stillOpen = (popup: Pick<Element, 'hasAttribute' | 'closest'>): boolean => !popup.hasAttribute('data-ending-style') && popup.closest('[inert]') === null

/** Whether a key press lands in a text box: an input that takes text, a textarea, a select, or anything editable. */
export function isTyping(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false
  const el = target as HTMLElement
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName !== 'INPUT') return false
  return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image'].includes((el as HTMLInputElement).type)
}

/** Whether this is a Mac, an iPad or an iPhone: where ⌘ is the command key. */
export const onMac = (): boolean => {
  const agent = navigator as Navigator & { userAgentData?: { platform?: string } }
  return /mac|iphone|ipad|ipod/i.test(agent.userAgentData?.platform || navigator.platform || navigator.userAgent)
}
