import {mobileHost,redeem} from '@/lib/mobile'
import { KEY_COOKIE, rightKey } from '@/lib/guard'
import { answersFor, fromThisPage } from '@/lib/host'

export const dynamic = 'force-dynamic'

/**
 * Trades the key from the link's fragment for a cookie the page's scripts can't read. The key travels in
 * the fragment because that part of an address is never sent to a server, kept in its logs, or passed on
 * as a Referer; the cookie is sent only to this site, from this site.
 */
export async function POST(request: Request): Promise<Response> {
  const host=request.headers.get('host')
  if ((!answersFor(host, process.env.ALLOW_HOSTS)&&!mobileHost(host)) || !fromThisPage(request)) return Response.json({ error: { reason: 'host', message: 'Not from this page.' } }, { status: 403 })
  const body = (await request.json().catch(() => ({}))) as { key?: unknown }
  if(typeof body.key==='string' && mobileHost(host) && request.headers.get('origin')==='https://'+host){
    const token=redeem(host,body.key)
    if(token)return Response.json({ok:true},{headers:{'set-cookie':KEY_COOKIE+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800','cache-control':'no-store'}})
  }
  if (typeof body.key !== 'string' || !rightKey(body.key)) return Response.json({ error: { reason: 'key', message: 'That key is not this parade\'s.' } }, { status: 401 })
  return Response.json({ ok: true }, { headers: { 'set-cookie': `${KEY_COOKIE}=${encodeURIComponent(body.key)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`, 'cache-control': 'no-store' } })
}
