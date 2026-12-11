'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Copy, Plug } from 'lucide-react'
import type { Connected, ConnectSetup } from '@/lib/connect'
import { read, Refused, write } from '@/lib/client'
import { focusField } from '@/lib/dialog-focus'
import { useJudged } from '@/hooks/use-judged'
import { Button } from '@keystoneui/react/button'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Textarea } from '@keystoneui/react/textarea'

const PROFILE = /^[a-z0-9][a-z0-9_.-]{0,63}$/

/** What to do about a refusal, beside muster's own words for it. */
const HINTS: Record<string, string> = {
  not_served: 'The board is in a file here. Serve it with mu serve (or reach it through a tunnel), and give the URL the agent reaches it at.',
  insecure_url: 'Use https. On a private network such as a tailnet, start parade with MUSTER_INSECURE_HTTP=1.',
}

const when = (exp: number): string => new Date(exp * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * In the Agents list: brings in an agent session parade doesn't start (one in another repository, a teammate's,
 * one in the cloud). muster makes a token held to one channel and a prompt to paste into the session; the prompt
 * is shown here once and kept nowhere, and closing the dialog forgets it.
 */
export function Connect(props: { channels: string[]; here: string | null }) {
  const [open, setOpen] = useState(false)
  const [setup, setSetup] = useState<ConnectSetup | null>(null)
  const [channel, setChannel] = useState('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ reason: string; message: string } | null>(null)
  const [made, setMade] = useState<Connected | null>(null)
  const [revoked, setRevoked] = useState(false)
  const [copied, setCopied] = useState(false)
  const { judged, setJudged, onPointerDownCapture, onBlur } = useJudged()
  // Each field names its line under it, hint or error (`${id}-hint`), so a screen reader reads it with the field:
  // Keystone's Field links no ids itself.
  const ids = { channel: useId(), name: useId(), url: useId(), prompt: useId(), form: useId() }
  // Which opening of the dialog a request belongs to: one that answers after the dialog closed is not shown.
  const opening = useRef(0)

  useEffect(() => {
    if (!open) return
    let live = true
    read<ConnectSetup>('/api/connect').then((value) => {
      if (!live) return
      setSetup(value)
      setUrl((now) => now || value.url || '')
    }, () => live && setSetup({ url: null, taken: [] }))
    return () => {
      live = false
    }
  }, [open])

  const typed = name.trim().toLowerCase()
  const badName = typed !== '' && !PROFILE.test(typed)
  const showBad = judged && badName
  const taken = typed !== '' && !!setup?.taken.includes(typed)
  const where = channel || props.here || props.channels[0] || ''
  const ready = !!where && typed !== '' && !badName && !taken && !busy

  const close = () => {
    // The prompt holds the token: nothing of it outlives the dialog.
    opening.current++
    setOpen(false)
    setBusy(false)
    setMade(null)
    setRevoked(false)
    setCopied(false)
    setProblem(null)
    setName('')
    setJudged(false)
  }
  const make = async () => {
    // A tried submit judges the name, as leaving the field does.
    setJudged(true)
    if (!ready) return
    const mine = opening.current
    setBusy(true)
    setProblem(null)
    try {
      const connected = await write<Connected>('/api/connect', { do: 'connect', channel: where, name: typed, url: url.trim() })
      // Closed while it was being made: nobody saw the prompt, so its token is stopped rather than left working.
      if (mine !== opening.current) return void write('/api/connect', { do: 'revoke', id: connected.id }).catch(() => {})
      setMade(connected)
    } catch (error) {
      if (mine !== opening.current) return
      setProblem(error instanceof Refused ? { reason: error.reason, message: error.message } : { reason: 'unreachable', message: 'parade did not answer.' })
    }
    setBusy(false)
  }
  const revoke = async () => {
    if (!made || busy) return
    setBusy(true)
    try {
      await write('/api/connect', { do: 'revoke', id: made.id })
      setRevoked(true)
    } catch (error) {
      setProblem({ reason: 'revoke', message: error instanceof Error ? error.message : 'It was not revoked.' })
    }
    setBusy(false)
  }
  const copy = async () => {
    if (!made) return
    // Over plain http to another machine there is no clipboard here: the prompt stays selectable.
    // A refused write (no permission, or the page lost the focus) leaves it selected the same way.
    const select = () => (document.getElementById(ids.prompt) as HTMLTextAreaElement | null)?.select()
    if (!navigator.clipboard) return select()
    try {
      await navigator.clipboard.writeText(made.prompt)
      setCopied(true)
      setProblem((now) => (now?.reason === 'copy' ? null : now))
    } catch {
      select()
      setProblem({ reason: 'copy', message: 'It couldn’t be copied here. It’s selected, so copy it with your keyboard.' })
    }
  }

  return (
    <>
      <Button variant="outline" size="xs" className="connect-agent text-muted-foreground" onClick={() => { setJudged(false); setOpen(true) }}>
        <Plug data-icon="inline-start" /> Connect an agent
      </Button>
      <Modal open={open} onOpenChange={(next) => (next ? (setJudged(false), setOpen(true)) : close())}>
        <ModalContent className="sm:max-w-lg" initialFocus={focusField(ids.name, ids.prompt)} onPointerDownCapture={onPointerDownCapture}>
          <ModalHeader>
            <ModalTitle>{made ? `Paste this into ${made.profile}` : 'Connect an agent'}</ModalTitle>
            <ModalDescription>
              {made
                ? `It checks in, says hello in #${made.channel}, and answers when it’s mentioned or replied to.`
                : 'For an agent session parade doesn’t start: one in another repository, a teammate’s, or one in the cloud.'}
            </ModalDescription>
          </ModalHeader>

          {made ? (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={ids.prompt}>Prompt</FieldLabel>
                <Textarea id={ids.prompt} readOnly value={revoked ? '' : made.prompt} placeholder="Revoked." className="connect-prompt h-48 font-mono text-xs" onFocus={(event) => event.currentTarget.select()} aria-describedby={`${ids.prompt}-hint`} />
                <FieldDescription id={`${ids.prompt}-hint`}>
                  {revoked
                    ? `Revoked. ${made.profile}’s next command is refused.`
                    : `It holds a token, so whoever reads it can ${made.can[made.channel]?.join(', ') ?? 'read and post'} in #${made.channel} as ${made.profile} until ${when(made.exp)}, or until you revoke it.`}
                </FieldDescription>
              </Field>
              {problem && <FieldError>{problem.message}</FieldError>}
            </FieldGroup>
          ) : (
            <form id={ids.form} onSubmit={(event) => { event.preventDefault(); void make() }}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor={ids.channel}>Channel</FieldLabel>
                  <NativeSelect id={ids.channel} value={where} onChange={(event) => setChannel(event.target.value)} className="w-full">
                    {props.channels.map((path) => <NativeSelectOption key={path} value={path}>#{path}</NativeSelectOption>)}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={ids.name}>Name</FieldLabel>
                  <Input id={ids.name} value={name} onChange={(event) => setName(event.target.value)} onBlur={onBlur} placeholder="helper" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={showBad || taken} aria-describedby={`${ids.name}-hint`} />
                  {showBad ? <FieldError id={`${ids.name}-hint`}>Lowercase letters, numbers, “.”, “_” and “-”, starting with a letter or number.</FieldError>
                    : taken ? <FieldError id={`${ids.name}-hint`}>Parade starts “{typed}” itself. Give this one a name of its own.</FieldError>
                    : <FieldDescription id={`${ids.name}-hint`}>What it writes as. It reads in the channel, posts and reacts; nothing else.</FieldDescription>}
                </Field>
                <Field>
                  <FieldLabel htmlFor={ids.url}>Board URL</FieldLabel>
                  <Input id={ids.url} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://board.example/api/board" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="url" aria-describedby={`${ids.url}-hint`} />
                  <FieldDescription id={`${ids.url}-hint`}>Where the agent reaches the board, as <code>mu serve</code> printed it. Parade doesn’t check it.</FieldDescription>
                </Field>
                {problem && (
                  <FieldError className="connect-problem">
                    {problem.message}
                    {HINTS[problem.reason] && <> {HINTS[problem.reason]}</>}
                  </FieldError>
                )}
              </FieldGroup>
            </form>
          )}

          <ModalFooter>
            {made ? (
              <>
                {!revoked && <Button variant="outline" isLoading={busy} onClick={() => void revoke()}>Revoke</Button>}
                {!revoked && <Button variant="outline" onClick={() => void copy()}><Copy data-icon="inline-start" /> {copied ? 'Copied' : 'Copy'}</Button>}
                <Button onClick={close}>Done</Button>
              </>
            ) : (
              <Button type="submit" form={ids.form} disabled={!ready}>{busy ? 'Making…' : 'Make the prompt'}</Button>
            )}
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  )
}
