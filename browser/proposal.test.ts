// Lead's proposal card, and New work's Enter. The page runs under `next dev` on a board in a temporary folder, as
// browser/new-work.test.ts runs it. Lead's reply is posted here as lead, as lead-reply would; no agent runs. The routes
// that would make work (propose, sheet, start) are answered here (Playwright's page.route), so nothing is made:
// test/propose.test.ts and test/jobs-api.test.ts test the routes themselves.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser, type Page, type Route } from 'playwright'
import { board, type Board } from '@openmuster/muster'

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
const problems: string[] = []
let made = 0

/** The host record a running host writes: this test's own process stands in for it. */
const hostRuns = (on: boolean) => {
  const file = join(dir, 'state', 'host.json')
  if (on) writeFileSync(file, JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:1', board: join(dir, 'board') }))
  else rmSync(file, { force: true })
}

const KEY = 'browser-key-0123456789abcdef'

async function open(path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.addCookies([{ name: 'parade_key', value: KEY, url }])
  const page = await context.newPage()
  page.on('close', () => void context.close().catch(() => undefined))
  page.on('pageerror', (error) => problems.push(error.message))
  await page.route('**/api/projects?*', route => route.fulfill({ json: { ok: { repo: join(dir, 'repo'), base: 'main', branches: ['main'], scripts: [], recent: [], children: [] } } }))
  await page.goto(`${url}${path}`)
  await page.locator('.live.on:visible').first().waitFor()
  return page
}

const task = (n: number, waitsOn: number[] = [], check: string | null = null) => ({ title: `Step ${n}`, text: `Do step ${n}, all of it.`, worker: 'worker', check, waitsOn })
const proposalOf = (tasks: unknown[], change: Record<string, unknown> = {}) => ({ type: 'plan', title: 'Show who signed each change', tasks, questions: 'lead', access: 'sandboxed', hosts: ['registry.npmjs.org'], repo: '/src/app', base: 'main', budget: 5, timeout: '45m', estimate: 6, ...change })
const block = (value: unknown): string => `\`\`\`parade-proposal\n${JSON.stringify(value, null, 2)}\n\`\`\``

/** A work thread as Enter leaves it, and lead's reply in it. Its channel and root. */
async function workThread(reply: string): Promise<{ channel: string; root: number }> {
  const channel = `dev/work-${++made}`
  const root = await team.post({ channel, text: `Show who signed each change\n\n@[${me}+parade-lead] propose this as work.` })
  await team.as('parade-lead').reply({ to: root.id, text: reply })
  return { channel, root: root.id }
}

/** Answers the sheet and start routes, and keeps what the page sent them. */
function jobRoutes(page: Page) {
  const sent = { sheet: [] as Record<string, unknown>[], start: [] as Record<string, unknown>[] }
  const reply = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: body }) })
  void page.route('**/api/jobs/sheet', (route) => {
    sent.sheet.push(route.request().postDataJSON() as Record<string, unknown>)
    return reply(route, { lines: ['Start "Show who signed each change" · Tasks · 2 tasks'], full: false, nonce: `nonce-${sent.sheet.length}`, hash: 'h' })
  })
  void page.route('**/api/jobs/start', (route) => {
    sent.start.push(route.request().postDataJSON() as Record<string, unknown>)
    return reply(route, { id: 'job-x-0001', tasks: [90, 91], channel: 'dev/work-1' })
  })
  return sent
}

const card = (page: Page) => page.getByRole('group', { name: /^lead’s proposal/ })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-proposal-'))
  mkdirSync(join(dir, 'state'))
  url = `http://127.0.0.1:${Number(process.env.PARADE_PORT) || (await freePort())}`
  team = board({ dir: join(dir, 'board') })
  me = (await team.whoami()).principal
  await team.post({ channel: 'dev', text: 'the board is open' })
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

describe('the proposal card', () => {
  it('shows one row per task, its check as written or "no check", hides the text behind Details, edits here, and Start opens the sheet', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1, [], 'pnpm test --filter keys'), task(2)])))
    const page = await open(`/?c=${channel}&t=${root}`)
    const sent = jobRoutes(page)
    await card(page).waitFor()
    const rows = card(page).locator('[data-task]')
    expect(await rows.count()).toBe(2)
    expect(await rows.nth(0).innerText()).toContain('Step 1')
    expect(await rows.nth(0).locator('code').innerText()).toBe('pnpm test --filter keys')
    expect(await rows.nth(1).innerText()).toContain('no check')
    expect(await card(page).innerText()).toContain('about $6 (lead’s estimate)')
    // The full text is behind Details.
    expect(await card(page).getByText('Do step 1, all of it.').count()).toBe(0)
    await card(page).getByRole('button', { name: 'Details' }).click()
    await card(page).getByText('Do step 1, all of it.').waitFor()
    await card(page).getByRole('button', { name: 'Details' }).click()
    expect(await card(page).getByText('Do step 1, all of it.').count()).toBe(0)

    // Edit changes a value on this card only: the board keeps lead's words.
    await card(page).getByRole('button', { name: 'Edit' }).click()
    // Each task's check is a field named by its label, as the settings are.
    expect(await card(page).getByLabel('Check for task 1').inputValue()).toBe('pnpm test --filter keys')
    expect(await card(page).getByLabel('Check for task 2').inputValue()).toBe('')
    await card(page).getByLabel('Budget, $ a task').fill('8')
    await card(page).getByRole('button', { name: 'Done' }).click()
    await card(page).getByText('$8 a task').waitFor()
    const proposal = (await team.readThread({ id: root })).replies[0]!
    expect(proposal.text).toContain('"budget": 5')

    for (const name of ['Start', 'Edit', 'Ask lead', 'Details']) {
      expect(await card(page).getByRole('button', { name, exact: true }).evaluate(el => el.getBoundingClientRect().height)).toBe(32)
    }
    // Start asks the server for the sheet of the card as edited, in the work's channel and thread.
    await card(page).getByRole('button', { name: 'Start' }).click()
    await page.getByRole('dialog', { name: 'Start sheet' }).waitFor()
    await expect.poll(() => sent.sheet.length).toBe(1)
    expect(sent.sheet[0]).toEqual({
      card: {
        proposalId: proposal.id, ownerApproval: true,
        title: 'Show who signed each change', channel, thread: root, repo: '/src/app', base: 'main', access: 'sandboxed', hosts: ['registry.npmjs.org'], budget: 8, timeout: '45m', questions: 'lead',
        tasks: [{ text: 'Step 1\n\nDo step 1, all of it.', worker: 'worker', check: 'pnpm test --filter keys' }, { text: 'Step 2\n\nDo step 2, all of it.', worker: 'worker', check: null }],
      },
    })
    await page.getByRole('dialog', { name: 'Start sheet' }).getByRole('button', { name: 'Start 2 tasks' }).click()
    await expect.poll(() => sent.start.map((body) => body.nonce)).toEqual(['nonce-1'])
    await page.getByText('Work started').waitFor()
    await page.close()
  })

  it('starts a proposal whose tasks wait on each other: the card sends the waits, and the server shows the stages', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1), task(2, [0]), task(3, [0])])))
    const page = await open(`/?c=${channel}&t=${root}`)
    const sent = jobRoutes(page)
    await card(page).waitFor()
    expect(await card(page).getByRole('note').count()).toBe(0)
    await card(page).getByRole('button', { name: 'Start' }).click()
    await expect.poll(() => sent.sheet.length).toBe(1)
    expect((sent.sheet[0]!.card as { tasks: unknown[] }).tasks).toEqual([
      { text: 'Step 1\n\nDo step 1, all of it.', worker: 'worker', check: null },
      { text: 'Step 2\n\nDo step 2, all of it.', worker: 'worker', check: null, waitsOn: [0] },
      { text: 'Step 3\n\nDo step 3, all of it.', worker: 'worker', check: null, waitsOn: [0] },
    ])
    await page.close()
  })

  it('keeps a worst-case proposal inside its card: one long word in a title, a commit for a base, a long worker name', async () => {
    hostRuns(true)
    const NAME = 'Rename useNotificationPreferencesSubscriptionManagerContextProvider to usePreferences'
    const long = { title: NAME, text: 'All of it.', worker: 'frontend-reviewer-with-a-very-long-profile-name', check: 'pnpm --filter @northwind-industries/web-app exec vitest run src/settings/notifications', waitsOn: [] }
    const { channel, root } = await workThread(block(proposalOf([long], { type: 'task', title: NAME, base: '0123456789abcdef0123456789abcdef01234567', hosts: ['registry.npmjs.org', 'objects.githubusercontent.com', 'northwind-industries-holdings.jfrog.io'] })))
    const page = await open(`/?c=${channel}&t=${root}`)
    await card(page).waitFor()
    // Nothing runs past the card's edge: every word wraps inside it.
    expect(await card(page).evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0)
    const edge = (await card(page).boundingBox())!
    for (const part of await card(page).locator('[data-task] span, dd').all()) {
      const box = (await part.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width + 0.5)
    }
    await page.close()
  })

  it('shows a block that does not parse as its text, with "ask again"', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1, [1])])))
    const page = await open(`/?c=${channel}&t=${root}`)
    await page.getByText("lead’s proposal didn’t parse: ask again").waitFor()
    expect(await card(page).count()).toBe(0)
    // The raw text, readable as lead wrote it.
    await page.getByText('"waitsOn": [').first().waitFor()
    await page.close()
  })

  it('takes hosts and a budget typed key by key, read when the edit is done', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1), task(2)])))
    const page = await open(`/?c=${channel}&t=${root}`)
    const sent = jobRoutes(page)
    await card(page).getByRole('button', { name: 'Edit' }).click()
    const hosts = card(page).getByLabel('Hosts')
    await hosts.fill('')
    await hosts.pressSequentially('a.com, b.com')
    expect(await hosts.inputValue()).toBe('a.com, b.com')
    const budget = card(page).getByLabel('Budget, $ a task')
    await budget.fill('')
    await budget.pressSequentially('2.5')
    expect(await budget.inputValue()).toBe('2.5')
    await card(page).getByRole('button', { name: 'Done' }).click()
    await card(page).getByText('$2.5 a task').waitFor()
    await card(page).getByText('a.com, b.com').waitFor()
    await card(page).getByRole('button', { name: 'Start' }).click()
    await expect.poll(() => sent.sheet.length).toBe(1)
    expect(sent.sheet[0]!.card).toMatchObject({ hosts: ['a.com', 'b.com'], budget: 2.5 })
    await page.close()
  })

  it('holds Start while Edit is open, so it never starts from values typed but not applied', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1), task(2)])))
    const page = await open(`/?c=${channel}&t=${root}`)
    const start = card(page).getByRole('button', { name: 'Start' })
    expect(await start.isDisabled()).toBe(false)
    await card(page).getByRole('button', { name: 'Edit' }).click()
    expect(await start.isDisabled()).toBe(true)
    await card(page).getByLabel('Budget, $ a task').fill('3')
    expect(await start.isDisabled()).toBe(true)
    await card(page).getByRole('button', { name: 'Done' }).click()
    await expect.poll(() => start.isDisabled()).toBe(false)
    await page.close()
  })

  it('turns red for full access, and the sheet asks for its own box', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1), task(2)], { access: 'full' })))
    const page = await open(`/?c=${channel}&t=${root}`)
    void page.route('**/api/jobs/sheet', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: { lines: ['Start "Show who signed each change" · Tasks · 2 tasks', '  FULL ACCESS: no sandbox.'], full: true, nonce: 'nonce-1', hash: 'h' } }) }))
    await card(page).waitFor()
    expect(await card(page).getAttribute('data-full')).toBe('')
    await card(page).getByText('Full access', { exact: true }).waitFor()
    await card(page).getByRole('button', { name: 'Start' }).click()
    const sheet = page.getByRole('dialog', { name: 'Start sheet' })
    await expect.poll(() => sheet.getAttribute('data-full')).toBe('')
    expect(await sheet.getByRole('button', { name: 'Start 2 tasks' }).isDisabled()).toBe(true)
    await sheet.getByRole('checkbox', { name: /full access/i }).waitFor()
    await page.close()
  })

  it('draws no card from a block lead wrote under another principal', async () => {
    hostRuns(true)
    const channel = `dev/work-${++made}`
    const root = await team.post({ channel, text: 'Show who signed' })
    // The same profile name, written by someone else on the board: not parade's lead.
    await team.backend.reply({ principal: 'local:user:stranger', profile: 'parade-lead' } as never, { to: root.id, text: block(proposalOf([task(1)])) })
    const page = await open(`/?c=${channel}&t=${root.id}`)
    await page.getByText('"title": "Show who signed each change"').first().waitFor()
    expect(await card(page).count()).toBe(0)
    expect(await page.getByText("lead’s proposal didn’t parse").count()).toBe(0)
    await page.close()
  })

  it('draws no card from a block anyone but lead wrote', async () => {
    hostRuns(true)
    const channel = `dev/work-${++made}`
    const root = await team.post({ channel, text: 'Show who signed' })
    await team.as('claude').reply({ to: root.id, text: block(proposalOf([task(1)])) })
    await team.reply({ to: root.id, text: block(proposalOf([task(1)])) })
    const page = await open(`/?c=${channel}&t=${root.id}`)
    await page.getByText('"title": "Show who signed each change"').first().waitFor()
    expect(await card(page).count()).toBe(0)
    await page.close()
  })

  it('groups more than 4 tasks into stages, later ones folded, suggests a split past 8, and lets tasks that wait start as a Plan', async () => {
    hostRuns(true)
    const nine = [task(1), task(2), task(3, [0]), task(4, [2]), task(5), task(6), task(7), task(8), task(9)]
    const { channel, root } = await workThread(block(proposalOf(nine)))
    const page = await open(`/?c=${channel}&t=${root}`)
    await card(page).waitFor()
    await card(page).getByText('Stage 1 · 7 in parallel').waitFor()
    await card(page).getByText('Stage 2 · 1 task').waitFor()
    // A later stage is folded: its task isn't shown until it is opened.
    expect(await card(page).getByText('Step 4').isVisible()).toBe(false)
    await card(page).getByText('Stage 3 · 1 task').click()
    expect(await card(page).getByText('Step 4').isVisible()).toBe(true)
    await card(page).getByText('More than 8 tasks').waitFor()
    expect(await card(page).getByRole('button', { name: 'Start' }).isDisabled()).toBe(false)
    expect(await card(page).getByText('Its tasks wait on each other').count()).toBe(0)
    await page.close()
  })

  it('says why Start waits while no host runs work', async () => {
    hostRuns(false)
    const { channel, root } = await workThread(block(proposalOf([task(1)])))
    const page = await open(`/?c=${channel}&t=${root}`)
    await card(page).waitFor()
    expect(await card(page).getByRole('button', { name: 'Start' }).isDisabled()).toBe(true)
    await card(page).getByText("Starting needs parade's host running work").waitFor()
    await page.close()
  })

  it('Ask lead posts the owner\'s words to lead in the thread', async () => {
    hostRuns(true)
    const { channel, root } = await workThread(block(proposalOf([task(1), task(2)])))
    const page = await open(`/?c=${channel}&t=${root}`)
    await card(page).getByRole('button', { name: 'Ask lead' }).click()
    await card(page).getByLabel('Ask lead').fill('merge 1 and 2')
    await card(page).getByLabel('Ask lead').press('Enter')
    await expect.poll(async () => (await team.readThread({ id: root })).replies.at(-1)?.text).toBe(`@[${me}+parade-lead] merge 1 and 2`)
    const asked = (await team.readThread({ id: root })).replies.at(-1)!
    expect(asked.by).toEqual({ principal: me, profile: null })
    expect(asked.mentions).toEqual([`${me}+parade-lead`])
    await page.close()
  })
})

describe('lead in the agents list', () => {
  it('says lead answers in work threads, and offers no mention', async () => {
    const page = await open('/?c=dev&v=agents')
    const lead = page.getByRole('listitem', { name: 'Lead', exact: true })
    await lead.getByText('Lead answers in work threads').waitFor()
    expect(await lead.getByRole('button', { name: /^Mention in/ }).count()).toBe(0)
    await page.getByRole('listitem', { name: 'Claude' }).getByRole('button', { name: /^Mention in/ }).waitFor()
    // Someone else's session under the same profile name is not parade's lead: no note on it.
    expect(await page.getByRole('listitem', { name: 'parade-lead' }).getByText('Lead answers in work threads').count()).toBe(0)
    await page.close()
  })
})

describe('New work\'s Enter', () => {
  it.each(['board', 'chat'])('sends a multiline proposal from %s to lead and opens the work thread', async source => {
    hostRuns(true)
    const page = await open(source === 'board' ? '/?c=dev&v=board' : '/?c=dev')
    const channel = `dev/work-${++made}`
    const root = await team.post({ channel, text: 'Fix the login redirect\nand its test' })
    const sent: Record<string, unknown>[] = []
    void page.route('**/api/jobs/propose', (route) => {
      sent.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: { channel, thread: root.id } }) })
    })
    await page.getByRole('button', { name: 'New work' }).click()
    const composer = page.getByRole(source === 'board' ? 'dialog' : 'region', { name: 'New work in #dev' })
    const box = composer.getByLabel('Describe the work')
    await box.fill('Fix the login redirect')
    await box.press('Shift+Enter')
    await box.pressSequentially('and its test')
    expect(await box.inputValue()).toBe('Fix the login redirect\nand its test')
    await composer.getByRole('button', { name: /^Repo/ }).click()
    await page.getByLabel('Repo, a full path').fill(join(dir, 'repo'))
    await page.getByLabel('Repo, a full path').press('Enter')
    await box.focus()
    await composer.getByRole('button', { name: 'Create plan' }).click()
    await expect.poll(() => sent).toEqual([{ channel: 'dev', text: 'Fix the login redirect\nand its test', type: 'plan', settings: { repo: join(dir, 'repo'), base: 'main', access: 'sandboxed', hosts: ['registry.npmjs.org'], budget: 5, timeout: '45m', worker: 'worker' } }])
    await composer.waitFor({ state: 'hidden' })
    await expect.poll(() => new URL(page.url()).searchParams.get('t')).toBe(String(root.id))
    expect(new URL(page.url()).searchParams.get('c')).toBe(channel)
    await page.close()
  })

  it('keeps the description and says why when Enter is refused', async () => {
    hostRuns(true)
    const page = await open('/?c=dev&v=board')
    void page.route('**/api/jobs/propose', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'refused', message: 'Pick a repo: its full path' } }) }))
    await page.getByRole('button', { name: 'New work' }).click()
    const composer = page.getByRole('dialog', { name: 'New work in #dev' })
    await composer.getByLabel('Describe the work').fill('Fix the login redirect')
    await composer.getByRole('button', { name: 'Ask lead to plan' }).click()
    await composer.getByText('Pick a repo: its full path').waitFor()
    expect(await composer.getByLabel('Describe the work').inputValue()).toBe('Fix the login redirect')
    await page.close()
  })
})
