import { team } from '@/lib/board'
import { handleActivity } from '@/lib/follow-store'

export const dynamic = 'force-dynamic'

/** What is for you on the whole board: mentions of you, and answers in the threads you follow, the newest first. */
export async function GET(request: Request): Promise<Response> {
  return handleActivity(team, request)
}
