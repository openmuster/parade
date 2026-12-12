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
async function open(path: string, keyed = true, before: (page: Page) => void = () => undefined): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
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
  { id: 11, title: 'Read the pager', state: 'working', line: 'Reading src/pager.ts' },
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
    return reply(route, { hostDown: now.hostDown, jobs: now.jobs.map(({ id: job, title, state }) => ({ id: job, title, state })) })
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
    expect(await card(page, 17).locator('code').innerText()).toBe('muster/1a2b3c4d/17')

    // Every card but the one asking keeps the same height, whatever its state.
    const heights = new Set<number>()
    for (const id of [11, 12, 14, 15, 16, 17]) heights.add(Math.round((await card(page, id).boundingBox())!.height))
    expect([...heights]).toHaveLength(1)

    // The rail lists the work with its state.
    const rail = page.getByRole('navigation').getByRole('button', { name: 'Show who signed each change: Needs you' })
    expect(await rail.getAttribute('data-state')).toBe('needs')
    expect(await rail.getAttribute('aria-current')).toBe('true')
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
    await page.getByRole('navigation').getByRole('list', { name: 'Work' }).waitFor({ timeout: 15_000 })
    await other.close()
    await page.close()
  })

  it('opens a work from the rail, and shows no Work list to a page without the key', async () => {
    const page = await open(`/?c=${encodeURIComponent(channel)}`, true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf({ state: 'working', tasks: tasks().slice(0, 1) })] })))
    await page.getByRole('navigation').getByRole('button', { name: 'Show who signed each change: Working' }).click()
    await card(page, 11).waitFor()
    expect(new URL(page.url()).searchParams.get('w')).toBe(JOB)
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
    const page = await open(workPath(), true, (at) => routes(at, () => ({ hostDown: false, jobs: [workOf({ tasks: list })] })))
    await card(page, 21).waitFor()
    expect(await card(page, 21).getByRole('button', { name: 'Restart' }).isDisabled()).toBe(true)
    expect(await card(page, 21).locator('.off').innerText()).toMatch(/\S/)
    expect(await card(page, 21).locator('.off').isVisible()).toBe(true)
    // Each card is named by its own words: its number, title and state.
    expect(await card(page, 21).getAttribute('aria-labelledby')).toBeTruthy()
    expect(await card(page, 21).getAttribute('aria-label')).toBeNull()
    await card(page, 22).getByRole('button', { name: 'Approve' }).waitFor()
    expect(await card(page, 22).getByRole('textbox', { name: /Approve/ }).count()).toBe(1)
    expect(await card(page, 22).getByText('Your answer').count()).toBe(0)
    list = [list[0]!, list[1]!, { ...list[2]!, state: 'needs', line: 'Which way?', asked: 91, escalation: null }]
    await expect.poll(() => page.locator('[data-announce]').innerText(), { timeout: 15_000 }).toContain('#23 Read more: Needs you')
    // The rail's dot says its state to whoever points at it.
    expect(await page.locator('[data-work] [title]').first().getAttribute('title')).toBe('Needs you')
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
    const dialog = page.getByRole('dialog', { name: 'What #17 changed' })
    await dialog.waitFor()
    expect(asked).toEqual([`?job=${JOB}&task=17`])
    await dialog.locator('ul.files li').first().waitFor()
    expect(await dialog.locator('ul.files li').evaluateAll((rows) => rows.map((row) => [row.querySelector('span')!.textContent, row.hasAttribute('data-flagged'), row.getAttribute('data-shown'), row.hasAttribute('data-hidden')]))).toEqual([['CLAUDE.md', true, 'whole', true], ['src/bundle.ts', false, 'part', false], ['logo.png', false, 'none', false]])
    expect(await dialog.getByRole('alert').filter({ hasText: '1 flagged path' }).count()).toBe(1)
    // Hidden values are said, with the command to read them, before merging.
    expect(await dialog.locator('.hidden-values').innerText()).toContain(`1 value hidden in this patch: read them with git diff ${'b'.repeat(40)}..${'c'.repeat(40)} before merging`)
    // The cut is said by the file list too.
    expect(await dialog.locator('.files-cut').innerText()).toContain('cut at 512 KB')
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
    expect(await sections.nth(1).locator('.patch span', { hasText: '--- a/src/bundle.ts' }).getAttribute('data-line')).toBe('header')
    // Parade merges nothing: no button merges, anywhere on the page.
    expect(await page.getByRole('button', { name: /^merge/i }).count()).toBe(0)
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
    const dialog = page.getByRole('dialog', { name: 'What #17 changed' })
    await dialog.waitFor()
    await page.setViewportSize({ width: 600, height: 900 })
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
    const dialog = page.getByRole('dialog', { name: 'What #17 changed' })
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
