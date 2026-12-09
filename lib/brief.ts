// A task's text as people write one (and muster's own agents are told to): a title line, a blank line, then a
// body of lines ("Why: …", "Done when: …", "Where: …"). Read apart, so a card shows the title as its title and
// the body's lines under it, and a list shows the title alone, not the whole of it run together on one line.

/** A task's text, apart: its first line that says something, and the lines after it, blank runs closed up. */
export type Brief = { title: string; body: string[] }

export function briefOf(text: string): Brief {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const first = lines.findIndex((line) => line.trim() !== '')
  if (first < 0) return { title: '', body: [] }
  const body: string[] = []
  for (const line of lines.slice(first + 1)) {
    const kept = line.trimEnd()
    // One blank line between paragraphs at most, and none before the first or after the last.
    if (kept.trim() === '' && (body.length === 0 || body.at(-1) === '')) continue
    body.push(kept.trim() === '' ? '' : kept)
  }
  while (body.at(-1) === '') body.pop()
  return { title: lines[first]!.trim(), body }
}

/** A task's title alone: for a line in a list, a thread's header, a palette row. */
export const titleOf = (text: string): string => briefOf(text).title

/**
 * A message's text split at its title, for drawing a task's first message: the first line that says something,
 * and everything after it as written (fences and all), less the blank lines that set the title apart.
 */
export function splitTitle(text: string): { title: string; rest: string } {
  const at = text.search(/\S/)
  if (at < 0) return { title: '', rest: '' }
  const end = text.indexOf('\n', at)
  if (end < 0) return { title: text.slice(at).trim(), rest: '' }
  return { title: text.slice(at, end).trim(), rest: text.slice(end + 1).replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd() }
}
