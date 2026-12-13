'use client'

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/parade/button'
import { write } from '@/lib/client'
import type { Combined } from '@/lib/swarm-review'

export function SwarmReview({ job }: { job: string }) {
  const [data, setData] = useState<Combined>()
  const [compare,split]=useState(false)
  const [confirm,ask]=useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [seen, setSeen] = useState<string[]>([])
  const request = useCallback(async (action: 'load' | 'review' | 'approve' | 'check' | 'merge', digest?: string) => {
    ask(false)
    setBusy(action)
    setError('')
    try {
      const result = await write<Combined>('/api/jobs/swarm', { job, action, digest })
      if (result.digest !== digest) setSeen([])
      setData(result)
    } catch (e) { setError(e instanceof Error ? e.message : 'Refresh the diff.') }
    finally { setBusy('') }
  }, [job])
  useEffect(() => { void request('load') }, [request])
  const review = data?.review
  return <section aria-label="Combined review" className="border-b px-4 py-3 text-sm">
    <header className="flex items-center justify-between">
      <strong>{data?.briefs.length===1?'Agent diff':'Combined diff'}</strong>
      <Button size="icon-sm" variant="ghost" disabled={!!busy} aria-label="Refresh combined diff" onClick={() => request('load', data?.digest)}><RefreshCw size={14}/></Button>
    </header>
    {data && <div key={data.digest} className="space-y-2">
      <p className="text-xs text-muted-foreground">{data.briefs.length} {data.briefs.length===1?'worker':'workers'} · {seen.length}/{data.files.length} {data.files.length===1?'file':'files'} opened · base {data.base.slice(0,8)}</p>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span>{data.checks ? data.checks+(data.checks===1?' task check passed':' task checks passed'):'No task checks specified'}</span>
        <Button size="sm" variant="ghost" aria-pressed={compare} onClick={()=>split(!compare)}>Before / after</Button>
      </div>
      {data.files.map(f => <details key={f.path} onToggle={e => {
        if (e.currentTarget.open) setSeen(old => old.includes(f.path) ? old : [...old, f.path])
      }}>
        <summary className="cursor-pointer rounded-md py-1 hover:bg-muted">
          <span className="text-xs text-muted-foreground" title={f.tip}>#{f.task} </span>
          <code className="wrap-anywhere">{f.path}</code> <span className="text-green-600 dark:text-green-400">+{f.added}</span> <span className="text-destructive">−{f.removed}</span>
        </summary>
        {compare ? <Split patch={f.patch}/> : <pre className="overflow-auto rounded-md bg-muted p-2 text-xs">{f.patch.split('\n').map((line,i) =>
          <span key={i} className={line.startsWith('+') ? 'text-green-700 dark:text-green-400' : line.startsWith('-') ? 'text-destructive' : ''}>{line}{'\n'}</span>)}</pre>}
      </details>)}
      {review ? <>
        <strong className="block">{review.pass ? 'Claude passed this diff' : 'Claude requested changes'}</strong>
        <p className="whitespace-pre-wrap wrap-anywhere">{review.findings}</p>
        {review.pass && !review.merged && <div className="space-y-1">
          <Button variant="outline" disabled={!!busy} onClick={()=>request('check',data.digest)}>Check integration</Button>
          {review.tree && <p className="text-xs">Checked merge conflicts, whitespace and file contents · {review.tree.slice(0,8)}</p>}
        </div>}
        {review.approvedAt ? <>
          <p role="status">Approved · {new Date(review.approvedAt).toLocaleString()} · {review.merged?'Merged locally '+review.merged.slice(0,8):'No merge performed'}</p>
          {review.tree && !review.merged && data.target && (confirm ? <div className="space-y-2">
            <p className="break-all">Update {data.target} from {data.base.slice(0,8)} with {data.files.length} {data.files.length===1?'file':'files'}? Local only.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!!busy} onClick={()=>request('merge',data.digest)}>Confirm local merge</Button>
              <Button variant="ghost" onClick={()=>ask(false)}>Cancel</Button>
            </div>
          </div>:<Button disabled={!!busy} onClick={()=>ask(true)}>Merge into {data.target}</Button>)}
        </> :
          review.pass && <>
            <Button disabled={!!busy || seen.length !== data.files.length} onClick={() => request('approve', data.digest)}>{data.briefs.length===1?'Approve diff':'Approve combined diff'}</Button>
            <p className="text-xs text-muted-foreground">Open every file to approve. Merging is separate.</p>
          </>}
      </> : <>
        <Button disabled={!!busy} onClick={() => request('review', data.digest)}>Review with Claude</Button>
        <p className="text-xs text-muted-foreground">Sends the task briefs and diff to Claude for read-only review · up to $1</p>
      </>}
    </div>}
    {busy && <p role="status">{busy === 'review' ? 'Claude is reviewing all files…' : 'Checking branches…'}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}

function Split({patch}:{patch:string}){
  const lines=patch.split('\n')
  const hunks=lines.slice(lines.findIndex(s=>s.startsWith('@@')))
  return <div className="grid gap-2 sm:grid-cols-2">{['Before','After'].map((side,i)=>
    <div key={side} className="min-w-0"><strong className="text-xs">{side}</strong>
      <pre className="overflow-auto rounded-md bg-muted p-2 text-xs">{hunks.filter(s=>!s.startsWith(i?'-':'+')).map((s,k)=>
        <span key={k} className={s.startsWith('+')?'text-success-text':s.startsWith('-')?'text-destructive':''}>{s}{'\n'}</span>)}</pre>
    </div>)}</div>
}
