/**
 * The values the site is drawn with. They are muster's (its inspector's and its docs site's, from
 * muster's `src/inspect/tokens.ts`), copied here because the package doesn't export them: parade's docs
 * look the same as muster's. `app/global.css` only uses the names.
 */

/** The colours, by what each is for. The site is dark only. */
export const DARK = {
  /** The page. */
  bg: '#000000',
  /** What a thing says: text, a selected tab. */
  fg: '#ededed',
  /** What supports or places it: a hint, a count. */
  dim: '#8a8a8a',
  /** Hairlines between regions and around code. */
  line: '#2a2a2a',
  /** Somewhere to type: inputs and selects. */
  panel: '#0a0a0a',
  /** A row pointed at, or the one that is open. */
  hover: '#151515',
  thumb: '#2a2a2a',
  'thumb-hover': '#3a3a3a',
  /** Keyboard focus. */
  ring: '#8a8a8a',
} as const

/** Corners and motion. */
export const SHAPE = {
  'radius-sm': '3px',
  radius: '4px',
  'ease-out': 'cubic-bezier(0.23, 1, 0.32, 1)',
  /** A colour change, a press. */
  'duration-fast': '120ms',
  /** Something that enters. */
  duration: '180ms',
} as const

/** The tokens as CSS custom properties, `--<prefix><name>: <value>;`, for a `:root` rule. */
export const declarations = (tokens: Record<string, string>, prefix = '') =>
  Object.entries(tokens)
    .map(([name, value]) => `--${prefix}${name}: ${value};`)
    .join(' ')

/**
 * The tokens as `--parade-<name>`. The root layout puts this rule in the page's head; `app/global.css`
 * only uses the names, so a value is written in one place.
 */
export const TOKENS_CSS = `:root, .dark { ${declarations({ ...DARK, ...SHAPE }, 'parade-')} }`
