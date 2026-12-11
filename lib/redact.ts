// What the page may show of words it didn't write (a worker's last line, a check's output, an escalated question):
// secret-shaped strings become [REDACTED] (spec section 11). Meant for display only: it is a net for the shapes that
// leak most, not a guarantee, so nothing that holds a secret is sent to the page on purpose. Prose and commit SHAs
// pass unchanged.

const R = '[REDACTED]'

/** Whole tokens, by their makers' prefixes. Each `g`, used only with replace(), never with test(). */
const TOKENS: RegExp[] = [
  // A PEM block, to its END line, or to the end of the text when it was cut short.
  /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bxox[bp]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  // muster's: `mu1.<claims>.<signature>`, base64url.
  /\bmu1\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g,
]

/** What follows a name: a quoted value (escaped quotes and all, or cut short), else a run of anything but space and quotes. */
const VALUE = String.raw`("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|[^\s"',}]+)`

/**
 * `NAME=value` or `NAME: value`, the name maybe quoted (JSON). A name is one of key, token, secret, password, passwd or
 * apikey, in any case, alone or as the last part of an identifier after `_` or `-` (`api_key`, `GITHUB_TOKEN`,
 * `client-secret`), or after a camelCase step (`apiKey`, `githubApiToken`). The value goes, the name stays. A word
 * that only ends in one (`monkey`, `keyboard`) is left alone. Never across a line.
 */
const NAMED = String.raw`(?<![A-Za-z0-9_-])(["']?)(-{0,2}(?:[A-Za-z0-9]+[_-])*(?:key|token|secret|password|passwd|apikey))\1([ \t]*[=:][ \t]*)`
const ASSIGNMENT = new RegExp(NAMED + VALUE, 'gi')
/** All-caps names, compounds included (`PGPASSWORD`, `AWSSECRETKEY`). `MONKEY` goes too: fail closed. */
const CAPS = new RegExp(String.raw`(["']?)\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD))\b\1([ \t]*[=:][ \t]*)` + VALUE, 'g')
const CAMEL = new RegExp(String.raw`(?<![A-Za-z0-9_-])(["']?)([a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)*(?:Key|Token|Secret|Password))\1([ \t]*[=:][ \t]*)` + VALUE, 'g')

/** A header's credentials: `Authorization: Bearer <value>` keeps the scheme. */
const AUTHORIZATION = /\b(Authorization:[ \t]*(?:Bearer|Basic|Token)[ \t]+)[^\s"']+/gi

/** A password in an address: `scheme://user:password@host` keeps the user. */
const USERINFO = /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@/]+:)[^\s@/]+@/gi

export function redact(text: string): string {
  let out = text
  for (const shape of TOKENS) out = out.replace(shape, R)
  out = out.replace(AUTHORIZATION, (whole, head: string) => (whole.slice(head.length) === R ? whole : `${head}${R}`))
  out = out.replace(USERINFO, `$1${R}@`)
  // A value already redacted stays as it is, so redact() of its own output changes nothing.
  const hide = (whole: string, quote: string, name: string, equals: string, value: string) => (value === R ? whole : `${quote}${name}${quote}${equals}${R}`)
  return out.replace(ASSIGNMENT, hide).replace(CAMEL, hide).replace(CAPS, hide)
}
