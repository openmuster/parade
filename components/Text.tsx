import { Fragment } from 'react'
import type { Message } from '@openmuster/muster'
import { blockCard, blockOf } from '@/lib/cards'
import type { Member } from '@/lib/roster'
import { tokens } from '@/lib/text'
import { whoIsId } from './bits'
import { Block } from './cards/Block'
import { Card } from './cards/Card'
import { Code } from './Code'

/**
 * A message's text. Every piece is drawn as text by React: nothing a message says is ever markup here. With
 * `cards` (the owner's own words: lib/message.ts), a json-render fence is drawn as a card of parade's own pieces.
 * A fence muster read as one of the message's typed `blocks` is drawn as that block's fields, for anyone.
 * Only the people in `mentions`, as the board settled them, are drawn as names: any other `@[id]` is text.
 */
export function Text({ text, mentions, members, cards = false, blocks = [] }: { text: string; mentions: readonly string[]; members: Member[]; cards?: boolean; blocks?: Message['blocks'] }) {
  return (
    <>
      {tokens(text, { cards, mentions }).map((token, index) => {
        switch (token.kind) {
          case 'text':
            return <Fragment key={index}>{token.text}</Fragment>
          case 'code':
            return <code key={index}>{token.text}</code>
          case 'block': {
            const block = blockOf(token.lang, token.text, blocks)
            const card = block && blockCard(block)
            return card ? <Block key={index} card={card} /> : <Code key={index} text={token.text} lang={token.lang} />
          }
          case 'card':
            return <Card key={index} spec={token.spec} fallback={<Code text={token.text} lang="json" />} />
          case 'link':
            return <a key={index} href={token.url} target="_blank" rel="noreferrer noopener" onClick={(event) => event.stopPropagation()}>{token.url}</a>
          case 'mention': {
            const person = whoIsId(token.id, members)
            // Its ground is the name's own colour, made dark and quiet at one lightness: solid, so it reads the same on
            // a bubble, a card or the page, where a see-through tint turned grey.
            return <span key={index} className="mention rounded-md bg-[oklch(from_var(--name,var(--foreground))_0.34_calc(c*0.35)_h)] px-[5px] py-px font-medium text-(--name,var(--foreground))" style={{ '--name': person.colour ?? undefined } as React.CSSProperties}>@{person.name}</span>
          }
        }
      })}
    </>
  )
}
