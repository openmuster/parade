import { describe, expect, it } from 'vitest'
import { channelTree, foldedOf, groupOf, shownIn, railOrder, type ChannelNode } from '../lib/channel-tree.ts'

const BOARD = ['about', 'web/search', 'web/checkout', 'docs/guides', 'docs/reference']
const group = (tree: ChannelNode[], name: string) => tree.find((node): node is Extract<ChannelNode, { kind: 'group' }> => node.kind === 'group' && node.name === name)!

// The rail lists channels by name, under the group of their first part.
describe('the channels in the rail', () => {
  it('puts a channel of more than one part under its first, by the rest of its name', () => {
    expect(channelTree(BOARD)).toEqual([
      { kind: 'channel', entry: { path: 'about', name: 'about' } },
      { kind: 'group', name: 'web', channel: null, children: [{ path: 'web/search', name: 'search' }, { path: 'web/checkout', name: 'checkout' }] },
      { kind: 'group', name: 'docs', channel: null, children: [{ path: 'docs/guides', name: 'guides' }, { path: 'docs/reference', name: 'reference' }] },
    ])
  })

  it('keeps every part after the first in the name: a channel three deep', () => {
    expect(group(channelTree(['docs/api/v2']), 'docs').children).toEqual([{ path: 'docs/api/v2', name: 'api/v2' }])
    expect(groupOf('docs/api/v2')).toBe('docs')
    expect(groupOf('about')).toBeNull()
  })

  it('heads a group with the channel named for it, wherever the board lists it', () => {
    const tree = channelTree(['docs/a', 'docs', 'docs/b'])
    expect(tree).toEqual([{ kind: 'group', name: 'docs', channel: { path: 'docs', name: 'docs' }, children: [{ path: 'docs/a', name: 'a' }, { path: 'docs/b', name: 'b' }] }])
    expect(railOrder(tree)).toEqual(['docs', 'docs/a', 'docs/b'])
  })

  it('keeps a group together, where its first channel stood, when the board lists its channels apart', () => {
    const tree = channelTree(['docs/a', 'about', 'docs/b'])
    expect(tree.map((node) => (node.kind === 'group' ? node.name : node.entry.path))).toEqual(['docs', 'about'])
    expect(railOrder(tree)).toEqual(['docs/a', 'docs/b', 'about'])
  })

  it('lists every channel once, in the rail\'s order, for the keys and the palette', () => {
    expect(railOrder(channelTree(BOARD))).toEqual(BOARD)
    expect(railOrder(channelTree([]))).toEqual([])
  })
})

describe('folding a group', () => {
  const docs = group(channelTree(BOARD), 'docs')

  it('shows every channel unless folded, and none folded', () => {
    expect(shownIn(docs, new Set(), null).map((entry) => entry.name)).toEqual(['guides', 'reference'])
    expect(shownIn(docs, new Set(['docs']), 'about')).toEqual([])
  })

  it('never hides the channel on screen: a folded group still shows that one', () => {
    expect(shownIn(docs, new Set(['docs']), 'docs/guides')).toEqual([{ path: 'docs/guides', name: 'guides' }])
  })

  it('reads back only a list of names', () => {
    expect(foldedOf('["docs","web"]')).toEqual(new Set(['docs', 'web']))
    expect(foldedOf('["docs",3]')).toEqual(new Set(['docs']))
    expect(foldedOf('{')).toEqual(new Set())
    expect(foldedOf('{"a":1}')).toEqual(new Set())
    expect(foldedOf(null)).toEqual(new Set())
  })
})
