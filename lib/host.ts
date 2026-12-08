const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]'])

/**
 * Whether a request's Host is one this page answers for: this machine, or a name listed in ALLOW_HOSTS.
 * The page acts as whoever started it, so listening on 127.0.0.1 isn't enough: a page on another site can
 * point a name of its own at 127.0.0.1 and have a browser send requests here under it. (From muster's
 * swarm template.)
 */
export function answersFor(host: string | null | undefined, allowed: string = ''): boolean {
  if (!host) return false
  const name = host.toLowerCase().replace(/:\d+$/, '')
  if (LOCAL.has(name)) return true
  return hostNames(allowed).includes(name)
}

/** The names in ALLOW_HOSTS, as a Host is compared with them. */
export const hostNames = (allowed: string | undefined): string[] => (allowed ?? '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean)

/** Whether a Host is this machine by its own name, where no key is asked for. */
export const isLocal = (host: string | null | undefined): boolean => !!host && LOCAL.has(host.toLowerCase().replace(/:\d+$/, ''))

/**
 * Whether a write came from this page: its Origin is the address the request was sent to. A page on another
 * site can send a form to 127.0.0.1, and here a posted message can start an agent with a shell, so a write
 * with another Origin, or none, is refused. (As muster's inspector does.)
 */
export function fromThisPage(request: Request): boolean {
  const origin = request.headers.get('origin')
  const host = request.headers.get('host')
  if (!origin || !host) return false
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

/**
 * The link to open parade by each of those names over HTTPS, with the key after `#`: through a TLS
 * passthrough that takes port 443 under the name and hands the bytes on to parade, such as
 * `tailscale serve --tls-terminated-tcp`. The browser speaks TLS to the name; parade sees what it sent.
 */
export const namedLinks = (names: string[], key: string): string[] => names.map((name) => `https://${name}/#k=${key}`)
