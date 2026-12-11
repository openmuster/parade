// What the page may show of words it didn't write (a worker's last line, a check's output): secret-shaped strings
// become [REDACTED] (spec section 11). Meant for display only: it is a net for the shapes that leak most, not a
// guarantee, so nothing that holds a secret is sent to the page on purpose. Prose and commit SHAs pass unchanged.

const R = '[REDACTED]'

/** Whole tokens, by their makers' prefixes. Each `g`, used only with replace(), never with test(). */
const TOKENS: RegExp[] = [
  // A PEM block, to its END line, or to the end of the text when it was cut short.
  /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bghp_[A-Za-z0-9]{16,}/g,
  /\bxox[bp]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  // muster's: `mu1.<claims>.<signature>`, base64url.
  /\bmu1\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g,
]

/** `NAME=value` where the name ends in KEY, TOKEN, SECRET or PASSWORD: the value goes, quoted or not; the name stays. */
const ASSIGNMENT = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD))(\s*=\s*)("[^"\n]*"?|'[^'\n]*'?|[^\s"']+)/gi

export function redact(text: string): string {
  let out = text
  for (const shape of TOKENS) out = out.replace(shape, R)
  // A value already redacted stays as it is, so redact() of its own output changes nothing.
  return out.replace(ASSIGNMENT, (whole, name: string, equals: string, value: string) => (value === R ? whole : `${name}${equals}${R}`))
}
