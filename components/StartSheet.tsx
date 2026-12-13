'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CornerDownLeft } from 'lucide-react'
import { Refused, write } from '@/lib/client'
import { composing, onMac } from '@/lib/keys'
import type { WorkCard } from '@/lib/work-type'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Alert, AlertDescription, AlertTitle } from '@keystoneui/react/alert'
import { Checkbox } from '@keystoneui/react/checkbox'
import { Kbd } from '@keystoneui/react/kbd'
import { Label } from '@keystoneui/react/label'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Textarea } from '@keystoneui/react/textarea'
import { Spinner } from '@keystoneui/react/spinner'

/** What POST /api/jobs/sheet answers: the CLI's lines, whether it is full access, and the one-time nonce Start takes. */
type Sheet = { lines: string[]; full: boolean; nonce: string }
/** What POST /api/jobs/start answers. */
export type Started = { id: string; tasks: number[]; channel: string }

/**
 * The Start sheet (spec section 3): what is about to run, in the server's words, read before the one button. It asks
 * the server for the sheet of `card` as it opens, and Start sends back the nonce that came with it, so what starts is
 * what was shown. Full access turns it red and needs its own box ticked, every time. A Start refused for any reason
 * shows the server's words as they are and brings a fresh sheet: a nonce is spent by the try. Open while `card` is set.
 */
export function StartSheet(props: { card: WorkCard | null; onStarted: (started: Started) => void; onClose: () => void }) {
  const [brief, setBrief] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const card = props.card && brief !== null ? { ...props.card, brief: brief || undefined } : props.card
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [problem, setProblem] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [starting, setStarting] = useState(false)
  // A new sheet for each card and after each refused Start; an answer to an older ask is dropped.
  const [asks, setAsks] = useState(0)
  const latest = useRef(0)
  const shownFor = useRef<string | null>(null)
  const lines = useId()
  const mac = useMemo(() => (typeof navigator === 'undefined' ? true : onMac()), [])
  const key = card ? JSON.stringify(card) : null

  useEffect(() => {
    if (!key) return
    const ask = ++latest.current
    setSheet(null)
    setAccepted(false)
    // Another card's sheet starts clean; the same card's, after a refused Start, keeps saying why.
    if (shownFor.current !== key) setProblem('')
    shownFor.current = key
    write<Sheet>('/api/jobs/sheet', { card: JSON.parse(key) as WorkCard }).then(
      (shown) => {
        if (ask === latest.current) setSheet(shown)
      },
      (error: Error) => {
        if (ask === latest.current) setProblem(error.message)
      },
    )
  }, [key, asks])

  // A closed sheet keeps nothing: the next one starts from its own answer.
  useEffect(() => {
    if (key) return
    setBrief(null)
    setEditing(false)
    latest.current++
    shownFor.current = null
    setSheet(null)
    setProblem('')
    setAccepted(false)
    setStarting(false)
  }, [key])

  const n = card?.tasks.length ?? 0
  const ready = !!card && !!sheet && !editing && shownFor.current === key && !starting && (!sheet.full || accepted)
  const start = async () => {
    if (!ready || !card || !sheet) return
    setStarting(true)
    setProblem('')
    try {
      const started = await write<Started>('/api/jobs/start', { nonce: sheet.nonce, card, fullAccepted: sheet.full && accepted })
      props.onStarted(started)
    } catch (error) {
      setProblem(error instanceof Refused || error instanceof Error ? error.message : String(error))
      // The nonce went with the try: a fresh sheet, read again before the next Start.
      setAsks((count) => count + 1)
    } finally {
      setStarting(false)
    }
  }

  // Red as soon as the card asks for full access, before the server's lines come: the sheet doesn't grow under the
  // reader as they do. Only the server's answer lets the box be ticked and Start be pressed (`ready`).
  const full = sheet ? sheet.full : card?.access === 'full'
  // The lines' room, kept while they are read: about as many as the server writes for this card (sheetLines), its
  // access taking two (two lines sandboxed, one long one that wraps with full access). On a
  // phone they wrap past any count, so the region keeps a fixed 40dvh from the start: tall enough for a
  // one-task sheet's wrapped lines, and short enough that a refused Start's words still fit on the screen.
  const room = card ? 7 + (card.brief ? card.brief.split('\n').length + 1 : 0) + (card.outside ? 1 : 0) + (card.tasks.some((task) => task.check) ? 1 : 0) + card.tasks.reduce((sum, task) => sum + (task.text.includes('\n') ? task.text.split('\n').length + 1 : 1), 0) : 0
  return (
    <Modal open={card !== null} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <ModalContent
        className={cn('sm:max-w-2xl', full && 'border-destructive ring-1 ring-destructive')}
        data-full={full ? '' : undefined}
        onKeyDown={(event) => {
          // ⌘Enter commits the primary action, Start, as everywhere in parade. Not a held key: one press, one Start.
          if (event.key !== 'Enter' || composing(event.nativeEvent) || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return
          event.preventDefault()
          if (!event.repeat) void start()
        }}
      >
        <ModalHeader>
          <ModalTitle>Start sheet</ModalTitle>
          <ModalDescription>Review the project, access and checks before starting. {card && !card.provider && <>Total budget ${Number((card.budget * n).toFixed(2))} · {n} × ${card.budget}</>}</ModalDescription>
        </ModalHeader>
        {full && (
          <Alert variant="error">
            <AlertTitle>Full access: no sandbox</AlertTitle>
            <AlertDescription>The agents can do whatever you can on this Mac: your files, keys and network.</AlertDescription>
          </Alert>
        )}
        {editing ? (
          <div className="grid gap-2">
            <Textarea aria-label="Shared brief" dir="auto" placeholder="What should every worker know?" value={draft} onChange={event => setDraft(event.target.value)} />
            <div className="flex gap-2">
              <Button onClick={() => {
                if (draft.trim() !== (card?.brief ?? '')) {
                  setSheet(null)
                  setBrief(draft.trim())
                }
                setEditing(false)
              }}>Update sheet</Button>
              <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" disabled={starting} onClick={() => { setDraft(card?.brief ?? ''); setEditing(true) }}>
            {card?.brief ? 'Edit shared brief' : 'Add shared brief'}
          </Button>
        )}
        <div
          id={lines}
          role="region"
          aria-label="What will run"
          aria-busy={!sheet}
          tabIndex={0}
          style={{ minHeight: `min(50dvh, calc(${room}lh + 1.5rem + 2px))` }}
          className={cn('max-h-[50dvh] min-h-24 overflow-auto max-sm:h-[40dvh] rounded-md [scrollbar-width:thin] border bg-input-bg p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring/50', full && 'border-destructive')}
        >
          {sheet ? sheet.lines.join('\n') : !problem && <Spinner className="size-4" aria-label="Reading the sheet" />}
        </div>
        {full && (
          <Label className="flex items-start gap-2 text-sm">
            <Checkbox checked={accepted} disabled={!sheet?.full} onCheckedChange={(checked) => setAccepted(checked === true)} aria-required="true" className="mt-0.5" />
            <span>Run with full access this time: no sandbox, as I can on this Mac.</span>
          </Label>
        )}
        <p role="alert" className="text-sm text-pretty text-warn empty:hidden">{problem}</p>
        <ModalFooter>
          <Button variant="outline" onClick={props.onClose}>Back</Button>
          <Button
            variant={full ? 'destructive' : 'default'}
            disabled={!ready}
            isLoading={starting}
            aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
            onClick={() => void start()}
          >
            Start {n} {n === 1 ? 'task' : 'tasks'}
            <Kbd aria-hidden className="bg-primary-foreground/15 text-primary-foreground">{mac ? '⌘' : 'Ctrl'}<CornerDownLeft /></Kbd>
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}
