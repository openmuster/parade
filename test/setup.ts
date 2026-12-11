// Runs before every test file (vitest.config.ts `setupFiles`). Points parade's state, muster's config and the default
// board at a temporary folder of this file's own, so a test that forgets to pass an env never reads or writes the
// owner's real state, clones or agents' folders (~/scratch/parade) or board (~/.muster). A test that sets its own (vi.stubEnv, or an env
// it passes) overrides this; one that deletes the variable afterwards gets this file's back before its next test.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeEach } from 'vitest'

const root = mkdtempSync(join(tmpdir(), 'parade-test-'))
for (const dir of ['state', 'muster-config', 'board', 'worktrees', 'work']) mkdirSync(join(root, dir))
const isolated: Record<string, string> = { PARADE_STATE: join(root, 'state'), MUSTER_CONFIG: join(root, 'muster-config'), MUSTER_DIR: join(root, 'board'), PARADE_WORKTREES: join(root, 'worktrees'), PARADE_WORK: join(root, 'work') }
Object.assign(process.env, isolated)
// A mu outside the folders a worker may write, as Start asks (lib/start-refusals.ts), for tests that start work through
// the API: CI installs none globally. It runs this checkout's own muster.
const bin = join(root, 'bin')
mkdirSync(bin)
const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '@openmuster', 'muster', 'dist', 'cli.js')
writeFileSync(join(bin, 'mu'), `#!/bin/sh\nexec '${process.execPath}' '${cli}' "$@"\n`, { mode: 0o755 })
process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`
for (const name of ['MUSTER_BOARD', 'MUSTER_URL', 'MUSTER_TOKEN', 'MUSTER_PROFILE', 'PARADE_KEY', 'PARADE_KEY_LOCAL']) delete process.env[name]

beforeEach(() => {
  for (const [name, value] of Object.entries(isolated)) process.env[name] ??= value
})

afterAll(() => rmSync(root, { recursive: true, force: true }))
