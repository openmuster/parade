'use client'

import { useEffect, useState } from 'react'
import { read, write } from '@/lib/client'
import type { Preferences } from '@/lib/workspace'
import { Button } from '@/components/parade/button'
import { Input } from '@keystoneui/react/input'

type Status = { settings: Preferences; configured: boolean; online: boolean; managed: boolean; checks: Record<string, boolean>; apiKey: boolean }
export function Workspace() {
  const [status, setStatus] = useState<Status>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = () => read<Status>('/api/workspace').then(setStatus, e => setNotice(e.message))
  useEffect(() => { void refresh() }, [])
  async function submit(body: object) {
    setBusy(true)
    setNotice('')
    try {
      await write('/api/workspace', body)
      if ('reconnect' in body) {
        setNotice('Reconnecting…')
        await new Promise(resolve => setTimeout(resolve, 3000))
      } else setNotice('Saved for future work. Running tasks keep their approved settings.')
      await refresh()
      if ('reconnect' in body) setNotice('Check the service status above. Refresh if startup takes longer.')
    } catch (e) { setNotice((e as Error).message) }
    finally { setBusy(false) }
  }
  const settings = status?.settings
  return <section id="agents" className="my-6 space-y-4 rounded-xl border bg-panel p-5 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="mr-auto text-lg font-semibold">{status?.configured === false ? 'Set up your agents' : 'Agent settings'}</h2>
      {status && <span role="status">{status.online ? 'Host online' : 'Host offline'}</span>}
      {status?.managed && !status.online && <Button disabled={busy} onClick={() => submit({ reconnect: true })}>Reconnect</Button>}
      <Button variant="outline" onClick={refresh}>Refresh</Button>
    </div>
    {status && settings && <>
      <div className="flex flex-wrap gap-3">{Object.entries(status.checks).map(([name, ready]) => <span key={name} className={ready ? '' : 'text-warn'}>{name} · {ready ? 'Installed' : 'Missing'}</span>)}</div>
      <p className="text-muted-foreground">Claude Code runs the lead and workers. {status.apiKey ? 'An API key is configured.' : 'Uses your local Claude sign-in. You can also add a key in Parade for Mac.'} New work starts sandboxed. Full access requires approval each time.</p>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault()
        const data = Object.fromEntries(new FormData(event.currentTarget))
        void submit({ settings: { ...data, maxRuns: Number(data.maxRuns), budget: Number(data.budget) } })
      }}>
        <label>Worker model<Input name="model" defaultValue={settings.model} placeholder="Claude default" /></label>
        <label>Budget per task ($)<Input name="budget" type="number" min="0.01" max="10000" step="0.01" required defaultValue={settings.budget} /></label>
        <label>Time per task<Input name="timeout" defaultValue={settings.timeout} required placeholder="45m" /></label>
        <label>Concurrent workers<Input name="maxRuns" type="number" min="1" max="12" required defaultValue={settings.maxRuns} /></label>
        <label>Send questions to<select className="ml-3 rounded border bg-panel p-2" name="questions" defaultValue={settings.questions}><option value="lead">Lead first</option><option value="owner">Me directly</option></select></label>
        <Button className="justify-self-end" type="submit" disabled={busy}>Save agent settings</Button>
      </form>
      {!status.online && !status.managed && <p>Open Parade for Mac to start the local service.</p>}
    </>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
