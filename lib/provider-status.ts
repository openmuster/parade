import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'

const run = promisify(execFile)
const options = { cwd: tmpdir(), timeout: 6000, maxBuffer: 65536 }
export type Provider = 'claude' | 'codex'
export async function inspectProvider(name: Provider) {
  try {
    const { stdout } = await run(name, ['--version'], options)
    const version = stdout.match(/\d+\.\d+\.\d+/)?.[0]
    if (!version) return { ready: false, note: 'Unrecognized CLI version' }
    try {
      const result = await run(name, name === 'claude' ? ['auth','status','--json'] : ['login','status'], options)
      const signed = name === 'claude' ? JSON.parse(result.stdout).loggedIn === true || !!process.env.ANTHROPIC_API_KEY
        : /logged in/i.test(result.stdout + result.stderr)
      return { ready: signed, note: version + (signed ? ' · Signed in' : ' · Check sign-in') }
    } catch { return { ready: false, note: version + ' · Check sign-in' } }
  } catch { return { ready: false, note: 'CLI unavailable' } }
}
export async function diagnostics() {
  const [claude,codex] = await Promise.all([inspectProvider('claude'),inspectProvider('codex')])
  return { claude, codex }
}
