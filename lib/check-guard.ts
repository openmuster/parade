// Run by the host's check before anything installs, in the task's clone: node check-guard.ts <owner repo> <base sha>.
// What it does: stops a worker from changing files that persist after merge and steer later agents or the
// install (instruction files, CI, hooks, registry and tooling config). It compares the clone's working tree,
// which is what install and the check read, with the base commit as stored in the owner's repository.
// What it does not do: stop code running on the host. The approved check runs tests the agent wrote, which
// spec section 12.2 accepts. Nor does it look at commits: the supervisor diffs a completed task's branch in the
// owner's repository with the same matcher (guard-match.ts), and flags guarded files there before the owner merges.
// It never runs git against the clone's .git, since the agent controls that folder. Exit 0 clean, 3 guarded
// files changed (listed), 1 any error, so a failure to look is never a pass.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { GUARDED } from './run-args.ts'
import { fold, GIT, GIT_ENV, isGuarded, TOOLING } from './guard-match.ts'

/** Derived content the agent could have poisoned and the host's install recreates: removed, never scanned. */
const DERIVED = ['node_modules', '.pnpm-store']

/** The names the guard knows, as written, for asking the disk what each one resolves to. */
const CANONICAL = [...new Set([...GUARDED, ...TOOLING, ...DERIVED.map((d) => `${d}/`)].flatMap((e) => e.replace(/\/$/, '').split('/')))]

type Entry = { path: string; link: boolean; file: boolean; dir: boolean; renamed: boolean }

/**
 * Every entry under root, with an explicit stack so a huge tree cannot overflow the call stack. Links are not
 * followed. The clone's own .git is skipped, and derived folders are removed (a link is unlinked, not followed).
 * `renamed` is set when the entry is a guarded or derived name in some other spelling that the disk treats as
 * the canonical one: asking the disk, not our own folding, is what catches a form we did not think of.
 */
function scan(root: string): Entry[] {
  const out: Entry[] = []
  const stack = ['']
  while (stack.length > 0) {
    const dir = stack.pop()!
    const names = readdirSync(join(root, dir))
    const resolves = new Map<string, string[]>()
    for (const c of CANONICAL) {
      try {
        const st = lstatSync(join(root, dir, c))
        const key = `${st.dev}:${st.ino}`
        resolves.set(key, [...(resolves.get(key) ?? []), c])
      } catch { /* not there */ }
    }
    for (const name of names) {
      if (!dir && name === '.git') continue
      const path = dir ? `${dir}/${name}` : name
      const st = lstatSync(join(root, path))
      // A regular file is never derived content, whatever it is called or linked to: removing it could delete a tracked file.
      const mayBeDerived = st.isDirectory() || st.isSymbolicLink()
      const ascii = /^[\x00-\x7f]*$/.test(name)
      const aliases = (resolves.get(`${st.dev}:${st.ino}`) ?? []).filter((c) => mayBeDerived || !DERIVED.includes(c))
      if (!ascii) aliases.push(...CANONICAL.filter((c) => c.toLowerCase() === fold(name)))
      if (mayBeDerived && (DERIVED.includes(name.toLowerCase()) || aliases.some((c) => DERIVED.includes(c)))) {
        rmSync(join(root, path), { recursive: true, force: true })
        continue
      }
      // Renamed only when the canonical spelling in this place would be a guarded path and the spelling as stored
      // is not one the case-folded check already catches. Anything else (src/Hooks, docs/Workflows, claude.md) is
      // an ordinary name, or is left to the exact comparison against the base.
      const renamed = !isGuarded(path) && aliases.some((c) => c !== name && isGuarded(dir ? `${dir}/${c}` : c))
      out.push({ path, link: st.isSymbolicLink(), file: st.isFile(), dir: st.isDirectory(), renamed })
      if (st.isDirectory()) stack.push(path)
    }
  }
  return out
}

/** Guarded regular files at the base, path to blob id, read from the owner's repository. */
function baseBlobs(owner: string, base: string): Map<string, string> {
  const r = spawnSync(GIT, ['-C', owner, 'ls-tree', '-r', '-z', base], { encoding: 'utf8', env: GIT_ENV as NodeJS.ProcessEnv, maxBuffer: 1 << 28 })
  if (r.error || r.status !== 0) throw new Error(`git ls-tree failed: ${r.error?.message ?? r.stderr.trim()}`)
  const blobs = new Map<string, string>()
  for (const rec of r.stdout.split('\0')) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec)
    // A link or submodule at base is recorded as no blob, so nothing in the tree can equal it.
    if (m && isGuarded(m[4]!) && m[1]!.startsWith('100') && m[2] === 'blob') blobs.set(m[4]!, m[3]!)
    else if (m && isGuarded(m[4]!)) blobs.set(m[4]!, '')
  }
  return blobs
}

const blobId = (data: Buffer): string => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')

function main(owner: string | undefined, base: string | undefined): number {
  if (!owner || !base || !/^[0-9a-f]{40}$/.test(base)) {
    console.error('usage: check-guard.ts <owner repo> <40-hex base commit>')
    return 1
  }
  const root = realpathSync(process.cwd())
  const blobs = baseBlobs(owner, base)
  const bad = new Set<string>()
  const seen = new Set<string>()
  for (const e of scan(root)) {
    const full = join(root, e.path)
    if (e.renamed) bad.add(e.path)
    if (e.link) {
      // A link to a directory or out of the clone lets one path be read as another, so no link is allowed to
      // do either; a link that resolves to a guarded path is refused as well.
      let target: string
      try { target = realpathSync(full) } catch { target = resolve(dirname(full), readlinkSync(full)) }
      const rel = relative(root, target)
      const outside = rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)
      const isDir = (() => { try { return statSync(full).isDirectory() } catch { return false } })()
      if (outside || isDir || isGuarded(e.path) || (rel !== '' && isGuarded(rel.split(sep).join('/')))) bad.add(e.path)
    } else if (e.file && isGuarded(e.path)) {
      seen.add(e.path)
      if (blobs.get(e.path) !== blobId(readFileSync(full))) bad.add(e.path)
    } else if (!e.dir && isGuarded(e.path)) {
      bad.add(e.path) // a FIFO, socket or device with a guarded name is not a regular file
    }
  }
  for (const p of blobs.keys()) if (!seen.has(p)) bad.add(p)
  if (bad.size === 0) return 0
  console.log(`guarded files changed: ${[...bad].sort().join(', ')}`)
  return 3
}

// It looks as soon as it is loaded, so nothing imports it: its matcher is guard-match.ts's.
try {
  process.exitCode = main(process.argv[2], process.argv[3])
} catch (e) {
  console.error(`check-guard failed: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
}
