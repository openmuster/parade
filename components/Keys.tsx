'use client'

import { Fragment, useMemo } from 'react'
import { onMac, SHORTCUTS, strokeLabel, WRITING } from '@/lib/keys'
import { Kbd } from '@keystoneui/react/kbd'
import { Modal, ModalContent, ModalDescription, ModalHeader, ModalTitle } from '@keystoneui/react/modal'

/** The sheet of shortcuts: what works, as lib/keys.ts maps it, in this computer's own keys. */
export function KeySheet(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const mac = useMemo(() => (typeof navigator === 'undefined' ? true : onMac()), [])
  return (
    <Modal open={props.open} onOpenChange={props.onOpenChange}>
      <ModalContent overlayClassName="keys-overlay" className="keys sm:max-w-md">
        <ModalHeader>
          <ModalTitle>Keyboard shortcuts</ModalTitle>
          <ModalDescription>In a text box only {mac ? '⌘K and ⌘/' : 'Ctrl+K and Ctrl+/'} work, and Escape in a thread. Every other key there is yours.</ModalDescription>
        </ModalHeader>
        {[...SHORTCUTS, WRITING].map((group) => (
          <section key={group.title} className="grid gap-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{group.title}</h3>
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5">
              {group.rows.map((row) => (
                <Fragment key={row.what}>
                  <dt>{row.what}</dt>
                  <dd className="flex gap-1">
                    {row.strokes.map((stroke) => (
                      <Kbd key={strokeLabel(stroke, mac)}>{strokeLabel(stroke, mac)}</Kbd>
                    ))}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      </ModalContent>
    </Modal>
  )
}
