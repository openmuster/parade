import { team } from '@/lib/board'
import { carriesKey, refused } from '@/lib/guard'
import { failed, ok } from '@/lib/respond'
import { snapshot } from '@/lib/snapshot'
import { pagesOf } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  const query = new URL(request.url).searchParams
  const thread = Number(query.get('t'))
  try {
    return ok(await snapshot(team, { channel: query.get('c'), thread: Number.isInteger(thread) && thread > 0 ? thread : null, board: query.get('v') === 'board', pages: pagesOf(query.get('p') ?? 1), keyed: carriesKey(request) }))
  } catch (error) {
    return failed(error)
  }
}
