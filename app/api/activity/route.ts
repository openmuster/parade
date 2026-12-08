import { activityDir, follow } from '@/lib/activity'
import { refused } from '@/lib/guard'

export const dynamic = 'force-dynamic'

/** What agents are doing on one thread right now, as it happens. */
export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  const thread = Number(new URL(request.url).searchParams.get('t'))
  if (!Number.isInteger(thread) || thread < 1) return new Response('Which thread?', { status: 400 })
  return new Response(follow(activityDir(), thread, { signal: request.signal }), {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' },
  })
}
