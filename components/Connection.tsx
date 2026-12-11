'use client'

import type { Notice } from '@/hooks/use-feed-notice'
import { cn } from '@/lib/utils'

/** The badge's everyday words, in the one cell it is drawn in: it is as wide as the longer, so going from Connecting… to Live moves nothing. Only a notice, which is rare, widens it. */
const WORDS = ['Live', 'Connecting…']

/**
 * The words beside the feed's dot: "Live" while it is up, quiet while it first connects or drops for a
 * moment, and, once it has been down a while, "Reconnecting…" in the warning colour, on a phone too. That
 * is said in a status region, which is empty again once the feed is back.
 *
 * `notice` is App's `useFeedNotice`, kept from the page's first moment: a `Live` drawn later (the page
 * draws the bars once the board is read, and the pane's only beside threads) would not know the feed was
 * ever up.
 */
export function Connection({ live, notice }: { live: boolean; notice: Notice }) {
  return (
    <span className={cn('inline-grid', !notice && 'max-md:sr-only')}>
      {WORDS.map((word) => <span key={word} aria-hidden className="invisible [grid-area:1/1] max-md:hidden">{word}</span>)}
      {!notice && <span className="[grid-area:1/1]">{live ? 'Live' : 'Connecting…'}</span>}
      <span role="status" className="[grid-area:1/1] empty:sr-only">
        {notice === 'reconnecting' ? 'Reconnecting…' : notice === 'connecting' ? 'Connecting…' : ''}
      </span>
    </span>
  )
}
