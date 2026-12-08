import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { failed, ok } from '@/lib/respond'
import { members } from '@/lib/roster'
import { lastWrote, parseSearch, searchBoard } from '@/lib/search'

export const dynamic = 'force-dynamic'

/** The longest search taken: a search is a few words and operators, not a document. */
const MOST = 500

/**
 * The palette's questions. `q`: a search of messages, with the operators lib/search.ts honours. `who`: the last
 * message someone the palette offers wrote, to jump to. Both read only, so the snapshot's guard is enough.
 */
export async function GET(request: Request): Promise<Response> {
  const no = refused(request)
  if (no) return no
  const query = new URL(request.url).searchParams
  try {
    const { principal } = await team.whoami()
    const who = query.get('who')
    if (who !== null) {
      // Anyone the palette offers: the agents parade doesn't start too.
      if (!members(principal, (await team.actors()).actors).some((member) => member.id === who)) return ok({ messages: [], ignored: [] })
      const last = await lastWrote(team, who)
      return ok({ messages: last ? [last] : [], ignored: [] })
    }
    // `from:` names the roster's own by name; any other profile, whoever's, by its profile (lib/search.ts).
    return ok(await searchBoard(team, parseSearch((query.get('q') ?? '').slice(0, MOST)), members(principal)))
  } catch (error) {
    return failed(error)
  }
}
