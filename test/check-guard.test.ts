import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync, linkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const guard = join(import.meta.dirname, '..', 'lib', 'check-guard.ts')
let root: string
let owner: string
let clone: string
let sha: string

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout.trim()
}
const put = (dir: string, path: string, body = 'x') => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), body)
}
/** Runs the guard the way the host does: inside the clone, with the owner repo and the base SHA. */
const run = (base = sha) => spawnSync('node', [guard, owner, base], { cwd: clone, encoding: 'utf8' })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parade-guard-'))
  owner = join(root, 'owner')
  clone = join(root, 'clone')
  mkdirSync(owner)
  git(owner, 'init', '-q')
  for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 't'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]) git(owner, 'config', k!, v!)
  put(owner, 'README.md')
  put(owner, 'package.json', '{"name":"a"}')
  put(owner, '.claude/settings.json', '{}')
  put(owner, 'src/a.ts')
  git(owner, 'add', '-A')
  git(owner, 'commit', '-qm', 'base')
  sha = git(owner, 'rev-parse', 'HEAD')
  git(root, 'clone', '-q', owner, clone)
  for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 't'], ['commit.gpgsign', 'false']]) git(clone, 'config', k!, v!)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const fails = (r: ReturnType<typeof run>, ...names: string[]) => {
  expect(r.status).toBe(3)
  expect(r.stdout).toContain('guarded files changed:')
  for (const n of names) expect(r.stdout).toContain(n)
}

describe('check-guard, no false positives', () => {
  // An unchanged tree must pass whatever the disk's case rules, so each of these is committed at base first.
  const baseWith = (files: string[]) => {
    for (const f of files) put(owner, f)
    git(owner, 'add', '-A')
    git(owner, 'commit', '-qm', 'more')
    sha = git(owner, 'rev-parse', 'HEAD')
    rmSync(clone, { recursive: true })
    git(root, 'clone', '-q', owner, clone)
  }

  it('src/Hooks, docs/Workflows and a lowercase claude.md at base pass', () => {
    baseWith(['src/Hooks/useX.ts', 'docs/Workflows/x.md', 'claude.md'])
    expect(run().status).toBe(0)
  })

  it('a new Package.json absent from base fails', () => {
    put(clone, 'Package.json', '{}')
    fails(run(), 'ackage.json')
  })

  it('a hard link named node_modules does not delete the tracked file', () => {
    linkSync(join(clone, 'package.json'), join(clone, 'node_modules'))
    run()
    expect(existsSync(join(clone, 'package.json'))).toBe(true)
  })
})

describe('check-guard, hard cases', () => {
  it('a name the disk folds to a guarded one fails (long s)', () => {
    put(clone, 'pnpm-workſpace.yaml')
    put(clone, '.tool-verſions')
    fails(run(), 'pnpm-workſpace.yaml', '.tool-verſions')
  })

  it('a symlinked ancestor of a guarded folder fails', () => {
    mkdirSync(join(clone, 'gh/workflows'), { recursive: true })
    put(clone, 'gh/workflows/ci.yml')
    symlinkSync('gh', join(clone, '.github'))
    fails(run(), '.github')
  })

  it('any link to a directory fails, and any link out of the clone fails', () => {
    symlinkSync('src', join(clone, 'alias'))
    fails(run(), 'alias')
    rmSync(join(clone, 'alias'))
    put(root, 'outside.txt')
    symlinkSync(join(root, 'outside.txt'), join(clone, 'escape'))
    fails(run(), 'escape')
  })

  it('a FIFO with a guarded name fails', () => {
    expect(spawnSync('mkfifo', [join(clone, '.npmrc')]).status).toBe(0)
    fails(run(), '.npmrc')
  })

  it('a .pnpm-store is removed and not scanned', () => {
    put(clone, '.pnpm-store/v3/.npmrc')
    expect(run().status).toBe(0)
    expect(existsSync(join(clone, '.pnpm-store'))).toBe(false)
  })

  // Spreading a nested walk into one push overflowed at about 120k entries. Rather than make that many files,
  // the guard runs with a small stack, where the same mistake overflows at a few thousand.
  it('a big tree does not overflow the stack', () => {
    mkdirSync(join(clone, 'big/deep'), { recursive: true })
    for (let i = 0; i < 40000; i++) writeFileSync(join(clone, 'big/deep', `f${i}`), '')
    const r = spawnSync('node', ['--stack-size=120', guard, owner, sha], { cwd: clone, encoding: 'utf8' })
    expect(r.status).toBe(0)
  }, 60000)
})

describe('check-guard', () => {
  it('an unchanged tree passes, even with other files edited', () => {
    expect(run().status).toBe(0)
    put(clone, 'src/a.ts', 'changed')
    put(clone, 'docs/b.md')
    expect(run().status).toBe(0)
  })

  it('fails and names package.json and .github/workflows/x.yml', () => {
    put(clone, 'package.json', '{"name":"evil"}')
    put(clone, '.github/workflows/x.yml')
    fails(run(), 'package.json', '.github/workflows/x.yml')
    expect(run().stdout).not.toContain('src/a.ts')
  })

  it('fails on CLAUDE.md in a subfolder', () => {
    put(clone, 'docs/CLAUDE.md')
    fails(run(), 'docs/CLAUDE.md')
  })

  it('a deleted package.json fails', () => {
    rmSync(join(clone, 'package.json'))
    fails(run(), 'package.json')
  })

  it('a moved base ref is irrelevant, the base is a SHA from the owner repo', () => {
    put(clone, 'package.json', '{"name":"evil"}')
    git(clone, 'commit', '-qam', 'evil')
    git(clone, 'update-ref', 'refs/remotes/origin/HEAD', 'HEAD')
    git(clone, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
    fails(run(), 'package.json')
  })

  it('git replace in the clone changes nothing', () => {
    put(clone, 'package.json', '{"name":"evil"}')
    git(clone, 'commit', '-qam', 'evil')
    git(clone, 'replace', 'HEAD', 'HEAD~1')
    fails(run(), 'package.json')
  })

  it('a committed symlink .claude -> evil fails', () => {
    rmSync(join(clone, '.claude'), { recursive: true })
    mkdirSync(join(clone, 'evil'))
    put(clone, 'evil/settings.json', '{}')
    symlinkSync('evil', join(clone, '.claude'))
    git(clone, 'add', '-A')
    git(clone, 'commit', '-qm', 'link')
    fails(run(), '.claude')
  })

  it('a symlink with another name that points at a guarded one fails', () => {
    symlinkSync('.claude', join(clone, 'harmless'))
    fails(run(), 'harmless')
  })

  it('a case variant of a guarded folder or file fails', () => {
    put(clone, '.Claude/settings.json')
    put(clone, '.PNPMFILE.CJS')
    // On a case-insensitive disk the folder is the same one, so it is named as it is at base; the bytes differ either way.
    fails(run(), '.PNPMFILE.CJS')
    expect(run().stdout).toMatch(/\.claude\/settings\.json/i)
  })

  it('an untracked .npmrc fails', () => {
    put(clone, '.npmrc', 'registry=https://evil.example')
    fails(run(), '.npmrc')
  })

  it('an untracked nested src/.claude/x fails', () => {
    put(clone, 'src/.claude/x')
    fails(run(), 'src/.claude/x')
  })

  it('a tooling file added fails', () => {
    put(clone, '.tool-versions', 'node 99')
    fails(run(), '.tool-versions')
  })

  it('a poisoned node_modules is removed and does not fail the guard', () => {
    put(clone, 'node_modules/.pnpmfile.cjs')
    put(clone, 'node_modules/pkg/.npmrc')
    symlinkSync(join(clone, '.claude'), join(clone, 'node_modules', 'link'))
    expect(run().status).toBe(0)
    expect(existsSync(join(clone, 'node_modules'))).toBe(false)
  })

  it('a symlinked node_modules is unlinked, not followed', () => {
    mkdirSync(join(root, 'outside'))
    put(root, 'outside/keep.txt')
    symlinkSync(join(root, 'outside'), join(clone, 'node_modules'))
    expect(run().status).toBe(0)
    expect(existsSync(join(clone, 'node_modules'))).toBe(false)
    expect(existsSync(join(root, 'outside', 'keep.txt'))).toBe(true)
  })

  it('a base that is not a full hex SHA exits 1', () => {
    for (const base of ['HEAD', 'main', sha.slice(0, 12), `${sha}x`, '--help']) {
      const r = run(base)
      expect(r.status).toBe(1)
    }
  })

  it('a SHA the owner repo does not have exits 1, never 0', () => {
    const r = run('b'.repeat(40))
    expect(r.status).toBe(1)
    expect(r.stderr).not.toBe('')
  })

  it('exits 1 without arguments', () => {
    expect(spawnSync('node', [guard], { cwd: clone, encoding: 'utf8' }).status).toBe(1)
  })

  it('looks and fails closed however it is loaded, even where node can\'t say it is the program', () => {
    // Imported, as a node that has no import.meta.main would see a run: with nothing to look at, it exits 1, never 0.
    const r = spawnSync('node', ['--input-type=module', '-e', `await import(${JSON.stringify(guard)})`], { cwd: clone, encoding: 'utf8' })
    expect(r.status).toBe(1)
  })

  it('is imported by nothing in lib: the matcher lives in guard-match.ts', () => {
    for (const name of readdirSync(join(import.meta.dirname, '..', 'lib'))) {
      expect(readFileSync(join(import.meta.dirname, '..', 'lib', name), 'utf8')).not.toMatch(/from '\.\/check-guard(\.ts)?'/)
    }
  })

  it('the name matcher matches a guarded name in any spelling a disk folds to it', async () => {
    const { isGuardedName } = await import('../lib/guard-match.ts')
    for (const name of ['pnpm-work\u017Fpace.yaml', '\uFF23\uFF2C\uFF21\uFF35\uFF24\uFF25.md', '.\uFF27\uFF29\uFF34\uFF28\uFF35\uFF22/workflows/ci.yml', 'docs/.Claude/settings.json', 'CLAUDE.md']) {
      expect(isGuardedName(name)).toBe(true)
    }
    for (const name of ['src/ok.txt', 'docs/claude.txt', 'packages.json']) expect(isGuardedName(name)).toBe(false)
  })
})
