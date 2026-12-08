// A json-render spec in a message, as parade draws it: a fixed catalogue of parade's own pieces, each with
// only the fields it needs, all of them text. Nothing in a spec is ever markup, a style, a script or a
// picture from elsewhere; anything this file doesn't know draws nothing.

/** A spec as an agent writes it: elements by key, and the key of the one to start from. */
export type Spec = { root: string; elements: Record<string, unknown> }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a value is a spec: a string `root` that names one of its own `elements`, which has a type. */
export function isSpec(value: unknown): value is Spec {
  if (!isRecord(value) || typeof value.root !== 'string' || !isRecord(value.elements)) return false
  // Its own key only: `constructor` or `toString` must not name something every object has.
  if (!Object.hasOwn(value.elements, value.root)) return false
  const root = value.elements[value.root]
  return isRecord(root) && typeof root.type === 'string'
}

/** The spec a fence holds: the JSON itself, or a value whose `spec` is one. Anything else is null, and stays code. */
export function specOf(text: string): Spec | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (isSpec(value)) return value
  if (isRecord(value) && isSpec(value.spec)) return value.spec
  return null
}

/** The languages a fence names a card by. */
export const isCardLang = (lang: string): boolean => ['json-render', 'jsonrender'].includes(lang.toLowerCase())

/** An address a card may link to: http or https, as the browser reads it. Anything else is null. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** A piece of a card's text: words, a little emphasis, code, or an http(s) link. Drawn as text. */
export type Rich = { kind: 'text' | 'bold' | 'italic' | 'code'; text: string } | { kind: 'link'; text: string; url: string }

// **bold**, *italic* or _italic_ (not inside a word, so snake_case stays), `code`, [words](address), and a bare address.
const RICH = /\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<!\w)_([^_\n]+)_(?!\w)|`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>"'`]+)/g

/** A card's text as pieces: the subset above and nothing else. A link to anything but http(s) is its words alone. */
export function rich(text: string): Rich[] {
  const out: Rich[] = []
  let at = 0
  for (const match of text.matchAll(RICH)) {
    let whole = match[0]
    if (match[7]) whole = whole.replace(/[.,;:!?)\]]+$/, '')
    if (match.index > at) out.push({ kind: 'text', text: text.slice(at, match.index) })
    if (match[1] !== undefined) out.push({ kind: 'bold', text: match[1] })
    else if (match[2] !== undefined || match[3] !== undefined) out.push({ kind: 'italic', text: (match[2] ?? match[3])! })
    else if (match[4] !== undefined) out.push({ kind: 'code', text: match[4] })
    else if (match[5] !== undefined) {
      const url = safeUrl(match[6])
      out.push(url ? { kind: 'link', text: match[5], url } : { kind: 'text', text: match[5] })
    } else {
      const url = safeUrl(whole)
      out.push(url ? { kind: 'link', text: whole, url } : { kind: 'text', text: whole })
    }
    at = match.index + whole.length
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) })
  return out
}

export type Chart =
  | { kind: 'bar' | 'line'; title: string; categories: string[]; series: { name: string; values: number[] }[] }
  | { kind: 'pie'; title: string; segments: { label: string; value: number }[] }

export type Align = 'left' | 'center' | 'right'

/** A card as parade draws it. Every field is what its piece needs, already checked. */
export type Node =
  | { type: 'Card'; title: string; subtitle: string; children: Node[] }
  | { type: 'Section' | 'Fields' | 'Actions'; children: Node[] }
  | { type: 'Text'; text: Rich[]; style: 'plain' | 'bold' | 'muted' }
  | { type: 'Field'; label: string; value: string }
  | { type: 'Table'; caption: string; headers: string[]; align: Align[]; rows: string[][] }
  | { type: 'Divider' }
  | { type: 'Chart'; chart: Chart }
  | { type: 'LinkButton'; label: string; url: string }
  | { type: 'Image'; alt: string }

/** How much of a spec is drawn: deep enough for any card, never enough to stall the thread. */
const DEPTH = 12
const ELEMENTS = 200
const ROWS = 100
const COLUMNS = 12
const POINTS = 50
const SERIES = 6
const SEGMENTS = 12

/** A value as words: a string, number or boolean. Anything else is no words. */
const words = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '')
const number = (value: unknown): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? n : 0
}
const list = (value: unknown, most: number): unknown[] => (Array.isArray(value) ? value.slice(0, most) : [])
const ALIGN = new Set<Align>(['left', 'center', 'right'])

function chartOf(props: Record<string, unknown>): Chart | null {
  // json-render's chat catalogue keeps the chart in `chart`; a flat one is taken too.
  const chart = isRecord(props.chart) ? props.chart : props
  const title = words(props.title) || words(chart.title)
  const kind = chart.type === 'area' ? 'line' : chart.type
  if (kind === 'pie') {
    const segments = list(chart.segments, SEGMENTS).filter(isRecord).map((segment) => ({ label: words(segment.label), value: Math.max(0, number(segment.value)) }))
    return segments.length ? { kind, title, segments } : null
  }
  if (kind !== 'bar' && kind !== 'line') return null
  const categories = list(chart.categories, POINTS).map(words)
  const series = list(chart.series, SERIES).filter(isRecord).map((one) => ({ name: words(one.name), values: list(one.values, POINTS).map(number) }))
  return series.length ? { kind, title, categories, series } : null
}

function tableOf(props: Record<string, unknown>): Node {
  const headers = list(props.headers, COLUMNS).map(words)
  const rows = list(props.rows, ROWS).map((row) => (Array.isArray(row) ? row : isRecord(row) ? Object.values(row) : [row]).slice(0, COLUMNS).map(words))
  const width = headers.length || Math.max(0, ...rows.map((row) => row.length))
  const align = Array.from({ length: width }, (_, index) => {
    const asked = list(props.align, COLUMNS)[index]
    return ALIGN.has(asked as Align) ? (asked as Align) : 'left'
  })
  return { type: 'Table', caption: words(props.caption), headers, align, rows: rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? '')) }
}

/**
 * A spec as the pieces parade draws, from its root. An element of a type not in the catalogue draws
 * nothing, and neither does what is under it. Each element is drawn once at most, so a spec that loops
 * ends; and only so deep and so many.
 */
export function cardOf(spec: Spec): Node | null {
  const seen = new Set<string>()
  const draw = (key: unknown, depth: number): Node | null => {
    if (typeof key !== 'string' || depth > DEPTH || seen.size >= ELEMENTS || seen.has(key) || !Object.hasOwn(spec.elements, key)) return null
    seen.add(key)
    const element = spec.elements[key]
    if (!isRecord(element)) return null
    const props = isRecord(element.props) ? element.props : {}
    const children = () => list(element.children, ELEMENTS).map((child) => draw(child, depth + 1)).filter((node): node is Node => node !== null)
    switch (element.type) {
      case 'Card':
        return { type: 'Card', title: words(props.title), subtitle: words(props.subtitle), children: children() }
      case 'Section':
      case 'Fields':
      case 'Actions':
        return { type: element.type, children: children() }
      case 'Text':
        return { type: 'Text', text: rich(words(props.content) || words(props.text)), style: props.style === 'bold' || props.style === 'muted' ? props.style : 'plain' }
      case 'Field':
        return { type: 'Field', label: words(props.label), value: words(props.value) }
      case 'Table':
        return tableOf(props)
      case 'Divider':
        return { type: 'Divider' }
      case 'Chart': {
        const chart = chartOf(props)
        return chart && { type: 'Chart', chart }
      }
      case 'LinkButton': {
        const url = safeUrl(props.url ?? props.href)
        const label = words(props.label) || words(props.text)
        return url && label ? { type: 'LinkButton', label, url } : null
      }
      // A picture from elsewhere would load as the card is drawn, and tell its server who read the thread.
      // Its words are kept, and nothing is fetched.
      case 'Image': {
        const alt = words(props.alt)
        return alt ? { type: 'Image', alt } : null
      }
      default:
        return null
    }
  }
  return draw(spec.root, 0)
}

/** A typed block as a compact card: its schema's name, and each field as a row of words. */
export type BlockCard = { schema: string; rows: [string, string][] }

/** The most of one field's value a row shows. */
const VALUE = 200

/**
 * The card muster's typed block makes: a block whose data is an object, its fields in their order, each
 * value as text (a list or an object as its JSON, cut short). Any other shape is null, and draws nothing.
 */
export function blockCard(block: { schema: string; data: unknown }): BlockCard | null {
  if (typeof block.schema !== 'string' || !isRecord(block.data)) return null
  const rows = Object.entries(block.data).map(([key, value]): [string, string] => {
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
    return [key, text.length > VALUE ? `${text.slice(0, VALUE - 1)}…` : text]
  })
  return { schema: block.schema, rows }
}

/**
 * The typed block a fence is, if muster read it as one: a fence of `json#<schema>`, whose JSON is the
 * data of one of the message's blocks of that schema. muster keeps only blocks that follow a registered
 * schema, so a fence it didn't keep stays code.
 */
export function blockOf(lang: string, text: string, blocks: readonly { schema: string; data: unknown }[]): { schema: string; data: unknown } | null {
  if (!lang.startsWith('json#')) return null
  const schema = lang.slice('json#'.length)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  const same = JSON.stringify(data)
  return blocks.find((block) => block.schema === schema && JSON.stringify(block.data) === same) ?? null
}
