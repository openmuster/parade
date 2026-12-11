'use client'

import { useEffect, useState } from 'react'
import { read } from '@/lib/client'
import { Button } from './parade/button'
import { Input } from '@keystoneui/react/input'
import type { project, folders } from '@/lib/projects'

type Project = ReturnType<typeof project>
type Folder = ReturnType<typeof folders> & { recent: string[] }

export function ProjectPicker({ current, onPick }: { current: string | null; onPick: (project: Project) => void }) {
  const [path, setPath] = useState('')
  const [folder, setFolder] = useState<Folder>()
  const [value, setValue] = useState(current ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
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
    if (busy) return
    setBusy(true)
    try { onPick(await read<Project>('/api/projects?repo=' + encodeURIComponent(repo.trim()))) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="grid min-w-0 gap-2 text-sm">
    <button className="truncate text-left text-muted-foreground" disabled={!path} onClick={() => setPath(path.split('/').slice(0,-1).join('/'))}>
      {path ? '↑ ~/' + path : 'Home'}
    </button>
    {folder?.project && <Button size="sm" disabled={busy} onClick={() => pick(folder.project!)}>Use this project</Button>}
    <div className="max-h-[28dvh] overflow-auto">
      {!path && folder?.recent.map(repo => <button className="block w-full truncate rounded p-2 text-left hover:bg-muted" key={repo} title={repo} onClick={() => pick(repo)}>Recent · {repo}</button>)}
      {folder?.children.map(name => <button className="block w-full truncate rounded p-2 text-left hover:bg-muted" key={name} onClick={() => setPath(path ? path + '/' + name : name)}>{name} ›</button>)}
    </div>
    <form className="flex gap-1" onSubmit={e => { e.preventDefault(); void pick(value) }}>
      <Input aria-label="Repo, a full path" placeholder="Or paste a folder path" value={value} onChange={e => setValue(e.target.value)} />
      <Button disabled={busy || !value.trim()} type="submit">Use</Button>
    </form>
    {error && <p role="alert" className="text-warn">{error}</p>}
  </div>
}
