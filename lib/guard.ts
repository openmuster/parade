import {mobileHost,session} from './mobile.ts'
import { timingSafeEqual } from 'node:crypto'
import { answersFor, fromThisPage, hostNames, isLocal } from './host.ts'
import { hostRunsWork } from './host-record.ts'

export const KEY_COOKIE = 'parade_key'

const same = (a: string, b: string): boolean => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Whether a key is the one this parade was started with. With no PARADE_KEY set, no key is right. */
export const rightKey = (key: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean => !!env.PARADE_KEY && !!key && same(key, env.PARADE_KEY)

const cookie = (request: Request, name: string): string | null => {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at !== -1 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim())
  }
  return null
}

/** Whether a request carries this parade's key in its cookie: what Start asks for, on this machine too. */
export const carriesKey = (request: Request, env: Record<string, string | undefined> = process.env): boolean => rightKey(cookie(request, KEY_COOKIE), env) || session(request.headers.get('host'),cookie(request,KEY_COOKIE),env)

const no = (status: number, reason: string, message: string): Response => Response.json({ error: { reason, message } }, { status, headers: { 'cache-control': 'no-store' } })

/**
 * Why a request is refused, or null when it may go on. Three rules, in order:
 * - its Host is this machine or a name in ALLOW_HOSTS (a name of someone else's pointed here is refused);
 * - it carries the key, unless parade listens on this machine only. A Host header is the sender's word:
 *   once parade listens on the network (PARADE_OPEN, set by scripts/dev.ts), anyone there can send
 *   `Host: 127.0.0.1`, so every request needs the key then, this machine's own included. The same goes
 *   for any name in ALLOW_HOSTS: something that answers under that name and hands requests on to parade
 *   (a TLS passthrough on a tailnet) connects to 127.0.0.1 itself, and whoever reaches it can send that Host
 *   too. A posted message can start an agent with a shell, so nobody on the network reads or writes
 *   without it. Nor on this machine once the host runs approved work (PARADE_KEY_LOCAL, set by scripts/dev.ts,
 *   lib/key.ts): a sandboxed worker reaches 127.0.0.1 and can send any Host and Origin it likes. And, failing
 *   closed, never while this state folder's host record names a live pid (lib/host-record.ts), however the page
 *   was started (`pnpm dev:web`, on any port): a page with no key then refuses everything until restarted with it;
 * - a write comes from this page: its Origin is the address it was sent to.
 * `keyAlways`: the key is asked for on this machine too, whatever the rest says, and with no PARADE_KEY set nothing
 * is taken. Starting approved work asks for it (spec section 12.5).
 */
export function refused(request: Request, options: { write?: boolean; keyAlways?: boolean } = {}, env: Record<string, string | undefined> = process.env): Response | null {
  const host = request.headers.get('host')
  if (!answersFor(host, env.ALLOW_HOSTS) && !mobileHost(host,env)) return no(403, 'host', 'parade answers only for this machine, and the names in ALLOW_HOSTS.')
  // Read last, and only when all else says keyless: a live host's record in this state folder means work can run.
  const keyless = !options.keyAlways && isLocal(host) && env.PARADE_OPEN !== '1' && env.PARADE_KEY_LOCAL !== '1' && hostNames(env.ALLOW_HOSTS).length === 0 && !hostRunsWork(env)
  if (!keyless && !carriesKey(request, env)) {
    if (!env.PARADE_KEY) return no(401, 'key', "Approved work runs on this machine, so parade asks for its key, and this page was started without one. Start parade with `pnpm dev`, or start the page with the host's PARADE_KEY and PARADE_KEY_LOCAL=1.")
    if (env.PARADE_SERVICE === 'login') return no(401, 'key', 'This browser needs to sign in. In Finder, press ⇧⌘G and open ~/Library/Application Support/Parade/ then double-click Open Parade.webloc. Use the browser it opens. Keep the shortcut private.')
    return no(401, 'key', 'Open the link parade printed when it started: it carries the key.')
  }
  if (options.write && !fromThisPage(request)) return no(403, 'origin', 'A write is taken only from this page.')
  return null
}
