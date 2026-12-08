/**
 * The Content-Security-Policy of parade's pages: what the browser may load and run there. Sent by
 * `proxy.ts` with a nonce made for each response; Next reads the nonce back from the request's copy of the
 * header and puts it on every script it renders (node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md).
 *
 * The page shows words other people and agents wrote. It renders them as text, never as markup, and this is
 * the second line behind that: if markup ever got in, a script without the nonce would not run.
 */
export function policy(options: { nonce: string; dev: boolean }): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // Only scripts that carry this response's nonce, and what they load ('strict-dynamic'): Next's chunks are
    // added by its own runtime. 'self' is for browsers that predate 'strict-dynamic'. In development React
    // uses eval to rebuild server stack traces in the browser; nothing does in a build.
    'script-src': ["'self'", `'nonce-${options.nonce}'`, "'strict-dynamic'", ...(options.dev ? ["'unsafe-eval'"] : [])],
    // Inline styles are allowed, deliberately, and with no nonce beside them (a nonce in a directive makes the
    // browser ignore 'unsafe-inline'). The page's CSS is one file Tailwind builds, but ui-sdk writes `<style>`
    // elements of its own at run time, with no nonce unless the page names one in a `csp-nonce` meta tag.
    // (`style` props, such as an agent's colour as `--name` or shiki's token colours, are set by React through
    // the DOM and need nothing; they would if a component rendered them on the server, as markup.) A style
    // can't run code; an injected one could restyle the page, but not load a picture from another site to leak
    // what it matched (img-src), and nothing a message says is ever rendered as markup.
    'style-src': ["'self'", "'unsafe-inline'"],
    // Pictures are a message's files, read from /api/files on this origin. data: and blob: for pictures made in
    // the page rather than fetched.
    'img-src': ["'self'", 'data:', 'blob:'],
    // The feed and an agent's activity are EventSources on this origin; development's HMR socket is too.
    'connect-src': ["'self'"],
    // A preview is any http or https address (README, "Showing something running"): the agents' folders on
    // PARADE_WORK_PORT, a dev server you started on any port, a page on another machine. Naming only the work
    // port would break the rest. What a preview may open is decided by lib/preview.ts, which refuses parade's
    // own address; frame-ancestors below refuses it a second time, since parade will not be framed at all. The
    // frame is sandboxed by the page and is another origin, so it can't read or write parade.
    'frame-src': ['http:', 'https:'],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  }
  // No upgrade-insecure-requests: parade is served over plain http to other devices (PARADE_LAN), and its
  // previews are http addresses. Upgrading them would break both.
  return Object.entries(directives).map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ')
}
