'use client'

import { Paperclip, RotateCw, X } from 'lucide-react'
import type { Pending } from '@/lib/store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

/**
 * A send the board refused, or that never got an answer. What was written stays, as text, with its files,
 * until it is sent again or let go: a retry carries the same key, so the board writes it once even if the
 * first try did land.
 */
export function Unsent(props: { entry: Pending; onRetry: () => void; onDiscard: () => void }) {
  const { entry } = props
  return (
    <div className="unsent mx-2.5 my-1 rounded-lg border border-warn/40 px-3 py-2 text-sm" role="alert">
      <div className="text-warn">Not sent: {entry.error}</div>
      <div className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">{entry.text}</div>
      {entry.attachments.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {entry.attachments.map((file) => (
            <Badge key={file.id} variant="chip" className="chip"><Paperclip /> <span>{file.name}</span></Badge>
          ))}
        </div>
      )}
      <div className="mt-2 flex gap-1.5">
        <Button variant="outline" size="xs" className="rounded-full" onClick={props.onRetry}><RotateCw data-icon="inline-start" /> Try again</Button>
        <Button variant="ghost" size="xs" className="rounded-full text-muted-foreground" onClick={props.onDiscard}><X data-icon="inline-start" /> Discard</Button>
      </div>
    </div>
  )
}
