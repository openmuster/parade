// The channels as the rail lists them: by name, each channel with more than one part under a group named for
// its first part (`docs/guides` under `docs`), the rest of its path as its name. A channel whose path
// is the group's own name (`docs`, beside `docs/guides`) heads the group. Pure, so the rail, the keys
// and the palette list channels in one order.

/** One channel in the rail: its whole path, and what the rail calls it (the path less its group). */
export type ChannelEntry = { path: string; name: string }

/**
 * One line of the rail: a channel on its own, or a group of the channels under one first part. `channel`: the
 * group's own channel, when the board has one by the group's name.
 */
export type ChannelNode = { kind: 'channel'; entry: ChannelEntry } | { kind: 'group'; name: string; channel: ChannelEntry | null; children: ChannelEntry[] }

/** The group a channel is under: its first part, when it has more than one. */
export const groupOf = (path: string): string | null => (path.includes('/') ? path.slice(0, path.indexOf('/')) : null)

/**
 * The rail's lines, in the board's order of first appearance: a group stands where its first channel would,
 * and its channels follow in the board's order. A one-part channel that no other channel is under stands alone.
 */
export function channelTree(paths: readonly string[]): ChannelNode[] {
  const parents = new Set(paths.map(groupOf).filter((group): group is string => group !== null))
  const nodes: ChannelNode[] = []
  const groups = new Map<string, Extract<ChannelNode, { kind: 'group' }>>()
  const groupFor = (name: string) => {
    let group = groups.get(name)
    if (!group) {
      group = { kind: 'group', name, channel: null, children: [] }
      groups.set(name, group)
      nodes.push(group)
    }
    return group
  }
  for (const path of paths) {
    const group = groupOf(path)
    if (group !== null) groupFor(group).children.push({ path, name: path.slice(group.length + 1) })
    else if (parents.has(path)) groupFor(path).channel = { path, name: path }
    else nodes.push({ kind: 'channel', entry: { path, name: path } })
  }
  return nodes
}

/** Every channel in the order the rail draws them, collapsed or not: the order the keys step through and the palette lists. */
export const railOrder = (tree: readonly ChannelNode[]): string[] =>
  tree.flatMap((node) => (node.kind === 'channel' ? [node.entry.path] : [...(node.channel ? [node.channel.path] : []), ...node.children.map((child) => child.path)]))

/** Every channel a group holds: its own, then those under it. */
export const pathsOf = (node: Extract<ChannelNode, { kind: 'group' }>): string[] => [...(node.channel ? [node.channel.path] : []), ...node.children.map((child) => child.path)]

/**
 * The channels of a group the rail draws: all of them, unless the person folded it; then only the channel on
 * screen, when it is in the group, so the one you are in is never hidden.
 */
export const shownIn = (node: Extract<ChannelNode, { kind: 'group' }>, folded: ReadonlySet<string>, current: string | null): ChannelEntry[] => {
  const all = [...(node.channel ? [node.channel] : []), ...node.children]
  return folded.has(node.name) ? all.filter((entry) => entry.path === current) : all
}

/** The groups folded, as kept in the browser: a list of names. Anything unreadable is none. */
export function foldedOf(value: string | null): Set<string> {
  try {
    const list = JSON.parse(value ?? '[]') as unknown
    return new Set(Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string') : [])
  } catch {
    return new Set()
  }
}

export const FOLDED_KEY = 'parade:folded'
