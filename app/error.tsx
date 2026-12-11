'use client'

import { Button } from '@keystoneui/react/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'

// When the page itself breaks, it says so in parade's words and offers a way back, instead of Next's bare
// error page. What was on the board is untouched: it lives in muster, not in the page.
export default function Failed({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="grid h-dvh place-items-center p-6">
      <title>parade</title>
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Something on this page broke</EmptyTitle>
          <EmptyDescription>Nothing on the board was lost. Try again, or reload the page.</EmptyDescription>
        </EmptyHeader>
        <div className="flex gap-2">
          <Button onClick={reset}>Try again</Button>
          <Button variant="outline" onClick={() => location.reload()}>Reload</Button>
        </div>
      </Empty>
    </main>
  )
}
