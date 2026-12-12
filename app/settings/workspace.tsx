'use client'

import { useEffect, useState } from 'react'
import { Check, RefreshCw } from 'lucide-react'
import { read, write } from '@/lib/client'
import { DURATION, MODEL_ID } from '@/lib/card-rules'
import type { Preferences } from '@/lib/workspace'
import { Button } from '@/components/parade/button'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Input } from '@keystoneui/react/input'

type Status = { providers?: Record<string,{ready:boolean;note:string}>; service: { board: string } | null; settings: Preferences; configured: boolean; online: boolean; managed: boolean; checks: Record<string, boolean>; apiKey: boolean }
export function Workspace() {
  const [status, setStatus] = useState<Status>()
  const [invalid, setInvalid] = useState<'model' | 'timeout'>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function refresh() {
    setBusy(true)
    setNotice('')
    setError('')
    try { setStatus(await read<Status>('/api/workspace')) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])
  async function submit(body: object) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await write('/api/workspace', body)
      if ('reconnect' in body) {
        setNotice('Reconnecting…')
        for (let attempt = 0; attempt < 10; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 600))
          const next = await read<Status>('/api/workspace')
          setStatus(next)
          if (next.online) { setNotice(''); return }
        }
        setNotice('Still offline. Refresh to check again.')
      } else {
        setStatus(await read<Status>('/api/workspace'))
        setNotice('Saved for future work. Running tasks keep their approved settings.')
      }
    } catch (e) { setNotice(''); setError((e as Error).message) }
    finally { setBusy(false) }
  }
  const settings = status?.settings
  return <section id="agents" className="my-6 space-y-4 rounded-xl border bg-panel p-4 text-sm sm:p-5">
    <div className="flex flex-wrap items-center gap-3">
      <div className="mr-auto">
        <h2 className="text-lg font-semibold">Agent settings</h2>
        <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {status && <span aria-hidden className={status.online ? 'size-2 rounded-full bg-success' : 'size-2 rounded-full bg-warn'} />}
          {status ? status.online ? 'Host online' : 'Host offline' : error ? 'Host status unavailable' : 'Checking host…'}
        </span>
      </div>
      {status?.managed && !status.online && <Button disabled={busy} onClick={() => submit({ reconnect: true })}>Reconnect</Button>}
      <Button variant="outline" aria-label="Refresh" title="Refresh" className="max-sm:size-(--ks-control-md) max-sm:p-0" disabled={busy} onClick={refresh}>
        <RefreshCw aria-hidden /><span className="max-sm:hidden">Refresh</span>
      </Button>
    </div>
    {!status && !error && <div aria-hidden className="h-96 rounded-lg bg-muted" />}
    {status && settings && <>
      {status.service && <div className="rounded-lg bg-muted p-3 [overflow-wrap:anywhere]">
        <h3 className="font-medium">Local service · {status.service.board}</h3>
        <p className="mt-1 text-muted-foreground">Starts when you sign in to this Mac. You can close the browser while agents work.</p>
        <p className="mt-1 text-muted-foreground">Bookmark <a className="underline underline-offset-2" href="/">Parade</a> to return. For a new browser, open the private Parade shortcut in Finder.</p>
      </div>}
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {Object.entries(status.checks).map(([name, ready]) => (
          <li key={name} className="flex items-center gap-1">
            {ready && <Check size={15} aria-hidden className="text-success-text" />}
            {name}<span className={ready ? 'sr-only' : 'text-warn'}>{ready ? 'Installed' : 'Missing'}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">{Object.entries(status.providers ?? {}).map(([name,p]) => <span key={name} className={p.ready ? 'text-muted-foreground' : 'text-warn'}>{name} · {p.note}</span>)}</div>
      <p className="text-muted-foreground">Claude plans and reviews. Choose workers on the proposal. {status.apiKey ? 'An API key is configured.' : 'Uses your local Claude sign-in.'} New work starts sandboxed. Full access requires approval each time.</p>
      <form key={JSON.stringify(settings)} onChange={() => { setInvalid(undefined); setNotice(''); setError('') }} aria-busy={busy} onSubmit={event => {
        event.preventDefault()
        const data = Object.fromEntries(new FormData(event.currentTarget))
        const field = data.model && !MODEL_ID.test(String(data.model)) ? 'model'
          : !DURATION.test(String(data.timeout)) || parseInt(String(data.timeout)) <= 0 ? 'timeout' : undefined
        setInvalid(field)
        if (field) {
          event.currentTarget.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus()
          return
        }
        void submit({ settings: { ...data, maxRuns: Number(data.maxRuns), budget: Number(data.budget) } })
      }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="grid min-w-0 content-start gap-1.5">
            <label className="grid min-w-0 content-start gap-1.5">Worker model<Input name="model" aria-invalid={invalid === 'model'} aria-describedby={invalid === 'model' ? 'model-error' : undefined} defaultValue={settings.model} placeholder="Claude default" /></label>
            {invalid === 'model' && <p id="model-error" className="text-sm text-destructive" role="alert">Start with a letter or digit. Use up to 100 letters, digits, dots, underscores or hyphens.</p>}
          </div>
          <label className="grid min-w-0 content-start gap-1.5">Budget per task ($)<Input name="budget" type="number" min="0.01" max="10000" step="0.01" required defaultValue={settings.budget} /></label>
          <div className="grid min-w-0 content-start gap-1.5">
            <label className="grid min-w-0 content-start gap-1.5">Time per task<Input name="timeout" aria-invalid={invalid === 'timeout'} aria-describedby={invalid === 'timeout' ? 'timeout-error' : undefined} defaultValue={settings.timeout} required placeholder="45m" /></label>
            {invalid === 'timeout' && <p id="timeout-error" className="text-sm text-destructive" role="alert">Enter a positive time such as 45m. Use s, m, h or d.</p>}
          </div>
          <label className="grid min-w-0 content-start gap-1.5">Concurrent workers<Input name="maxRuns" type="number" min="1" max="12" required defaultValue={settings.maxRuns} /></label>
          <label className="grid min-w-0 content-start gap-1.5">Send questions to<NativeSelect className="w-full min-w-0" aria-label="Send questions to" name="questions" defaultValue={settings.questions}><NativeSelectOption value="lead">Lead first</NativeSelectOption><NativeSelectOption value="owner">Me directly</NativeSelectOption></NativeSelect></label>
          <Button className="self-end sm:justify-self-end" type="submit" disabled={busy}>Save agent settings</Button>
        </fieldset>
      </form>
      {!status.online && !status.managed && <p>This page has no managed agent host. Open your local Parade workspace to run agents.</p>}
    </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
