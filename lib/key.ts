// parade's key, kept so the page asks for it on this machine too once the host runs approved work (spec section 12.5).
// A sandboxed worker can reach every port on 127.0.0.1, parade's page among them, and anything but a browser can send
// whatever Host and Origin it likes: on loopback, only the key tells the owner's browser from a worker. The key lives
// in the state folder, private to the owner, so it is the same from one start to the next and the cookie the `#k=`
// link set keeps working. Out of scope, as the spec says: a process of the owner's outside the sandbox, which can read
// the file anyway.
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from './activity.ts'

type Env = Record<string, string | undefined>

const KEY = /^[A-Za-z0-9_-]{24,}$/

/** The owner's key, from `PARADE_STATE/key`, made there at mode 0600 the first time. A file that holds anything else is replaced. */
export function ownerKey(env: Env = process.env): string {
  const dir = stateDir(env)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'key')
  try {
    const kept = readFileSync(file, 'utf8').trim()
    if (KEY.test(kept)) {
      // A key others can read is no key: it is made private again before it is used.
      if ((statSync(file).mode & 0o077) !== 0) chmodSync(file, 0o600)
      return kept
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const made = randomBytes(18).toString('base64url')
  writeFileSync(file, `${made}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
  return made
}

/**
 * Whether `pnpm dev`'s host runs approved work: it starts the host only when agents are woken, and a host on a board
 * at a URL runs no work (host.ts). Any board at a folder runs it, whatever MUSTER_BOARD names (lib/engine.ts).
 */
export function engineRuns(env: Env): boolean {
  return env.PARADE_WAKE !== '0' && !env.MUSTER_URL
}

/**
 * What `pnpm dev` gives the page and the host when the host will run approved work: the key, and PARADE_KEY_LOCAL,
 * which has lib/guard.ts ask for it on this machine too. A key set already (PARADE_LAN, ALLOW_HOSTS) is kept.
 */
export function pageEnv(env: Env): Env {
  return { ...env, PARADE_KEY: env.PARADE_KEY ?? ownerKey(env), PARADE_KEY_LOCAL: '1' }
}
