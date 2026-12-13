/** Keep one subscription per visible page. A finite response ends with
 * "pause": close before the browser treats EOF as a network failure. */
export function watchEvents(path: string, listen: (source: EventSource) => void, offline?: () => void) {
  let current: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry = 1000
  function disconnect() {
    clearTimeout(timer)
    current?.close()
    current = undefined
  }
  function connect() {
    disconnect()
    if (document.hidden) return
    const source = new EventSource(path)
    current = source
    listen(source)
    source.onopen = () => { retry = 1000 }
    source.addEventListener('pause', () => {
      if (source !== current) return
      disconnect()
      timer = setTimeout(connect, 1000)
    })
    source.onerror = () => {
      if (source !== current) return
      offline?.()
      // The browser reconnects a dropped stream with Last-Event-ID. A
      // non-stream response, such as a proxy error, needs a fresh request.
      if (source.readyState !== EventSource.CLOSED) return
      disconnect()
      timer = setTimeout(connect, retry)
      retry = Math.min(15000, retry * 2)
    }
  }
  document.addEventListener('visibilitychange', connect)
  window.addEventListener('pagehide', disconnect)
  window.addEventListener('pageshow', connect)
  connect()
  return () => {
    document.removeEventListener('visibilitychange', connect)
    window.removeEventListener('pagehide', disconnect)
    window.removeEventListener('pageshow', connect)
    disconnect()
  }
}
