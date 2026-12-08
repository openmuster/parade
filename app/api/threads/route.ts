import { team } from '@/lib/board'
import { handle } from '@/lib/follow-store'

export const dynamic = 'force-dynamic'

/** The threads you follow that have replies, across channels; with `?t=`, whether you follow that one. */
export async function GET(request: Request): Promise<Response> {
  return handle(team, request)
}
