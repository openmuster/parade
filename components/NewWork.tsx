'use client'

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Folder, GitBranch, X } from 'lucide-react'
import type { WorkDefaults } from '@/lib/jobs'
import {emptySeat,pools,projectCommand} from '@/lib/roster-plan'
import type {Device} from '@/lib/machines'
import { useTeams } from './Teams'
import { read, write } from '@/lib/client'
import { composing, onMac } from '@/lib/keys'
import { focusField } from '@/lib/dialog-focus'
import { guessType, startable, typed, type WorkCard, type WorkSettings, type WorkType } from '@/lib/work-type'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'
import { Modal, ModalContent, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Popover, PopoverContent, PopoverTrigger } from '@keystoneui/react/popover'
import { Textarea } from '@keystoneui/react/textarea'
import { ProjectPicker, projectPopover } from './ProjectPicker'
import { StartSheet, type Started } from './StartSheet'

/** What POST /api/jobs/propose answers: the work's channel, and its work thread, where lead answers. */
export type Proposed = { channel: string; thread: number }

const ACCESS_NAMES = { sandboxed: 'Sandboxed', full: 'Full access' } as const
/** Why the composer holding words from outside parade won't take them to lead, nor out of the sandbox. */
const FROM_OUTSIDE = 'From outside parade: it runs sandboxed, and goes to lead only once you write it yourself.'
const DURATION = /^\d+[smhd]$/

/** A setting's last part, as the line shows it: a repo by its folder's name. */
const folderOf = (path: string): string => path.replace(/\/+$/, '').split('/').at(-1) || path

export function NewWork(props: { inline: boolean; open: boolean; channel: string; defaults: WorkDefaults | null; onTask: (text: string) => Promise<boolean>; initial?: { repo?: string; base?: string; text: string; outside?: { body: string } } | null; onClose: () => void; onLetGo?: () => void; onStarted: (started: Started) => void; onProposed: (proposed: Proposed) => void }) {
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState<WorkType | 'board' | null>(null)
  const picked = useRef<{ repo: string; base: string } | null>(null)
  const {data:teams}=useTeams()
  const [fleet,setFleet]=useState<Device[]>([])
  const [command,setCommand]=useState('')
  const [machine,place]=useState('')
  const [engine,provider]=useState<'codex'|'claude'>('codex')
  const [after,schedule]=useState('')
  useEffect(()=>{
    if(!props.open){place('');schedule('');return}
    void read<{list:Device[]}>('/api/machines').then(d=>setFleet(d.list),()=>{})
  },[props.open])
  const [crew,selectCrew]=useState('')
  const [scripts, setScripts] = useState<string[]>([])
  const [branches, setBranches] = useState<string[]>([])
  const [check, setCheck] = useState<string | null>(null)
  const [edits, setEdits] = useState<Partial<WorkSettings>>({})
  const [loadingProject, setLoadingProject] = useState(false)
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
    if (initial.repo && initial.base) setEdits({ repo: initial.repo, base: initial.base })
    setOutside(!!initial.outside)
    setChosen(null)
    setCheck(null)
    setProblem('')
  }, [initial])
  // Full access is asked for each time: a composer closed and opened again is Sandboxed. Outside text closed goes
  // with its lock, so the box never opens again holding outside words as the owner's.
  useEffect(() => {
    if (props.open) return
    setSheet(null)
    setProblem('')
    setEdits(({ access: _access, ...rest }) => rest)
    if (outside) {
      clear()
      setOutside(false)
    }
  }, [props.open])
  const locked = typed(text).type
  const type = outside ? 'task' : /^\/task(?:\s|$)/i.test(text) ? 'board' : locked ?? chosen ?? (props.defaults ? guessType(text) : 'board')
  const guessed = !locked && chosen === null
  // Words from outside are never read for a command: a check is only what the owner types.
  const shownCheck = check ?? ''
  const settings: WorkSettings = { ...(props.defaults ?? { repo: null, base: 'main', access: 'sandboxed', hosts: [], budget: 5, timeout: '45m', worker: 'worker' }), ...edits, ...(outside ? { access: 'sandboxed' as const } : {}) }
  useEffect(() => {
    const repo = settings.repo
    const fresh = picked.current
    picked.current = null
    if (fresh && fresh.repo === repo && fresh.base === settings.base) return
    if (!props.open || !repo || !props.defaults || type === 'board') return
    let stale = false
    setScripts([])
    setBranches([])
    read<{ scripts?: string[]; branches: string[]; base: string }>('/api/projects?repo=' + encodeURIComponent(repo))
      .then(project => {
        if (stale) return
        setBranches(project.branches)
        if (project.base === settings.base) setScripts(project.scripts ?? [])
      }).catch(() => {})
    return () => { stale = true }
  }, [props.open, settings.repo, settings.base, !!props.defaults, type === 'board'])
  const set = (change: Partial<WorkSettings>) => {
    if (change.repo || change.base) setCheck(null)
    setProblem('')
    setEdits((now) => ({ ...now, ...change }))
  }

  const go = () => {
    if (sending || loadingProject) return
    if (type === 'board') {
      const description = typed(text).text.trim()
      if (!description) return setProblem('Describe the task first.')
      setSending(true)
      void props.onTask(description).then(created => {
        if (created) { clear(); props.onClose() }
        else setProblem('Could not add the task. Please retry.')
      }).finally(() => setSending(false))
      return
    }
    if (!props.defaults) return setProblem('Agents are offline.')
    if (type === 'plan' || (type === 'goal' && !shownCheck.trim())) return void ask()
    const next = startable({ text, type, check: shownCheck, channel: props.channel, settings })
    if ('why' in next) return setProblem(next.why)
    setProblem('')
    if(type==='task'&&machine&&!outside){
      if(settings.access!=='sandboxed'||settings.hosts.length)return setProblem('Choose sandboxed access without extra hosts for paired work.')
      if(command&&!projectCommand(command))return setProblem('Use git diff --cached --check, node --check file.js, node --test, npm test or npm run script.')
      const seat={...emptySeat(),engine,machine,checkout:true,...(command?{command,permission:'verify' as const}:{}),after:after?Date.parse(after):undefined}
      return setSheet({...next.card,provider:'codex',ownerApproval:true,crew:{name:'Paired agent',planner:'',reviewer:'',seats:[seat]}})
    }
    setSheet(outside ? { ...next.card, questions: 'owner', outside: true } : next.card)
  }

  function clear() {
    setCommand('')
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

  // Send the description to lead, in a work channel and thread of its own (POST /api/jobs/propose). Nothing starts.
  const ask = async () => {
    const said = typed(text).text.trim()
    if (sending || loadingProject) return
    if (!props.defaults || type === 'board') return
    if (outside) return setProblem(FROM_OUTSIDE)
    if (!said) return setProblem('Describe the work first.')
    if (!settings.repo?.startsWith('/')) return setProblem('Pick a repo: its full path.')
    setProblem('')
    setSending(true)
    try {
      const { repo, base, access, hosts, budget, timeout, worker } = settings
      const proposed = await write<Proposed>('/api/jobs/propose', { channel: props.channel, text: type === 'goal' && shownCheck.trim() ? [said, 'Required verification command: ' + shownCheck.trim()].join('\n') : said, type, settings: { ...(crew && type==="plan"?{crew}:{}), repo, base, access, hosts, budget, timeout, worker } })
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

  useEffect(() => {
    if (!props.inline || !props.open) return
    const field = document.getElementById(id)
    if (!matchMedia('(pointer: coarse)').matches) field?.focus({ preventScroll: true })
  }, [props.open, props.inline, id])

  const form = (
    <div
      className="@container flex min-w-0 flex-col gap-2"
      onKeyDown={(event) => {
        // A picker or the review sheet owns its own shortcuts, including Escape.
        if (sheet || !event.currentTarget.contains(event.target as Node)) return
        if (props.inline && event.key === 'Escape' && !event.defaultPrevented && !composing(event.nativeEvent)) {
          event.preventDefault()
          props.onClose()
          return
        }
        if (event.defaultPrevented || event.key !== 'Enter' || composing(event.nativeEvent) || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return
        event.preventDefault()
        if (!event.repeat) go()
      }}
    >
      <div className="flex items-center gap-1">
        <div role="group" aria-label="Work type" className="grid min-w-0 flex-1 grid-cols-4 gap-0.5 rounded-lg bg-foreground/5 p-0.5">
          {([['board', 'Task'], ['task', 'Agent'], ['plan', 'Swarm'], ['goal', 'Goal']] as const).map(([value, name]) =>
            <Button key={value} variant="ghost" size="sm" tone="quiet" className="min-w-0 px-1 hover:bg-hover aria-pressed:bg-panel aria-pressed:ring-1 aria-pressed:ring-border aria-pressed:shadow-xs dark:aria-pressed:bg-accent dark:aria-pressed:ring-foreground/10 pointer-coarse:h-(--tap)" aria-pressed={type === value}
              disabled={!!locked || outside || (!props.defaults && value !== 'board')} onClick={() => { setChosen(value); setProblem('') }}>{name}</Button>)}
        </div>
        {props.inline && <Button variant="ghost" size="icon" tone="quiet" title="Back to chat (Esc)" aria-label="Back to chat" onClick={props.onClose}><X /></Button>}
      </div>
      {type==='task'&&!outside&&fleet.length>0&&<div className="flex flex-wrap items-center gap-2 text-xs">
        <NativeSelect aria-label="Run on" value={machine} onChange={e=>place(e.target.value)}>
          <NativeSelectOption value="">This Mac · standard</NativeSelectOption>
          <NativeSelectOption value="auto">Auto · paired workers</NativeSelectOption>
              {pools(fleet,settings.repo??'').map(label=><NativeSelectOption key={label} value={'pool-'+label}>Auto · {label}</NativeSelectOption>)}
          {fleet.map(m=><NativeSelectOption key={m.id} value={m.id} disabled={m.version!==2||m.repo!==settings.repo||m.mode!=='ready'||m.seen<Date.now()-45000}>{m.name}</NativeSelectOption>)}
        </NativeSelect>
        {machine&&<><NativeSelect aria-label="Paired agent" value={engine} onChange={e=>provider(e.target.value as 'claude'|'codex')}>
          <NativeSelectOption value="codex">Codex</NativeSelectOption><NativeSelectOption value="claude">Claude</NativeSelectOption>
        </NativeSelect><label>Project command · optional<Input value={command} onChange={e=>setCommand(e.target.value)} placeholder="git diff --cached --check"/></label><label>Earliest start · optional<Input type="datetime-local" value={after} onChange={e=>schedule(e.target.value)}/></label></>}
      </div>}
      {type==='plan' && <div className="flex flex-wrap items-center gap-2 text-xs">
        <NativeSelect aria-label="Agent team" value={crew} onChange={e=>selectCrew(e.target.value)}>
          <NativeSelectOption value="">Default team</NativeSelectOption>
          {teams.list.map(c=><NativeSelectOption key={c.name} value={c.name}>{c.name}</NativeSelectOption>)}
        </NativeSelect><a href="/settings#teams" className="underline">Manage teams</a>
      </div>}
      <p className="px-1 text-xs leading-5 text-pretty text-muted-foreground">
        {!props.defaults ? <>Agents offline. Add a task now or <a href="/settings#agents" className="underline">check agent settings</a>.</> :
          type === 'board' ? 'Add a task to Ready for someone to pick up.' : type === 'plan' ? 'Review the lead’s plan before the team starts.' :
          type === 'goal' ? 'One agent works until your check passes or the attempt limit is reached.' : machine ? 'The worker receives all tracked files. Node and npm checks run in offline Docker.' : 'One agent works in a separate copy of your project.'}
      </p>
      <div className="flex flex-col rounded-composer border bg-input-bg shadow-xs transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-ks-out) focus-within:border-foreground/50">
        <Textarea
          id={id}
          aria-label="Describe the work"
          aria-describedby={`${id}-hint`}
          value={text}
          placeholder="Describe the work…"
          className="max-h-[25dvh] min-h-16 resize-none rounded-none border-0 bg-transparent px-3 pt-2.5 text-field leading-[1.45] shadow-none placeholder:text-faint focus-visible:ring-0 pointer-fine:text-sm"
          onChange={(event) => {
            setText(event.target.value)
            setProblem('')
          }}
        />
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 px-1.5 pb-1.5">
          <span id={`${id}-hint`} className="order-last ms-auto px-1 text-xs text-muted-foreground empty:hidden">
            {locked ? 'Locked by ' + text.split(/\s/)[0] : guessed && text && props.defaults ? 'Suggested from your description' : ''}
          </span>
          {type !== 'board' && props.defaults && <>
          <Pick label="Repo" shown={settings.repo ? folderOf(settings.repo) : 'Choose project'} full={settings.repo ?? 'none'}>
            {(close) => <ProjectPicker current={settings.repo} busy={loadingProject} onBusy={setLoadingProject} onPick={({ repo, base, branches, scripts }) => {
              if (repo !== settings.repo || base !== settings.base) picked.current = { repo, base }
              set({ repo, base })
              setBranches(branches)
              setScripts(scripts)
              close()
            }} />}
          </Pick>
          <Pick label="Base" shown={settings.base} locked={loadingProject ? 'Reading project…' : null}>
            {(close) => <><div className="max-h-40 overflow-auto">{branches.map(base => <button key={base} type="button" className="picker-row" title={base} aria-current={base === settings.base} onClick={() => { set({ base }); close() }}><span className="truncate">{base}</span>{base === settings.base && <Check size={15} className="ml-auto" />}</button>)}</div><TextPick label="Base, a branch or commit" value={settings.base} hint="Each task’s clone starts here." check={(value) => (value && !/\s/.test(value) ? null : 'A branch or commit, with no spaces.')} onPick={(value) => { set({ base: value }); close() }} mono /></>}
          </Pick>
          </>}
        </div>
      </div>
      {type === 'goal' && (
        <Field>
          <FieldLabel htmlFor={checkId}>Check</FieldLabel>
          {scripts.length > 0 && <div className="flex flex-wrap gap-1">{scripts.map(name =>
            <Button key={name} variant="outline" size="sm" onClick={() => setCheck('pnpm run ' + name)}>{name}</Button>)}</div>}
          <Input id={checkId} value={shownCheck} onChange={(event) => { setProblem(''); setCheck(event.target.value) }} placeholder="pnpm test" className="font-mono" autoComplete="off" spellCheck={false} aria-describedby={`${checkId}-hint`} />
          <FieldDescription id={`${checkId}-hint`}>A check runs on this Mac outside the sandbox. Leave it blank to ask Lead to plan from your success criteria.</FieldDescription>
        </Field>
      )}
      {type !== 'board' && props.defaults && <details open={outside || settings.access === 'full'}>
        <summary className="cursor-pointer rounded-md px-1 py-2 pointer-coarse:py-3.5 text-xs text-muted-foreground tabular-nums hover:text-foreground">Advanced · {ACCESS_NAMES[settings.access]} · ${settings.budget} per task · {settings.timeout}</summary>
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
      </details>}
      <div className="flex flex-wrap items-center justify-end gap-2 @max-[340px]:flex-col @max-[340px]:items-stretch">
        {(problem || outside) && <div className="min-w-0 basis-full text-sm text-pretty">
          <p role="status" className={cn('m-0 inline', problem ? 'text-warn' : 'text-muted-foreground')}>{problem || (outside ? FROM_OUTSIDE : '')}</p>
          {outside && <> <button type="button" className="relative text-link underline underline-offset-2 before:absolute before:-inset-x-1 before:-inset-y-2.5" onClick={letGo}>Clear outside text</button></>}
        </div>}
        {props.defaults && type !== 'plan' && type !== 'board' && (type !== 'goal' || !!shownCheck.trim()) && <Button variant="ghost" isLoading={sending} disabled={outside || loadingProject} title={outside ? FROM_OUTSIDE : undefined} onClick={() => void ask()}>
          Ask lead to plan
        </Button>}
        <Button title={mac ? '⌘ Enter' : 'Ctrl Enter'} disabled={sending || loadingProject || (!props.defaults && type !== 'board')} aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'} onClick={go}>
          {type === 'board' ? 'Add task' : type === 'plan' ? 'Create plan' : type === 'goal' && !shownCheck.trim() ? 'Ask lead to plan' : 'Review and start'}
        </Button>
      </div>
      <StartSheet card={sheet} onStarted={started} onClose={() => setSheet(null)} />
    </div>
  )

  if (props.inline) return props.open ? (
    <section aria-label={`New work in #${props.channel}`} className="composer mx-(--composer-gap) mb-(--composer-gap) max-h-[min(70dvh,85%)] shrink-0 overflow-y-auto overscroll-contain rounded-composer border bg-input-bg p-2 shadow-xs">
      {form}
    </section>
  ) : null

  return (
    <Modal open={props.open} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <ModalContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" style={sheet ? { opacity: 0 } : undefined} initialFocus={focusField(id)}>
        <ModalHeader>
          <ModalTitle className="truncate pe-7" title={props.channel}>New work in #{props.channel}</ModalTitle>
        </ModalHeader>
        {form}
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
        render={<Button variant="ghost" size="sm" tone="quiet" className="max-w-full min-w-0 font-normal pointer-coarse:h-(--tap)" />}
        disabled={!!props.locked}
        aria-label={`${props.label}: ${props.full ?? props.shown}${props.locked ? `. ${props.locked}` : ''}`}
        title={props.locked ?? props.full ?? props.shown}
      >
        {props.label === 'Repo' ? <Folder /> : props.label === 'Base' ? <GitBranch /> : <span className="text-muted-foreground">{props.label}</span>}
        <span className={cn('truncate', props.warn && 'text-destructive')}>{props.shown}</span>
        <ChevronDown aria-hidden className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className={projectPopover}>{open && props.children(() => setOpen(false))}</PopoverContent>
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
