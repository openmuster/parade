import { act } from '@/lib/act'
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { WORK_ACTS } from '@/lib/job-act'
import { failed, ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const no = refused(request, { write: true })
  if (no) return no
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return Response.json({ error: { reason: 'invalid', message: 'A write is JSON.' } }, { status: 415 })
  try {
    const body = (await request.json()) as unknown
    // A write that changes running work is the owner's act: the key is asked for on this machine too, as Start asks.
    const which = body !== null && typeof body === 'object' ? (body as { do?: unknown }).do : undefined
    if (typeof which === 'string' && WORK_ACTS.has(which)) {
      const keyless = refused(request, { write: true, keyAlways: true })
      if (keyless) return keyless
    }
    return ok(await act(team, body))
  } catch (error) {
    return failed(error)
  }
}
