import { team } from '@/lib/board'
import { fileHeaders } from '@/lib/files'
import { refused } from '@/lib/guard'
import { failed } from '@/lib/respond'

export const dynamic = 'force-dynamic'

/** A file's bytes, read through the message that carries it. */
export async function GET(request: Request, context: { params: Promise<{ message: string; id: string }> }): Promise<Response> {
  const no = refused(request)
  if (no) return no
  const { message, id } = await context.params
  if (!/^\d+$/.test(message) || !/^[0-9a-f]{64}$/.test(id)) return new Response('No such file.', { status: 404 })
  try {
    const file = await team.fileGet({ message: Number(message), id })
    const bytes = Buffer.from(file.data, 'base64')
    return new Response(bytes, { headers: fileHeaders(file.name, bytes) })
  } catch (error) {
    return failed(error)
  }
}
