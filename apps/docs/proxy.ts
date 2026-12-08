import { NextResponse } from 'next/server'

/**
 * The docs site has no proxy of its own to run. This file is here so it has one at all: Turbopack's root
 * is the repository's (the docs' markdown lives there, see next.config.ts), and with no proxy here the
 * build takes parade's own `proxy.ts`, the page's guard, and runs it in front of the docs. It matches
 * no route, so it never runs.
 */
export function proxy() {
  return NextResponse.next()
}

export const config = { matcher: ['/__parade-docs-no-proxy'] }
