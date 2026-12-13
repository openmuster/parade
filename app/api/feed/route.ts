import { liveResponses, shutdown } from '@/lib/live-response'
import { team } from '@/lib/board'
import { feed, feedCursor } from '@/lib/feed'
import { refused } from '@/lib/guard'

const respond = liveResponses(shutdown)

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  return respond(request, (signal, once) => feed(team, { after: once ? null : feedCursor(request), signal, once }))
}
