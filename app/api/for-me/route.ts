import { team } from '@/lib/board'
import { handleActivity } from '@/lib/follow-store'

export const dynamic = 'force-dynamic'

/**
 * What is for you on the whole board: the questions agents are waiting on you to answer (lib/questions.ts), then
 * mentions of you and answers in the threads you follow, the newest first. The questions are listed even when
 * your read marks can't be read.
 */
export async function GET(request: Request): Promise<Response> {
  return handleActivity(team, request)
}
