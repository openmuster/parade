import { team } from '@/lib/board'
import { handle } from '@/lib/connect'
import { config } from '@/parade.config'

export const dynamic = 'force-dynamic'

const agents = () => config.agents.map((agent) => agent.profile)

/** What the Connect dialog starts from. */
export async function GET(request: Request): Promise<Response> {
  return handle(team, request, agents())
}

/** Connect an agent parade doesn't start, or revoke what connected one (lib/connect.ts). */
export async function POST(request: Request): Promise<Response> {
  return handle(team, request, agents())
}
