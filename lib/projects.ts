import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { GIT, GIT_ENV } from './guard-match.ts'
import { LOCAL_ONLY, SAFE } from './stages.ts'
import { CONTROL } from './card-rules.ts'

// Browse directories only, without following links into unrelated areas of the Mac.
export function folders(root = homedir(), path = '') {
  const parts = path ? path.split('/') : []
  if (parts.some(p => !p || p.startsWith('.') || CONTROL.test(p))) throw Error('Invalid folder')
  const dir = join(realpathSync(root), ...parts)
  if (realpathSync(dir) !== dir) throw Error('Choose a folder directly')
  const children = readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith('.') && !CONTROL.test(e.name) && e.name !== 'node_modules')
    .map(e => e.name).sort()
  return { children, project: existsSync(join(dir, '.git')) ? dir : null }
}

export function project(path: string) {
  if (!isAbsolute(path) || CONTROL.test(path)) throw Error('Choose a local repository')
  const repo = realpathSync(path)
  const git = (...args: string[]) => execFileSync(GIT, ['-C', repo, ...SAFE, ...args], {
    encoding: 'utf8', env: { ...GIT_ENV, ...LOCAL_ONLY } as NodeJS.ProcessEnv, timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
  if (git('rev-parse', '--show-toplevel') !== repo) throw Error('Choose the top level of the repository')
  const branches = git('for-each-ref', '--format=%(refname:strip=2)', 'refs/heads').split('\n').filter(Boolean)
  const base = git('rev-parse', '--abbrev-ref', 'HEAD')
  let scripts: string[] = []
  try {
    const pkg = JSON.parse(git('show', 'HEAD:package.json'))
    scripts = ['test', 'check', 'build', 'lint', 'typecheck'].filter(name => typeof pkg?.scripts?.[name] === 'string')
  } catch { /* Many projects do not use package.json. */ }
  return { repo, branches, scripts, base: branches.includes(base) ? base : git('rev-parse', 'HEAD') }
}
