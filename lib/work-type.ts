// What kind of work a description reads as, guessed as it is typed, with no model asked (spec section 1). The
// composer shows the guess on its chip and the owner can change it: a guess only ever picks a default.

export type WorkType = 'task' | 'goal' | 'plan'

export const TYPES: WorkType[] = ['task', 'goal', 'plan']
export const TYPE_NAMES: Record<WorkType, string> = { task: 'Task', goal: 'Goal', plan: 'Plan' }

/** The type after this one, as Tab steps through them: Task, Goal, Plan, and round again. */
export const nextType = (type: WorkType): WorkType => TYPES[(TYPES.indexOf(type) + 1) % TYPES.length]!

const PREFIX = /^\/(task|goal|plan)(?:\s+|$)/i

/** A `/task`, `/goal` or `/plan` at the start, which locks the type, and the text without it. */
export function typed(text: string): { type: WorkType | null; text: string } {
  const match = PREFIX.exec(text)
  return match ? { type: match[1]!.toLowerCase() as WorkType, text: text.slice(match[0].length) } : { type: null, text }
}

/** The first command in backticks: what a goal is checked by. */
export function checkOf(text: string): string | null {
  const match = /`([^`\n]+)`/.exec(text)
  return match?.[1]?.trim() || null
}

/** "until …", or "so that … passes": the work goes on until something holds. */
const UNTIL = /\buntil\b|\bso that\b[^\n]*\bpass(es)?\b/i
/** A line that starts a list: `-`, `*`, `•`, or a number with `.` or `)`. */
const LIST = /^\s*(?:[-*•]|\d+[.)])\s+/m
/** The verbs a second piece of work usually starts with, after " and ". */
const VERBS = new Set(
  'add update fix remove delete make write rename move refactor test build create change replace show hide drop use run check document deploy migrate split merge implement support wire clean port bump upgrade extract inline cache log handle allow block let set keep turn send read store load save open close start stop'.split(' '),
)
/** " and " between two verbs: "add X and update Y". */
const twoVerbs = (text: string): boolean =>
  [...text.matchAll(/\band\s+(?:then\s+)?([a-z]+)/gi)].some((match) => VERBS.has(match[1]!.toLowerCase()))

/**
 * The type a description reads as. A `/task`, `/goal` or `/plan` prefix decides it. Otherwise: "until", "so that …
 * passes" or a command in backticks make a goal; more than one line, a list, or " and " between two verbs make a
 * plan; anything else is a task.
 */
export function guessType(input: string): WorkType {
  const { type, text } = typed(input)
  if (type) return type
  if (UNTIL.test(text) || checkOf(text) !== null) return 'goal'
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  if (lines.length > 1 || LIST.test(text) || twoVerbs(text)) return 'plan'
  return 'task'
}

/** The most characters of a title a work's channel is named by. */
export const SLUG_MAX = 40

/**
 * A work's channel segment, from its title: lowercase ASCII letters and digits joined by `-`, at most SLUG_MAX
 * characters, cut at a word where one is in reach. A title with nothing of that left (another script, emoji) is "work".
 */
export function workSlug(title: string): string {
  let slug = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug.length > SLUG_MAX) {
    const cut = slug.slice(0, SLUG_MAX + 1)
    const at = cut.lastIndexOf('-')
    slug = (at > 0 ? cut.slice(0, at) : slug.slice(0, SLUG_MAX)).replace(/-+$/, '')
  }
  return slug || 'work'
}

/** What the composer's defaults line sets: the card's fields beside its text. `repo` null until one is picked. */
export type WorkSettings = { repo: string | null; base: string; access: 'sandboxed' | 'full'; hosts: string[]; budget: number; timeout: string; worker: string }

/** A card as POST /api/jobs/sheet and /api/jobs/start take it (lib/job-start.ts readCardValue checks it there). */
export type WorkCard = {
  brief?: string
  /** From lead's proposal: the work's title, and the work thread it was proposed in. */
  title?: string
  thread?: number
  channel: string
  repo: string
  base: string
  access: 'sandboxed' | 'full'
  hosts: string[]
  budget: number
  timeout: string
  questions: 'lead' | 'owner'
  /** Its task text came from outside parade (Run it here): Sandboxed only, and its check never trusted. */
  outside?: true
  tasks: { text: string; worker: string; check: string | null }[]
}

/**
 * The one-task card ⌘Enter takes to the Start sheet, or why it can't yet. The text loses its type prefix; a Goal
 * carries its check, a Task none. The server checks everything else, and the sheet shows what it says.
 */
export function startable(input: { text: string; type: WorkType; check: string; channel: string; settings: WorkSettings }): { card: WorkCard } | { why: string } {
  const text = typed(input.text).text.trim()
  if (!text) return { why: 'Describe the work first.' }
  if (input.type === 'plan') return { why: 'A Plan needs lead’s proposal. Press Tab for a Task or a Goal to start it now.' }
  const check = input.type === 'goal' ? input.check.trim() : null
  if (check === '') return { why: 'A Goal needs a check: the command that passes once it is done.' }
  const { repo, base, access, hosts, budget, timeout, worker } = input.settings
  if (!repo?.startsWith('/')) return { why: 'Pick a repo: its full path.' }
  return { card: { channel: input.channel, repo, base, access, hosts, budget, timeout, questions: 'lead', tasks: [{ text, worker, check }] } }
}

/**
 * Run it here, on a question from an agent that isn't listening (spec section 8): its task as one task of work, to the
 * Start sheet. The text is the asker's, so untrusted: it is shown and handed to the worker as it is, never read for a
 * type or a command, so it carries no check and runs Sandboxed, whatever it says. Its questions come to the owner: lead
 * never reads words from outside. While the channel has no repo to
 * start from, the composer instead, with the text locked as a Task and held as outside text, for the owner to pick one.
 */
export function runHere(text: string, channel: string, defaults: WorkSettings): { sheet: WorkCard } | { compose: string; body: string } {
  const { repo, base, hosts, budget, timeout, worker } = defaults
  if (!repo?.startsWith('/')) return { compose: `/task ${text}`, body: text }
  return { sheet: { channel, repo, base, access: 'sandboxed', hosts, budget, timeout, questions: 'owner', outside: true, tasks: [{ text, worker, check: null }] } }
}
