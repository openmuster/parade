import { team } from '@/lib/board'
import { FILE_MAX } from '@/lib/files'
import { refused } from '@/lib/guard'
import { failed, ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

/**
 * Stores one file and answers with the record a message carries. The body is the file itself; its name is
 * in `x-file-name` (percent-encoded). This route is left out of `proxy.ts`, so the checks every other route
 * gets there are made here.
 */
export async function POST(request: Request): Promise<Response> {
  const no = refused(request, { write: true })
  if (no) return no
  const name = decodeURIComponent(request.headers.get('x-file-name') ?? '').trim()
  if (!name) return Response.json({ error: { reason: 'invalid_file', message: 'A file needs a name.' } }, { status: 400 })
  if (Number(request.headers.get('content-length') ?? 0) > FILE_MAX) return Response.json({ error: { reason: 'file_too_large', message: `${name} is over 25 MB.` } }, { status: 413 })
  try {
    // Read in pieces and stop at the limit: a body that says nothing of its length, or lies, is never held whole.
    const parts: Uint8Array[] = []
    let total = 0
    const reader = request.body?.getReader()
    for (;;) {
      const piece = await reader?.read()
      if (!piece || piece.done) break
      total += piece.value.length
      if (total > FILE_MAX) {
        await reader?.cancel()
        return Response.json({ error: { reason: 'file_too_large', message: `${name} is over 25 MB.` } }, { status: 413 })
      }
      parts.push(piece.value)
    }
    const bytes = Buffer.concat(parts)
    return ok(await team.filePut({ name, type: request.headers.get('content-type') ?? 'application/octet-stream', data: bytes.toString('base64') }))
  } catch (error) {
    return failed(error)
  }
}
