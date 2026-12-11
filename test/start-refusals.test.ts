import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { channelRefusal, covers, muRefusal, secretName, secretsAtBase } from '../lib/start-refusals.ts'

let root: string
let team: Board
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parade-start-'))
  team = board({ dir: join(root, 'board') })
})
afterEach(() => {
  team.close()
  rmSync(root, { recursive: true, force: true })
})

describe('secret names (I8)', () => {
  it('are .env*, *.pem, id_rsa*, *.key at any depth and in any case, and not .env.example', () => {
    for (const path of ['.env', '.env.local', 'app/.env.production', '.ENV', 'certs/server.pem', 'id_rsa', '.ssh/id_rsa.pub', 'keys/signing.key', 'a/B.KEY'])
      expect(secretName(path)).toBe(true)
    for (const path of ['.env.example', 'app/.env.example', 'README.md', 'environment.ts', 'keyboard.ts', 'docs/pem.md', '.npmrc'])
      expect(secretName(path)).toBe(false)
  })

  it('let the env templates .env.sample, .env.template and .env.dist through, at any depth and in any case', () => {
    for (const path of ['.env.sample', '.env.template', '.env.dist', 'app/.env.sample', 'config/.env.template', 'a/b/.env.dist', '.ENV.SAMPLE', '.Env.Template', 'x/.env.DIST'])
      expect(secretName(path)).toBe(false)
  })

  it('still refuse other .env* names, near-templates included', () => {
    for (const path of ['.env.development', '.env.test', '.env.sample.local', '.env.template.bak', '.env.dist.prod', '.env.samples', '.env.distx', '.env-sample', '.envsample', '.env.example.local', 'app/.env.local'])
      expect(secretName(path)).toBe(true)
  })
})

describe('secretsAtBase (I8)', () => {
  const repo = () => join(root, 'repo')
  const git = (...args: string[]) => execFileSync('git', ['-C', repo(), ...args], { encoding: 'utf8' }).trim()
  const commit = (files: Record<string, string>): string => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(repo(), name, '..'), { recursive: true })
      writeFileSync(join(repo(), name), text)
      git('add', '-f', '--', name)
    }
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x')
    return git('rev-parse', 'HEAD')
  }
  beforeEach(() => {
    mkdirSync(repo())
    git('init', '-q')
  })

  it('finds nothing in a clean tree, an .env.example, or an .npmrc with no token', () => {
    expect(secretsAtBase(repo(), commit({ 'README.md': 'hi', '.env.example': 'TOKEN=', '.npmrc': 'save-exact=true\n' }))).toBeNull()
  })

  it('finds nothing in env templates: .env.sample, .env.template, .env.dist', () => {
    expect(secretsAtBase(repo(), commit({ '.env.sample': 'TOKEN=', 'app/.env.template': 'TOKEN=', 'web/.env.dist': 'TOKEN=' }))).toBeNull()
  })

  it('still names an .env.local beside the templates, and says the templates are fine', () => {
    const said = secretsAtBase(repo(), commit({ '.env.sample': 'TOKEN=', '.env.dist': 'TOKEN=', '.env.local': 'TOKEN=abc' }))
    expect(said).toContain('".env.local"')
    expect(said).not.toContain('".env.sample"')
    expect(said).not.toContain('".env.dist"')
    expect(said).toContain('.env.sample, .env.template or .env.dist is fine')
  })

  it('names what holds secrets, as JSON strings, and points to the docs', () => {
    const sha = commit({ 'deploy/.env.production': 'X=1', 'ops/.npmrc': '//registry.npmjs.org/:_authToken=abc\n', 'a\nb.pem': 'x' })
    const said = secretsAtBase(repo(), sha)!
    expect(said).toContain('"deploy/.env.production"')
    expect(said).toContain('"ops/.npmrc"')
    // A name with a line break in it is shown escaped, never as a line of its own.
    expect(said).toContain('"a\\nb.pem"')
    expect(said).not.toContain('a\nb.pem')
    expect(said).toContain('Secrets in the repository')
  })

  it('looks at the base only: a secret committed after it, or left untracked, is not in a task\'s clone', () => {
    const base = commit({ 'README.md': 'hi' })
    writeFileSync(join(repo(), '.env'), 'X=1')
    expect(secretsAtBase(repo(), base)).toBeNull()
    commit({ '.env': 'X=1' })
    expect(secretsAtBase(repo(), base)).toBeNull()
    expect(secretsAtBase(repo(), git('rev-parse', 'HEAD'))).toContain('".env"')
  })
})

describe('channelRefusal (I8)', () => {
  it('reads token patterns as muster does', () => {
    expect(covers('*', 'work/a')).toBe(true)
    expect(covers('work', 'work')).toBe(true)
    expect(covers('#work', 'work')).toBe(true)
    expect(covers('work', 'work/a')).toBe(false)
    expect(covers('work/', 'work/a')).toBe(true)
    expect(covers('work/', 'work')).toBe(true)
    expect(covers('work/', 'workshop')).toBe(false)
  })

  it('refuses a Linear team\'s channel or one under it, and takes any other', async () => {
    const env = { PARADE_LINEAR_TEAMS: 'ENG=eng' }
    expect(await channelRefusal(team, 'eng', env)).toContain('synced')
    expect(await channelRefusal(team, 'eng/jobs', env)).toContain('synced')
    expect(await channelRefusal(team, 'engineering', env)).toBeNull()
    expect(await channelRefusal(team, 'work', {})).toBeNull()
  })

  it('refuses a channel a live connected token reaches, and not one a run\'s, the host\'s, or a revoked token reaches', async () => {
    const now = Date.now()
    // The host's own serve token: unscoped, held to no profile.
    await team.backend.tokens.create({ ttl: 3600 })
    expect(await channelRefusal(team, 'work', {}, now)).toBeNull()
    // A run's, marked with its task, and one that ran out: as the board lists them.
    const listed = (tokens: object[]) => ({ backend: { tokens: { list: async () => ({ tokens }) } } }) as unknown as Board
    const record = { id: 'x', profile: 'worker', can: { work: ['read', 'post'] }, exp: now / 1000 + 3600, at: now / 1000, revoked: false }
    expect(await channelRefusal(listed([{ ...record, run: { task: 1, epoch: 1 } }]), 'work', {}, now)).toBeNull()
    expect(await channelRefusal(listed([{ ...record, exp: now / 1000 - 1 }]), 'work', {}, now)).toBeNull()
    expect(await channelRefusal(listed([record]), 'work', {}, now)).toContain('connected agent')
    // Another channel's connected agent.
    await team.backend.tokens.create({ profile: 'scout', can: { design: ['read', 'post', 'react'] }, ttl: 3600 })
    expect(await channelRefusal(team, 'work', {}, now)).toBeNull()
    const made = await team.backend.tokens.create({ profile: 'helper', can: { 'work/': ['read', 'post', 'react'] }, ttl: 3600 })
    expect(await channelRefusal(team, 'work/jobs', {}, now)).toContain('connected agent')
    expect(await channelRefusal(team, 'work/jobs', {}, now)).toContain(made.record.id)
    await team.backend.tokens.revoke({ id: made.record.id })
    expect(await channelRefusal(team, 'work/jobs', {}, now)).toBeNull()
    // A profile's token with no channel limit reaches every channel.
    await team.backend.tokens.create({ profile: 'roamer', ttl: 3600 })
    expect(await channelRefusal(team, 'work', {}, now)).toContain('roamer')
  })
})

describe('muRefusal: sandboxed work needs a mu no worker can write', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mu-refusal-')))
  const bin = (dir: string): string => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'mu'), '#!/bin/sh\n', { mode: 0o755 })
    return dir
  }
  const repo = join(root, 'repo')
  const worktrees = join(root, 'worktrees')
  const modules = bin(join(root, 'repo', 'node_modules', '.bin'))
  const inRepo = bin(join(repo, 'tools'))
  const inClones = bin(join(worktrees, 'x'))
  const otherModules = bin(join(root, 'elsewhere', 'node_modules', '.bin'))
  const global = bin(join(root, 'global', 'bin'))

  it('refuses when the only mu is in node_modules, the repo or the clones, and names the install', () => {
    const why = muRefusal([modules, inRepo, inClones, otherModules, 'relative/bin'].join(delimiter), [repo, worktrees], '0.3.1-alpha.20')
    expect(why).toContain('npm install -g @openmuster/muster@0.3.1-alpha.20')
    expect(muRefusal(undefined, [repo], 'x')).not.toBeNull()
  })

  it('is satisfied by a mu installed elsewhere on PATH, wherever it comes in PATH', () => {
    expect(muRefusal([modules, global].join(delimiter), [repo, worktrees], 'x')).toBeNull()
  })

  it('follows a link: a global-looking mu that leads into the repo is refused', () => {
    const link = join(root, 'linked')
    mkdirSync(link)
    symlinkSync(join(inRepo, 'mu'), join(link, 'mu'))
    expect(muRefusal(link, [repo, worktrees], 'x')).not.toBeNull()
  })

  it('skips a mu that is not a program', () => {
    const plain = join(root, 'plain')
    mkdirSync(plain)
    writeFileSync(join(plain, 'mu'), 'not a program', { mode: 0o644 })
    expect(muRefusal(plain, [repo], 'x')).not.toBeNull()
  })
})
