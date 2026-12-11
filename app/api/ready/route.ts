// The Mac launcher verifies its own instance before handing its key to a browser.
// This random launch ID is independent of every access token.
export function GET() {
  const id = process.env.PARADE_DESKTOP
  return new Response(id ?? '', { status: id ? 200 : 404, headers: { 'cache-control': 'no-store' } })
}
