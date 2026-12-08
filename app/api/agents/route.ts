import { team } from '@/lib/board'
import { handle } from '@/lib/agents-store'

export const dynamic = 'force-dynamic'

/** The roster's agents and the board's people: last heard, working now, and the task each holds. */
export async function GET(request: Request): Promise<Response> {
  return handle(team, request)
}
