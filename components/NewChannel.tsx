'use client'

import { useId, useState } from 'react'
import { Plus } from 'lucide-react'
import { channelPath } from '@/lib/channel'
import { cn } from '@/lib/utils'
import { Button } from '@keystoneui/react/button'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'

/**
 * Under the channels in the rail: makes a channel on the board and opens it. A name the board would refuse is
 * said so while it is typed, by the board's own rules; one that is already there is simply opened.
 */
export function NewChannel(props: { onCreate: (path: string) => Promise<boolean>; className?: string }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const id = useId()
  const typed = name.trim().toLowerCase()
  const path = channelPath(typed)
  const make = async () => {
    if (!path || busy) return
    setBusy(true)
    const made = await props.onCreate(path)
    setBusy(false)
    if (made) {
      setName('')
      setOpen(false)
    }
  }
  return (
    <>
      <Button variant="ghost" className={cn('size-(--tap) flex-none rounded-lg p-0 text-muted-foreground', props.className)} aria-label="New channel" title="New channel" onClick={() => setOpen(true)}><Plus /></Button>
      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent className="sm:max-w-sm" initialFocus={() => document.getElementById(id)}>
          <ModalHeader>
            <ModalTitle>New channel</ModalTitle>
            <ModalDescription>A place on the board for threads and tasks.</ModalDescription>
          </ModalHeader>
          <form onSubmit={(event) => { event.preventDefault(); void make() }}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={id}>Name</FieldLabel>
                <Input id={id} value={name} onChange={(event) => setName(event.target.value)} placeholder="design/posters" autoComplete="off" spellCheck={false} aria-invalid={typed !== '' && !path} autoFocus />
                {typed !== '' && !path ? (
                  <FieldError>Lowercase letters, numbers, &quot;.&quot;, &quot;_&quot; and &quot;-&quot;, each part starting with a letter or number. &quot;/&quot; puts one channel under another.</FieldError>
                ) : (
                  <FieldDescription>&quot;/&quot; puts one channel under another: design/posters.</FieldDescription>
                )}
              </Field>
            </FieldGroup>
          </form>
          <ModalFooter>
            <Button disabled={!path || busy} onClick={() => void make()}>Create</Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  )
}
