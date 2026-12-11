// Lead's decision, as it writes one: a message that is one fenced `parade-lead` block of JSON and nothing else, naming
// the task it decides. lib/lead.ts applies it; lib/trust.ts takes lead's words in a task's thread as parade's own only
// when they are such a block for that task. Here so both read it the same way (lib/lead.ts imports lib/trust.ts).

export type LeadReply =
  | { do: 'answer'; text: string }
  | { do: 'approve'; text: string }
  | { do: 'escalate'; question: string; options: { label: string; leadsTo: string }[]; pick: number | null; blocks: number[] }

/** The whole message, blank lines around it aside: one block, and no word outside it. */
const WHOLE = /^\s*```parade-lead[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const words = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/**
 * Lead's decision for task `thread`, from a message that is one `parade-lead` block and nothing else. Null when the
 * message has words outside the block, more than one block (lead may be quoting a worker's), a block whose `task` isn't
 * `thread` (a decision from another wake, or crossed with another task's), or isn't exactly one of the three shapes: an
 * escalation has 2 to 4 options and a pick, counted from 0, that is one of them or null.
 */
export function parseLeadReply(text: string, thread: number): LeadReply | null {
  const block = WHOLE.exec(text)
  if (!block || block[1]!.includes('```')) return null
  let value: unknown
  try {
    value = JSON.parse(block[1]!)
  } catch {
    return null
  }
  if (!isObject(value) || value.task !== thread) return null
  if (value.do === 'answer' || value.do === 'approve') return words(value.text) ? { do: value.do, text: value.text.trim() } : null
  if (value.do !== 'escalate') return null
  const { question, options, pick, blocks: held } = value
  if (!words(question) || !Array.isArray(options) || options.length < 2 || options.length > 4) return null
  if (!options.every((option) => isObject(option) && words(option.label) && words(option.leadsTo))) return null
  if (pick !== null && !(typeof pick === 'number' && Number.isInteger(pick) && pick >= 0 && pick < options.length)) return null
  if (!Array.isArray(held) || !held.every((id) => typeof id === 'number' && Number.isInteger(id) && id > 0)) return null
  return {
    do: 'escalate',
    question: question.trim(),
    options: (options as { label: string; leadsTo: string }[]).map((option) => ({ label: option.label.trim(), leadsTo: option.leadsTo.trim() })),
    pick: pick as number | null,
    blocks: held as number[],
  }
}
