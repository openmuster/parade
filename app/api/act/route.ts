import { act } from '@/lib/act'
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { failed, ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const no = refused(request, { write: true })
  if (no) return no
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return Response.json({ error: { reason: 'invalid', message: 'A write is JSON.' } }, { status: 415 })
  try {
    return ok(await act(team, await request.json()))
  } catch (error) {
    return failed(error)
  }
}
