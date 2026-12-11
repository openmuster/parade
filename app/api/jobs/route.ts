// GET /api/jobs → { hostDown, jobs: [{ id, title, state }] }: this board's work, the latest first, for the rail.
// GET /api/jobs?id=<job> → { hostDown, job }: one work, each task's state as the work view shows it (lib/work-state.ts). Always asks for the key, on this machine too, as Start does: a work names its
// channel, its tasks and their branches. With the host down it still answers, from the job files and the board.
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { failed, ok } from '@/lib/respond'
import { briefsOf, detailOf, workList } from '@/lib/work-state'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const no = refused(request, { keyAlways: true })
  if (no) return no
  try {
    const all = await workList(team, process.env)
    const id = new URL(request.url).searchParams.get('id')
    return ok(id === null ? briefsOf(all) : detailOf(all, id))
  } catch (error) {
    return failed(error)
  }
}
