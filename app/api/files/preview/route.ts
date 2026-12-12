import { GET as readFile } from '../../repository/route'

// Like file downloads, an isolated document needs its own response policy.
// Require the exact task snapshot and the repository reader's owner check.
// Never let the preview share origin, storage or navigation rights with Parade.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  if (!q.has('file') || !q.get('sha') || !q.get('source')?.startsWith('job-') || !/\.html?$/i.test(q.get('path') ?? ''))
    return new Response('Choose a published HTML file.', { status: 400 })
  const result = await readFile(request)
  if (!result.ok) return new Response('Preview unavailable. Refresh the diff.', { status: result.status })
  const { ok } = await result.json()
  if (ok.hidden || !ok.text || ok.sha !== q.get('sha')) return new Response('This file cannot be previewed.', {status: 422})
  return new Response(ok.text, {headers:{
    'content-type':'text/html; charset=utf-8',
    'cache-control':'private, no-store',
    'content-security-policy':"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    'referrer-policy':'no-referrer',
    'x-content-type-options':'nosniff',
    'cross-origin-resource-policy':'same-origin',
  }})
}
