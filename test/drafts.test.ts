import { describe, expect, it } from 'vitest'
import { draftKey, keepDraft, readDraft, type DraftStore } from '../lib/drafts.ts'

/** A browser's store, in memory: the one boundary a draft crosses. */
const memory = (): DraftStore & { items: Map<string, string> } => {
  const items = new Map<string, string>()
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value), removeItem: (key) => void items.delete(key) }
}

describe('a draft', () => {
  it('is kept apart per board person, channel and thread', () => {
    const keys = [draftKey('local:ada', 'dev', null), draftKey('local:ada', 'dev', 4), draftKey('local:ada', 'dev', 5), draftKey('local:ada', 'studio', null), draftKey('local:bob', 'dev', null), draftKey('local:ada', null, null)]
    expect(new Set(keys).size).toBe(keys.length)
    expect(draftKey('local:ada', 'dev', 4)).toBe(draftKey('local:ada', 'dev', 4))
  })
  it('comes back as it was left, and only where it was written', () => {
    const store = memory()
    keepDraft(store, draftKey('local:ada', 'dev', 4), 'half a thought\nand a line')
    expect(readDraft(store, draftKey('local:ada', 'dev', 4))).toBe('half a thought\nand a line')
    expect(readDraft(store, draftKey('local:ada', 'dev', null))).toBe('')
  })
  it('is let go once emptied or sent, so nothing is left behind', () => {
    const store = memory()
    const key = draftKey('local:ada', 'dev', null)
    keepDraft(store, key, 'something')
    keepDraft(store, key, '  \n ')
    expect(store.items.size).toBe(0)
    keepDraft(store, key, 'again')
    keepDraft(store, key, '')
    expect(readDraft(store, key)).toBe('')
  })
  it('never breaks the composer when the browser won\'t keep it', () => {
    const refusing: DraftStore = {
      getItem: () => { throw new Error('SecurityError') },
      setItem: () => { throw new Error('QuotaExceededError') },
      removeItem: () => { throw new Error('SecurityError') },
    }
    expect(() => keepDraft(refusing, 'k', 'text')).not.toThrow()
    expect(() => keepDraft(refusing, 'k', '')).not.toThrow()
    expect(readDraft(refusing, 'k')).toBe('')
    expect(readDraft(null, 'k')).toBe('')
  })
})
