'use client'

import { ChevronLeft, ChevronRight, Download, PanelRight } from 'lucide-react'
import type { Attachment } from '@openmuster/muster'
import { stepPicture } from '@/lib/viewer'
import { cn } from '@/lib/utils'
import { Button, buttonVariants } from '@keystoneui/react/button'
import { Modal, ModalContent, ModalTitle } from '@keystoneui/react/modal'
import { fileUrl } from './bits'

/**
 * A message's picture, large: as big as the window allows, with its name, a download of the same file the
 * thumbnail shows (`/api/files/…`), and, where the page has a pane beside the thread, a way to show it
 * there. Escape closes it; with more than one picture, the arrows move between them.
 *
 * Draw it beside a message, not inside it: the dialog stays where it is in the page (it is lifted into the
 * top layer, not moved), and a channel's row is a button that opens its thread on a click.
 */
export function ImageViewer(props: { message: number; pictures: Attachment[]; at: number | null; onAt: (at: number | null) => void; onShow?: (file: Attachment) => void }) {
  const { pictures, at } = props
  const file = at === null ? undefined : pictures[at]
  const url = file ? fileUrl(props.message, file.id) : ''
  return (
    <Modal open={!!file} onOpenChange={(open: boolean) => { if (!open) props.onAt(null) }}>
      <ModalContent
        className="viewer inset-0 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),72rem)] translate-x-0 translate-y-0 max-w-[calc(100vw-2rem)] flex-col gap-3 p-3 sm:max-w-[calc(100vw-2rem)]"
        aria-describedby={undefined}
        onKeyDown={(event) => {
          // A key with a modifier is someone else's: Alt+Left is the browser's Back.
          if (at === null || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
          const next = stepPicture(at, event.key, pictures.length)
          if (next === null) return
          event.preventDefault()
          props.onAt(next)
        }}
      >
        {file && (
          <>
            {/* A stage of one size whatever the picture, so stepping through them never moves the arrows under the pointer. */}
            <div className="flex h-[calc(100dvh-7rem)] min-h-0 items-center justify-center pt-8 max-md:h-[calc(100dvh-9rem)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={url} src={url} alt={file.name} className="image-edge block max-h-full max-w-full rounded-md object-contain" />
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <ModalTitle className="min-w-40 flex-1 truncate text-sm" title={file.name}>{file.name}</ModalTitle>
              {pictures.length > 1 && (
                <>
                  <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Previous picture" disabled={at === 0} onClick={() => props.onAt(Math.max(0, at! - 1))}><ChevronLeft /></Button>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">{at! + 1} / {pictures.length}</span>
                  <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Next picture" disabled={at === pictures.length - 1} onClick={() => props.onAt(Math.min(pictures.length - 1, at! + 1))}><ChevronRight /></Button>
                </>
              )}
              {props.onShow && (
                <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => { props.onShow!(file); props.onAt(null) }}><PanelRight data-icon="inline-start" /> Show beside</Button>
              )}
              <a className={cn(buttonVariants({ variant: 'outline', size: 'xs' }), 'rounded-full')} href={url} download={file.name}><Download data-icon="inline-start" /> Download</a>
            </div>
          </>
        )}
      </ModalContent>
    </Modal>
  )
}
