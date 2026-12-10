'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, ExternalLink, FileText, Minus, Plus, RotateCw, Scan } from 'lucide-react'
import type { Message } from '@openmuster/muster'
import { looksLikePicture } from '@/lib/files'
import { previewFor, type Page, type Shown } from '@/lib/preview'
import { wheelFactor, wheelPixels, zoomAt, type View } from '@/lib/canvas'
import { cn } from '@/lib/utils'
import { Badge, BadgeDot } from '@keystoneui/react/badge'
import { Button, buttonVariants } from '@keystoneui/react/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@keystoneui/react/empty'
import { Input } from '@keystoneui/react/input'
import { TabsList, TabsTrigger } from '@keystoneui/react/tabs'
import { fileUrl } from './bits'
import { Connection } from './Connection'
import { type Notice } from '@/hooks/use-feed-notice'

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
              <EmptyTitle>Nothing to show yet</EmptyTitle>
              <EmptyDescription>The latest picture in a thread shows here, or whatever its preview points at.</EmptyDescription>
            </EmptyHeader>
            <div className="max-w-[34ch] rounded-lg border border-dashed border-line-strong p-3 text-left text-sm text-muted-foreground">
              An agent shows something running by labelling a message:
              <code className="mt-1.5 block rounded-md border bg-raise px-2 py-1.5 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">mu label &lt;message&gt; preview={props.hint ?? 'http://localhost:3001'}</code>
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
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono placeholder:font-sans"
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
  // Keyed by name where it is used, so a board's own layout is read before its first paint.
  const storage = `parade.canvas.${name}`
  const [places, setPlaces] = useState<Record<string, Place>>(() => load(storage))
  const [view, setView] = useState<View>(HOME)
  const [held, setHeld] = useState<string | null>(null)
  const [panning, setPanning] = useState(false)
  // The view as it is this moment, ahead of the state: a pan or the wheel moves it, and the state follows once.
  const seen = useRef<View>(HOME)
  // A card or the board in the hand: where it started, and where it is now. Drawn by hand each frame, kept on release.
  const drag = useRef<{ key: string | null; card: HTMLElement | null; from: Place; start: Place; at: Place; moved: boolean } | null>(null)
  const wheeled = useRef(false)
  const frame = useRef(0)
  const board = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(2)
  // As many columns as the pane is wide, so nothing starts out of sight; measured before the first paint.
  useLayoutEffect(() => {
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

  // A drag or the wheel draws straight onto the card or the stage, once a frame; nothing renders until it is done.
  // Only refs and setView in here, so the wheel listener's first-render copy is as good as any.
  const draw = () => {
    frame.current = 0
    const now = drag.current
    if (now?.card) now.card.style.translate = `${now.at.x}px ${now.at.y}px`
    else if (now && stage.current) stage.current.style.transform = transformOf(seen.current)
    if (wheeled.current) {
      wheeled.current = false
      setView(seen.current)
    }
  }
  const soon = () => {
    if (!frame.current) frame.current = requestAnimationFrame(draw)
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const look = (next: View) => {
    seen.current = next
    setView(next)
  }
  // The buttons zoom about the middle of the pane; the wheel and a pinch about the pointer.
  const zoomBy = (factor: number) => {
    const el = board.current
    look(zoomAt(seen.current, factor, { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 }))
  }
  // React listens to the wheel passively, so it can't keep a trackpad pinch (a wheel with Ctrl) from zooming the
  // whole page too: the board listens itself, and takes the wheel. Its steps add up, and are drawn once a frame.
  useEffect(() => {
    const el = board.current
    if (!el) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const dx = wheelPixels(event.deltaX, event.deltaMode, el.clientHeight)
      const dy = wheelPixels(event.deltaY, event.deltaMode, el.clientHeight)
      const was = seen.current
      if (event.ctrlKey || event.metaKey) {
        const box = el.getBoundingClientRect()
        seen.current = zoomAt(was, wheelFactor(dy), { x: event.clientX - box.left, y: event.clientY - box.top })
      } else seen.current = { ...was, x: was.x - dx, y: was.y - dy }
      wheeled.current = true
      soon()
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  // A drag ends however the pointer goes: let go, taken by the system (a touch turned into a scroll), or lost.
  // Whatever was moved is kept then, once.
  const letGo = () => {
    const now = drag.current
    if (!now) return
    drag.current = null
    setHeld(null)
    setPanning(false)
    if (!now.moved) return
    if (now.key) {
      const next = { ...places, [now.key]: now.at }
      setPlaces(next)
      save(storage, next)
    } else setView(seen.current)
  }

  return (
    <div className="stage relative flex min-h-0 flex-1 bg-background">
      <div
        ref={board}
        className={cn('dots relative min-w-0 flex-1 touch-none overflow-hidden', panning ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={(event) => {
          // One pointer, its main button: a right click or a ctrl-click (a Mac's right click), a second finger or a
          // pen's side button starts nothing.
          if (!event.isPrimary || event.button !== 0 || event.ctrlKey || drag.current) return
          const card = (event.target as HTMLElement).closest<HTMLElement>('[data-key]')
          if ((event.target as HTMLElement).closest('[data-zoom], a')) return
          const key = card?.dataset.key ?? null
          const from = key ? laid[key]! : { x: seen.current.x, y: seen.current.y }
          drag.current = { key, card, from, start: { x: event.clientX, y: event.clientY }, at: from, moved: false }
          event.currentTarget.setPointerCapture(event.pointerId)
          if (key) setHeld(key)
          else setPanning(true)
        }}
        onPointerMove={(event) => {
          const now = drag.current
          if (!now) return
          // The button came up somewhere the board never heard of it.
          if (event.buttons === 0) return letGo()
          const dx = event.clientX - now.start.x
          const dy = event.clientY - now.start.y
          if (dx === 0 && dy === 0 && !now.moved) return
          now.moved = true
          if (now.key) now.at = { x: now.from.x + dx / seen.current.zoom, y: now.from.y + dy / seen.current.zoom }
          else seen.current = { ...seen.current, x: now.from.x + dx, y: now.from.y + dy }
          soon()
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onLostPointerCapture={letGo}
      >
        <div ref={stage} className="absolute top-0 left-0 origin-top-left" style={{ transform: transformOf(view) }}>
          {items.map((item) => (
            <figure
              key={item.key}
              data-key={item.key}
              className={cn(
                'card absolute top-0 left-0 m-0 w-[260px] cursor-grab overflow-hidden rounded-lg border bg-card shadow-[0_8px_24px_rgb(0_0_0/0.45)] transition-[box-shadow,border-color,scale] duration-150 ease-(--ease-ks-out) select-none',
                held === item.key && 'z-10 scale-[1.02] cursor-grabbing border-line-strong shadow-[0_16px_40px_rgb(0_0_0/0.6)]',
              )}
              style={{ translate: `${laid[item.key]!.x}px ${laid[item.key]!.y}px` }}
            >
              {item.kind === 'picture' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.src} alt={item.name} draggable={false} loading="lazy" decoding="async" className="pointer-events-none block aspect-[4/3] w-full object-cover" />
              ) : (
                <div className="grid h-[120px] place-items-center bg-raise text-muted-foreground">{item.kind === 'preview' ? <AppWindow size={26} strokeWidth={1.5} /> : <FileText size={26} strokeWidth={1.5} />}</div>
              )}
              <figcaption className="flex items-center gap-2 px-2.5 py-2 text-xs text-muted-foreground">
                <span className="flex-1 truncate" title={item.name}>{item.name}</span>
                <a href={item.href} target="_blank" rel="noreferrer noopener" aria-label={`Open ${item.name}`} className="relative grid size-6 shrink-0 place-items-center before:absolute before:-inset-2.5 hover:text-foreground"><ExternalLink size={13} /></a>
              </figcaption>
            </figure>
          ))}
        </div>
        {items.length === 0 && (
          <Empty className="absolute inset-0">
            <EmptyHeader>
              <EmptyTitle>An empty board</EmptyTitle>
              <EmptyDescription>Pictures, files and previews from the thread land here. Drag them where they make sense.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <div data-zoom className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-full border bg-raise p-[3px]">
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Zoom out" onClick={() => zoomBy(0.85)}><Minus /></Button>
          <output className="min-w-11 text-center font-mono text-xs text-muted-foreground">{Math.round(view.zoom * 100)}%</output>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Zoom in" onClick={() => zoomBy(1.18)}><Plus /></Button>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Put everything back" onClick={() => { setPlaces({}); save(storage, {}); look(HOME) }}><Scan /></Button>
        </div>
      </div>
    </div>
  )
}

const HOME: View = { x: 24, y: 24, zoom: 1 }
const transformOf = (view: View): string => `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`

/** Whether the board is reached: a dot and a word, green when the feed is open. The words, and saying it is down, are Connection's. */
export function Live({ live, notice, className }: { live: boolean; notice: Notice; className?: string }) {
  // One badge, its dot inside: green while the feed is up, amber once it has been down a while, quiet between.
  return (
    <Badge variant={notice ? 'warning' : live ? 'success' : 'outline'} className={cn('live', live && 'on', className)}>
      <BadgeDot />
      <Connection live={live} notice={notice} />
    </Badge>
  )
}


/** The bar above the pane: which of Preview and Canvas, whether the board is live, and what to do with what is shown. */
export function PaneBar(props: { tab: 'preview' | 'canvas'; live: boolean; notice: Notice; shown: Shown; onReload: () => void; children?: React.ReactNode }) {
  const href = props.shown.kind === 'url' ? props.shown.url : props.shown.kind === 'picture' ? fileUrl(props.shown.message, props.shown.file.id) : null
  return (
    <div className="flex h-14 flex-none items-center gap-2 border-b px-3">
      <TabsList className="max-md:hidden" aria-label="Beside the thread">
        <TabsTrigger value="preview" className="pointer-coarse:h-(--tap)">Preview</TabsTrigger>
        <TabsTrigger value="canvas" className="pointer-coarse:h-(--tap)">Canvas</TabsTrigger>
      </TabsList>
      <Live live={props.live} notice={props.notice} />
      <span className="flex-1" />
      {props.tab === 'preview' && props.shown.kind === 'url' && <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Reload the preview" onClick={props.onReload}><RotateCw /></Button>}
      {props.tab === 'preview' && href && <a className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'text-muted-foreground')} aria-label="Open in a new tab" href={href} target="_blank" rel="noreferrer noopener"><ExternalLink /></a>}
      {props.children}
    </div>
  )
}
