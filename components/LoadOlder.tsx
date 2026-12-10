'use client'

import { ChevronUp } from 'lucide-react'
import { Button } from '@keystoneui/react/button'
import { Spinner } from '@keystoneui/react/spinner'

/** At the top of a channel's threads, when the board has older ones than are shown: reads one more page back. */
export function LoadOlder(props: { loading: boolean; onLoad: () => void }) {
  return (
    <div className="older flex justify-center pb-2">
      <Button variant="outline" size="xs" className="rounded-full text-muted-foreground" disabled={props.loading} onClick={props.onLoad}>
        {props.loading ? <Spinner data-icon="inline-start" /> : <ChevronUp data-icon="inline-start" />} Load older
      </Button>
    </div>
  )
}
