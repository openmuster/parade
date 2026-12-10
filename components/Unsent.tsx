'use client'

import { CornerDownLeft, Paperclip, RotateCw, X } from 'lucide-react'
import type { Pending } from '@/lib/store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

/**
 * A send the board refused, or that never got an answer. What was written stays, as text, with its files,
 * until it is sent again or let go: a retry carries the same key, so the board writes it once even if the
 * first try did land. An answer refused because the task no longer asks it (answered meanwhile, or asking
 * something new) can't land by trying again: it is offered as a plain reply, and let go, its words go back
 * to the composer.
 */
export function Unsent(props: { entry: Pending; onRetry: () => void; onReply: () => void; onDiscard: () => void }) {
  const { entry } = props
  const stale = !!entry.answer && entry.reason === 'not_asking'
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
        {stale ? (
          <Button variant="outline" size="xs" className="rounded-full" onClick={props.onReply}><CornerDownLeft data-icon="inline-start" /> Send as a reply</Button>
        ) : (
          <Button variant="outline" size="xs" className="rounded-full" onClick={props.onRetry}><RotateCw data-icon="inline-start" /> Try again</Button>
        )}
        <Button variant="ghost" size="xs" className="rounded-full text-muted-foreground" title={stale ? 'Put the words back in the composer' : undefined} onClick={props.onDiscard}><X data-icon="inline-start" /> {stale ? 'Back to the composer' : 'Discard'}</Button>
      </div>
    </div>
  )
}
