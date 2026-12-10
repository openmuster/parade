'use client'

import { useId, useState } from 'react'
import { Download, Paperclip } from 'lucide-react'
import type { Attachment } from '@openmuster/muster'
import type { ChannelFiles } from '@/lib/channel-files'
import { looksLikePicture } from '@/lib/files'
import type { Member } from '@/lib/roster'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { AttachmentTitle } from '@keystoneui/react/attachment'
import { buttonVariants } from '@keystoneui/react/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { ago, fileUrl, size, whoIsId } from './bits'
import { ImageViewer } from './ImageViewer'
import { ListState } from './Threads'
import { useBoardRead } from '@/hooks/use-board-read'

/**
 * Every file attached in a channel, the newest first: its name and size, who posted it, when, and in which
 * thread. A row opens the thread at the message; a picture opens large; every file downloads from parade's
 * own `/api/files/…`, as it does in the thread.
 */
export function Files({ channel, cursor, members, onOpen }: { channel: string; cursor: number; members: Member[]; onOpen: (thread: number, message: number) => void }) {
  const { value, problem } = useBoardRead<ChannelFiles>(`/api/channel-files?${new URLSearchParams({ c: channel })}`, cursor)
  const [viewing, setViewing] = useState<{ message: number; file: Attachment } | null>(null)
  const id = useId()
  const nameOf = (id: string) => whoIsId(id, members).name
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 py-3 *:mx-auto *:w-full *:max-w-3xl max-md:px-1 max-md:py-2">
      {!value ? (
        <ListState problem={problem} />
      ) : value.files.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No files here yet</EmptyTitle>
            <EmptyDescription>Files attached in #{channel}, in a thread or a reply, show up here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={`Files in #${channel}`}>
            {value.files.map((entry) => {
              const url = fileUrl(entry.message, entry.file.id)
              const picture = looksLikePicture(entry.file.type)
              // The board's words, drawn as text: nothing a message says is markup.
              const topic = plain(entry.topic, nameOf).split('\n')[0]!.trim()
              return (
                <li key={`${entry.message}-${entry.file.id}`} className="channel-file grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg p-2 hover:bg-raise">
                  {picture ? (
                    <button type="button" className="size-10 overflow-hidden rounded-md border bg-raise" aria-label={`Open ${entry.file.name}`} onClick={() => setViewing({ message: entry.message, file: entry.file })}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="" loading="lazy" className="size-full object-cover" />
                    </button>
                  ) : (
                    <span className="grid size-10 place-items-center rounded-md border bg-raise text-muted-foreground" aria-hidden><Paperclip className="size-4" /></span>
                  )}
                  {/* The name is cut in the middle, drawn as parts a screen reader would read apart: the button is named by it whole. */}
                  <button type="button" className="min-w-0 rounded-sm text-left focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50" aria-label={entry.file.name} aria-describedby={`${id}-${entry.message}-${entry.file.id}`} onClick={() => onOpen(entry.thread, entry.message)}>
                    <AttachmentTitle className="text-base text-foreground">{entry.file.name}</AttachmentTitle>
                    <span id={`${id}-${entry.message}-${entry.file.id}`} className="block truncate text-xs text-muted-foreground">
                      {size(entry.file.size)} · <b className="font-medium text-foreground">{nameOf(entry.by)}</b> · <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>{ago(entry.at)}</time> · in {topic ? `“${topic}”` : `thread ${entry.thread}`}
                    </span>
                  </button>
                  <a className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'text-muted-foreground')} href={url} download={entry.file.name} aria-label={`Download ${entry.file.name}`}><Download /></a>
                </li>
              )
            })}
          </ul>
          {value.more && <p className="mx-2.5 mt-3 text-xs text-muted-foreground">From the newest files in the channel’s latest active threads. Older ones are in their threads.</p>}
        </>
      )}
      <ImageViewer message={viewing?.message ?? 0} pictures={viewing ? [viewing.file] : []} at={viewing ? 0 : null} onAt={(at) => at === null && setViewing(null)} />
    </div>
  )
}
