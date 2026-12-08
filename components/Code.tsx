'use client'

import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockLine } from '@/components/ui/code-block'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'

/**
 * Fenced code in a message. shiki colours it once the language loads (as text: every token is a span React
 * fills, never markup), and a language it doesn't list stays plain. The copy button sits inside a channel's
 * row, which opens its thread on a click, so its click stops there.
 */
export function Code({ text, lang }: { text: string; lang: string }) {
  const lines = useHighlightedCode(text, lang)
  return (
    <CodeBlock className="my-2 whitespace-normal">
      <CodeBlockActions>
        <CodeBlockCopyButton value={text} onClick={(event) => event.stopPropagation()} />
      </CodeBlockActions>
      <CodeBlockContent>
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}
