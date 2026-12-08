import { connection } from 'next/server'
import { App } from '@/components/App'

// The page is a shell: it carries nothing from the board. Everything it shows is read by the browser from
// parade's own routes, which ask who is asking. It is still rendered for each request, not once at build:
// its scripts carry the nonce of that response's Content-Security-Policy (proxy.ts), and a page made at
// build time has none, so none of its scripts would run.
export default async function Page() {
  await connection()
  return <App />
}
