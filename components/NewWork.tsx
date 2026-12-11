'use client'

import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { CornerDownLeft } from 'lucide-react'
import type { WorkDefaults } from '@/lib/jobs'
import { write } from '@/lib/client'
import { composing, onMac } from '@/lib/keys'
import { focusField } from '@/lib/dialog-focus'
import { checkOf, guessType, nextType, startable, TYPE_NAMES, typed, type WorkCard, type WorkSettings, type WorkType } from '@/lib/work-type'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'
import { Kbd } from '@keystoneui/react/kbd'
import { Modal, ModalContent, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Popover, PopoverContent, PopoverTrigger } from '@keystoneui/react/popover'
import { Textarea } from '@keystoneui/react/textarea'
import { StartSheet, type Started } from './StartSheet'

/** What POST /api/jobs/propose answers: the work's channel, and its work thread, where lead answers. */
export type Proposed = { channel: string; thread: number }

const ACCESS_NAMES = { sandboxed: 'Sandboxed', full: 'Full access' } as const
/** Why the composer holding words from outside parade won't take them to lead, nor out of the sandbox. */
const FROM_OUTSIDE = 'From outside parade: it runs sandboxed, and goes to lead only once you write it yourself.'
const DURATION = /^\d+[smhd]$/

/** A setting's last part, as the line shows it: a repo by its folder's name. */
const folderOf = (path: string): string => path.replace(/\/+$/, '').split('/').at(-1) || path

/**
 * New work (spec section 1), scoped to the channel it was opened in and drawn like the thread's composer: describe
 * the work, and the chip under it guesses its type as you type (Tab steps it; a `/task`, `/goal` or `/plan` prefix
 * locks it). Under the chip, one line of the defaults it would start with, each a picker: the channel's last work's,
 * else parade's. ⌘Enter (Ctrl+Enter off a Mac) takes a Task or a Goal to the Start sheet; nothing starts here.
 * `initial`: words to start from, put in the box each time a new one is handed over (a question's Run it here). Words
 * from outside parade (`outside.body`) stay Sandboxed and never go to lead while the box holds them, cleared and put
 * back too: only the Start sheet takes them, marked outside, with their questions the owner's. A Start, another
 * hand-over or Clear outside text (`onLetGo`) ends that.
 */
export function NewWork(props: { open: boolean; channel: string; defaults: WorkDefaults; initial?: { text: string; outside?: { body: string } } | null; onClose: () => void; onLetGo?: () => void; onStarted: (started: Started) => void; onProposed: (proposed: Proposed) => void }) {
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState<WorkType | null>(null)
  const [check, setCheck] = useState<string | null>(null)
  const [edits, setEdits] = useState<Partial<WorkSettings>>({})
  const [problem, setProblem] = useState('')
  const [sheet, setSheet] = useState<WorkCard | null>(null)
  const [sending, setSending] = useState(false)
  // Words from outside parade were handed over: the box is outside text, whatever is done to it, until a Start, a
  // close, a new hand-over or Clear outside text. Never read off the box's words: one letter changed would release it.
  const [outside, setOutside] = useState(false)
  const id = useId()
  const checkId = useId()
  const mac = useMemo(() => (typeof navigator === 'undefined' ? true : onMac()), [])

  // Another channel is another composer: its own defaults, nothing picked.
  useEffect(() => setEdits({}), [props.channel])
  // Words handed over, each a new object: put in the box once, then the owner's to change.
  const initial = props.initial ?? null
  useEffect(() => {
    if (!initial) return
    setText(initial.text)
    setOutside(!!initial.outside)
    setChosen(null)
    setCheck(null)
    setProblem('')
  }, [initial])
  // Full access is asked for each time: a composer closed and opened again is Sandboxed. Outside text closed goes
  // with its lock, so the box never opens again holding outside words as the owner's.
  useEffect(() => {
    if (props.open) return
    setEdits(({ access: _access, ...rest }) => rest)
    if (outside) {
      clear()
      setOutside(false)
    }
  }, [props.open])
  const locked = typed(text).type
  const type = locked ?? chosen ?? guessType(text)
  const guessed = !locked && chosen === null
  // Words from outside are never read for a command: a check is only what the owner types.
  const shownCheck = check ?? (outside ? null : checkOf(typed(text).text)) ?? ''
  const settings: WorkSettings = { ...props.defaults, ...edits, ...(outside ? { access: 'sandboxed' as const } : {}) }
  const set = (change: Partial<WorkSettings>) => {
    setProblem('')
    setEdits((now) => ({ ...now, ...change }))
  }

  const go = () => {
    const next = startable({ text, type, check: shownCheck, channel: props.channel, settings })
    if ('why' in next) return setProblem(next.why)
    setProblem('')
    setSheet(outside ? { ...next.card, questions: 'owner', outside: true } : next.card)
  }

  function clear() {
    setText('')
    setChosen(null)
    setCheck(null)
  }

  /**
   * The box emptied and the outside words let go of: what is written next is the owner's. As a close does, it drops a
   * picked access, and `onLetGo` drops the hand-over, so a composer drawn afresh doesn't put the words back.
   */
  const letGo = () => {
    clear()
    setProblem('')
    setOutside(false)
    setEdits(({ access: _access, ...rest }) => rest)
    props.onLetGo?.()
    document.getElementById(id)?.focus()
  }

  // Enter: the description to lead, in a work channel and thread of its own (POST /api/jobs/propose). Nothing starts.
  const ask = async () => {
    const said = typed(text).text.trim()
    if (sending) return
    if (outside) return setProblem(FROM_OUTSIDE)
    if (!said) return setProblem('Describe the work first.')
    if (!settings.repo?.startsWith('/')) return setProblem('Pick a repo: its full path.')
    setProblem('')
    setSending(true)
    try {
      const { repo, base, access, hosts, budget, timeout, worker } = settings
      const proposed = await write<Proposed>('/api/jobs/propose', { channel: props.channel, text: said, type, settings: { repo, base, access, hosts, budget, timeout, worker } })
      clear()
      props.onProposed(proposed)
    } catch (error) {
      setProblem((error as Error).message)
    } finally {
      setSending(false)
    }
  }

  const started = (work: Started) => {
    setSheet(null)
    setText('')
    setOutside(false)
    setChosen(null)
    setCheck(null)
    props.onStarted(work)
  }

  return (
    <Modal open={props.open} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <ModalContent
        className="sm:max-w-xl"
        initialFocus={focusField(id)}
        onKeyDown={(event) => {
          // ⌘Enter commits the primary action from anywhere in the composer: the sheet for a Task or a Goal. A key the
          // sheet on top of it has taken is its own.
          if (event.defaultPrevented || event.key !== 'Enter' || composing(event.nativeEvent) || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return
          event.preventDefault()
          if (!event.repeat && sheet === null) go()
        }}
      >
        <ModalHeader>
          <ModalTitle>New work in #{props.channel}</ModalTitle>
        </ModalHeader>
        <div className="flex flex-col rounded-[calc(var(--radius-xl)-0.625rem)] border bg-input-bg shadow-xs transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-ks-out) focus-within:border-ring focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset">
          <Textarea
            id={id}
            aria-label="Describe the work"
            aria-describedby={`${id}-hint`}
            value={text}
            placeholder="Describe the work…"
            className="max-h-[40dvh] min-h-24 resize-none rounded-none border-0 bg-transparent px-3 pt-2.5 text-field leading-[1.45] shadow-none placeholder:text-faint focus-visible:ring-0 pointer-fine:text-sm"
            onChange={(event) => {
              setText(event.target.value)
              setProblem('')
            }}
            onKeyDown={(event) => {
              // Enter asks lead to plan; Shift+Enter is a new line, and ⌘Enter is the composer's own (the sheet).
              if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && !composing(event.nativeEvent)) {
                event.preventDefault()
                if (!event.repeat) void ask()
                return
              }
              // Tab steps the type while it isn't locked by a prefix; Shift+Tab still leaves the box.
              if (event.key !== 'Tab' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || locked || composing(event.nativeEvent)) return
              event.preventDefault()
              setProblem('')
              setChosen(nextType(type))
            }}
          />
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 px-1.5 pb-1.5">
            <Button variant="outline" size="xs" aria-label={`Type: ${TYPE_NAMES[type]}${guessed ? ', guessed' : ''}`} aria-describedby={`${id}-chip-hint`} onClick={() => { setProblem(''); if (!locked) setChosen(nextType(type)) }}>
              {TYPE_NAMES[type]}
              {guessed && <span className="text-muted-foreground"> · guessed</span>}
            </Button>
            <span id={`${id}-hint`} className="px-1 text-xs text-muted-foreground">{locked ? `Locked by /${locked}` : 'Tab changes the type · Shift+Tab to leave'}</span>
            <span id={`${id}-chip-hint`} className="sr-only">{locked ? `Locked by /${locked} at the start of the text.` : 'Changes the type: Task, Goal, Plan.'}</span>
            <span aria-live="polite" className="sr-only">{`Type: ${TYPE_NAMES[type]}`}</span>
            <span className="flex-1" />
            <Pick label="Repo" shown={settings.repo ? folderOf(settings.repo) : 'none'} full={settings.repo ?? 'none'}>
              {(close) => <TextPick label="Repo, a full path" value={settings.repo ?? ''} hint="The repository the work clones, by its full path." check={(value) => (value.startsWith('/') ? null : 'A full path, starting with /.')} onPick={(value) => { set({ repo: value }); close() }} mono />}
            </Pick>
            <Pick label="Base" shown={settings.base}>
              {(close) => <TextPick label="Base, a branch or commit" value={settings.base} hint="Each task’s clone starts here." check={(value) => (value && !/\s/.test(value) ? null : 'A branch or commit, with no spaces.')} onPick={(value) => { set({ base: value }); close() }} mono />}
            </Pick>
          </div>
        </div>
        {type === 'goal' && (
          <Field>
            <FieldLabel htmlFor={checkId}>Check</FieldLabel>
            <Input id={checkId} value={shownCheck} onChange={(event) => { setProblem(''); setCheck(event.target.value) }} placeholder="pnpm test" className="font-mono" autoComplete="off" spellCheck={false} aria-describedby={`${checkId}-hint`} />
            <FieldDescription id={`${checkId}-hint`}>The command that passes once the work is done. It runs on this Mac, outside the sandbox.</FieldDescription>
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs">
          <Pick label="Access" shown={ACCESS_NAMES[settings.access]} warn={settings.access === 'full'} locked={outside ? FROM_OUTSIDE : null}>
            {() => <AccessPick value={settings.access} onPick={(access) => set({ access })} />}
          </Pick>
          <Pick label="Hosts" shown={settings.hosts.length ? settings.hosts.join(', ') : 'board only'}>
            {(close) => <TextPick label="Hosts a sandboxed run may reach" value={settings.hosts.join(', ')} hint="Host names, split by commas. The board is always reachable." check={(value) => (value.split(/[\s,]+/).filter(Boolean).every((host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) ? null : 'Host names such as registry.npmjs.org.')} onPick={(value) => { set({ hosts: value.split(/[\s,]+/).filter(Boolean) }); close() }} mono />}
          </Pick>
          <span className="flex-1" />
          <Pick label="Budget" shown={`$${settings.budget}`}>
            {(close) => <TextPick label="Budget, in dollars per task" value={String(settings.budget)} hint="What each task’s run may spend." inputMode="decimal" check={(value) => (Number(value) > 0 && Number.isFinite(Number(value)) ? null : 'A number of dollars above 0.')} onPick={(value) => { set({ budget: Number(value) }); close() }} />}
          </Pick>
          <Pick label="Time limit" shown={settings.timeout}>
            {(close) => <TextPick label="Time limit" value={settings.timeout} hint="As 45m, 2h or 1d: a run stops after it." check={(value) => (DURATION.test(value) ? null : 'A number and s, m, h or d, as 45m.')} onPick={(value) => { set({ timeout: value }); close() }} mono />}
          </Pick>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 text-sm text-pretty">
            <p role="status" className={cn('m-0 inline', problem ? 'text-warn' : 'text-muted-foreground')}>{problem || (outside ? FROM_OUTSIDE : '')}</p>
            {outside && <> <button type="button" className="relative text-link underline underline-offset-2 before:absolute before:-inset-x-1 before:-inset-y-2.5" onClick={letGo}>Clear outside text</button></>}
          </div>
          <Button variant="outline" aria-keyshortcuts="Enter" isLoading={sending} disabled={outside} title={outside ? FROM_OUTSIDE : undefined} onClick={() => void ask()}>
            Ask lead to plan
            <Kbd aria-hidden><CornerDownLeft /></Kbd>
          </Button>
          <Button aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'} onClick={go}>
            Start as {TYPE_NAMES[type]}
            <Kbd aria-hidden className="bg-primary-foreground/15 text-primary-foreground">{mac ? '⌘' : 'Ctrl'}<CornerDownLeft /></Kbd>
          </Button>
        </div>
        <StartSheet card={sheet} onStarted={started} onClose={() => setSheet(null)} />
      </ModalContent>
    </Modal>
  )
}

/** One value of the defaults line: its name and value, which opens a picker to change it. `locked`: why it can't be changed now. */
function Pick(props: { label: string; shown: string; full?: string; warn?: boolean; locked?: string | null; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost" size="xs" tone="quiet" className="max-w-full min-w-0 font-normal" />}
        disabled={!!props.locked}
        aria-label={`${props.label}: ${props.full ?? props.shown}${props.locked ? `. ${props.locked}` : ''}`}
        title={props.locked ?? props.full ?? props.shown}
      >
        <span className="text-muted-foreground">{props.label.toLowerCase()}</span>
        <span className={cn('truncate', props.warn && 'text-destructive')}>{props.shown}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">{open && props.children(() => setOpen(false))}</PopoverContent>
    </Popover>
  )
}

/** A text setting: taken on Enter when it passes `check`, which says what is wrong otherwise. */
function TextPick(props: { label: string; value: string; hint: string; check: (value: string) => string | null; onPick: (value: string) => void; mono?: boolean; inputMode?: 'decimal' }) {
  const [value, setValue] = useState(props.value)
  const [wrong, setWrong] = useState<string | null>(null)
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <Input
        id={id}
        autoFocus
        value={value}
        size="sm"
        inputMode={props.inputMode}
        className={cn(props.mono && 'font-mono')}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={!!wrong}
        aria-describedby={`${id}-hint`}
        onChange={(event) => { setValue(event.target.value); setWrong(null) }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || composing(event.nativeEvent)) return
          // Taken here, not by the composer's ⌘Enter around it.
          event.preventDefault()
          event.stopPropagation()
          const said = value.trim()
          const why = props.check(said)
          if (why) return setWrong(why)
          props.onPick(said)
        }}
      />
      {wrong ? <FieldError id={`${id}-hint`}>{wrong}</FieldError> : <FieldDescription id={`${id}-hint`}>{props.hint} Enter to keep.</FieldDescription>}
    </Field>
  )
}

/** Sandboxed or full access. Full access is asked for again on the Start sheet, with a box of its own. */
function AccessPick(props: { value: 'sandboxed' | 'full'; onPick: (value: 'sandboxed' | 'full') => void }) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>Access</FieldLabel>
      <NativeSelect id={id} size="sm" autoFocus value={props.value} aria-describedby={`${id}-hint`} onChange={(event) => props.onPick(event.target.value as 'sandboxed' | 'full')}>
        <NativeSelectOption value="sandboxed">{ACCESS_NAMES.sandboxed}</NativeSelectOption>
        <NativeSelectOption value="full">{ACCESS_NAMES.full}</NativeSelectOption>
      </NativeSelect>
      <FieldDescription id={`${id}-hint`}>Sandboxed: no home folder, no ~/.ssh, no gh, and only the hosts listed. Full access: no sandbox at all.</FieldDescription>
    </Field>
  )
}
