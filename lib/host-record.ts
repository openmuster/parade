// The running host's record, `PARADE_STATE/host.json`: written by lib/engine.ts while the host runs approved work,
// read by `pnpm job start` (which host runs work, on which board) and by lib/guard.ts (whether the page must ask for
// the key on this machine). Kept apart from lib/engine.ts so the page reads it without loading the engine.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from './activity.ts'

type Env = Record<string, string | undefined>

/** Where a host that runs approved work says so: its pid, its serve's URL, and its board as jobs name it (boardOf). */
export const hostRecord = (env?: Env): string => join(stateDir(env), 'host.json')

/** Whether this state folder's host record exists and names a live pid: approved work can run now. */
export function hostRunsWork(env?: Env): boolean {
  let pid: unknown
  try {
    pid = (JSON.parse(readFileSync(hostRecord(env), 'utf8')) as { pid?: unknown }).pid
  } catch {
    return false
  }
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // Alive, and not ours to signal.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The address of the host's serve, as its record names it: what a task's branch is named by. Null without a record. */
export function hostUrl(env?: Env): string | null {
  try {
    const url = (JSON.parse(readFileSync(hostRecord(env), 'utf8')) as { url?: unknown }).url
    return typeof url === 'string' && url !== '' ? url : null
  } catch {
    return null
  }
}
