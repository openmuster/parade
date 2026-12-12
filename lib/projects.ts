import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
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

const run = promisify(execFile)

export async function project(path: string) {
  if (!isAbsolute(path) || CONTROL.test(path)) throw Error('Choose a local repository')
  const repo = realpathSync(path)
  const git = async (...args: string[]) => (await run(GIT, ['-C', repo, ...SAFE, ...args], {
    encoding: 'utf8', env: { ...GIT_ENV, ...LOCAL_ONLY } as NodeJS.ProcessEnv, timeout: 15000,
  })).stdout.trim()
  if (await git('rev-parse', '--show-toplevel') !== repo) throw Error('Choose the top level of the repository')
  const [refs, base] = await Promise.all([
    git('for-each-ref', '--format=%(refname:strip=2)', 'refs/heads'),
    git('rev-parse', '--abbrev-ref', 'HEAD'),
  ])
  const branches = refs.split('\n').filter(Boolean)
  let scripts: string[] = []
  try {
    const pkg = JSON.parse(await git('show', 'HEAD:package.json'))
    scripts = ['test', 'check', 'build', 'lint', 'typecheck'].filter(name => typeof pkg?.scripts?.[name] === 'string')
  } catch { /* Many projects do not use package.json. */ }
  return { repo, branches, scripts, base: branches.includes(base) ? base : await git('rev-parse', 'HEAD') }
}
