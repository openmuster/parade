import { accessSync, constants, writeFileSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { diagnostics } from '@/lib/provider-status'
import { config } from '@/parade.config'
import { stateDir } from '@/lib/activity'
import { refused } from '@/lib/guard'
import { hostRunsWork } from '@/lib/host-record'
import { worktreeRootOf } from '@/lib/jobs'
import { jobBody, jobError } from '@/lib/job-respond'
import { muRefusal } from '@/lib/start-refusals'
import { ok } from '@/lib/respond'
import { workspace, saveWorkspace } from '@/lib/workspace'

function installed(name: string) {
  return (process.env.PATH ?? '').split(delimiter).some(dir => {
    if (!isAbsolute(dir)) return false
    try { accessSync(join(dir, name), constants.X_OK); return true } catch { return false }
  })
}

export async function GET(request: Request) {
  const no = refused(request, { keyAlways: true })
  if (no) return no
  const saved = workspace()
  const { maxRuns, timeout, budget } = config.work
  return ok({
    settings: saved ?? { model: '', questions: 'lead', budget, timeout, maxRuns },
    configured: !!saved, online: hostRunsWork(), managed: !!process.env.PARADE_CONTROLLER,
    service: process.env.PARADE_SERVICE === 'login' ? { board: process.env.MUSTER_BOARD } : null,
    providers: await diagnostics(),
    checks: {
      Git: installed('git'), pnpm: installed('pnpm'), 'Claude Code': installed('claude'),
      Muster: !muRefusal(process.env.PATH, [process.cwd(), worktreeRootOf(process.env)], 'the bundled version'),
    },
    apiKey: !!process.env.ANTHROPIC_API_KEY,
  })
}

export async function POST(request: Request) {
  const no = refused(request, { write: true, keyAlways: true })
  if (no) return no
  const body = await jobBody(request, ['settings', 'reconnect'])
  if (body instanceof Response) return body
  try {
    if (body.reconnect === true) {
      if (!process.env.PARADE_CONTROLLER || hostRunsWork()) return jobError(409, 'service', 'Reconnect is available when the managed host is offline.')
      writeFileSync(join(stateDir(), 'reconnect-' + process.env.PARADE_CONTROLLER), '', { flag: 'wx', mode: 0o600 })
      return ok(true)
    }
    return ok(saveWorkspace(body.settings))
  } catch (e) {
    return jobError(400, 'settings', (e as Error).message)
  }
}
