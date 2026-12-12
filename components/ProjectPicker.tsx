'use client'
import { ArrowUp, ChevronRight, Folder, History } from 'lucide-react'

import { useEffect, useRef, useState } from 'react'
import { read } from '@/lib/client'
import { Button } from './parade/button'
import { Input } from '@keystoneui/react/input'
import type { project, folders } from '@/lib/projects'

export const projectPopover = 'w-80 max-w-[min(calc(100vw-1rem),var(--available-width))] max-h-[min(80dvh,var(--available-height))] overflow-y-auto overscroll-contain'

type Project = Awaited<ReturnType<typeof project>>
type Folder = ReturnType<typeof folders> & { recent: string[] }

export function ProjectPicker({ current, busy, onBusy, onPick }: { current: string | null; busy: boolean; onBusy: (busy: boolean) => void; onPick: (project: Project) => void }) {
  const [path, setPath] = useState('')
  const [folder, setFolder] = useState<Folder>()
  const [value, setValue] = useState(current ?? '')
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  useEffect(() => () => {
    if (pending.current) {
      pending.current = false
      onBusy(false)
    }
  }, [onBusy])
  useEffect(() => {
    let active = true
    setFolder(undefined)
    setError('')
    read<Folder>('/api/projects?path=' + encodeURIComponent(path)).then(result => {
      if (active) setFolder(result)
    }, e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [path])
  async function pick(repo: string) {
    if (pending.current) return
    if (matchMedia('(pointer: fine)').matches) field.current?.focus({ preventScroll: true })
    pending.current = true
    onBusy(true)
    setError('')
    try {
      const project = await read<Project>('/api/projects?repo=' + encodeURIComponent(repo.trim()))
      if (pending.current) onPick(project)
    } catch (e) {
      if (pending.current) setError((e as Error).message)
    } finally {
      if (pending.current) {
        pending.current = false
        onBusy(false)
      }
    }
  }
  return <div className="grid min-w-0 gap-2 text-sm">
    <button type="button" className="picker-row text-muted-foreground" title={path || "Home"} disabled={!path || busy} onClick={() => setPath(path.split('/').slice(0,-1).join('/'))}>
      {path && <ArrowUp size={15} />}<span className="truncate">{path ? '~/' + path : 'Home'}</span>
    </button>
    {folder?.project && <Button size="sm" disabled={busy} onClick={() => pick(folder.project!)}>Use this project</Button>}
    <div className="max-h-[28dvh] overflow-auto">
      {!path && folder?.recent.map(repo => <button type="button" className="picker-row" disabled={busy} key={repo} title={repo} onClick={() => pick(repo)}><History size={15} /><span className="truncate">Recent · {repo}</span></button>)}
      {folder?.children.map(name => <button type="button" className="picker-row" disabled={busy} key={name} title={name} onClick={() => setPath(path ? path + '/' + name : name)}><Folder size={15} /><span className="truncate">{name}</span><ChevronRight size={14} className="ml-auto" /></button>)}
    </div>
    <form className="flex gap-1" onSubmit={e => { e.preventDefault(); void pick(value) }}>
      <Input ref={field} readOnly={busy} aria-label="Repo, a full path" placeholder="Or paste a folder path" value={value} onChange={e => setValue(e.target.value)} />
      <Button disabled={busy || !value.trim()} type="submit">Use</Button>
    </form>
    {busy && <p role="status">Reading project…</p>}
    {error && <p role="alert" className="text-warn">{error}</p>}
  </div>
}
