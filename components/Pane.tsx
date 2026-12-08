'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, ExternalLink, FileText, Minus, Plus, RotateCw, Scan } from 'lucide-react'
import type { Message } from '@openmuster/muster'
import { looksLikePicture } from '@/lib/files'
import { previewFor, type Page, type Shown } from '@/lib/preview'
import { cn } from '@/lib/utils'
import { Button, buttonVariants } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fileUrl } from './bits'
import { Connection, type Notice } from './Connection'

// What a preview may do: run its scripts and forms as its own site. It is always another address than
// parade's (lib/preview.ts refuses parade's own), so it can't read this page or act as its reader, and it
// can't take the whole window elsewhere.
const SANDBOX = 'allow-scripts allow-forms allow-same-origin allow-popups allow-modals'

export function Preview(props: { shown: Shown; reload: number; canSet: boolean; onSet: (url: string | null) => void; hint: string | null }) {
  const { shown } = props
  const [draft, setDraft] = useState('')
  const url = shown.kind === 'url' ? shown.url : ''
  useEffect(() => setDraft(url), [url])
  return (
    <>
      <div className="stage relative flex min-h-0 flex-1 bg-background">
        {shown.kind === 'url' && <iframe key={`${shown.url}#${props.reload}`} src={shown.url} title="Preview" sandbox={SANDBOX} referrerPolicy="no-referrer" className="size-full flex-1 border-0 bg-white" />}
        {shown.kind === 'picture' && (
          <div className="picture grid min-w-0 flex-1 place-items-center p-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(shown.message, shown.file.id)} alt={shown.file.name} className="max-h-full max-w-full rounded-sm object-contain" />
          </div>
        )}
        {shown.kind === 'none' && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia className="text-muted-foreground"><AppWindow size={28} strokeWidth={1.5} /></EmptyMedia>
              <EmptyTitle className="text-base font-semibold">Nothing to show yet</EmptyTitle>
              <EmptyDescription>The latest picture in a thread shows here, or whatever its preview points at.</EmptyDescription>
            </EmptyHeader>
            <div className="max-w-[34ch] rounded-lg border border-dashed border-line-strong p-3 text-left text-sm leading-[1.7] text-muted-foreground">
              An agent shows something running by labelling a message:<br />
              <code className="rounded-md border bg-raise px-[5px] py-px font-mono [overflow-wrap:anywhere]">mu label &lt;message&gt; preview={props.hint ?? 'http://localhost:3001'}</code>
            </div>
          </Empty>
        )}
      </div>
      {props.canSet && (
        <form className="flex flex-none items-center gap-2 border-t px-3 py-2" onSubmit={(event) => { event.preventDefault(); props.onSet(draft.trim() || null) }}>
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Paste an address to preview: http://localhost:3001"
            aria-label="Preview address"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-[34px] rounded-full bg-raise px-3 font-mono text-field placeholder:font-sans placeholder:text-faint md:text-sm"
          />
        </form>
      )}
    </>
  )
}

type Item = { key: string; kind: 'picture' | 'file' | 'preview'; name: string; src?: string; href: string }
type Place = { x: number; y: number }

const CARD = 260
const GAP = 28

/** Everything a list of messages has to look at: its pictures, its files, and what its previews point at. */
export function itemsOf(messages: Message[], page: Page): Item[] {
  const out: Item[] = []
  for (const message of messages) {
    if (message.deleted) continue
    for (const file of message.attachments) {
      const href = fileUrl(message.id, file.id)
      out.push(looksLikePicture(file.type) ? { key: `${message.id}:${file.id}`, kind: 'picture', name: file.name, src: href, href } : { key: `${message.id}:${file.id}`, kind: 'file', name: file.name, href })
    }
    const url = previewFor(message.labels.preview, page)
    if (url) out.push({ key: `${message.id}:preview`, kind: 'preview', name: url.replace(/^https?:\/\//, ''), href: url })
  }
  return out
}

const load = (key: string): Record<string, Place> => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, Place>
  } catch {
    return {}
  }
}
const save = (key: string, places: Record<string, Place>): void => {
  try {
    localStorage.setItem(key, JSON.stringify(places))
  } catch {
    // A private window: the layout lasts as long as the page.
  }
}

/** A board to lay a thread's pictures and files out on. Where you put things is kept in this browser only. */
export function Canvas({ items, name }: { items: Item[]; name: string }) {
  const storage = `parade.canvas.${name}`
  const [places, setPlaces] = useState<Record<string, Place>>({})
  const [view, setView] = useState({ x: 24, y: 24, zoom: 1 })
  const [held, setHeld] = useState<string | null>(null)
  const [panning, setPanning] = useState(false)
  const drag = useRef<{ key: string | null; x: number; y: number; moved: boolean } | null>(null)
  const board = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(2)
  useEffect(() => setPlaces(load(storage)), [storage])
  // As many columns as the pane is wide, so nothing starts out of sight.
  useEffect(() => {
    const el = board.current
    if (!el) return
    const fit = () => setColumns(Math.max(1, Math.floor((el.clientWidth - 24) / (CARD + GAP))))
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // Anything not yet placed falls into a grid, in the order it was posted.
  const laid = useMemo(() => {
    const out: Record<string, Place> = {}
    let free = 0
    for (const item of items) {
      out[item.key] = places[item.key] ?? { x: (free % columns) * (CARD + GAP), y: Math.floor(free / columns) * (220 + GAP) }
      if (!places[item.key]) free += 1
    }
    return out
  }, [items, places, columns])

  const zoomBy = (factor: number) => setView((now) => ({ ...now, zoom: Math.min(2.5, Math.max(0.3, Math.round(now.zoom * factor * 100) / 100)) }))

  return (
    <div className="stage relative flex min-h-0 flex-1 bg-background">
      <div
        ref={board}
        className={cn('dots relative min-w-0 flex-1 touch-none overflow-hidden', panning ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={(event) => {
          const card = (event.target as HTMLElement).closest<HTMLElement>('[data-key]')
          if ((event.target as HTMLElement).closest('[data-zoom], a')) return
          drag.current = { key: card?.dataset.key ?? null, x: event.clientX, y: event.clientY, moved: false }
          event.currentTarget.setPointerCapture(event.pointerId)
          if (card) setHeld(card.dataset.key!)
          else setPanning(true)
        }}
        onPointerMove={(event) => {
          const now = drag.current
          if (!now) return
          const dx = event.clientX - now.x
          const dy = event.clientY - now.y
          if (dx === 0 && dy === 0) return
          drag.current = { ...now, x: event.clientX, y: event.clientY, moved: true }
          if (now.key) {
            const key = now.key
            setPlaces((all) => ({ ...all, [key]: { x: (all[key] ?? laid[key]!).x + dx / view.zoom, y: (all[key] ?? laid[key]!).y + dy / view.zoom } }))
          } else setView((was) => ({ ...was, x: was.x + dx, y: was.y + dy }))
        }}
        onPointerUp={() => {
          if (drag.current?.key && drag.current.moved) setPlaces((all) => (save(storage, all), all))
          drag.current = null
          setHeld(null)
          setPanning(false)
        }}
        onWheel={(event) => {
          if (event.ctrlKey || event.metaKey) zoomBy(event.deltaY < 0 ? 1.08 : 0.92)
          else setView((was) => ({ ...was, x: was.x - event.deltaX, y: was.y - event.deltaY }))
        }}
      >
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {items.map((item) => (
            <figure
              key={item.key}
              data-key={item.key}
              className={cn(
                'card absolute m-0 w-[260px] cursor-grab overflow-hidden rounded-lg border bg-card shadow-[0_8px_24px_rgb(0_0_0/0.45)] select-none animate-rise',
                held === item.key && 'z-[2] cursor-grabbing border-line-strong shadow-[0_16px_40px_rgb(0_0_0/0.6)]',
              )}
              style={{ left: laid[item.key]!.x, top: laid[item.key]!.y }}
            >
              {item.kind === 'picture' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.src} alt={item.name} draggable={false} className="pointer-events-none block w-full" />
              ) : (
                <div className="grid h-[120px] place-items-center bg-raise text-muted-foreground">{item.kind === 'preview' ? <AppWindow size={26} strokeWidth={1.5} /> : <FileText size={26} strokeWidth={1.5} />}</div>
              )}
              <figcaption className="flex items-center gap-2 px-2.5 py-2 text-xs text-muted-foreground">
                <span className="flex-1 truncate">{item.name}</span>
                <a href={item.href} target="_blank" rel="noreferrer noopener" aria-label={`Open ${item.name}`} className="hover:text-foreground"><ExternalLink size={13} /></a>
              </figcaption>
            </figure>
          ))}
        </div>
        {items.length === 0 && (
          <Empty className="absolute inset-0">
            <EmptyHeader>
              <EmptyTitle className="text-base font-semibold">An empty board</EmptyTitle>
              <EmptyDescription>Pictures, files and previews from the thread land here. Drag them where they make sense.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <div data-zoom className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-full border bg-raise p-[3px]">
          <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Zoom out" onClick={() => zoomBy(0.85)}><Minus /></Button>
          <output className="min-w-11 text-center font-mono text-xs text-muted-foreground">{Math.round(view.zoom * 100)}%</output>
          <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Zoom in" onClick={() => zoomBy(1.18)}><Plus /></Button>
          <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Put everything back" onClick={() => { setPlaces({}); save(storage, {}); setView({ x: 24, y: 24, zoom: 1 }) }}><Scan /></Button>
        </div>
      </div>
    </div>
  )
}

/** Whether the board is reached: a dot and a word, green when the feed is open. The words, and saying it is down, are Connection's. */
export function Live({ live, notice, className }: { live: boolean; notice: Notice; className?: string }) {
  return (
    <span className={cn('live inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground', live && 'on text-foreground', className)}>
      <span className={cn('size-[7px] rounded-full bg-warn', live && 'bg-live shadow-[0_0_0_3px_rgb(74_222_128/0.15)]')} />
      <Connection live={live} notice={notice} />
    </span>
  )
}


/** The bar above the pane: which of Preview and Canvas, whether the board is live, and what to do with what is shown. */
export function PaneBar(props: { tab: 'preview' | 'canvas'; live: boolean; notice: Notice; shown: Shown; onReload: () => void; children?: React.ReactNode }) {
  const href = props.shown.kind === 'url' ? props.shown.url : props.shown.kind === 'picture' ? fileUrl(props.shown.message, props.shown.file.id) : null
  return (
    <div className="flex min-h-[52px] flex-none items-center gap-2 border-b px-3 py-2">
      <TabsList variant="pill" className="max-md:hidden" aria-label="Beside the thread">
        <TabsTrigger value="preview">Preview</TabsTrigger>
        <TabsTrigger value="canvas">Canvas</TabsTrigger>
      </TabsList>
      <Live live={props.live} notice={props.notice} />
      <span className="flex-1" />
      {props.tab === 'preview' && props.shown.kind === 'url' && <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Reload the preview" onClick={props.onReload}><RotateCw /></Button>}
      {props.tab === 'preview' && href && <a className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'rounded-full text-muted-foreground')} aria-label="Open in a new tab" href={href} target="_blank" rel="noreferrer noopener"><ExternalLink /></a>}
      {props.children}
    </div>
  )
}
