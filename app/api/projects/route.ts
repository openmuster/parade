import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { boardJobs, boardOf } from '@/lib/jobs'
import { jobError } from '@/lib/job-respond'
import { folders, project } from '@/lib/projects'
import { ok } from '@/lib/respond'

export async function GET(request: Request) {
  const no = refused(request, { keyAlways: true })
  if (no) return no
  const query = new URL(request.url).searchParams
  try {
    if (query.has('repo')) return ok(await project(query.get('repo')!))
    const recent = [...new Set(boardJobs(await boardOf(team)).map(j => j.repo))].slice(0, 6)
    return ok({ ...folders(undefined, query.get('path') ?? ''), recent })
  } catch (error) {
    if ((error as { killed?: boolean }).killed) return jobError(504, 'project', 'Git took too long to respond. Try selecting the project again.')
    return jobError(400, 'project', 'Choose a readable Git repository with at least one commit.')
  }
}
