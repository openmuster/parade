import { team } from '@/lib/board'
import { feed } from '@/lib/feed'
import { refused } from '@/lib/guard'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  const from = Number(request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('after'))
  return new Response(feed(team, { after: Number.isInteger(from) && from >= 0 ? from : null, signal: request.signal }), {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' },
  })
}
