// A task's text as people write one (and muster's own agents are told to): a title line, a blank line, then a
// body of lines ("Why: …", "Done when: …", "Where: …"). Read apart, so a card shows the title as its title and
// the body's lines under it, and a list shows the title alone, not the whole of it run together on one line.

/** A task's text, apart: its first line that says something, and the lines after it, blank runs closed up. */
export type Brief = { title: string; body: string[] }

/** Whether a line opens (or closes) a fenced block: three backticks or tildes, as Markdown has it. */
const fence = (line: string): boolean => /^\s{0,3}(```|~~~)/.test(line)

/**
 * A task's text read apart. A text that starts with a fenced block has no title: the block is never cut from its
 * first line, so the whole of it is the body.
 */
export function briefOf(text: string): Brief {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const first = lines.findIndex((line) => line.trim() !== '')
  if (first < 0) return { title: '', body: [] }
  const fenced = fence(lines[first]!)
  const body: string[] = []
  for (const line of lines.slice(fenced ? first : first + 1)) {
    const kept = line.trimEnd()
    // One blank line between paragraphs at most, and none before the first or after the last.
    if (kept.trim() === '' && (body.length === 0 || body.at(-1) === '')) continue
    body.push(kept.trim() === '' ? '' : kept)
  }
  while (body.at(-1) === '') body.pop()
  return { title: fenced ? '' : lines[first]!.trim(), body }
}

/** A task's title alone: for a line in a list, a thread's header, a palette row. Of a text that starts with a fenced block, its first line of code. */
export const titleOf = (text: string): string => {
  const brief = briefOf(text)
  return brief.title || (brief.body.find((line) => line.trim() !== '' && !fence(line))?.trim() ?? '')
}

/**
 * A message's text split at its title, for drawing a task's first message: the first line that says something,
 * and everything after it as written (fences and all), less the blank lines that set the title apart.
 */
export function splitTitle(text: string): { title: string; rest: string } {
  const at = text.search(/\S/)
  if (at < 0) return { title: '', rest: '' }
  // A fenced block at the start is never cut from its first line: no title, all of it the rest.
  if (fence(text.slice(text.lastIndexOf('\n', at) + 1))) return { title: '', rest: text.slice(text.lastIndexOf('\n', at) + 1).trimEnd() }
  const end = text.indexOf('\n', at)
  if (end < 0) return { title: text.slice(at).trim(), rest: '' }
  return { title: text.slice(at, end).trim(), rest: text.slice(end + 1).replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd() }
}
