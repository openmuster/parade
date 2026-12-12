export type Kind = 'header' | 'hunk' | 'added' | 'removed' | 'context'
export type Line = { text: string; kind: Kind; left?: number; right?: number }
export function parseLines(lines: string[]): Line[] {
  let left = 0,
    right = 0,
    inHunk = false
  return lines.map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) {
      left = Number(hunk[1])
      right = Number(hunk[2])
      inHunk = true
      return { text, kind: 'hunk' }
    }
    if (!inHunk || text.startsWith('\\')) return { text, kind: 'header' }
    if (text.startsWith('-')) return { text, kind: 'removed', left: left++ }
    if (text.startsWith('+')) return { text, kind: 'added', right: right++ }
    return { text, kind: 'context', left: left++, right: right++ }
  })
}
export function layout(lines: Line[], split: boolean) {
  const rows: (Line | undefined)[][] = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!
    if (!split || line.kind === 'header' || line.kind === 'hunk') {
      rows.push([line])
      i++
      continue
    }
    if (line.kind === 'context') {
      rows.push([line, line])
      i++
      continue
    }
    const removed: Line[] = [],
      added: Line[] = []
    while (lines[i]?.kind === 'removed') removed.push(lines[i++]!)
    while (lines[i]?.kind === 'added') added.push(lines[i++]!)
    for (let n = 0; n < Math.max(removed.length, added.length); n++) rows.push([removed[n], added[n]])
  }
  return rows
}

// Compare bounded token sequences only for paired replacement lines.
export function changedTokens(before: string, after: string) {
  const tokens = (s: string) => s.match(/[\p{L}\p{N}_]+|\s+|[^\s]/gu) ?? []
  const a = tokens(before),
    b = tokens(after)
  if (a.length * b.length > 4096) return
  const grid = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      grid[i]![j] = a[i] === b[j] ? 1 + grid[i + 1]![j + 1]! : Math.max(grid[i + 1]![j]!, grid[i]![j + 1]!)
  const old = new Set<number>(),
    next = new Set<number>()
  let i = 0,
    j = 0
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
    } else if (j === b.length || (i < a.length && grid[i + 1]![j]! >= grid[i]![j + 1]!)) old.add(i++)
    else next.add(j++)
  }
  return [a.map((text, k) => ({ text, changed: old.has(k) })), b.map((text, k) => ({ text, changed: next.has(k) }))] as const
}
