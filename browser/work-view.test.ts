// The work view (spec section 7): a work's thread beside its tasks, each in its state with its one main action, and
// the rail's Work list. The page runs under `next dev` on a board in a temporary folder, as browser/proposal.test.ts
// runs it. GET /api/jobs and POST /api/act are answered here (Playwright's page.route), so each state can be drawn
// without running work: test/jobs-list.test.ts and test/job-act.test.ts test the routes themselves.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser, type Page, type Route } from 'playwright'
import { board, type Board } from '@openmuster/muster'
import type { WorkSummary, WorkTask } from '../lib/work-state.ts'

const ROOT = join(import.meta.dirname, '..')

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })

let dir: string
let url: string
let server: ChildProcess
let team: Board
let me: string
let browser: Browser
let channel: string
let root: number
const problems: string[] = []

const KEY = 'browser-key-0123456789abcdef'
const JOB = 'job-mz1a2b-abcd'

/** Opens the page at `path`; `before` runs first, to set up its routes before the page asks anything. */
async function open(path: string, keyed = true, before: (page: Page) => void = () => undefined, hasTouch = false): Promise<Page> {
  const context = await browser.newContext({ hasTouch, viewport: { width: 1400, height: 1000 } })
  if (keyed) await context.addCookies([{ name: 'parade_key', value: KEY, url }])
  const page = await context.newPage()
  page.on('close', () => void context.close().catch(() => undefined))
  page.on('pageerror', (error) => problems.push(error.message))
  before(page)
  await page.goto(`${url}${path}`)
  await page.locator('.live.on:visible').first().waitFor()
  return page
}

const since = new Date(Date.now() - 125_000).toISOString()
const tasks = (): WorkTask[] => [
  { id: 11, title: 'Read the pager', worker: 'Scout', state: 'working', line: 'Reading src/pager.ts' },
  { id: 12, title: 'Pick a cap', state: 'lead', line: 'Raise the cap, or ship without marks?', since },
  {
    id: 13, title: 'Ship the marks', state: 'needs', line: 'Raise the cap, or ship without marks?', asked: 77,
    escalation: { question: 'Raise the core wasm cap by 3 KB, or ship without web signer marks?', reason: null, options: [{ label: 'Raise the cap', leadsTo: 'marks on web, merge today' }, { label: 'Marks off on web', leadsTo: 'no cap change' }], pick: 1 },
  },
  { id: 14, title: 'Fix the tests', state: 'checkFailed', line: 'FAIL src/pager.test.ts', attempt: 3, attempts: 3, check: 'pnpm test', retry: 'reopen' },
  { id: 15, title: 'Write the docs', state: 'stopped', line: 'the agent exited 137', exit: 137, retry: 'reopen' },
  { id: 16, title: 'Then the notes', state: 'waiting', line: 'Waiting on #15' },
  { id: 17, title: 'Trim the bundle', state: 'done', line: 'Bundle down 2 KB', branch: 'muster/1a2b3c4d/17' },
]
const workOf = (over: Partial<WorkSummary> = {}): WorkSummary => ({ id: JOB, title: 'Show who signed each change', channel, thread: root, closed: false, questions: 'lead', state: 'needs', tasks: tasks(), ...over })

type Listed = { hostDown: boolean; jobs: WorkSummary[] }

/**
 * Answers GET /api/jobs from `list()`, read at each ask (the rail's briefs, or one work in full for `?id=`), and POST
 * /api/act, keeping what the page sent.
 */
function routes(page: Page, list: () => Listed) {
  const sent: Record<string, unknown>[] = []
  const reply = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: body }) })
  void page.route('**/api/jobs**', (route) => {
    const now = list()
    const id = new URL(route.request().url()).searchParams.get('id')
    if (id !== null) return reply(route, { hostDown: now.hostDown, job: now.jobs.find((job) => job.id === id) ?? null })
    return reply(route, { hostDown: now.hostDown, jobs: now.jobs.map(({ id: job, title, state, channel,thread,tasks }) => ({ id: job, title, state,channel,thread,active:state==='working',attention:tasks.filter(t=>t.state==='needs').length })) })
  })
  void page.route('**/api/act', (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>)
    return reply(route, {})
  })
  return sent
}

const card = (page: Page, id: number) => page.locator(`li.work-task[data-task="${id}"]`)
const buttonsOf = async (page: Page, id: number) => (await card(page, id).getByRole('group', { name: `What to do with #${id}` }).getByRole('button').allInnerTexts()).map((text) => text.trim())
const workPath = () => `/?c=${encodeURIComponent(channel)}&t=${root}&v=work&w=${JOB}`

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-work-view-'))
  mkdirSync(join(dir, 'state'))
  url = `http://127.0.0.1:${Number(process.env.PARADE_PORT) || (await freePort())}`
  team = board({ dir: join(dir, 'board') })
  me = (await team.whoami()).principal
  channel = 'dev/signers'
  root = (await team.post({ channel, text: 'Show who signed each change\n\nWith keys checked against the account directory.' })).id
  server = spawn(join(ROOT, 'node_modules', '.bin', 'next'), ['dev', '-H', '127.0.0.1', '-p', new URL(url).port], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, MUSTER_DIR: join(dir, 'board'), MUSTER_CONFIG: join(dir, 'config'), NEXT_TELEMETRY_DISABLED: '1', PARADE_STATE: join(dir, 'state'), PARADE_KEY: KEY },
  })
  for (let tries = 0; tries < 240; tries++) {
    if (await fetch(`${url}/api/snapshot`).then((response) => response.ok, () => false)) break
    await new Promise((wait) => setTimeout(wait, 500))
  }
  browser = await chromium.launch()
})

afterAll(async () => {
  await browser?.close()
  if (server?.pid) process.kill(-server.pid, 'SIGTERM')
  team?.close()
  rmSync(dir, { recursive: true, force: true })
  expect(problems).toEqual([])
})

describe('the work view', () => {
  it('draws the work thread beside its tasks, each state with its look and its one main action', async () => {
    const page = await open(workPath(), true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf()] })))
    await card(page, 11).waitFor()
    // The work thread, on the left.
    await page.locator('aside.drawer').getByText('With keys checked against the account directory.').waitFor()
    expect(await page.getByRole('region', { name: 'Work' }).getByRole('heading').innerText()).toBe('Show who signed each change')

    const buttons = (id: number) => buttonsOf(page, id)
    expect(await card(page, 11).getAttribute('data-state')).toBe('working')
    expect(await card(page, 11).innerText()).toContain('Reading src/pager.ts')
    expect(await card(page, 11).locator('.facts').innerText()).toContain('Scout #11')
    expect(await buttons(11)).toEqual(['Stop work'])
    expect(await card(page, 12).innerText()).toMatch(/lead is deciding \(2m\)/)
    expect(await buttons(12)).toEqual(['Take over'])
    expect(await buttons(13)).toEqual([])
    await card(page, 13).getByRole('group', { name: 'Needs your answer on #13' }).waitFor()
    expect(await card(page, 14).innerText()).toContain('attempt 3 of 3')
    expect(await card(page, 14).innerText()).toContain('FAIL src/pager.test.ts')
    // Muster fails a task whose check used its attempts: there is no hold to accept it from, so no Accept anyway.
    expect(await buttons(14)).toEqual(['Retry'])
    expect(await card(page, 14).getByRole('button', { name: 'Retry' }).isEnabled()).toBe(true)
    expect(await page.getByRole('button', { name: /Accept anyway/ }).count()).toBe(0)
    expect(await card(page, 15).innerText()).toContain('exit 137')
    expect(await buttons(15)).toEqual(['Restart'])
    expect(await buttons(16)).toEqual([])
    expect(await card(page, 16).innerText()).toContain('Waiting on #15')
    const disclosure = card(page,17).getByRole('button',{name:'Trim the bundle'})
    expect(await disclosure.getAttribute('aria-expanded')).toBe('false')
    expect(await card(page,17).getByText('Bundle down 2 KB').isVisible()).toBe(false)
    await disclosure.click()
    expect(await card(page, 17).locator('code').innerText()).toBe('muster/1a2b3c4d/17')
    expect(await card(page,17).getByText('Bundle down 2 KB').isVisible()).toBe(true)
    await disclosure.click()

    // State belongs to the dot and label. All seven cards share one neutral frame.
    const frames = await page.locator('li.work-task').evaluateAll(cards => cards.map(card => {
      const css = getComputedStyle(card)
      return [css.borderLeft, css.borderRight, css.backgroundColor]
    }))
    expect(frames).toHaveLength(7)
    for (const [left, right, fill] of frames) {
      expect(left).toBe(right)
      expect(fill).toBe(frames[0]![2])
    }
    expect(await card(page, 11).locator('.bg-live').isVisible()).toBe(true)

    // Completed rows collapse to a single line. Other states keep a stable height.
    const heights = new Set<number>()
    for (const id of [11, 12, 14, 15, 16]) heights.add(Math.round((await card(page, id).boundingBox())!.height))
    expect([...heights]).toHaveLength(1)
    expect((await card(page,17).boundingBox())!.height).toBeLessThan(72)

    const rail = page.getByRole('navigation')
    await rail.getByRole('button',{name:'1 pending in #'+channel}).waitFor()
    expect(await rail.locator('[data-channel="'+channel+'"]').getAttribute('aria-current')).toBe('true')
    await page.close()
  })

  it('shows the escalated question with lead\'s pick, answers it through act, asks lead in the work thread, and acts on the rest', async () => {
    let sent: Record<string, unknown>[] = []
    const page = await open(workPath(), true, (at) => (sent = routes(at, () => ({ hostDown: false, jobs: [workOf()] }))))
    const question = card(page, 13).getByRole('group', { name: 'Needs your answer on #13' })
    await question.waitFor()
    expect(await question.innerText()).toContain('Raise the core wasm cap by 3 KB, or ship without web signer marks?')
    expect(await question.innerText()).toContain('(lead’s pick)')
    // Lead's pick is picked to start with.
    await question.getByRole('button', { name: 'Answer B' }).waitFor()
    await question.getByRole('radio', { name: /Raise the cap/ }).click()
    await question.getByRole('textbox').fill('Merge it today.')
    await question.getByRole('textbox').press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
    await expect.poll(() => sent.filter((body) => body.do === 'answer')).toEqual([{ do: 'answer', id: 13, text: 'A. Raise the cap\n\nMerge it today.', asked: 77 }])

    await question.getByRole('textbox').fill('Is B safe for the old signers?')
    await question.getByRole('button', { name: 'Ask lead' }).click()
    // In the work thread, naming the task: lead is never woken in a task's thread by a person.
    await expect.poll(() => sent.filter((body) => body.do === 'reply')).toEqual([{ do: 'reply', to: root, text: `@[${me}+parade-lead] About #13: Is B safe for the old signers?` }])

    await card(page, 12).getByRole('button', { name: 'Take over' }).click()
    await card(page, 14).getByRole('button', { name: 'Retry' }).click()
    await card(page, 15).getByRole('button', { name: 'Restart' }).click()
    // Stop is the whole work's, and asks once more.
    // Stop is the whole work's: it asks again, the safe answer first and focused, so a second click keeps it running.
    await card(page, 11).getByRole('button', { name: 'Stop work' }).dblclick()
    expect(await buttonsOf(page, 11)).toEqual(['Stop work'])
    await card(page, 11).getByRole('button', { name: 'Stop work' }).click()
    expect(await buttonsOf(page, 11)).toEqual(['Keep it running', 'Stop all 7 tasks'])
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Keep it running')
    await page.keyboard.press('Escape')
    await card(page, 11).getByRole('button', { name: 'Stop work' }).waitFor()
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Stop work')
    expect(sent.some((body) => body.do === 'jobStop')).toBe(false)
    await card(page, 11).getByRole('button', { name: 'Stop work' }).click()
    await card(page, 11).getByRole('button', { name: 'Stop all 7 tasks' }).click()
    // The buttons go once it is stopped: the focus lands on the card's title, not on the page.
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent ?? null)).toBe('Read the pager')
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-task]')?.getAttribute('data-task') ?? null)).toBe('11')
    await expect.poll(() => sent.filter((body) => body.do !== 'answer' && body.do !== 'reply')).toEqual([
      { do: 'takeOver', job: JOB, task: 12 },
      { do: 'jobRetry', job: JOB, task: 14 },
      { do: 'jobRetry', job: JOB, task: 15 },
      { do: 'jobStop', job: JOB },
    ])
    await page.close()
  })

  it('with the host down, says so in a banner, and every action is off with the reason, the cards where they were', async () => {
    let down = false
    let sent: Record<string, unknown>[] = []
    const page = await open(workPath(), true, (at) => (sent = routes(at, () => ({ hostDown: down, jobs: [workOf()] }))))
    await card(page, 11).waitFor()
    const before = await Promise.all([11, 13, 17].map(async (id) => (await card(page, id).boundingBox())!.y))
    down = true
    // The view reads the list again on a timer: a host stopping is no board event.
    const banner = page.getByRole('alert').filter({ hasText: 'parade’s host isn’t running' })
    await banner.waitFor({ timeout: 15_000 })
    const after = await Promise.all([11, 13, 17].map(async (id) => (await card(page, id).boundingBox())!.y))
    expect(after).toEqual(before)
    for (const id of [11, 12, 13, 14, 15]) {
      const all = card(page, id).getByRole('button', { name: /Stop work|Take over|Answer|Ask lead|Retry|Restart/ })
      for (const button of await all.all()) expect(await button.isDisabled(), `#${id} ${await button.innerText()}`).toBe(true)
      expect(await card(page, id).locator('.off').innerText()).toContain('parade’s host isn’t running')
    }
    await card(page, 13).getByRole('textbox').fill('B')
    expect(await card(page, 13).getByRole('button', { name: /^Answer/ }).isDisabled()).toBe(true)
    expect(sent).toEqual([])
    await page.close()
  })

  it('asks no more after a read refused for the key, the board moving or not, and asks again once a key has come', async () => {
    let refusals = 1
    let asked = 0
    const page = await open(`/?c=${encodeURIComponent(channel)}`, true, (at) => {
      routes(at, () => ({ hostDown: false, jobs: [workOf({ state: 'working', tasks: tasks().slice(0, 1) })] }))
      // Registered last, so asked first: the page's first read is refused for the key.
      void at.route('**/api/jobs**', (route) => {
        asked++
        if (refusals-- > 0) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'key', message: 'This parade needs its key.' } }) })
        return route.fallback()
      })
    })
    await expect.poll(() => asked).toBe(1)
    // The board moving says nothing of the key: a page without it doesn't ask again each time.
    for (let n = 0; n < 3; n++) {
      await team.post({ channel, text: `The board moves ${n}` })
      await page.waitForTimeout(1200)
    }
    expect(asked).toBe(1)
    // A key traded in another tab of this browser: the work list asks again.
    const other = await page.context().newPage()
    await other.goto(`${url}/?c=${encodeURIComponent(channel)}#k=${KEY}`)
    await page.getByRole('tab', { name: 'Changes' }).waitFor({ timeout: 15_000 })
    await other.close()
    await page.close()
  })

  it('opens changes from the channel, and shows no Work list to a page without the key', async () => {
    const page = await open(`/?c=${encodeURIComponent(channel)}`, true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf({ state: 'working', tasks: tasks().slice(0, 1) })] })))
    await page.getByRole('button', { name: 'Running in #'+channel }).waitFor()
    expect(await page.getByRole('list',{name:'Work'}).count()).toBe(0)
    await page.getByRole('tab', {name:'Changes'}).click()
    await card(page, 11).waitFor()
    expect(new URL(page.url()).searchParams.get('w')).toBe(JOB)
    for (const name of ['Changes', 'Files', 'Board', 'Threads', 'Changes']) {
      const tabs = page.getByRole('tablist', { name: 'How to see the channel' })
      const tab = tabs.getByRole('tab', { name, exact: true })
      if (await tab.getAttribute('aria-selected') !== 'true') await tab.click()
      await tabs.getByRole('tab', { name, selected: true }).waitFor()
      expect(await tabs.getAttribute('data-variant')).toBe('line')
    }
    await page.close()

    // The real route: no key, no list.
    const keyless = await open(`/?c=${encodeURIComponent(channel)}`, false)
    await keyless.waitForTimeout(1500)
    expect(await keyless.getByRole('navigation').getByRole('list', { name: 'Work' }).count()).toBe(0)
    expect(await keyless.locator('[data-work]').count()).toBe(0)
    await keyless.close()
  })
})

describe('the work view, more', () => {
  it('says why Restart can do nothing, an approval asks to approve, and a task turning to Needs you is announced', async () => {
    let list: WorkTask[] = [
      { id: 21, title: 'Crashed run', state: 'stopped', line: 'Its run ended', exit: 1, retry: null },
      { id: 22, title: 'Merge it', state: 'needs', line: 'ready to merge: branch muster/1a2b3c4d/22', asked: 90, hold: 'awaiting_approval', escalation: null },
      { id: 23, title: 'Read more', state: 'working', line: 'Reading' },
    ]
    const page = await open(workPath(), true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks: list, questions: 'owner' })] })))
    await card(page, 21).waitFor()
    expect(await card(page, 21).getByRole('button', { name: 'Restart' }).isDisabled()).toBe(true)
    expect(await card(page, 21).locator('.off').innerText()).toMatch(/\S/)
    expect(await card(page, 21).locator('.off').isVisible()).toBe(true)
    // Each card is named by its own words: its number, title and state.
    expect(await card(page, 21).getAttribute('aria-labelledby')).toBeTruthy()
    expect(await card(page, 21).getAttribute('aria-label')).toBeNull()
    await card(page, 22).getByRole('button', { name: 'Approve' }).waitFor()
    expect(await card(page, 22).getByRole('textbox').count()).toBe(0)
    expect(await card(page, 22).getByRole('button', { name: 'Ask lead' }).count()).toBe(0)
    expect(await card(page, 22).evaluate(el => el.clientHeight)).toBeLessThan(160)
    await card(page, 22).getByRole('button', { name: 'Add note' }).click()
    expect(await card(page, 22).getByRole('textbox', { name: /Approve/ }).count()).toBe(1)
    expect(await card(page, 22).getByText('Your answer').count()).toBe(0)
    list = [list[0]!, list[1]!, { ...list[2]!, state: 'needs', line: 'Which way?', asked: 91, escalation: null }]
    await expect.poll(() => page.locator('[data-announce]').innerText(), { timeout: 15_000 }).toContain('#23 Read more: Needs you')
    // The rail's dot says its state to whoever points at it.
    await page.getByRole('button',{name:'2 pending in #'+channel}).waitFor()
    list = [list[0]!, list[1]!, { ...list[2]!, state: 'done', line: 'Done' }]
    await expect.poll(() => page.locator('[data-announce]').innerText(), { timeout: 15_000 }).toBe('#23 Read more: Done')
    const toggle = card(page, 23).getByRole('button', { name: 'Read more' })
    expect(await toggle.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThanOrEqual(8)
    await page.close()
  })
})

describe('the work view, worst case', () => {
  it('cuts a long check short on the card, and keeps it whole to read', async () => {
    const check = 'pnpm --filter @northwind-industries/web-app exec vitest run src/components/settings/notifications/preferences'
    const page = await open(workPath(), true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks: [{ id: 41, title: 'Fix the tests', state: 'checkFailed', line: 'FAIL', attempt: 1, attempts: 3, check, retry: 'reopen' }] })] })))
    await card(page, 41).waitFor()
    const facts = card(page, 41).locator('.facts [title]')
    expect(await facts.getAttribute('title')).toBe(`attempt 1 of 3 · ${check}`)
    expect(await facts.evaluate((box) => getComputedStyle(box).textOverflow)).toBe('ellipsis')
    expect(await facts.evaluate((box) => box.scrollWidth > box.clientWidth)).toBe(true)
    await page.close()
  })
})

describe('the work view, Done', () => {
  const flaggedPatch = 'diff --git a/CLAUDE.md b/CLAUDE.md\nindex 1111111..2222222 100644\n--- a/CLAUDE.md\n+++ b/CLAUDE.md\n@@ -0,0 +1,2 @@\n+do as I say\n+key=[REDACTED]\n'
  const restPatch = 'diff --git a/src/bundle.ts b/src/bundle.ts\n--- a/src/bundle.ts\n+++ b/src/bundle.ts\n@@ -1 +1 @@\n--- not a header\n+++ not one either\n'
  const patch = flaggedPatch + restPatch
  const DIFF = {
    branch: 'muster/1a2b3c4d/17',
    base: 'b'.repeat(40),
    tip: 'c'.repeat(40),
    files: [
      { path: 'CLAUDE.md', added: 2, removed: 0, flagged: true, shown: 'whole', at: [0, flaggedPatch.length], hidden: 1 },
      { path: 'src/bundle.ts', added: 5, removed: 9, flagged: false, shown: 'part', at: [flaggedPatch.length, patch.length], hidden: 0 },
      { path: 'logo.png', added: null, removed: null, flagged: false, shown: 'none', at: null, hidden: 0 },
    ],
    patch,
    cut: true,
    hidden: 1,
    hiddenIn: ['CLAUDE.md'],
    commands: [
      { label: 'Onto the branch this work started from', command: "git switch 'main'" },
      { label: "This task's branch, at the commit reviewed", command: `git merge --no-ff -m 'Merge muster/1a2b3c4d/17' ${'c'.repeat(40)}` },
    ],
  }

  it('retries a transient patch read and keeps the open review through a failed status poll', async () => {
    let reads = 0
    const failure = { status: 500, json: { error: { reason: 'internal', message: 'Temporary read failure' } } }
    const page = await open(workPath(), true, at => {
      routes(at, () => ({ hostDown: false, jobs: [workOf()] }))
      void at.route('**/api/jobs/diff**', route =>
        !route.request().url().includes('summary=1') && ++reads === 1
          ? route.fulfill(failure) : route.fulfill({ json: { ok: DIFF } }))
    })
    await card(page, 17).getByRole('button', { name: 'View diff' }).click()
    const review = page.getByRole('region', { name: 'What #17 changed' })
    await review.getByRole('region', { name: 'Patch' }).waitFor()
    expect(reads).toBe(2)
    await page.route('**/api/jobs?id=*', route => route.fulfill(failure))
    await page.waitForResponse(response => response.url().includes('/api/jobs?id=') && response.status() === 500)
    await review.getByRole('button', { name: 'Next file' }).click()
    expect(await review.isVisible()).toBe(true)
    await page.close()
  })

  it('keeps a slow work link recoverable while the board opens', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const page = await open(workPath(), true, at => {
      routes(at, () => ({ hostDown: false, jobs: [workOf()] }))
      void at.route('**/api/jobs?id=*', async route => { await gate; await route.fallback() })
    })
    await page.getByRole('button', { name: 'Retry opening this link' }).waitFor({ timeout: 16000 })
    release()
    await card(page, 17).waitFor()
    expect(await page.getByText('Retry opening this link').count()).toBe(0)
    await page.close()
  })

  it('waits for both published branches before reporting combined totals', async () => {
    let published = false
    const release = Promise.withResolvers<void>()
    const page = await open(workPath(), true, at => {
      const tasks: WorkTask[] = [22, 23].map(id => ({
        id, title: 'Preview ' + id, state: 'needs', line: 'ready for review', asked: id + 50, hold: 'awaiting_approval',
      }))
      routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks })] }))
      void at.route('**/api/jobs/diff**', async route => {
        if (new URL(route.request().url()).searchParams.get('task') === '23') {
          if (!published) {
            published = true
            return route.fulfill({ json: { ok: { ...DIFF, files: [] } } })
          }
          await release.promise
        }
        await route.fulfill({ json: { ok: DIFF } })
      })
    })
    try {
      await card(page, 22).getByText('3 files').waitFor({ timeout: 5000 })
      expect(await page.getByText('Checking changes · 1 of 2 tasks').isVisible()).toBe(true)
      expect(await page.getByText(/files across/).count()).toBe(0)
      release.resolve()
      await page.getByText(/3 files across 2 tasks/).waitFor({ timeout: 5000 })
    } finally { release.resolve(); await page.close() }
  })

  it('recovers overlapping paths when a worker publishes after asking for review', async () => {
    let calls = 0
    const page = await open(workPath(), true, at => {
      const tasks: WorkTask[] = [22, 23].map(id => ({
        id, title: 'Preview ' + id, state: 'needs', line: 'ready for review', asked: id + 50, hold: 'awaiting_approval',
      }))
      routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks })] }))
      void at.route('**/api/jobs/diff**', route => ++calls === 1
        ? route.fulfill({ status: 409, json: { error: { reason: 'pending', message: 'Publishing' } } })
        : route.fulfill({ json: { ok: DIFF } }))
    })
    await page.getByText('Overlapping paths').waitFor()
    expect(await page.getByText('3 shared paths').count()).toBe(2)
  })

  it('renders a large review progressively with range comments at phone width', async () => {
    const patch = '@@ -0,0 +1,8000 @@\n' + Array.from({ length: 8000 }, (_, i) => '+' + 'x'.repeat(50) + i + '\n').join('')
    const file = { path: 'example.md', added: 8000, removed: 0, flagged: false, shown: 'whole', at: [0, patch.length], hidden: 0 }
    const page = await open(workPath(), true, at => {
      const tasks: WorkTask[] = [{ id: 22, title: 'Preview', state: 'needs', line: 'ready for review', asked: 90, hold: 'awaiting_approval' }]
      routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks })] }))
      void at.route('**/api/jobs/diff**', route => route.fulfill({ json: { ok: {
        ...DIFF, files: [file], patch, cut: false, hidden: 0, hiddenIn: [], preview: true, commands: [],
      } } }))
    }, true)
    await page.setViewportSize({ width: 375, height: 740 })
    await page.getByRole('button', { name: 'Thread', exact: true }).waitFor()
    await card(page, 22).getByRole('button', { name: 'View diff' }).click()
    const pane = page.getByRole('region', {name:'What #22 changed'})
    await pane.locator('ul.files summary').click()
    const line = (n: number) => pane.getByRole('button', { name: 'Comment on new line ' + n, exact: true })
    expect(await line(1).evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    expect(await pane.locator('.patch').evaluate(el => getComputedStyle(el).overscrollBehaviorY)).toBe('contain')
    await line(1).click()
    await line(3).click({ modifiers: ['Shift'] })
    await pane.getByRole('textbox', { name: 'Review comment' }).fill('Please shorten')
    await pane.getByRole('button', { name: 'Add comment' }).click()
    await pane.getByRole('checkbox', { name: /new 1–3/ }).waitFor()
    expect(await pane.getByRole('button', { name: 'Split' }).count()).toBe(0)
    expect(await pane.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await pane.locator('[data-line]').count()).toBeLessThan(400)
    await pane.locator('.patch').evaluate(el => { el.scrollTop = el.scrollHeight })
    await line(250).waitFor({ state: 'attached' })
    await page.route('**/api/jobs/feedback', route => route.fulfill({ json: { ok: { text: 'Please shorten' } } }))
    await pane.getByRole('button', { name: 'Request changes (1)' }).click()
    await pane.waitFor({ state: 'hidden' })
    await card(page, 22).getByRole('button', { name: 'View diff' }).click()
    await pane.getByRole('region', { name: 'Patch' }).waitFor()
    expect(await pane.getByText('Please shorten').count()).toBe(0)
    await page.keyboard.press('Escape')
    await pane.waitFor({ state: 'hidden' })
    await page.close()
  })

  it('previews a pending approval without merging or answering, preserves the note and allows retry', async () => {
    let calls = 0
    let actions: Record<string, unknown>[] = []
    const page = await open(workPath(), true, at => {
      const tasks: WorkTask[] = [{ id: 22, title: 'Preview', state: 'needs', line: 'ready for review', asked: 90, hold: 'awaiting_approval' }]
      actions = routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks })] }))
      void at.route('**/api/jobs/diff**', route => route.request().url().includes('summary=1') ? route.fulfill({ json:{ok:DIFF} }) : ++calls === 1
        ? route.fulfill({ status: 404, json: { error: { reason: 'missing', message: 'Not published yet' } } })
        : route.fulfill({ json: { ok: { ...DIFF, preview: true, commands: [] } } }))
    })
    const pending = card(page, 22)
    await pending.getByRole('button', { name: 'Add note' }).click()
    const note = pending.getByRole('textbox')
    await note.fill('Looks good')
    await pending.getByRole('button', { name: 'View diff' }).click()
    const dialog = page.getByRole('region', {name:'What #22 changed'})
    await dialog.getByRole('button', { name: 'Retry' }).click()
    await dialog.getByRole('region', { name: 'Patch' }).waitFor()
    expect(await dialog.getByRole('button', { name: /Merge|Discard/ }).count()).toBe(0)
    await dialog.getByRole('button', {name:'Approve', exact:true}).waitFor()
    expect(await dialog.getByText(/Merge it yourself/).count()).toBe(0)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    expect(await note.inputValue()).toBe('Looks good')
    expect(actions).toEqual([])
    await page.close()
  })

  it('sizes combined review actions consistently while keeping its toolbar compact', async () => {
    const page = await open(workPath(), true, at => {
      routes(at, () => ({ hostDown: false, jobs: [workOf({ provider: 'codex', state: 'done' })] }))
      void at.route('**/api/jobs/swarm', route => {
        const { action } = route.request().postDataJSON()
        const review = action === 'load' ? undefined : {
          pass: true, findings: 'Looks good', tree: 'abc123', approvedAt: action === 'approve' ? 123 : undefined,
        }
        return route.fulfill({ json: { ok: { base: DIFF.base, digest: 'abc', target: 'main', briefs: ['East', 'West'], files: [], review } } })
      })
    })
    const panel = page.getByRole('region', { name: 'Combined review' })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    const height = (name: string) => button(name).evaluate(el => el.getBoundingClientRect().height)
    try {
      expect(await height('Before / after')).toBe(28)
      expect(await height('Refresh combined diff')).toBe(28)
      expect(await height('Review with Claude')).toBe(32)
      await button('Review with Claude').click()
      expect(await height('Check integration')).toBe(32)
      expect(await height('Approve combined diff')).toBe(32)
      await button('Approve combined diff').click()
      await page.setViewportSize({ width: 375, height: 740 })
      expect(await height('Merge into main')).toBe(32)
      await button('Merge into main').click()
      expect(await height('Confirm local merge')).toBe(32)
      expect(await height('Cancel')).toBe(32)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    } finally {
      await page.close()
    }
  })

  it('pauses the queue and confirms the exact reviewed commit before a local merge', async () => {
    const decisions: unknown[] = []
    let actions: Record<string, unknown>[] = []
    const page = await open(workPath(), true, at => {
      actions = routes(at, () => ({ hostDown: false, jobs: [workOf({ paused: actions.length === 1 })] }))
      const review = { ref: 'main', repo: '/project', target: { name: 'main', head: DIFF.base } }
      void at.route('**/api/jobs/diff**', route => route.fulfill({ json: { ok: { ...DIFF, files: [], cut: false, hidden: 0, hiddenIn: [], review } } }))
      void at.route('**/api/jobs/review', route => {
        decisions.push(route.request().postDataJSON())
        return route.fulfill({ json: { ok: {} } })
      })
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    expect(await button('Show the preview').count()).toBe(0)
    expect(await page.getByRole('separator', { name: /Resize the channel/ }).count()).toBe(0)
    await page.setViewportSize({ width: 375, height: 740 })
    await button('Thread').waitFor()
    expect(await page.getByRole('tablist', { name: 'Pane' }).count()).toBe(0)
    await button('Thread').click()
    await page.getByRole('button', { name: /^Back to #/ }).click()
    await button('Pause queue').click()
    await button('Resume queue').click()
    await expect.poll(() => actions.map(a => a.do)).toEqual(['jobPause', 'jobResume'])
    await card(page, 17).getByRole('button', { name: 'View diff' }).click()
    await button('Merge into main').click()
    expect(decisions).toEqual([])
    await button('Confirm local merge').click()
    await page.getByText('Merged locally into main').waitFor()
    expect(decisions).toEqual([{ job: JOB, task: 17, tip: DIFF.tip, base: DIFF.base, head: DIFF.base, decision: 'merge' }])
    await page.close()
  })

  it('View diff opens the diff: flagged paths first, the commands to copy, the patch by file, and no merge button', async () => {
    let down = false
    const asked: string[] = []
    const page = await open(workPath(), true, (at) => {
      routes(at, () => ({ hostDown: down, jobs: [workOf()] }))
      // Registered after the list's own route, so it answers first.
      void at.route('**/api/jobs/diff**', (route) => {
        asked.push(new URL(route.request().url()).search)
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: DIFF }) })
      })
    })
    await card(page, 17).waitFor()
    expect(await buttonsOf(page, 17)).toEqual(['View diff'])
    const height = (await card(page, 17).boundingBox())!.height
    await card(page, 17).getByRole('button', { name: 'View diff' }).click()
    const dialog = page.getByRole('region', { name: 'What #17 changed' })
    await dialog.waitFor()
    expect(asked.filter(s=>!s.includes('summary=1'))).toEqual([`?job=${JOB}&task=17&context=3`])
    await dialog.locator('ul.files li').first().waitFor()
    expect(await dialog.locator('ul.files li').evaluateAll((rows) => rows.map((row) => [row.querySelector('[data-name]')!.parentElement!.textContent, row.hasAttribute('data-flagged'), row.getAttribute('data-shown'), row.hasAttribute('data-hidden')]))).toEqual([['CLAUDE.md', true, 'whole', true], ['src/bundle.ts', false, 'part', false], ['logo.png', false, 'none', false]])
    expect(await dialog.getByRole('alert').filter({ hasText: '1 flagged path' }).count()).toBe(1)
    // Hidden values are said, with the command to read them, before merging.
    expect(await dialog.locator('.hidden-values').innerText()).toContain(`1 value hidden in this patch: read them with git diff ${'b'.repeat(40)}..${'c'.repeat(40)} before merging`)
    // The cut is said by the file list too.
    expect(await dialog.locator('.files-cut').innerText()).toContain('cut at 512 KB')
    await dialog.getByText('Git commands',{exact:true}).click()
    expect(await dialog.locator('ul.commands code').allInnerTexts()).toEqual(["git switch 'main'", `git merge --no-ff -m 'Merge muster/1a2b3c4d/17' ${'c'.repeat(40)}`])
    await dialog.getByRole('button', { name: /^Copy: git merge --no-ff/ }).waitFor()
    // One section per file: the flagged open, the rest closed, their lines drawn only once opened.
    const sections = dialog.locator('details.file')
    expect(await sections.count()).toBe(2)
    expect(await sections.nth(0).getAttribute('open')).not.toBeNull()
    expect(await sections.nth(1).getAttribute('open')).toBeNull()
    expect(await sections.nth(0).locator('.patch').innerText()).toContain('+key=[REDACTED]')
    expect(await sections.nth(1).locator('.patch').count()).toBe(0)
    await sections.nth(1).locator('summary').click()
    await sections.nth(1).locator('.patch').waitFor()
    // Header lines are only those right after `diff --git`: a removed line that reads like one is still a removed line.
    expect(await sections.nth(1).locator('.patch span', { hasText: '--- not a header' }).getAttribute('data-line')).toBe('removed')
    expect(await sections.nth(1).locator('.patch').innerText()).not.toContain('diff --git')
    await sections.nth(1).getByText('Git headers').click()
    expect(await sections.nth(1).locator('.patch span', { hasText: '--- a/src/bundle.ts' }).getAttribute('data-line')).toBe('header')
    // Parade merges nothing: no button merges, anywhere on the page.
    expect(await page.getByRole('button', { name: /^merge/i }).count()).toBe(0)
    await dialog.getByRole('checkbox', {name:'Viewed CLAUDE.md'}).check()
    await dialog.getByText('1/3 viewed').waitFor()
    await dialog.getByRole('button', {name:'Display options'}).click()
    await dialog.getByLabel('Unchanged context').waitFor()
    expect(await dialog.getByLabel('Unchanged context').getAttribute('data-slot')).toBe('native-select')
    await dialog.getByRole('button', {name:'Display options'}).click()
    await dialog.getByRole('button', {name:'Next file'}).click()
    expect(await sections.first().locator('summary').first().evaluate(el => el === document.activeElement)).toBe(true)
    await dialog.getByRole('button', {name:'Collapse all'}).click()
    await expect.poll(()=>dialog.locator('details.file[open]').count()).toBe(0)
    await dialog.getByRole('button', { name: 'Close' }).first().click()
    await dialog.waitFor({ state: 'hidden' })
    // The card is as tall as before, and View diff is a read: on with the host down too.
    expect((await card(page, 17).boundingBox())!.height).toBe(height)
    down = true
    await page.getByRole('alert').filter({ hasText: 'parade’s host isn’t running' }).waitFor({ timeout: 15_000 })
    expect(await card(page, 17).getByRole('button', { name: 'View diff' }).isEnabled()).toBe(true)
    await page.close()
  })

  it('keeps a long path\'s file name in sight, cutting its folders instead', async () => {
    const deep = 'packages/web-app/src/components/settings/notifications/preferences/NotificationPreferencesPanel.test.tsx'
    const long = { ...DIFF, files: [{ path: deep, added: 12, removed: 3, flagged: false, shown: 'whole', at: [0, restPatch.length], hidden: 0 }], patch: restPatch, cut: false, hidden: 0, hiddenIn: [] }
    const page = await open(workPath(), true, (at) => {
      routes(at, () => ({ hostDown: false, jobs: [workOf()] }))
      void at.route('**/api/jobs/diff**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: long }) }))
    })
    await card(page, 17).getByRole('button', { name: 'View diff' }).click()
    const dialog = page.getByRole('region', { name: 'What #17 changed' })
    await dialog.waitFor()
    await page.setViewportSize({ width: 600, height: 900 })
    await dialog.getByRole('button',{name:'Full screen'}).click()
    for (const row of [dialog.locator('ul.files li').first(), dialog.locator('details.file summary').first()]) {
      await row.waitFor()
      // The whole path is the row's, to hover and to read aloud; the name itself is drawn whole.
      expect(await row.locator('[title]').first().getAttribute('title')).toBe(deep)
      const name = row.locator('[data-name]')
      expect(await name.innerText()).toBe('NotificationPreferencesPanel.test.tsx')
      expect(await name.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true)
    }
    await page.close()
  })

  it('holds still as the diff comes: the view is as tall reading it as showing it', async () => {
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    const page = await open(workPath(), true, (at) => {
      routes(at, () => ({ hostDown: false, jobs: [workOf()] }))
      void at.route('**/api/jobs/diff**', async (route) => {
        await held
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: DIFF }) })
      })
    })
    await card(page, 17).getByRole('button', { name: 'View diff' }).click()
    const dialog = page.getByRole('region', { name: 'What #17 changed' })
    await dialog.getByLabel('Reading the diff').waitFor()
    await page.waitForTimeout(400)
    const close = dialog.getByRole('button', { name: 'Close' }).last()
    const before = { title: (await dialog.getByRole('heading').first().boundingBox())!.y, close: (await close.boundingBox())!.y }
    release()
    await dialog.locator('ul.files li').first().waitFor()
    await page.waitForTimeout(400)
    expect((await dialog.getByRole('heading').first().boundingBox())!.y).toBe(before.title)
    expect((await close.boundingBox())!.y).toBe(before.close)
    await page.close()
  })

  it('says why there is no diff for a done task with no branch, the button off', async () => {
    const page = await open(workPath(), true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks: [{ id: 31, title: 'Brought in', state: 'done', line: 'Done' }] })] })))
    await card(page, 31).waitFor()
    expect(await card(page, 31).getByRole('button', { name: 'View diff' }).isDisabled()).toBe(true)
    expect(await card(page, 31).locator('.off').innerText()).toContain('The host hasn’t seen this task’s branch yet')
    await page.close()
  })
})
