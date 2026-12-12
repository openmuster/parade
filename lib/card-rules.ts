// The field rules a card is checked by, with nothing of the server in them: lib/job-start.ts checks a card the owner
// approves by them, and lib/proposal.ts checks lead's proposal by them, in the page as on the server.

/**
 * Control and format characters (Unicode Cc and Cf: C0, DEL, C1, the bidi embeddings, overrides and isolates,
 * zero-width characters, the BOM) and the line and paragraph separators: what a terminal acts on, or reorders, rather
 * than prints as it is. The Start sheet is what the owner approves, so a card's text may not move the cursor, clear a line or start
 * a new one to hide the sheet's lines or fake them. Only a task's text may have lines (`\n`), printed indented.
 */
export const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u
export const CONTROL_BUT_NEWLINE = /(?!\n)[\p{Cc}\p{Cf}\u2028\u2029]/u

/** A host name a sandboxed run may reach: no scheme, no port, no path. */
export const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i

/** A mu duration: a number and s, m, h or d. */
export const DURATION = /^\d+[smhd]$/

/** A muster profile's shape: lowercase, no spaces. Which profiles may work is the server's to say (lib/trust.ts validWorker). */
export const PROFILE = /^[a-z0-9][a-z0-9_-]{0,63}$/

export const withBrief = (text: string, brief?: string) =>
  brief ? `${text}\n\nShared brief\n${brief}` : text
/** Optional Claude model ID in workspace settings. */
export const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/

/** Maximum automatic worker launches per mixed task, including the first. */
export const CODEX_LAUNCHES = 3
