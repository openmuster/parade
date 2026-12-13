'use client'

import { useState } from 'react'
import { Textarea } from '@keystoneui/react/textarea'
import { Button } from '@/components/parade/button'
import { write } from '@/lib/client'
import { options } from '@/lib/conflict-options'
import type { Choice, Conflict } from '@/lib/conflicts'

type Props = {
  job: string
  digest: string
  conflict: Conflict
  disabled: boolean
  merged: boolean
  apply: (choice: Choice, text: string) => void
}

export function ConflictEditor({job, digest, conflict:c, disabled, merged, apply}: Props) {
  const [draft, setDraft] = useState<{choice:Choice; text:string}>()
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const locked = disabled || waiting
  async function suggest() {
    setWaiting(true)
    setError('')
    try {
      const result = await write<{text:string}>('/api/jobs/swarm', {job,digest,action:'suggest',conflict:c.id})
      setDraft({choice:'ai',text:result.text})
    } catch (e) { setError(e instanceof Error ? e.message : 'Try again.') }
    finally { setWaiting(false) }
  }
  return <details open={!c.resolution} className="@container rounded-lg border px-3 py-2">
    <summary className="cursor-pointer wrap-anywhere text-xs">
      <code>{c.path}</code> · line {c.line} · {c.resolution?'Resolved':'Conflict'}
    </summary>
    <div className="mt-3 grid gap-2 @min-[560px]:grid-cols-3">
      {[[ 'Original',c.base ],[c.others?c.left:'Ours · '+c.left,c.ours],[c.others?c.right:'Theirs · '+c.right,c.theirs],...c.others?.map(v=>[v.label,v.text])??[]].map(([label,value])=>
        <div key={label} className="min-w-0">
          <div className="mb-1 text-xs text-muted-foreground">{label}</div>
          <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 text-xs">{value || '∅'}</pre>
        </div>)}
    </div>
    {c.resolution && <div className="mt-2 text-xs">Applied by owner · {new Date(c.resolution.appliedAt).toLocaleString()}
      <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2">{c.resolution.text || '∅'}</pre>
    </div>}
    {!merged && <>
      <div className="mt-3 flex flex-wrap gap-1">
        {options(c).map(({choice,label,text})=>
          <Button key={choice} size="sm" variant="outline" aria-pressed={draft?.choice===choice} disabled={locked}
            onClick={()=>setDraft({choice,text})}>Keep {label}</Button>)}
        <Button size="sm" variant="secondary" disabled={locked} onClick={suggest}>{waiting?'Asking Claude…':'Resolve with AI'}</Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">AI sends the swarm briefs and all versions above to Claude · up to $1</p>
      {error && <p role="alert">{error}</p>}
      {draft && <div className="mt-3 space-y-2">
        <label className="block text-xs">{draft.choice==='ai'?'Claude’s suggestion':'Result'}
          <Textarea aria-label="Resolution text" className="mt-1 min-h-20 font-mono" value={draft.text} disabled={locked}
            onChange={e=>setDraft({choice:'custom',text:e.target.value})}/>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button disabled={locked} onClick={()=>apply(draft.choice,draft.text)}>Apply resolution</Button>
          <Button variant="ghost" disabled={locked} onClick={()=>setDraft(undefined)}>Cancel</Button>
        </div>
        <p className="text-xs text-muted-foreground">Your choice overrides worker instructions for these lines and resets review. Your branch stays unchanged.</p>
      </div>}
    </>}
  </details>
}
