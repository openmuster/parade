import type { Board } from '@openmuster/muster'

/** An absent cursor starts at the current head. Only an explicit zero asks for the whole log. */
export function feedCursor(request: Request): number | null {
  const raw = request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('after')
  if (!raw?.trim()) return null
  const from = Number(raw)
  return Number.isSafeInteger(from) && from >= 0 ? from : null
}

/**
 * The board's news as server-sent events, for one page: a line each time something landed, carrying only
 * the new cursor (the page then reads a fresh snapshot, so it never trusts a partial picture). `id:` is the
 * cursor, so a browser that reconnects sends it back as Last-Event-ID and misses nothing. A quiet board
 * gets a comment now and then, which keeps the connection open through anything that times idle ones out.
 */
export function feed(team: Board, options: { after: number | null; signal?: AbortSignal; once?: boolean; every?: number; quiet?: number }): ReadableStream<Uint8Array> {
  const encode = new TextEncoder()
  const every = options.every ?? 500
  const quiet = options.quiet ?? 30
  let timer: ReturnType<typeof setTimeout> | undefined
  let over = false
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const end = () => {
        if (over) return
        over = true
        clearTimeout(timer)
        try {
          controller.close()
        } catch {
          // Already closed by the reader.
        }
      }
      if (options.signal?.aborted) return end()
      options.signal?.addEventListener('abort', end, { once: true })
      let cursor: number
      try {
        cursor = options.after ?? (await team.head())
      } catch {
        return end()
      }
      if (over) return
      controller.enqueue(encode.encode(`retry: 1000\nid: ${cursor}\nevent: hello\ndata: ${JSON.stringify({ cursor })}\n\n`))
      if (options.once) return end()
      let idle = 0
      const look = async () => {
        if (over) return
        try {
          const page = await team.events({ after: cursor, limit: 1000 })
          if (over) return
          if (page.cursor > cursor) {
            cursor = page.cursor
            idle = 0
            controller.enqueue(encode.encode(`id: ${cursor}\nevent: news\ndata: ${JSON.stringify({ cursor })}\n\n`))
          } else if (++idle >= quiet) {
            idle = 0
            controller.enqueue(encode.encode(': quiet\n\n'))
          }
        } catch {
          return end()
        }
        if (!over) timer = setTimeout(look, every)
      }
      timer = setTimeout(look, every)
    },
    cancel() {
      over = true
      clearTimeout(timer)
    },
  })
}
