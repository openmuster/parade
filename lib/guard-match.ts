// Which paths the guard protects, and git as the guard runs it, in one module with no side effects, so the guard
// program (check-guard.ts, which looks as soon as it is loaded) and the supervisor, which flags a completed task's
// branch before the owner merges it, match names the same way. Nothing here touches the disk.
import { GUARDED } from './run-args.ts'

/** Tooling files steer which node and pnpm run. Additive to GUARDED, which stays the constraints list verbatim. */
export const TOOLING: readonly string[] = ['.tool-versions', '.node-version', '.nvmrc', 'mise.toml', '.mise.toml', '.mise/']

export const GIT = '/usr/bin/git'
/** Nothing is inherited, so no GIT_DIR, config or replace ref of the agent's reaches git. */
export const GIT_ENV: Record<string, string> = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_NO_REPLACE_OBJECTS: '1' }

const ENTRIES = [...GUARDED, ...TOOLING].map((e) => ({ folder: e.endsWith('/'), parts: e.replace(/\/$/, '').toLowerCase().split('/') }))

/**
 * Whether a path is guarded, folded to lower case because the host's disk may not tell `.Claude` from `.claude`.
 * A file entry matches a name at any depth; a folder entry matches its segments anywhere in the path.
 */
export function isGuarded(path: string): boolean {
  const segs = path.toLowerCase().split('/')
  return ENTRIES.some(({ folder, parts }) => {
    if (!folder) return segs[segs.length - 1] === parts[0]
    for (let i = 0; i + parts.length <= segs.length; i++) if (parts.every((p, j) => segs[i + j] === p)) return true
    return false
  })
}

/** What a disk that folds case and compatibility forms (APFS folds the long s) would call the same name. */
export const fold = (name: string): string => name.normalize('NFKC').toUpperCase().toLowerCase()

/**
 * Whether a path names a guarded file by its name alone, with no disk to ask: as written, or with each segment
 * folded as a disk would fold it, so `pnpm-workſpace.yaml` or a fullwidth `ＣＬＡＵＤＥ.md` is one too.
 */
export const isGuardedName = (path: string): boolean => isGuarded(path) || isGuarded(path.split('/').map(fold).join('/'))
