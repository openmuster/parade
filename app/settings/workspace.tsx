'use client'

import { useEffect, useState } from 'react'
import { read, write } from '@/lib/client'
import type { Preferences } from '@/lib/workspace'
import { Button } from '@/components/parade/button'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Input } from '@keystoneui/react/input'

type Status = { settings: Preferences; configured: boolean; online: boolean; managed: boolean; checks: Record<string, boolean>; apiKey: boolean }
export function Workspace() {
  const [status, setStatus] = useState<Status>()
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
  return <section id="agents" className="my-6 space-y-4 rounded-xl border bg-panel p-5 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="mr-auto text-lg font-semibold">{status?.configured === false ? 'Set up your agents' : 'Agent settings'}</h2>
      {status && <span role="status">{status.online ? 'Host online' : 'Host offline'}</span>}
      {status?.managed && !status.online && <Button disabled={busy} onClick={() => submit({ reconnect: true })}>Reconnect</Button>}
      <Button variant="outline" disabled={busy} onClick={refresh}>Refresh</Button>
    </div>
    {status && settings && <>
      <div className="flex flex-wrap gap-3">{Object.entries(status.checks).map(([name, ready]) => <span key={name} className={ready ? '' : 'text-warn'}>{name} · {ready ? 'Installed' : 'Missing'}</span>)}</div>
      <p className="text-muted-foreground">Claude Code runs the lead and workers. {status.apiKey ? 'An API key is configured.' : 'Uses your local Claude sign-in. You can also add a key in Parade for Mac.'} New work starts sandboxed. Full access requires approval each time.</p>
      <form key={JSON.stringify(settings)} onChange={() => { setNotice(''); setError('') }} className="grid gap-4 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault()
        const data = Object.fromEntries(new FormData(event.currentTarget))
        void submit({ settings: { ...data, maxRuns: Number(data.maxRuns), budget: Number(data.budget) } })
      }}>
        <label className="grid min-w-0 gap-1.5">Worker model<Input name="model" defaultValue={settings.model} placeholder="Claude default" /></label>
        <label className="grid min-w-0 gap-1.5">Budget per task ($)<Input name="budget" type="number" min="0.01" max="10000" step="0.01" required defaultValue={settings.budget} /></label>
        <label className="grid min-w-0 gap-1.5">Time per task<Input name="timeout" defaultValue={settings.timeout} required placeholder="45m" /></label>
        <label className="grid min-w-0 gap-1.5">Concurrent workers<Input name="maxRuns" type="number" min="1" max="12" required defaultValue={settings.maxRuns} /></label>
        <label className="grid min-w-0 gap-1.5">Send questions to<NativeSelect aria-label="Send questions to" name="questions" defaultValue={settings.questions}><NativeSelectOption value="lead">Lead first</NativeSelectOption><NativeSelectOption value="owner">Me directly</NativeSelectOption></NativeSelect></label>
        <Button className="self-end sm:justify-self-end" type="submit" disabled={busy}>Save agent settings</Button>
      </form>
      {!status.online && !status.managed && <p>Open Parade for Mac to start the local service.</p>}
    </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
