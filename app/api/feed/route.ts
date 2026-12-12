import { team } from '@/lib/board'
import { feed, feedCursor } from '@/lib/feed'
import { refused } from '@/lib/guard'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  return new Response(feed(team, { after: feedCursor(request), signal: request.signal }), {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' },
  })
}
