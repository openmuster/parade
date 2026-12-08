import { refused } from '@/lib/guard'
import { ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

/** The link to open parade from another device, when it was started for that (`PARADE_LAN=1 pnpm dev`). */
export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  return ok({ url: process.env.PARADE_SHARE ?? null })
}
