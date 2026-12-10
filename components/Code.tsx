'use client'

import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from '@keystoneui/react/code-block'
import { useHighlightedCode } from '@keystoneui/react/use-highlighted-code'

/**
 * Fenced code in a message, on Keystone UI's CodeBlock. Shiki colours it once the language loads (as text: every
 * token is a span React fills, never markup), and a language it doesn't list stays plain. The copy button sits
 * inside a channel's row, which opens its thread on a click, so its click stops there.
 */
export function Code({ text, lang }: { text: string; lang: string }) {
  const lines = useHighlightedCode(text, lang)
  return (
    <CodeBlock className="my-2" code={text}>
      <CodeBlockHeader>
        <CodeBlockTitle>{lang || 'text'}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton onClick={(event) => event.stopPropagation()} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent lines={lines} />
    </CodeBlock>
  )
}
