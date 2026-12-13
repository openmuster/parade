// HTTP/1 browsers typically share six sockets per origin. Each route owns two
// persistent slots. Extra readers get a finite snapshot and retry later, so
// even older clients cannot consume the sockets needed for navigation or writes.
export function liveResponses(shutdown: AbortSignal) {
  let active = 0
  return (request: Request, open: (signal: AbortSignal, once: boolean) => ReadableStream<Uint8Array>) => {
    const signal = AbortSignal.any([request.signal, shutdown])
    const once = active >= 2
    const source = open(signal, once)
    const body = new TransformStream<Uint8Array, Uint8Array>({
      flush(controller) {
        if (once) controller.enqueue(new TextEncoder().encode('event: pause\ndata: {}\n\n'))
      },
    })
    if (!once) active++
    // pipeTo settles on normal completion, disconnect, reader cancellation or shutdown.
    const release = () => { if (!once) active-- }
    void source.pipeTo(body.writable, { signal }).then(release, release)
    return new Response(body.readable, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' },
    })
  }
}

// Next waits for active responses on shutdown. End our streams before it waits.
const stopping = new AbortController()
if (process.env.NODE_ENV === 'production' && process.env.NEXT_RUNTIME === 'nodejs') {
  process.once('SIGTERM', () => stopping.abort())
  process.once('SIGINT', () => stopping.abort())
}
export const shutdown = stopping.signal
