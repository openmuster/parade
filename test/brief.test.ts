import { describe, expect, it } from 'vitest'
import { briefOf, splitTitle, titleOf } from '../lib/brief.ts'

// A task's text: a title line, a blank line, then the body's lines.
describe('a task\'s brief', () => {
  it('reads the title apart from the body, line by line', () => {
    const text = 'Add a search box to the recipes page\n\nWhy: readers cannot find a dish by name.\nDone when: typing a name filters the list.\nWhere: web/search'
    expect(briefOf(text)).toEqual({ title: 'Add a search box to the recipes page', body: ['Why: readers cannot find a dish by name.', 'Done when: typing a name filters the list.', 'Where: web/search'] })
    expect(titleOf(text)).toBe('Add a search box to the recipes page')
  })

  it('takes a text of one line as a title with no body', () => {
    expect(briefOf('Fix the login redirect')).toEqual({ title: 'Fix the login redirect', body: [] })
  })

  it('takes the body straight after the title when there is no blank line', () => {
    expect(briefOf('Title\nWhy: because')).toEqual({ title: 'Title', body: ['Why: because'] })
  })

  it('keeps one blank line between paragraphs, and none at the ends', () => {
    expect(briefOf('\n\n  Title  \n\n\nfirst\n\n\n\nsecond\n\n')).toEqual({ title: 'Title', body: ['first', '', 'second'] })
  })

  it('keeps a body line\'s own indent, and reads Windows line ends', () => {
    expect(briefOf('Title\r\n\r\n- a\r\n  - b')).toEqual({ title: 'Title', body: ['- a', '  - b'] })
  })

  it('reads a cut brief (the board sends a card the start of one) to where it was cut', () => {
    expect(briefOf('Title\n\nWhy: a long reas…')).toEqual({ title: 'Title', body: ['Why: a long reas…'] })
  })

  it('says nothing for empty text', () => {
    expect(briefOf('')).toEqual({ title: '', body: [] })
    expect(briefOf('\n  \n')).toEqual({ title: '', body: [] })
  })
})

describe('a task that opens with a fenced block', () => {
  it('has no title in its brief, the whole block its body, and its first line of code for a title elsewhere', () => {
    const text = '```sh\nnpm run build\n```\n\nWhy: it fails'
    expect(briefOf(text)).toEqual({ title: '', body: ['```sh', 'npm run build', '```', '', 'Why: it fails'] })
    expect(titleOf(text)).toBe('npm run build')
    expect(titleOf('```\n```')).toBe('')
  })
})

describe('a task\'s first message, split at its title', () => {
  it('keeps everything after the title as written, less the blank lines before it', () => {
    expect(splitTitle('Title\n\nWhy: x\n\n```\ncode\n\n\nmore\n```')).toEqual({ title: 'Title', rest: 'Why: x\n\n```\ncode\n\n\nmore\n```' })
  })

  it('has no rest for one line, and nothing for nothing', () => {
    expect(splitTitle('  just a title  ')).toEqual({ title: 'just a title', rest: '' })
    expect(splitTitle('\n\n')).toEqual({ title: '', rest: '' })
  })

  it('never cuts a fenced block from its first line: a text that opens with one has no title', () => {
    expect(splitTitle('```ts\nconst a = 1\n```\nafter')).toEqual({ title: '', rest: '```ts\nconst a = 1\n```\nafter' })
    expect(splitTitle('\n  ~~~\nraw\n~~~\n')).toEqual({ title: '', rest: '  ~~~\nraw\n~~~' })
  })

  it('keeps one long line whole as the title, for the row to clamp', () => {
    const long = 'word '.repeat(400).trim()
    expect(splitTitle(long)).toEqual({ title: long, rest: '' })
  })

  it('keeps a mention in the title whole, for the page to draw', () => {
    expect(splitTitle('Ask @[local:user:ada+claude] to look\n\nWhy: it broke')).toEqual({ title: 'Ask @[local:user:ada+claude] to look', rest: 'Why: it broke' })
  })
})
