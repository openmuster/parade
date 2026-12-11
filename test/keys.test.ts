import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board } from '@openmuster/muster'
import { commandFor, composing, isTyping, pressOf, SHORTCUTS, step, stillOpen, strokeLabel, withNews, WRITING, type Press, type Where } from '../lib/keys.ts'
import { channelMarks, type Reads } from '../lib/reads.ts'
import { handle } from '../lib/reads-store.ts'

const press = (key: string, more: Partial<Press> = {}): Press => ({ key, meta: false, ctrl: false, alt: false, shift: false, ...more })
const mac: Where = { mac: true, typing: false, covered: false, inThread: false }
const pc: Where = { ...mac, mac: false }
const typing = (where: Where): Where => ({ ...where, typing: true })

describe('a key press', () => {
  it('opens the palette with the command key and K, in a text box too: ⌘ on a Mac, Ctrl elsewhere', () => {
    expect(commandFor(press('k', { meta: true }), mac)).toBe('palette')
    expect(commandFor(press('K', { meta: true }), typing(mac))).toBe('palette')
    expect(commandFor(press('k', { ctrl: true }), typing(pc))).toBe('palette')
    // Ctrl+K on a Mac is the text box's own: it cuts to the end of the line. ⌘ off a Mac is nobody's.
    expect(commandFor(press('k', { ctrl: true }), typing(mac))).toBeNull()
    expect(commandFor(press('k', { meta: true }), pc)).toBeNull()
  })
  it('opens the palette with / outside a text box only', () => {
    expect(commandFor(press('/'), mac)).toBe('palette')
    expect(commandFor(press('/', { shift: true }), pc)).toBe('palette')
    expect(commandFor(press('/'), typing(mac))).toBeNull()
  })
  it('opens the sheet with the command key and /, in a text box too, with or without Shift', () => {
    expect(commandFor(press('/', { meta: true }), typing(mac))).toBe('sheet')
    expect(commandFor(press('?', { ctrl: true, shift: true }), pc)).toBe('sheet')
  })
  it('steps through channels with ⌥↑ and ⌥↓, and never with ⌘ or Ctrl held too', () => {
    expect(commandFor(press('ArrowUp', { alt: true }), mac)).toBe('channel-back')
    expect(commandFor(press('ArrowDown', { alt: true }), pc)).toBe('channel-next')
    expect(commandFor(press('ArrowDown', { alt: true, meta: true }), mac)).toBeNull()
    expect(commandFor(press('ArrowDown'), mac)).toBeNull()
  })
  it('closes with ⌘., goes back and forward with ⌘[ and ⌘], and moves between areas with F6', () => {
    expect(commandFor(press('.', { meta: true }), mac)).toBe('close')
    expect(commandFor(press('[', { ctrl: true }), pc)).toBe('back')
    expect(commandFor(press(']', { meta: true }), mac)).toBe('forward')
    expect(commandFor(press('F6'), mac)).toBe('area-next')
    expect(commandFor(press('F6', { shift: true }), pc)).toBe('area-back')
  })
  it('closes the thread with Escape when the focus is in it, and otherwise marks the channel read', () => {
    expect(commandFor(press('Escape'), { ...mac, inThread: true })).toBe('close-thread')
    expect(commandFor(press('Escape'), mac)).toBe('mark-read')
    expect(commandFor(press('Escape', { meta: true }), mac)).toBeNull()
  })
  it('closes the thread with Escape from its composer, where the focus goes when it opens, and only there', () => {
    expect(commandFor(press('Escape'), { ...typing(mac), inThread: true })).toBe('close-thread')
    expect(commandFor(press('Escape'), typing(mac))).toBeNull()
    expect(commandFor(press('Escape', { shift: true }), { ...typing(mac), inThread: true })).toBeNull()
  })
  it('steps through the channels with something new with ⌥⇧↑ and ⌥⇧↓', () => {
    expect(commandFor(press('ArrowUp', { alt: true, shift: true }), mac)).toBe('unread-back')
    expect(commandFor(press('ArrowDown', { alt: true, shift: true }), pc)).toBe('unread-next')
    expect(commandFor(press('ArrowDown', { alt: true, shift: true }), typing(mac))).toBeNull()
  })
  it('opens New work with N outside a text box while it is offered, and never with a modifier held', () => {
    const work = (where: Where): Where => ({ ...where, work: true })
    expect(commandFor(press('n'), work(mac))).toBe('new-work')
    expect(commandFor(press('N', { shift: true }), work(pc))).toBe('new-work')
    // Not offered (no host runs work, or the page has no key): N isn't the page's, and is left to the page as it was.
    expect(commandFor(press('n'), mac)).toBeNull()
    expect(commandFor(press('n'), typing(work(mac)))).toBeNull()
    expect(commandFor(press('n'), { ...work(mac), covered: true })).toBeNull()
    expect(commandFor(press('n', { meta: true }), work(mac))).toBeNull()
    expect(commandFor(press('n', { ctrl: true }), work(pc))).toBeNull()
    expect(commandFor(press('n', { alt: true }), work(mac))).toBeNull()
    expect(SHORTCUTS.flatMap((group) => group.rows).some((row) => row.commands.includes('new-work'))).toBe(true)
  })
  it('does nothing else while typing, and nothing at all over a dialog or a menu', () => {
    for (const key of [press('ArrowUp', { alt: true }), press('.', { meta: true }), press('[', { meta: true }), press('F6')]) {
      expect(commandFor(key, { ...typing(mac), inThread: true })).toBeNull()
    }
    for (const key of [press('k', { meta: true }), press('/', { meta: true }), press('/'), press('Escape')]) {
      expect(commandFor(key, { ...mac, covered: true, inThread: true })).toBeNull()
    }
  })
  it('knows a text box from a button', () => {
    const el = (tagName: string, type = '') => ({ tagName, type, isContentEditable: false, closest: () => null }) as unknown as EventTarget
    expect(isTyping(el('TEXTAREA'))).toBe(true)
    expect(isTyping(el('INPUT', 'text'))).toBe(true)
    expect(isTyping(el('INPUT', 'checkbox'))).toBe(false)
    expect(isTyping(el('BUTTON'))).toBe(false)
    expect(isTyping(null)).toBe(false)
  })
})

describe('a popup', () => {
  const popup = (attributes: string[], inInert = false) => ({ hasAttribute: (name: string) => attributes.includes(name), closest: (selector: string) => (selector === '[inert]' && (inInert || attributes.includes('inert')) ? ({} as Element) : null) })
  it('has the keys while open, and lets go of them as soon as it starts to close', () => {
    expect(stillOpen(popup([]))).toBe(true)
    expect(stillOpen(popup(['data-ending-style', 'inert']))).toBe(false)
    expect(stillOpen(popup([], true))).toBe(false)
  })
})

describe('stepping through channels', () => {
  it('goes round, and from nowhere starts at an end', () => {
    expect(step(['a', 'b', 'c'], 'c', 1)).toBe('a')
    expect(step(['a', 'b', 'c'], 'a', -1)).toBe('c')
    expect(step(['a', 'b', 'c'], null, 1)).toBe('a')
    expect(step(['a', 'b', 'c'], 'gone', -1)).toBe('c')
    expect(step([], 'a', 1)).toBeNull()
  })
})

describe('stepping through what is new', () => {
  it('steps only between channels with news, from the one you are in, which may have none', () => {
    const news = (path: string) => path === 'b' || path === 'd'
    expect(withNews(['a', 'b', 'c', 'd'], 'c', news)).toEqual(['b', 'c', 'd'])
    expect(step(withNews(['a', 'b', 'c', 'd'], 'c', news), 'c', 1)).toBe('d')
    expect(step(withNews(['a', 'b', 'c', 'd'], 'd', news), 'd', 1)).toBe('b')
    expect(step(withNews(['a', 'c'], 'c', news), 'c', 1)).toBe('c')
  })
})

describe('Escape, outside a thread', () => {
  it('marks the whole channel read: its new threads and the replies in the threads on screen, and nothing landed since', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'parade-keys-'))
    const team = board({ dir: join(dir, 'board') })
    const env = { PARADE_STATE: join(dir, 'state') }
    const HOST = '127.0.0.1:4310'
    const reads = async (body?: unknown): Promise<Reads> => {
      const request = body === undefined
        ? new Request(`http://${HOST}/api/reads`, { headers: { host: HOST } })
        : new Request(`http://${HOST}/api/reads`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const response = await handle(team, request, env)
      expect(response.status).toBe(200)
      return ((await response.json()) as { ok: Reads }).ok
    }
    try {
      // As in reads.test.ts: what was on the board before parade first looked is never new.
      await reads()
      await team.as('claude').post({ channel: 'dev', text: 'before parade looked' })
      await reads()
      const mine = await team.post({ channel: 'dev', text: 'mine' })
      await team.as('claude').reply({ to: mine.id, text: 'a reply' })
      await team.as('claude').post({ channel: 'dev', text: 'a new thread' })
      await team.as('claude').post({ channel: 'studio', text: 'elsewhere' })
      let now = await reads()
      expect(now.channels.dev).toEqual({ threads: 1, replies: 1, mentions: 0 })
      const asks = channelMarks(now, 'dev', [mine.id])
      expect(channelMarks(now, 'nowhere', [mine.id])).toEqual([])
      await team.as('claude').reply({ to: mine.id, text: 'landed after' })
      for (const ask of asks) now = await reads(ask)
      expect(now.channels.dev).toEqual({ threads: 0, replies: 1, mentions: 0 })
      expect(now.channels.studio).toEqual({ threads: 1, replies: 0, mentions: 0 })
    } finally {
      team.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the sheet', () => {
  it('lists only what the keys do: each row\'s keys map to its commands, on a Mac and off one', () => {
    for (const where of [mac, pc]) {
      for (const row of SHORTCUTS.flatMap((group) => group.rows)) {
        expect(row.strokes.map((stroke) => commandFor(pressOf(stroke, where.mac), { ...where, ...row.where })), row.what).toEqual(row.commands)
      }
    }
  })
  it('lists the composer\'s own keys apart, none of them a page command while you write, in a thread or not', () => {
    for (const where of [mac, pc]) {
      for (const inThread of [false, true]) {
        for (const row of WRITING.rows) expect(row.strokes.map((stroke) => commandFor(pressOf(stroke, where.mac), { ...where, typing: true, inThread })), row.what).toEqual(row.strokes.map(() => null))
      }
    }
    expect(strokeLabel(WRITING.rows[2]!.strokes[0]!, true)).toBe('⌘↵')
    expect(strokeLabel(WRITING.rows[2]!.strokes[0]!, false)).toBe('Ctrl+↵')
  })
  it('names keys the way each computer does', () => {
    expect(strokeLabel({ key: 'k', label: 'K', mod: true }, true)).toBe('⌘K')
    expect(strokeLabel({ key: 'ArrowUp', label: '↑', alt: true, shift: true }, false)).toBe('Alt+Shift+↑')
  })
})

describe('a key from an input method', () => {
  it('is the writer\'s while a word is being composed, Safari\'s closing key too', () => {
    expect(composing({ isComposing: true, keyCode: 13 })).toBe(true)
    // Safari ends a Japanese or Chinese word with an Enter whose isComposing is already false: keyCode 229 tells.
    expect(composing({ isComposing: false, keyCode: 229 })).toBe(true)
    expect(composing({ isComposing: false, keyCode: 13 })).toBe(false)
  })
})
