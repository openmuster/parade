import { team } from '@/lib/board'
import { handle } from '@/lib/reads-store'

export const dynamic = 'force-dynamic'

/** What is unread on the board, for the person: kept by parade, not on the board. */
export async function GET(request: Request): Promise<Response> {
  return handle(team, request)
}

/** Moves a mark forward (the newest thread shown in a channel's list, or the newest message shown in a thread), back to just before a message marked unread, or follows a thread. */
export async function POST(request: Request): Promise<Response> {
  return handle(team, request)
}
