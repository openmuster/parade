import { team } from '@/lib/board'
import { handle } from '@/lib/channel-files'

export const dynamic = 'force-dynamic'

/** A channel's files, the newest first: from its latest active threads, as far as a bound. */
export async function GET(request: Request): Promise<Response> {
  return handle(team, request)
}
