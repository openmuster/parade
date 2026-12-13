import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright'
import { board, type Board } from '@openmuster/muster'
import { activityFile, recorder } from '../lib/activity.ts'

// The harness is muster's own for its templates: a board in a temporary folder, `next dev` on a free port,
// and the same board opened here to write to it as an agent would.
const ROOT = join(import.meta.dirname, '..')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })

let dir: string
let url: string
let port: number
let server: ChildProcess
let team: Board
let browser: Browser
let me: string
const problems: string[] = []

/** A client claim, as muster's `board({ client })` takes it. */
type Claim = { name: string; source: 'env' | 'flag' } | null

/**
 * Whether the muster installed keeps client claims and confirmed makers (`actorMaker`). The pinned release may not:
 * then the tests of them are skipped. See docs/04-reference/02-working-on-it.md for running them on a local muster.
 */
const makersInMuster = (): boolean => typeof (team as unknown as { actorMaker?: unknown }).actorMaker === 'function'

/** The board as one of your agents that says it runs in `client`. */
const as = (profile: string, client: Claim): Board => board({ dir: join(dir, 'board'), as: profile, client } as Parameters<typeof board>[0])

/** Confirms an actor's maker in muster, as the board's owner. */
const confirm = (actor: string, maker: string | null) => (team as unknown as { actorMaker: (request: { actor: string; maker: string | null }) => Promise<unknown> }).actorMaker({ actor, maker })

/** Each actor's confirmed maker, by handle, as muster's `actors()` gives it. */
const makers = async (): Promise<Map<string, unknown>> => new Map((await team.actors()).actors.map((actor) => [actor.handle, (actor as { maker?: unknown }).maker ?? null]))

/** The thread open beside its channel. */
const drawer = (page: Page) => page.getByRole('complementary', { name: /^Thread in #/ })

async function open(path: string, viewport = { width: 1280, height: 800 }, touch = false): Promise<Page> {
  const page = await browser.newPage({ viewport, ...(touch ? { hasTouch: true } : {}) })
  page.on('pageerror', (error) => problems.push(error.message))
  await page.goto(`${url}${path}`)
  await page.locator('.live.on:visible').first().waitFor()
  return page
}

/** One request with headers a browser wouldn't let a page set: a forged Host, or another site's Origin. */
const raw = (path: string, options: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> =>
  new Promise((done, fail) => {
    const call = request({ host: '127.0.0.1', port, path, method: options.method ?? 'GET', headers: options.headers }, (response) => {
      let body = ''
      response.on('data', (chunk) => (body += chunk))
      response.on('end', () => done({ status: response.statusCode ?? 0, headers: response.headers, body }))
    })
    call.on('error', fail)
    call.end(options.body)
  })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-browser-'))
  // A port of your own when one is given (PARADE_PORT), so a run stays clear of a parade already serving; else any free one.
  port = Number(process.env.PARADE_PORT) || (await freePort())
  url = `http://127.0.0.1:${port}`
  team = board({ dir: join(dir, 'board') })
  me = (await team.whoami()).principal
  await team.post({ channel: 'dev', text: 'the board is open' })
  server = spawn(join(ROOT, 'node_modules', '.bin', 'next'), ['dev', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, MUSTER_DIR: join(dir, 'board'), MUSTER_CONFIG: join(dir, 'config'), NEXT_TELEMETRY_DISABLED: '1', PARADE_WORK_PORT: process.env.PARADE_WORK_PORT ?? '4999', PARADE_STATE: join(dir, 'state') },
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
})

describe('the page', () => {
  it('shows what an agent posts without a reload, and never runs what a message says', async () => {
    const page = await open('/?c=dev')
    const root = await team.as('claude').post({ channel: 'dev', text: 'landed live <img src=x onerror="document.title=\'pwned\'"> <b>bold</b>\n```html\n<img src=x onerror="document.title=\'pwned\'">\n```\n' })
    await page.getByText('landed live').waitFor()
    // Fenced code is coloured once its language loads: wait for that, then look again.
    await page.locator('.msg [data-slot=code-block-content] span[style]').first().waitFor()
    // The block's own code isn't drawn as inline code: no box of its own inside the block.
    expect(await page.locator('.msg [data-slot=code-block-content] > code').first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
    expect(await page.locator('.body img, .body b').count()).toBe(0)
    expect(await page.title()).toMatch(/^(\(\d+\) |\* )?#dev · parade$/)
    // Copying the code doesn't open the thread its row stands for.
    await page.locator('.msg.row', { hasText: 'landed live' }).hover()
    await page.locator('.msg.row', { hasText: 'landed live' }).getByRole('button', { name: 'Copy' }).click()
    expect(page.url()).not.toMatch(/t=/)
    await expect.poll(() => page.locator('.msg', { hasText: 'landed live' }).locator('.by b').textContent()).toBe('Claude')
    // A row is a button, but its message's words can be selected and copied; its own controls' labels can't.
    const userSelect = (el: Element) => getComputedStyle(el).userSelect
    expect(await page.locator('.msg.row', { hasText: 'landed live' }).evaluate(userSelect)).not.toBe('none')
    expect(await page.locator('.msg.row', { hasText: 'landed live' }).getByRole('button', { name: 'Copy' }).evaluate(userSelect)).toBe('none')
    // No pull-to-refresh behind the page, but a sideways trackpad swipe still goes back and forward.
    expect(await page.evaluate(() => { const style = getComputedStyle(document.documentElement); return [style.overscrollBehaviorY, style.overscrollBehaviorX] })).toEqual(['none', 'auto'])

    await page.locator('.msg.row', { hasText: 'landed live' }).click()
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await team.as('claude').reply({ to: root.id, text: 'and a reply' })
    await page.getByText('and a reply').waitFor()
    await page.close()
  })

  it('marks an agent\'s message with its face and Agent, whoever\'s profile it is, and a person\'s with neither', async () => {
    await team.post({ channel: 'who-wrote', text: 'a person wrote this' })
    await team.as('writer').post({ channel: 'who-wrote', text: 'an agent of yours wrote this' })
    await team.backend.post({ principal: 'local:user:zed', profile: 'scout' }, { channel: 'who-wrote', text: 'another principal\'s agent wrote this' })
    const page = await open('/?c=who-wrote')
    const message = (text: string) => page.locator('.msg', { hasText: text })
    await message('another principal').waitFor()
    const ours = message('an agent of yours')
    expect(await ours.locator('.agent-badge').textContent()).toBe('Agent')
    expect(await ours.locator('.by').textContent()).toContain('for ')
    // An agent with no maker: the first letter of its name, in its tint.
    expect(await ours.locator('.face').getAttribute('data-face')).toBe('letter')
    expect(await ours.locator('.face').textContent()).toBe('W')
    expect(await message('another principal').locator('.by').textContent()).toContain('via zed')
    expect(await message('another principal').locator('.agent-badge').count()).toBe(1)
    expect(await message('a person wrote').locator('.agent-badge').count()).toBe(0)
    await page.close()
  })

  it('cuts a long message short in the channel without a sixth line showing through the bubble\'s padding', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, n) => `Paragraph ${n + 1}: one line of a long message about what this board is for.`)
    const root = await team.as('lead').post({ channel: 'clamped', text: paragraphs.join('\n\n') })
    const page = await open('/?c=clamped')
    const row = page.locator(`[data-thread="${root.id}"]`)
    await row.waitFor()
    // line-clamp hides only what is past the padding box: whatever clamps must have no bottom padding, or the next
    // line shows in it.
    const clamp = await row.locator('[data-slot=bubble-content]').evaluate((bubble) => {
      const clamped = [bubble, ...bubble.querySelectorAll('*')].find((el) => getComputedStyle(el).webkitLineClamp === '5')
      return clamped ? { padding: getComputedStyle(clamped).paddingBottom, cut: clamped.scrollHeight > clamped.clientHeight } : null
    })
    expect(clamp).toEqual({ padding: '0px', cut: true })
    await page.close()
  })

  it('draws a claude agent as its maker\'s glyph on its tile, and a person as a letter', async () => {
    await team.post({ channel: 'faces', text: 'a person asks' })
    await team.as('claude').post({ channel: 'faces', text: 'claude answers' })
    const page = await open('/?c=faces')
    const face = (text: string) => page.locator('.msg', { hasText: text }).locator('.face')
    await face('claude answers').waitFor()
    expect(await face('claude answers').getAttribute('data-maker')).toBe('claude')
    const glyph = face('claude answers').locator('.glyph')
    expect(await glyph.evaluate((element) => getComputedStyle(element).maskImage)).toContain('/glyphs/claude.svg')
    expect(await glyph.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgb(255, 255, 255)')
    expect(await glyph.evaluate((element) => getComputedStyle(element.parentElement!).backgroundColor)).toBe('rgb(230, 104, 61)')
    expect(await face('claude answers').textContent()).toBe('')
    expect(await face('a person asks').getAttribute('data-face')).toBe('letter')
    expect(await face('a person asks').textContent()).toBe(me.split(':').at(-1)!.slice(0, 1).toUpperCase())
    // The glyph itself is served, as a picture the page's policy lets it load.
    const served = await page.request.get(`${url}/glyphs/claude.svg`)
    expect(served.status()).toBe(200)
    expect(served.headers()['content-type']).toContain('image/svg+xml')
    await page.close()
  })

  it('mutes the face of an agent that only claims its maker, says what it claims, and draws a confirmed one at full strength', async (context) => {
    if (!makersInMuster()) return context.skip('needs a muster with client claims and actorMaker: see docs/04-reference/02-working-on-it.md')
    await as('claimer', { name: 'claude-code', source: 'env' }).post({ channel: 'claims', text: 'claimer says hello' })
    await as('vouched', { name: 'claude-code', source: 'env' }).post({ channel: 'claims', text: 'vouched says hello' })
    await as('codex', null).post({ channel: 'claims', text: 'a profile named codex' })
    await confirm(`${me}+vouched`, 'codex')
    const page = await open('/?c=claims')
    const face = (text: string) => page.locator('.msg', { hasText: text }).locator('.face')
    await face('a profile named codex').waitFor()
    const claimed = face('claimer says hello')
    expect(await claimed.getAttribute('data-maker')).toBe('claude')
    expect(await claimed.getAttribute('data-source')).toBe('claimed')
    expect(await claimed.getAttribute('title')).toBe("Says it's Claude Code (not confirmed)")
    const muted = await claimed.locator('.face-tile').evaluate((element) => ({ opacity: Number(getComputedStyle(element).opacity), filter: getComputedStyle(element).filter }))
    expect(muted.opacity).toBeLessThan(1)
    expect(muted.filter).toContain('grayscale')
    // The owner's word wins over what it claims, at full strength.
    const confirmed = face('vouched says hello')
    expect(await confirmed.getAttribute('data-maker')).toBe('codex')
    expect(await confirmed.getAttribute('data-source')).toBe('confirmed')
    expect(await confirmed.locator('.face-tile').evaluate((element) => Number(getComputedStyle(element).opacity))).toBe(1)
    // A profile's name is no sign of a maker: its letter. Every agent still says Agent.
    expect(await face('a profile named codex').getAttribute('data-face')).toBe('letter')
    for (const text of ['claimer says hello', 'vouched says hello', 'a profile named codex']) expect(await page.locator('.msg', { hasText: text }).locator('.agent-badge').textContent()).toBe('Agent')
    await page.close()
  })

  it('sets and clears an agent\'s maker from People and agents, and says where each face comes from', async (context) => {
    if (!makersInMuster()) return context.skip('needs a muster with client claims and actorMaker: see docs/04-reference/02-working-on-it.md')
    await as('picked', { name: 'my-bot', source: 'flag' }).post({ channel: 'pick-maker', text: 'picked checking in' })
    const page = await open('/?v=agents')
    const list = page.getByRole('region', { name: 'People and agents' })
    const picked = list.getByRole('listitem', { name: 'picked' })
    await expect.poll(() => picked.locator('.face-from').textContent()).toBe('Says my-bot')
    expect(await picked.locator('.face').getAttribute('data-face')).toBe('letter')
    // The roster's agent: parade runs it.
    expect(await list.getByRole('listitem', { name: 'Claude', exact: true }).locator('.face-from').textContent()).toBe('Claude (parade runs it)')
    await picked.getByRole('button', { name: 'Set picked’s maker' }).click()
    // Keystone's menu opens in a portal a frame after the click: wait for it before reading what it lists.
    await page.getByRole('menuitem').first().waitFor()
    expect(await page.getByRole('menuitem').allTextContents()).toEqual(['Claude', 'Codex', 'Gemini', 'Grok', 'None'])
    await page.getByRole('menuitem', { name: 'Gemini' }).click()
    // The toast names the maker as the menu does, not by its id.
    await page.locator('[data-slot=toast]', { hasText: /Confirmed as Gemini/ }).waitFor()
    await expect.poll(async () => (await makers()).get('picked')).toMatchObject({ value: 'gemini', confirmedBy: me })
    await expect.poll(() => picked.locator('.face').getAttribute('data-maker')).toBe('gemini')
    expect(await picked.locator('.face').getAttribute('data-source')).toBe('confirmed')
    expect(await picked.locator('.face-from').textContent()).toBe('Gemini (confirmed)')
    await picked.getByRole('button', { name: 'Set picked’s maker' }).click()
    await page.getByRole('menuitem', { name: 'None' }).click()
    await expect.poll(async () => (await makers()).get('picked')).toBeNull()
    await expect.poll(() => picked.locator('.face').getAttribute('data-face')).toBe('letter')
    expect(await picked.locator('.face-from').textContent()).toBe('Says my-bot')
    await page.close()
  })

  it('sends a reply that names an agent by its whole ID, picked from the list', async () => {
    const root = await team.post({ channel: 'dev', text: 'a thread to reply in' })
    const page = await open(`/?t=${root.id}`)
    const box = drawer(page).getByRole('combobox')
    await box.pressSequentially('look @cl')
    await page.getByRole('option', { name: /Claude/ }).waitFor()
    await box.press('Enter')
    expect(await box.inputValue()).toMatch(/^look @\w+\/claude $/)
    await box.pressSequentially('please')
    await box.press('Enter')
    const chip = page.locator('.msg .mention', { hasText: '@Claude' })
    await chip.waitFor()
    // The chip's ground is solid and its own, not a see-through tint that takes the colour of what is under it.
    const ground = await chip.evaluate((el) => {
      const probe = document.createElement('canvas').getContext('2d')!
      const rgba = (colour: string) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1); return [...probe.getImageData(0, 0, 1, 1).data] }
      const bubble = el.closest('[data-slot=bubble-content]')!
      return { chip: rgba(getComputedStyle(el).backgroundColor), bubble: rgba(getComputedStyle(bubble).backgroundColor) }
    })
    expect(ground.chip[3]).toBe(255)
    expect(ground.chip).not.toEqual(ground.bubble)
    const read = await team.readThread({ id: root.id })
    expect(read.replies.at(-1)?.text).toBe(`look @[${me}+claude] please`)
    expect(await box.inputValue()).toBe('')
    await page.close()
  })

  it('draws the channel\'s header and the thread\'s at one height, so their lines meet', async () => {
    const root = await team.post({ channel: 'dev', text: 'a thread beside its channel' })
    const page = await open(`/?c=dev&t=${root.id}`)
    await drawer(page).waitFor()
    const bottom = (selector: string) => page.locator(selector).evaluate((el) => {
      const box = el.firstElementChild!.getBoundingClientRect()
      return { height: Math.round(box.height), bottom: Math.round(box.bottom) }
    })
    const stream = await bottom('section.stream')
    expect(stream.height).toBe(48)
    expect(await bottom('aside.drawer')).toEqual(stream)
    await page.close()
  })

  it('attaches a picture, shows it in the thread, beside it, and on the canvas', async () => {
    const root = await team.post({ channel: 'dev', text: 'a thread for pictures' })
    const page = await open(`/?t=${root.id}`)
    await drawer(page).locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
    await drawer(page).locator('.drafts .chip', { hasText: 'dot.png' }).waitFor()
    await drawer(page).getByRole('combobox').fill('here it is')
    await drawer(page).getByRole('button', { name: 'Send' }).click()
    await drawer(page).locator('.msg .thumb img').waitFor()
    // The thread stands in for the pane while it is open; its header brings the pane back, and the pane the thread.
    await page.getByRole('button', { name: 'Show the preview' }).click()
    await page.locator('.stage .picture img').waitFor()
    expect(await drawer(page).count()).toBe(1)
    expect(await page.getByRole('tab',{name:'Canvas'}).count()).toBe(0)
    expect((await team.readThread({ id: root.id })).replies.at(-1)?.attachments.map((file) => file.name)).toEqual(['dot.png'])
    await page.getByRole('button', { name: 'Back to the thread' }).click()
    await drawer(page).getByText('here it is').waitFor()
    expect(new URL(page.url()).searchParams.get('t')).toBe(String(root.id))
    await page.close()
  })

  it('opens a preview when an agent labels a message, and never one that points at parade itself', async () => {
    const root = await team.post({ channel: 'dev', text: 'a thread with something running' })
    const page = await open(`/?t=${root.id}`)
    await page.getByRole('button', { name: 'Show the preview' }).click()
    const reply = await team.as('claude').reply({ to: root.id, text: 'it is up' })
    await team.as('claude').label({ id: reply.id, set: { preview: `http://localhost:${port + 7}/claude/` } })
    await expect.poll(() => page.locator('.stage iframe').getAttribute('src')).toBe(`http://localhost:${port + 7}/claude/`)
    await team.as('claude').label({ id: reply.id, set: { preview: `http://localhost:${port}/api/snapshot` } })
    await expect.poll(() => page.locator('.stage iframe').count()).toBe(0)
    await page.close()
  })

  it('shows an agent at work as it happens, as text, and takes the card away when the wake is done', async () => {
    const root = await team.post({ channel: 'dev', text: 'a thread an agent is working on' })
    const page = await open(`/?t=${root.id}`)
    const record = recorder(activityFile(join(dir, 'state', 'activity'), root.id, 'claude'))
    record({ kind: 'start', resumed: true })
    record({ kind: 'tool', name: 'Bash', what: `mu read ${root.id}` })
    const card = page.getByRole('group', { name: 'Claude is working' })
    await card.getByText(`Running mu read ${root.id}`).waitFor()
    const trace = card.getByRole('button', { name: /1 step/ })
    expect(await trace.getAttribute('aria-expanded')).toBe('false')
    await trace.click()
    // What is announced is that it is at work, not each step as it streams in.
    expect(await card.getByRole('status').textContent()).toBe('Claude is working')
    expect(await card.textContent()).toContain('resumed')
    expect(await card.locator('.step').getAttribute('data-state')).toBe('running')
    record({ kind: 'tool-done', ok: true })
    record({ kind: 'turn' })
    record({ kind: 'text', text: 'Almost <img src=x onerror="document.title=\'pwned\'"> ' })
    record({ kind: 'text', text: 'there' })
    await card.getByText('Almost <img', { exact: false }).waitFor()
    await card.getByText('Typing').waitFor()
    await expect.poll(() => card.locator('.step').getAttribute('data-state')).toBe('ok')
    expect(await card.locator('img').count()).toBe(0)
    expect(await page.title()).toMatch(/^(\(\d+\) |\* )?#dev · parade$/)
    // Another thread's activity is not this one's.
    recorder(activityFile(join(dir, 'state', 'activity'), root.id + 1000, 'claude'))({ kind: 'start', resumed: false })
    record({ kind: 'done', ok: true })
    await expect.poll(() => page.getByRole('group', { name: /is working/ }).count()).toBe(0)
    await page.close()
  })

  it('fits a phone without scrolling sideways, one pane at a time', async () => {
    await team.as('claude').post({channel:'preview-phone',text:'Ready http://localhost:4327/'})
    const page = await open('/?c=preview-phone', { width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.locator('.pane').isVisible()).toBe(false)
    await page.getByRole('button', { name: 'Open preview' }).click()
    expect(await page.locator('.pane').isVisible()).toBe(true)
    expect(await page.locator('.stream').isVisible()).toBe(false)
    await page.close()
  })

  describe('the board', () => {
    const column = (page: Page, name: string) => page.getByRole('listbox', { name, exact: true })
    const card = (page: Page, id: number) => page.getByRole('option', { name: new RegExp(`^#${id} `) })
    const state = async (id: number) => (await team.readThread({ id })).task

    it('marks a card done and reopens it without opening the thread', async () => {
      const { task } = await team.taskCreate({ channel: 'quick', text: 'Quick actions' })
      const page = await open('/?c=quick&v=board')
      const actions = page.getByRole('button', { name: `Actions for task #${task.id}` })
      await actions.click()
      await page.getByRole('menuitem', { name: 'Mark done' }).click()
      await expect.poll(async () => (await state(task.id))?.state).toBe('completed')
      await column(page, 'Done').getByRole('option', { name: /Quick actions/ }).waitFor()
      await actions.click()
      await page.getByRole('menuitem', { name: 'Reopen' }).click()
      await expect.poll(async () => (await state(task.id))?.state).toBe('ready')
      expect(await drawer(page).count()).toBe(0)
      await page.close()
    })

    it('shows a channel\'s tasks in their columns, and moves a card by dragging it', async () => {
      const first = (await team.taskCreate({ channel: 'work', text: 'drag me to done' })).task
      const next = (await team.taskCreate({ channel: 'work', text: 'waits for the first', needs: [first.id] })).task
      const page = await open('/?c=work&v=board')
      await column(page, 'Ready').getByRole('option', { name: /drag me to done/ }).waitFor()
      await column(page, 'Backlog').getByRole('option', { name: /waits for the first/ }).waitFor()

      const from = (await card(page, first.id).boundingBox())!
      const to = (await column(page, 'Done').boundingBox())!
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 3 })
      // While it moves, a column it can't go to fades.
      await expect.poll(() => page.locator('[data-column="doing"]').evaluate((el) => getComputedStyle(el).opacity)).toBe('0.4')
      await page.mouse.move(to.x + to.width / 2, to.y + 40, { steps: 12 })
      await page.mouse.up()

      await expect.poll(async () => (await state(first.id))?.state).toBe('completed')
      await column(page, 'Done').getByRole('option', { name: /drag me to done/ }).waitFor()
      await page.getByText(`That readied #${next.id}`).waitFor()
      await expect.poll(async () => (await state(next.id))?.state).toBe('ready')
      await page.close()
    })

    it('moves a card with the keyboard, and leaves a card someone holds where it is', async () => {
      const task = (await team.taskCreate({ channel: 'work', text: 'park me with keys' })).task
      const held = (await team.taskCreate({ channel: 'work', text: 'claude has this', for: 'claude' })).task
      await team.as('claude').taskClaim({ id: held.id })
      const page = await open('/?c=work&v=board')
      await card(page, task.id).focus()
      await page.keyboard.press('Space')
      await expect.poll(() => card(page, task.id).getAttribute('aria-selected')).toBe('true')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Space')
      await expect.poll(async () => (await state(task.id))?.hold?.kind).toBe('backlog')
      await column(page, 'Backlog').getByRole('option', { name: /park me with keys/ }).waitFor()

      const holding = column(page, 'In progress').getByRole('option', { name: /claude has this/ })
      expect(await holding.getAttribute('aria-description')).toBe('stays in this column')
      await holding.focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Space')
      expect((await state(held.id))?.state).toBe('claimed')
      await page.close()
    })

    it('keeps a card lifted while Space is held: the key\'s repeats don\'t drop it', async () => {
      const task = (await team.taskCreate({ channel: 'work', text: 'hold the key on me' })).task
      const page = await open('/?c=work&v=board')
      await card(page, task.id).focus()
      // The second down is a repeat, as a held key sends.
      await page.keyboard.down('Space')
      await page.keyboard.down('Space')
      await page.keyboard.up('Space')
      expect(await card(page, task.id).getAttribute('aria-selected')).toBe('true')
      await page.keyboard.press('Escape')
      await page.close()
    })

    it('opens a card\'s thread, moves and calls off the task from there, and goes back to the board', async () => {
      const task = (await team.taskCreate({ channel: 'work', text: 'open me' })).task
      const page = await open('/?c=work&v=board')
      await card(page, task.id).focus()
      await page.keyboard.press('Enter')
      await page.waitForURL(new RegExp(`t=${task.id}`))
      await page.locator('[role=article].msg.root', { hasText: 'open me' }).waitFor()
      await page.getByRole('button', { name: 'Ready', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Blocked' }).click()
      await expect.poll(async () => (await state(task.id))?.hold?.kind).toBe('needs_input')
      await page.getByRole('button', { name: 'Blocked', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Call off…' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Call it off' }).click()
      await expect.poll(async () => (await state(task.id))?.state).toBe('canceled')
      await page.getByRole('button', { name: 'Close the thread' }).click()
      await page.waitForURL((address) => !address.search.includes('t='))
      expect(page.url()).toMatch(/v=board/)
      await column(page, 'Ready').waitFor()
      expect(await card(page, task.id).count()).toBe(0)
      await page.close()
    })

    it('makes a task from the page, ready or parked', async () => {
      const page = await open('/?c=work&v=board')
      await page.getByRole('button', { name: 'New task in Backlog' }).click()
      const close = page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true })
      await expect.poll(() => close.evaluate(el => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual([28, 28])
      await page.getByRole('dialog').getByLabel('What needs doing').fill('write the release notes')
      await page.getByRole('dialog').getByRole('button', { name: 'Park in backlog' }).click()
      await column(page, 'Backlog').getByRole('option', { name: /write the release notes/ }).waitFor()
      const made = (await team.taskList({ channel: 'work', state: 'all' })).tasks.find((task) => task.text === 'write the release notes')
      expect(made).toMatchObject({ state: 'blocked', hold: { kind: 'backlog' } })
      await page.close()
    })

    it('draws the columns on a channel with no tasks, and adds one from its column', async () => {
      await team.post({ channel: 'no-tasks', text: 'a channel with threads and no tasks' })
      const page = await open('/?c=no-tasks&v=board')
      for (const name of ['Backlog', 'Ready', 'Done']) await column(page, name).waitFor()
      expect(await page.getByText('No tasks in #no-tasks').count()).toBe(0)
      await page.getByRole('button', { name: 'New task in Ready' }).click()
      await page.getByRole('dialog').getByLabel('What needs doing').fill('the first task here')
      await page.getByRole('dialog').getByRole('button', { name: 'Add to Ready' }).click()
      await column(page, 'Ready').getByRole('option', { name: /the first task here/ }).waitFor()
      await page.close()
    })

    it('fits a phone: the columns scroll inside the board, not the page', async () => {
      const page = await open('/?c=work&v=board', { width: 390, height: 844 })
      await column(page, 'Ready').waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect(await page.locator('.pane').count()).toBe(0)
      await page.close()
    })

    it('scrolls the board when a finger swipes across a card, and moves nothing', async () => {
      const task = (await team.taskCreate({ channel: 'work', text: 'swipe across me' })).task
      const page = await open('/?c=work&v=board', { width: 390, height: 844 }, true)
      const target = card(page, task.id)
      await target.waitFor()
      const scroller = page.getByRole('group', { name: 'Tasks in #work' })
      const box = (await target.boundingBox())!
      const cdp = await page.context().newCDPSession(page)
      // A real finger: touch events, a few moves across, the way a person flicks a list sideways.
      const x = Math.round(box.x + 30)
      const y = Math.round(box.y + 20)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      for (let step = 1; step <= 10; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - step * 20, y }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50)
      expect(await page.locator('[data-dragging]').count()).toBe(0)
      expect((await state(task.id))?.state).toBe('ready')
      await page.close()
    })

    it('shows a task\'s title as its card\'s title and the body\'s lines under it, on the card and in the thread', async () => {
      const text = 'Add a search box to the recipes page\n\nWhy: readers cannot find a dish by name.\nDone when: typing a name filters the list.\nWhere: web/search'
      const task = (await team.as('editor').taskCreate({ channel: 'briefs', text })).task
      const page = await open('/?c=briefs&v=board')
      const target = card(page, task.id)
      await target.waitFor()
      expect(await target.locator('.task-title').textContent()).toBe('Add a search box to the recipes page')
      expect(await target.locator('.task-body').evaluate((el) => (el as HTMLElement).innerText)).toBe('Why: readers cannot find a dish by name.\nDone when: typing a name filters the list.\nWhere: web/search')
      await target.click()
      await page.waitForURL(new RegExp(`t=${task.id}`))
      const root = page.locator('.msg.root')
      expect(await root.locator('.task-title').textContent()).toBe('Add a search box to the recipes page')
      expect(await root.locator('.task-body').evaluate((el) => (el as HTMLElement).innerText)).toBe('Why: readers cannot find a dish by name.\nDone when: typing a name filters the list.\nWhere: web/search')
      await page.close()
    })

    it('marks an agent\'s question on its card, in its thread and in Activity, and answers it from the thread', async () => {
      // muster's convention: the agent holds the task, asks in the thread, and blocks it `needs_input`.
      const asked = (await team.as('editor').taskCreate({ channel: 'asks', text: 'Pick the newsletter day\n\nWhy: the print shop needs a date.' })).task
      const held = await team.as('writer').taskClaim({ id: asked.id })
      await team.as('writer').reply({ to: asked.id, text: 'monthly, or weekly?' })
      await team.as('writer').taskBlock({ id: asked.id, token: held.token, kind: 'needs_input', reason: 'Monthly, or weekly in summer?' })
      // One you blocked yourself, as a drag to Blocked does, asks you nothing.
      const mine = (await team.taskCreate({ channel: 'asks', text: 'Held by you' })).task
      await team.taskBlock({ id: mine.id, kind: 'needs_input' })

      const page = await open('/?c=asks&v=board')
      const question = card(page, asked.id)
      await question.waitFor()
      expect(await question.getAttribute('data-question')).toBe('')
      expect(await question.textContent()).toContain('Needs your answer')
      expect(await card(page, mine.id).getAttribute('data-question')).toBeNull()
      expect(await card(page, mine.id).textContent()).toContain('on hold')
      // The rail says a question waits, apart from what is new.
      await expect.poll(() => page.getByRole('button', { name: /^Activity/ }).getAttribute('aria-label')).toMatch(/1 waiting for your answer/)
      await page.getByRole('button', { name: /^Activity/ }).click()
      const waiting = page.getByRole('region', { name: 'Needs your answer' }).getByRole('button', { name: /Monthly, or weekly in summer\?/ })
      expect(await waiting.textContent()).toContain(`#${asked.id} Pick the newsletter day`)
      await waiting.click()
      await page.waitForURL(new RegExp(`t=${asked.id}`))

      // In the thread: who is waiting and what they asked, and a composer that answers.
      const note = page.getByRole('note', { name: 'Needs your answer' })
      expect(await note.textContent()).toContain('writer is waiting for your answer')
      const box = page.getByRole('combobox', { name: 'Answer writer…' })
      // Enter is a plain reply, here as everywhere, and leaves the task held.
      await box.fill('one more thing first')
      await box.press('Enter')
      await page.locator('.msg', { hasText: 'one more thing first' }).waitFor()
      expect((await state(asked.id))?.state).toBe('blocked')
      // ⌘Enter (Ctrl+Enter off a Mac), or the button, answers: the reply and the unblock in one write.
      expect(await page.getByRole('button', { name: /Answer and unblock/ }).getAttribute('aria-keyshortcuts')).toMatch(/^(Meta|Control)\+Enter$/)
      await box.fill('Monthly, on the first Friday.')
      await box.press('ControlOrMeta+Enter')
      await expect.poll(async () => (await state(asked.id))?.state).toBe('ready')
      expect((await team.readThread({ id: asked.id })).replies.map((reply) => reply.text)).toEqual(['monthly, or weekly?', 'one more thing first', 'Monthly, on the first Friday.'])
      await note.waitFor({ state: 'detached' })
      await page.getByRole('combobox', { name: 'Reply…' }).waitFor()
      await drawer(page).getByRole('button', { name: 'Send' }).waitFor()
      await page.close()
    })
  })

  it('keeps the composer in the drawer under a long question', async () => {
    const asked = (await team.as('editor').taskCreate({ channel: 'asks-long', text: 'A long question' })).task
    const held = await team.as('writer').taskClaim({ id: asked.id })
    await team.as('writer').taskBlock({ id: asked.id, token: held.token, kind: 'needs_input', reason: 'Which of these should go first, and why? '.repeat(24) })
    const page = await open(`/?c=asks-long&t=${asked.id}`, { width: 1280, height: 560 })
    const note = page.getByRole('note', { name: 'Needs your answer' })
    await note.waitFor()
    const box = (await page.getByRole('combobox', { name: 'Answer writer…' }).boundingBox())!
    const pane = (await drawer(page).boundingBox())!
    expect(box.height).toBeGreaterThan(0)
    expect(box.y + box.height).toBeLessThanOrEqual(pane.y + pane.height)
    // The question scrolls in its own box.
    expect(await note.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    // With a file attached, Answer is off, and the composer says why where a touch screen can read it.
    await drawer(page).locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
    await drawer(page).locator('.drafts .chip', { hasText: 'dot.png' }).waitFor()
    expect(await drawer(page).getByRole('button', { name: /Answer and unblock/ }).isDisabled()).toBe(true)
    await expect.poll(() => drawer(page).locator('.composer [role=status]').textContent()).toBe('Send files as a reply before answering.')
    await page.close()
    // On a phone too, where the buttons leave no room beside them: the reason has a line of its own, and all of it shows.
    const phone = await open(`/?c=asks-long&t=${asked.id}`, { width: 390, height: 844 }, true)
    await drawer(phone).locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
    await drawer(phone).locator('.drafts .chip', { hasText: 'dot.png' }).waitFor()
    const reason = drawer(phone).locator('.composer [role=status]')
    await expect.poll(() => reason.textContent()).toBe('Send files as a reply before answering.')
    const shown = await reason.evaluate((el) => ({ width: el.clientWidth, clipped: el.scrollHeight > el.clientHeight }))
    expect(shown.width).toBeGreaterThan(200)
    expect(shown.clipped).toBe(false)
    const files = Array.from({ length: 5 }, (_, i) => ({
      name: 'project-notes-'.repeat(5) + i + '.txt', mimeType: 'text/plain', buffer: Buffer.from('notes ' + i),
    }))
    await drawer(phone).locator('input[type=file]').setInputFiles(files)
    const drafts = drawer(phone).locator('.drafts')
    await expect.poll(() => drafts.locator('.chip').count()).toBe(6)
    expect(await drafts.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
    const remove = drafts.getByRole('button').last()
    expect((await remove.boundingBox())!.width).toBeGreaterThanOrEqual(44)
    await remove.click()
    expect(await drafts.locator('.chip').count()).toBe(5)
    await phone.close()
  })

  describe('whether your answer reaches the agent that asked', () => {
    /** A page whose reads of `/api/agents` are counted, and held back until `release` is called. */
    const watched = async (path: string) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      page.on('pageerror', (error) => problems.push(error.message))
      const reads = { count: 0 }
      let release = () => {}
      const held = new Promise<void>((done) => (release = done))
      await page.route('**/api/agents', async (route) => {
        reads.count++
        await held
        await route.continue()
      })
      await page.goto(`${url}${path}`)
      await page.locator('.live.on:visible').first().waitFor()
      return { page, reads, release }
    }
    const ask = async (channel: string, profile: string, words: string | null) => {
      const asked = (await team.taskCreate({ channel, text: `A question from ${profile}` })).task
      const held = await team.as(profile).taskClaim({ id: asked.id })
      if (words) await team.as(profile).reply({ to: asked.id, text: words })
      await team.as(profile).taskBlock({ id: asked.id, token: held.token, kind: 'needs_input', reason: 'Monthly, or weekly?' })
      return asked.id
    }

    it('says one of the roster\'s agents is woken by your answer, from the thread, and reads no presence for it', async () => {
      // Nothing is answered here: in a real parade the answer would start the agent.
      const wrote = await ask('asks-roster', 'claude', 'monthly, or weekly?')
      const { page, reads, release } = await watched(`/?c=asks-roster&t=${wrote}`)
      const line = drawer(page).locator('.receiver')
      await expect.poll(() => line.textContent()).toBe('Claude will be woken by your answer.')
      expect(await line.getAttribute('data-receiver')).toBe('woken')
      // One that never wrote in its thread is woken only by an answer that names it.
      const silent = await ask('asks-roster', 'claude', null)
      await page.goto(`${url}/?c=asks-roster&t=${silent}`)
      await expect.poll(() => line.textContent()).toBe('Your answer wakes Claude only if it names Claude. Otherwise it waits on the board.')
      expect(reads.count).toBe(0)
      release()
      await page.close()
    })

    it('keeps the line\'s height while a connected agent\'s presence is read, then says it is listening', async () => {
      const id = await ask('asks-connected', 'writer', 'monthly, or weekly?')
      const { page, reads, release } = await watched(`/?c=asks-connected&t=${id}`)
      const note = page.getByRole('note', { name: 'Needs your answer' })
      await note.waitFor()
      await expect.poll(() => reads.count).toBe(1)
      const before = (await note.boundingBox())!.height
      release()
      const line = note.locator('.receiver')
      await expect.poll(() => line.getAttribute('data-receiver')).toBe('resumes')
      expect(await line.locator('span:not([aria-hidden])').textContent()).toBe('Listening now. It will resume on your answer.')
      expect((await note.boundingBox())!.height).toBe(before)
      await page.close()
    })
  })

  describe('an answer that is no longer asked', () => {
    const state = async (id: number) => (await team.readThread({ id })).task
    const ask = async (id: number, profile: string, reason: string) => {
      const held = await team.as(profile).taskClaim({ id })
      await team.as(profile).taskBlock({ id, token: held.token, kind: 'needs_input', reason })
    }

    it('says whose agent asks, when it is another person\'s', async () => {
      const scout = { principal: 'local:user:zed', profile: 'scout' }
      const task = (await team.backend.taskCreate(scout, { channel: 'theirs', text: 'Check the venue' })).task
      const held = await team.backend.taskClaim(scout, { id: task.id })
      await team.backend.taskBlock(scout, { id: task.id, token: held.token, kind: 'needs_input', reason: 'Indoors or out?' })
      const page = await open(`/?t=${task.id}`)
      const note = drawer(page).getByRole('note', { name: 'Needs your answer' })
      await expect.poll(() => note.textContent()).toContain('scout via zed is waiting for your answer')
      await page.getByRole('button', { name: /^Activity/ }).click()
      const row = page.getByRole('region', { name: 'Needs your answer' }).getByRole('button', { name: /Indoors or out\?/ })
      expect(await row.textContent()).toContain('scout via zed asks in')
      await page.close()
    })

    it('is offered as a reply, or handed back to the composer, and is never sent twice as an answer', async () => {
      const task = (await team.as('editor').taskCreate({ channel: 'late', text: 'Pick a paper' })).task
      await ask(task.id, 'writer', 'Matte or gloss?')
      const page = await open(`/?t=${task.id}`)
      const box = drawer(page).getByRole('combobox', { name: 'Answer writer…' })
      await box.waitFor()
      // Someone else answers first: the board has unblocked it by the time this answer lands.
      let held: (() => void) | null = null
      await page.route('**/api/act', async (route) => {
        if (!route.request().postData()?.includes('"do":"answer"')) return route.continue()
        await team.taskUnblock({ id: task.id })
        await new Promise<void>((done) => { held = done })
        await route.continue()
      })
      await box.fill('Matte.')
      await box.press('ControlOrMeta+Enter')
      // While it is on its way the composer answers nothing more: a second ⌘Enter is no second answer.
      await drawer(page).getByRole('combobox', { name: 'Reply…' }).waitFor()
      expect(await drawer(page).getByRole('button', { name: /Answer and unblock/ }).count()).toBe(0)
      await drawer(page).getByRole('combobox', { name: 'Reply…' }).press('ControlOrMeta+Enter')
      await expect.poll(() => held !== null).toBe(true)
      held!()
      const unsent = drawer(page).locator('.unsent', { hasText: 'Matte.' })
      await unsent.getByRole('button', { name: 'Back to the composer' }).waitFor()
      expect(await unsent.getByRole('button', { name: 'Try again' }).count()).toBe(0)
      // Let go, the words go back where they were written.
      await unsent.getByRole('button', { name: 'Back to the composer' }).click()
      await expect.poll(() => drawer(page).getByRole('combobox', { name: 'Reply…' }).inputValue()).toBe('Matte.')
      expect(await unsent.count()).toBe(0)
      await drawer(page).getByRole('combobox', { name: 'Reply…' }).fill('')

      // Asked again, answered, and that answer refused too: sent as a plain reply instead, once.
      await page.unroute('**/api/act')
      await ask(task.id, 'writer', 'Then which weight?')
      const again = drawer(page).getByRole('combobox', { name: 'Answer writer…' })
      await again.waitFor()
      await page.route('**/api/act', async (route) => {
        if (route.request().postData()?.includes('"do":"answer"')) await team.taskUnblock({ id: task.id })
        await route.continue()
      })
      await again.fill('The heavy one.')
      await again.press('ControlOrMeta+Enter')
      await drawer(page).locator('.unsent', { hasText: 'The heavy one.' }).getByRole('button', { name: 'Send as a reply' }).click()
      await drawer(page).locator('.msg:not(.unsent)', { hasText: 'The heavy one.' }).waitFor()
      await expect.poll(async () => (await team.readThread({ id: task.id })).replies.filter((reply) => reply.text === 'The heavy one.').length).toBe(1)
      expect((await team.readThread({ id: task.id })).replies.map((reply) => reply.text)).not.toContain('Matte.')
      expect((await state(task.id))?.state).toBe('ready')
      await page.close()
    })
  })

  describe('sending again, drafts, older threads and new channels', () => {
    it('sends a message whose answer was lost again, and the board has it once', async () => {
      const root = await team.post({ channel: 'dev', text: 'a thread to send again in' })
      const page = await open(`/?t=${root.id}`)
      // The first send reaches the board, but its answer never comes back to the page.
      let lost = false
      await page.route('**/api/act', async (route) => {
        if (lost || route.request().method() !== 'POST') return route.continue()
        lost = true
        await route.fetch()
        await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'unreachable', message: 'no answer' } }) })
      })
      await drawer(page).getByRole('combobox').fill('only once, please')
      await drawer(page).getByRole('button', { name: 'Send' }).click()
      await page.locator('.unsent', { hasText: 'only once, please' }).getByRole('button', { name: 'Try again' }).click()
      await page.locator('.unsent').waitFor({ state: 'detached' })
      expect((await team.readThread({ id: root.id })).replies.map((reply) => reply.text)).toEqual(['only once, please'])
      await page.close()
    })

    it('keeps what was typed in a thread and left, until it is sent', async () => {
      const root = await team.post({ channel: 'dev', text: 'a thread to leave mid-sentence' })
      const page = await open(`/?t=${root.id}`)
      await page.getByRole('combobox', { name: 'Reply…' }).fill('half a thought')
      await page.getByRole('button', { name: 'Close the thread' }).click()
      await page.waitForURL((address) => !address.search.includes('t='))
      await page.getByRole('combobox', { name: 'Reply…' }).waitFor({ state: 'detached' })
      expect(await page.getByRole('combobox', { name: 'Message #dev' }).inputValue()).toBe('')
      await page.locator('.msg.row', { hasText: 'a thread to leave mid-sentence' }).click()
      await expect.poll(() => page.getByRole('combobox', { name: 'Reply…' }).inputValue()).toBe('half a thought')
      await drawer(page).getByRole('button', { name: 'Send' }).click()
      await drawer(page).locator('.msg', { hasText: 'half a thought' }).waitFor()
      await page.reload()
      await page.locator('.live.on:visible').first().waitFor()
      expect(await page.getByRole('combobox', { name: 'Reply…' }).inputValue()).toBe('')
      await page.close()
    })

    it('reads a channel further back, and keeps the older threads as more lands', async () => {
      for (let n = 0; n < 105; n++) await team.post({ channel: 'history', text: `old thread ${n}` })
      const page = await open('/?c=history')
      await page.getByText('old thread 104', { exact: true }).waitFor()
      expect(await page.getByText('old thread 0', { exact: true }).count()).toBe(0)
      await page.getByRole('button', { name: 'Load older' }).click()
      await page.getByText('old thread 0', { exact: true }).waitFor()
      expect(page.url()).toMatch(/[?&]p=2/)
      expect(await page.getByRole('button', { name: 'Load older' }).count()).toBe(0)
      await team.post({ channel: 'history', text: 'a new one' })
      await page.getByText('a new one', { exact: true }).waitFor()
      expect(await page.getByText('old thread 0', { exact: true }).count()).toBe(1)
      await page.close()
    })

    it('makes a channel from the rail, and says what a name the board would refuse is missing', async () => {
      const page = await open('/?c=dev')
      await page.getByRole('button', { name: 'New channel' }).click()
      const name = page.getByRole('textbox', { name: 'Name' })
      // The line under the field, hint or error, is read with it.
      const described = () => name.evaluate((el) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' '))
      expect(await described()).toMatch(/puts one channel under another/)
      await name.fill('has space')
      await name.blur()
      await page.getByText(/Lowercase letters, numbers/).waitFor()
      expect(await described()).toMatch(/^Lowercase letters, numbers/)
      expect(await page.getByRole('button', { name: 'Create' }).isDisabled()).toBe(true)
      await name.fill('made/here')
      await page.getByRole('button', { name: 'Create' }).click()
      await page.waitForURL(/c=made%2Fhere/)
      await page.getByRole('button', { name: '#made/here' }).waitFor()
      expect((await team.channels()).channels.some((entry) => entry.path === 'made/here')).toBe(true)
      await page.close()
    })

    it('judges a channel name when the field is left, not on the way to a good one, and makes it on Enter', async () => {
      const page = await open('/?c=dev')
      await page.getByRole('button', { name: 'New channel' }).click()
      const name = page.getByRole('textbox', { name: 'Name' })
      // A mouse open puts the caret in the field.
      await expect.poll(() => name.evaluate((el) => el === document.activeElement)).toBe(true)
      await name.pressSequentially('typed/')
      expect(await page.getByText(/Lowercase letters, numbers/).count()).toBe(0)
      expect(await name.getAttribute('aria-invalid')).toBe('false')
      // Closed half-typed and opened again: still not judged until it is left.
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'New channel' }).click()
      await expect.poll(() => name.evaluate((el) => el === document.activeElement)).toBe(true)
      expect(await page.getByText(/Lowercase letters, numbers/).count()).toBe(0)
      await name.press('End')
      await name.pressSequentially('here')
      await name.press('Enter')
      await page.waitForURL(/c=typed%2Fhere/)
      expect((await team.channels()).channels.some((entry) => entry.path === 'typed/here')).toBe(true)
      await page.close()
    })

    it('judges a channel name left by Tab after the dialog was last closed with its close button', async () => {
      const page = await open('/?c=dev')
      await page.getByRole('button', { name: 'New channel' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'New channel' }).click()
      const name = page.getByRole('textbox', { name: 'Name' })
      await expect.poll(() => name.evaluate((el) => el === document.activeElement)).toBe(true)
      await name.pressSequentially('Bad Name!')
      await name.press('Tab')
      await page.getByText(/Lowercase letters, numbers/).waitFor()
      await page.close()
    })

    it('opens a dialog by touch without focusing its field, so no keyboard comes up', async () => {
      const page = await open('/?c=dev', { width: 820, height: 1180 }, true)
      await page.getByRole('button', { name: 'New channel' }).tap()
      const name = page.getByRole('textbox', { name: 'Name' })
      await name.waitFor()
      const close = page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true })
      await expect.poll(() => close.evaluate(el => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual([44, 44])
      // Focus is on the dialog, not in the field.
      await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('dialog')
      expect(await name.evaluate((el) => el === document.activeElement)).toBe(false)
      expect(await name.getAttribute('autocapitalize')).toBe('none')
      await page.close()
    })

    it('gives a finger 44px targets on a touch screen, a tablet\'s too, and a pointer the compact ones', async () => {
      const sizes = async (page: Page) => {
        const box = async (target: ReturnType<Page['locator']>) => { const at = (await target.boundingBox())!; return [Math.round(at.width), Math.round(at.height)] }
        return {
          attach: await box(page.getByRole('button', { name: 'Attach a file' }).first()),
          send: await box(page.getByRole('button', { name: 'Send', exact: true }).first()),
          channel: (await box(page.locator('[data-channel="dev"]').first()))[1],
          tab: (await box(page.getByRole('tab', { name: 'Board' })))[1],
        }
      }
      const touch = await open('/?c=dev', { width: 820, height: 1180 }, true)
      expect((await touch.locator('.stream .panel-toolbar').boundingBox())!.height).toBe(56)
      expect(await sizes(touch)).toEqual({ attach: [44, 44], send: [44, 44], channel: 44, tab: 44 })
      expect(await touch.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await touch.close()
      // A phone, with the bigger targets: still nothing scrolls sideways, in the channel or in a thread.
      const phone = await open('/?c=dev', { width: 390, height: 844 }, true)
      const fits = () => phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
      expect(await fits()).toBe(true)
      await phone.locator('.msg.row').first().click()
      await phone.getByRole('combobox', { name: 'Reply…' }).waitFor()
      expect(await fits()).toBe(true)
      await phone.close()
      const mouse = await open('/?c=dev')
      const composer = mouse.locator('.composer').first()
      const before = await composer.boundingBox()
      await composer.locator('textarea').focus()
      expect(await composer.boundingBox()).toEqual(before)
      expect(await sizes(mouse)).toEqual({ attach: [32, 32], send: [32, 32], channel: 32, tab: 32 })
      await mouse.close()
    })

    it('lists channels by name under their first part, folds a group, says what is new in it, and keeps the open one shown', async () => {
      await team.post({ channel: 'docs/guides', text: 'one' })
      await team.post({ channel: 'docs/reference', text: 'two' })
      const page = await open('/?c=docs/guides')
      const docsGroup = page.getByRole('group', { name: 'docs' })
      const here = docsGroup.getByRole('button', { name: '#docs/guides' })
      await here.waitFor()
      // Named by the rest of its path, not three letters of it.
      expect((await here.textContent())?.replace('#', '').trim()).toBe('guides')
      expect(await here.getAttribute('aria-current')).toBe('true')
      const head = docsGroup.getByRole('button', { name: /^docs, 2 channels/ })
      expect(await head.getAttribute('aria-expanded')).toBe('true')
      // Indent the content only. Both edges of the clickable row align with the group header.
      const edges = (button: typeof head) => button.evaluate(el => {
        const { left, right } = el.getBoundingClientRect()
        return [left, right]
      })
      expect(await edges(here)).toEqual(await edges(head))
      expect(await docsGroup.locator('ul').evaluate(el => getComputedStyle(el).borderLeftWidth)).toBe('0px')
      const sibling = docsGroup.getByRole('button', { name: /^#docs\/reference/ })
      await sibling.hover()
      expect(await edges(sibling)).toEqual(await edges(head))
      await sibling.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      expect(await sibling.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
      expect(await sibling.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(await here.evaluate(el => getComputedStyle(el).backgroundColor))
      // A group in the list is a list item holding a group, not a group standing in for the item.
      expect(await docsGroup.evaluate((el) => [el.tagName, el.parentElement?.tagName, el.parentElement?.getAttribute('role') ?? null])).toEqual(['DIV', 'LI', null])
      // Folded, the group keeps the channel on screen and hides the other.
      await head.click()
      await expect.poll(() => head.getAttribute('aria-expanded')).toBe('false')
      expect(await here.isVisible()).toBe(true)
      expect(await docsGroup.getByRole('button', { name: /^#docs\/reference/ }).count()).toBe(0)
      // What it controls is there while something of it is shown.
      const controls = await head.getAttribute('aria-controls')
      expect(await page.locator(`[id="${controls}"]`).count()).toBe(1)
      // Elsewhere, the folded group says what is new in all of it.
      await page.getByRole('button', { name: /^#dev/ }).click()
      await page.waitForURL(/c=dev/)
      await expect.poll(() => docsGroup.getByRole('button', { name: /^#docs\// }).count()).toBe(0)
      // Nothing of it shown, it points at nothing.
      expect(await head.getAttribute('aria-controls')).toBeNull()
      await team.as('claude').post({ channel: 'docs/reference', text: 'news in a folded group' })
      await expect.poll(() => head.getAttribute('aria-label')).toBe('docs, 2 channels, 1 new')
      // Kept in this browser: still folded after a reload.
      await page.reload()
      await expect.poll(() => page.getByRole('button', { name: /^docs, 2 channels/ }).getAttribute('aria-expanded')).toBe('false')
      await page.getByRole('button', { name: /^docs, 2 channels/ }).click()
      await page.getByRole('button', { name: /^#docs\/reference, 1 new/ }).waitFor()
      await page.close()
    })
  })

  it('had no script errors', () => {
    expect(problems).toEqual([])
  })
})

describe('what the server refuses', () => {
  const body = JSON.stringify({ do: 'post', channel: 'dev', text: 'from elsewhere' })
  it('a write from another site, from the agents\' own address, or with no Origin', async () => {
    for (const origin of ['http://evil.test', `http://127.0.0.1:${port + 1}`, undefined]) {
      const answer = await raw('/api/act', { method: 'POST', headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body })
      expect(answer.status).toBe(403)
    }
    const stored = await raw('/api/files', { method: 'POST', headers: { host: `127.0.0.1:${port}`, origin: 'http://evil.test', 'x-file-name': 'x.png' }, body: 'x' })
    expect(stored.status).toBe(403)
    expect((await team.readChannel({ channel: 'dev' })).threads.some((thread) => thread.message.text === 'from elsewhere')).toBe(false)
  })
  it('any request under a name it wasn\'t told to answer for', async () => {
    for (const path of ['/', '/api/snapshot', '/api/feed', '/api/activity?t=1', '/api/files/1/' + 'a'.repeat(64)]) expect((await raw(path, { headers: { host: 'evil.test' } })).status).toBe(403)
    const stored = await raw('/api/files', { method: 'POST', headers: { host: 'evil.test', origin: 'http://evil.test', 'x-file-name': 'x.png' }, body: 'x' })
    expect(stored.status).toBe(403)
  })
  it('takes a file over 10 MB (the route is left out of the proxy for that), and none over 25', async () => {
    const own = { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/octet-stream' }
    const big = await fetch(`${url}/api/files`, { method: 'POST', headers: { ...own, 'x-file-name': 'big.bin' }, body: Buffer.alloc(12 * 1024 * 1024, 7) })
    expect(big.status).toBe(200)
    expect(((await big.json()) as { ok: { size: number } }).ok.size).toBe(12 * 1024 * 1024)
    const huge = await fetch(`${url}/api/files`, { method: 'POST', headers: { ...own, 'x-file-name': 'huge.bin' }, body: Buffer.alloc(26 * 1024 * 1024, 7) })
    expect(huge.status).toBe(413)
    // A body that doesn't say how long it is gets the same limit, counted as it arrives.
    const pieces = new ReadableStream<Uint8Array>({ start(control) { for (let i = 0; i < 27; i++) control.enqueue(new Uint8Array(1024 * 1024)); control.close() } })
    const unsized = await fetch(`${url}/api/files`, { method: 'POST', headers: { ...own, 'x-file-name': 'unsized.bin' }, body: pieces, duplex: 'half' } as RequestInit)
    expect(unsized.status).toBe(413)
  })
  it('to show a page someone attached: it is a download', async () => {
    const page = await team.filePut({ name: 'x.html', type: 'text/html', data: Buffer.from('<script>alert(1)</script>').toString('base64') })
    const root = await team.post({ channel: 'dev', text: 'a page', attachments: [page] })
    const answer = await raw(`/api/files/${root.id}/${page.id}`, { headers: { host: `127.0.0.1:${port}` } })
    expect(answer.status).toBe(200)
    expect(answer.headers['content-type']).toBe('application/octet-stream')
    expect(String(answer.headers['content-disposition'])).toMatch(/^attachment/)
  })
})

describe('a message\'s own actions', () => {
  const more = (page: Page, text: string) => page.locator('[role=article].msg', { hasText: text }).getByRole('button', { name: 'Message actions' })

  it('edits your own message in place, and offers no edit on an agent\'s', async () => {
    const root = await team.post({ channel: 'dev', text: 'a typo hre' })
    await team.as('claude').reply({ to: root.id, text: 'agent words' })
    const page = await open(`/?t=${root.id}`)
    await page.locator('[role=article].msg', { hasText: 'agent words' }).hover()
    await more(page, 'agent words').click()
    await page.getByRole('menuitem', { name: 'Copy link' }).waitFor()
    expect(await page.getByRole('menuitem', { name: 'Edit' }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.locator('[role=article].msg.root').hover()
    await more(page, 'a typo hre').click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    const box = page.getByRole('textbox', { name: 'Edit message' })
    // The box keeps the focus as the menu closes: typing goes straight into it.
    await expect.poll(() => box.evaluate((el) => el === document.activeElement)).toBe(true)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('ere')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await team.readThread({ id: root.id })).message.text).toBe('a typo here')
    await page.locator('[role=article].msg.root', { hasText: 'edited' }).waitFor()
    await page.close()
  })

  it('asks before deleting, and says when that calls a task off', async () => {
    const { task } = await team.taskCreate({ channel: 'dev', text: 'a task to drop' })
    const page = await open(`/?t=${task.id}`)
    await page.locator('[role=article].msg.root').hover()
    await more(page, 'a task to drop').click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    const asking = page.getByRole('alertdialog')
    await asking.getByText(/calls the task off/).waitFor()
    await asking.getByRole('button', { name: 'Delete and call it off' }).click()
    await expect.poll(async () => (await team.task(task.id))?.state).toBe('canceled')
    await page.close()
  })

  it('opens a link to a reply at the reply', async () => {
    const root = await team.post({ channel: 'dev', text: 'a long thread' })
    for (let n = 0; n < 30; n++) await team.reply({ to: root.id, text: `filler ${n}` })
    const target = await team.reply({ to: root.id, text: 'the one linked' })
    for (let n = 0; n < 30; n++) await team.reply({ to: root.id, text: `after ${n}` })
    const page = await open(`/?c=dev&t=${root.id}#m${target.id}`)
    await expect.poll(() => page.locator(`#m${target.id}`).evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight })).toBe(true)
    await page.locator(`#m${target.id}`).hover()
    await more(page, 'the one linked').click()
    await page.getByRole('menuitem', { name: 'Copy link' }).click()
    await page.getByText(/Link copied|couldn’t be copied/).waitFor()
    await page.close()
  })

  it('marks the reply a link lands on for a reader who asked for less motion, and draws it in place', async () => {
    const root = await team.post({ channel: 'dev', text: 'a calm thread' })
    const target = await team.reply({ to: root.id, text: 'landed here calmly' })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
    page.on('pageerror', (error) => problems.push(error.message))
    await page.goto(`${url}/?c=dev&t=${root.id}#m${target.id}`)
    const reply = page.locator(`#m${target.id}`)
    // The mark is drawn, not left out: a raised ground while it is lit.
    await expect.poll(() => reply.evaluate((el) => el.hasAttribute('data-lit') && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)')).toBe(true)
    // A message is drawn in place, even one that just arrived: opening a thread doesn't replay its replies rising in.
    expect(await reply.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    await page.close()
  })

  it('draws the owner\'s card, and leaves an outsider\'s fence as code, a connected agent\'s too', async () => {
    const spec = JSON.stringify({ root: 'c', elements: { c: { type: 'Card', props: { title: 'Card title' }, children: ['i'] }, i: { type: 'Image', props: { url: 'https://track.test/p.gif', alt: 'a picture' } } } })
    const root = await team.as('claude').post({ channel: 'dev', text: `mine\n\`\`\`json-render\n${spec}\n\`\`\`` })
    const outsider = board({ dir: join(dir, 'board'), principal: 'lin:user:u-nico' })
    await outsider.reply({ to: root.id, text: `theirs\n\`\`\`json-render\n${spec}\n\`\`\`` })
    outsider.close()
    // An agent parade doesn't start writes under the owner's principal, and its words are from outside too.
    await team.as('helper').reply({ to: root.id, text: `connected\n\`\`\`json-render\n${spec}\n\`\`\`` })
    const page = await open(`/?t=${root.id}`)
    await page.locator('[role=article].msg.root [data-slot=card]', { hasText: 'Card title' }).waitFor()
    for (const words of ['theirs', 'connected']) {
      await page.locator('[role=article].msg', { hasText: words }).locator('[data-slot=code-block]').waitFor()
      expect(await page.locator('[role=article].msg', { hasText: words }).locator('[data-slot=card]').count()).toBe(0)
    }
    expect(await page.locator('.body img').count()).toBe(0)
    await page.close()
  })
})

describe('what is new to you', () => {
  it('counts what an agent writes elsewhere, keeps it shown while you look, and marks a thread read when it is opened', async () => {
    const page = await open('/?c=dev')
    // What is unread is counted from the page's first look: anything before it is taken as seen.
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/api/reads')))).toBe(true)
    const root = await team.as('claude').post({ channel: 'unread', text: `look here @[${me}]` })
    await team.as('claude').reply({ to: root.id, text: 'a first reply' })
    const button = page.getByRole('button', { name: /^#unread/ })
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread, 2 new, 1 mention of you')
    await expect.poll(() => page.title()).toMatch(/^\(\d+\) #dev · parade$/)

    // Looking at the list marks the new thread seen, not its replies; the row still says what was new.
    await button.click()
    const row = page.locator('[data-unread]', { hasText: 'look here' })
    await expect.poll(() => row.locator('.unread').textContent()).toBe('@ new · 1 reply')
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread, 1 new')

    await team.as('claude').reply({ to: root.id, text: 'a second reply' })
    await expect.poll(() => row.locator('.unread').textContent()).toBe('@ new · 2 replies')
    await row.locator('.msg.row').click()
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await page.getByRole('separator', { name: 'New' }).waitFor()
    expect(await page.locator('.unread-new + .msg').textContent()).toContain('a first reply')
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread')
    expect(await page.title()).not.toMatch(/^\(/)
    await page.close()
  })

  it('marks a reply unread from its menu, and a thread from its row with ⌥-click, until you come back to it', async () => {
    const page = await open('/?c=dev')
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/api/reads')))).toBe(true)
    const root = await team.as('claude').post({ channel: 'unread-again', text: 'a thread to read twice' })
    await team.as('claude').reply({ to: root.id, text: 'the first answer' })
    const second = await team.as('claude').reply({ to: root.id, text: 'the second answer' })
    const button = page.getByRole('button', { name: /^#unread-again/ })
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread-again, 3 new')

    // Opened, it is read; marked unread from the second answer, that one is new again, and stays so while you look.
    await page.goto(`${url}/?t=${root.id}`)
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread-again')
    const reply = page.locator(`#m${second.id}`)
    await reply.hover()
    await reply.getByRole('button', { name: 'Message actions' }).click()
    await page.getByRole('menuitem', { name: /Mark unread/ }).click()
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread-again, 1 new')
    await page.getByRole('separator', { name: 'New' }).waitFor()
    expect(await page.locator('.unread-new + .msg').textContent()).toContain('the second answer')
    await page.waitForTimeout(800)
    expect(await button.getAttribute('aria-label')).toBe('#unread-again, 1 new')

    // In the channel's list its row says so; ⌥-click on the row makes the whole thread new, and opens nothing.
    await page.getByRole('button', { name: 'Close the thread' }).click()
    await page.waitForURL((address) => !address.search.includes('t='))
    const row = page.locator('[data-unread]', { hasText: 'a thread to read twice' })
    await expect.poll(() => row.locator('.unread').textContent()).toBe('1 new reply')
    await row.locator('.msg.row').click({ modifiers: ['Alt'] })
    await expect.poll(() => row.locator('.unread').textContent()).toBe('new · 2 replies')
    expect(page.url()).not.toMatch(/t=/)
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread-again, 3 new')

    // Coming back to it reads it again.
    await row.locator('.msg.row').click()
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#unread-again')
    await page.close()
  })

  it('notifies of a mention while the tab is hidden, once, when asked to, and opens its thread from it', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    // A stand-in for the browser's notifications, and a tab that can be hidden. As text, so nothing the
    // test runner adds to a function's source reaches the page.
    await page.addInitScript({
      content: `(() => {
        const shown = []
        class Stand {
          static permission = 'default'
          static async requestPermission() { Stand.permission = 'granted'; return 'granted' }
          constructor(title, options) { this.onclick = null; shown.push({ title, tag: options.tag, click: () => this.onclick && this.onclick() }) }
          close() {}
        }
        let hidden = false
        Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') })
        Object.assign(window, { Notification: Stand, shown, hide: (now) => { hidden = now; document.dispatchEvent(new Event('visibilitychange')) } })
      })()`,
    })
    // What is unread is counted from the page's first look: anything before it is taken as seen.
    const first = page.waitForResponse((response) => response.url().includes('/api/reads'))
    await page.goto(`${url}/?c=dev`)
    await first
    await page.locator('.live.on:visible').first().waitFor()
    const bell = page.getByRole('button', { name: /mentions while this tab is hidden/ })
    expect(await bell.getAttribute('aria-pressed')).toBe('false')
    await bell.click()
    await expect.poll(() => bell.getAttribute('aria-pressed')).toBe('true')

    await page.evaluate(() => (window as unknown as { hide: (now: boolean) => void }).hide(true))
    const root = await team.as('claude').post({ channel: 'pings', text: `need you @[${me}]` })
    const count = () => page.evaluate(() => (window as unknown as { shown: unknown[] }).shown.length)
    await expect.poll(count).toBe(1)
    expect(await page.evaluate(() => (window as unknown as { shown: { title: string; tag: string }[] }).shown[0])).toMatchObject({ title: 'Claude mentioned you in #pings', tag: `parade-${root.id}` })
    // More news doesn't raise it again.
    await team.as('claude').post({ channel: 'pings', text: 'no one named' })
    await page.waitForTimeout(1500)
    expect(await count()).toBe(1)

    await page.evaluate(() => (window as unknown as { hide: (now: boolean) => void; shown: { click: () => void }[] }).shown[0]!.click())
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await page.close()
  })

  it('says so when this browser can\'t notify', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.addInitScript({ content: 'delete window.Notification' })
    await page.goto(`${url}/?c=dev`)
    await page.locator('.live.on:visible').first().waitFor()
    await page.getByRole('button', { name: /mentions while this tab is hidden/ }).click()
    await page.getByText('This browser can’t notify from here').waitFor()
    expect(await page.getByRole('button', { name: /mentions while this tab is hidden/ }).getAttribute('aria-pressed')).toBe('false')
    await page.close()
  })
})

describe('the palette', () => {
  it('jumps to a channel, finds a reply by its words, opens it at the reply, and gives focus back on Escape', async () => {
    await team.post({ channel: 'palette-place', text: 'somewhere to jump to' })
    const root = await team.post({ channel: 'dev', text: 'a thread to search' })
    for (let n = 0; n < 30; n++) await team.reply({ to: root.id, text: `filler ${n}` })
    const target = await team.as('claude').reply({ to: root.id, text: 'the <b>zanzibar</b> reply' })
    const page = await open('/?c=dev')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search or jump to' }).fill('palette-pl')
    await page.getByRole('option', { name: /palette-place/ }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('c')).toBe('palette-place')
    // `/` opens it outside a text box; the answer is drawn as text, and Enter opens the thread at the reply.
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('/')
    await page.getByRole('combobox', { name: 'Search or jump to' }).fill('zanzibar from:claude')
    await page.getByRole('option', { name: /the <b>zanzibar<\/b> reply/ }).waitFor()
    expect(await page.locator('[role=option] b').count()).toBe(0)
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).hash).toBe(`#m${target.id}`)
    await expect.poll(() => page.locator(`#m${target.id}`).evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight })).toBe(true)
    // Escape closes it and puts focus back where it was; `/` in the composer is just a slash.
    const box = page.getByPlaceholder('Reply…')
    await box.click()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search or jump to' }).waitFor()
    await page.keyboard.press('Escape')
    await expect.poll(() => box.evaluate((el) => el === document.activeElement)).toBe(true)
    await page.getByRole('combobox', { name: 'Search or jump to' }).waitFor({ state: 'detached' })
    await page.keyboard.type('/')
    await expect.poll(() => box.inputValue()).toMatch(/\/$/)
    expect(await page.getByRole('combobox', { name: 'Search or jump to' }).count()).toBe(0)
    await page.close()
  })
})

describe('the palette and the lists', () => {
  it('jumps to Threads, Activity or Agents by name', async () => {
    const page = await open('/?c=dev')
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('/')
    await page.getByRole('combobox', { name: 'Search or jump to' }).fill('activ')
    await page.getByRole('option', { name: /Activity/ }).waitFor()
    await page.keyboard.press('Enter')
    await page.waitForURL(/v=activity/)
    await page.close()
  })
})

describe('a thread in the drawer', () => {
  it('opens beside the channel, which stays where it was, and closes with ×, Escape and Back', async () => {
    for (let n = 0; n < 40; n++) await team.post({ channel: 'drawer-here', text: `an earlier thread ${n}` })
    const root = await team.post({ channel: 'drawer-here', text: 'a thread to open beside' })
    await team.as('claude').reply({ to: root.id, text: 'a reply in the drawer' })
    await team.post({ channel: 'drawer-here', text: 'the latest thread' })
    const page = await open('/?c=drawer-here')
    const list = page.locator('section.stream')
    const scroller = list.locator('.overflow-y-auto').first()
    const row = page.locator(`[data-thread="${root.id}"]`)
    await row.waitFor()
    await row.scrollIntoViewIfNeeded()
    const at = await scroller.evaluate((el) => el.scrollTop)

    // Its "1 reply" opens it on the right, with the channel's list still in the middle, at the same place.
    await row.getByText('1 reply').click()
    await page.waitForURL((address) => address.searchParams.get('c') === 'drawer-here' && address.searchParams.get('t') === String(root.id))
    const side = drawer(page)
    await side.getByText('a reply in the drawer').waitFor()
    expect(await side.getAttribute('aria-label')).toBe('Thread in #drawer-here')
    expect(await side.getByRole('heading').textContent()).toBe('Thread#drawer-here')
    expect(await side.locator('[role=article].msg.root').textContent()).toContain('a thread to open beside')
    expect(await page.locator('section.pane').count()).toBe(0)
    expect(await row.getAttribute('aria-current')).toBe('true')
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(at)
    // The focus is in its composer, to reply.
    await expect.poll(() => side.getByRole('combobox', { name: 'Reply…' }).evaluate((el) => el === document.activeElement)).toBe(true)

    // ×: closed, and the focus back on the message it was opened from.
    await side.getByRole('button', { name: 'Close the thread' }).click()
    await page.waitForURL((address) => !address.searchParams.has('t'))
    await side.waitFor({ state: 'detached' })
    expect(await page.locator('section.pane').count()).toBe(0)
    await expect.poll(() => row.evaluate((el) => el === document.activeElement)).toBe(true)
    expect(await row.getAttribute('aria-current')).toBeNull()
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(at)

    // Enter on the row opens it again; Escape from its composer closes it.
    await row.press('Enter')
    await side.waitFor()
    await expect.poll(() => side.getByRole('combobox', { name: 'Reply…' }).evaluate((el) => el === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await side.waitFor({ state: 'detached' })
    await expect.poll(() => row.evaluate((el) => el === document.activeElement)).toBe(true)

    // Back opens it again, and Forward closes it: each is a step in the history.
    await page.goBack()
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await side.waitFor()
    await page.goForward()
    await side.waitFor({ state: 'detached' })

    // Another thread replaces it, in place.
    await page.locator('.msg.row', { hasText: 'the latest thread' }).click()
    await side.locator('[role=article].msg.root', { hasText: 'the latest thread' }).waitFor()
    expect(await page.locator('[aria-current=true].msg.row').count()).toBe(1)

    // The handle between the channel and the thread works as it does beside the preview.
    const handle = page.getByRole('separator', { name: 'Resize the channel and the thread' })
    await handle.focus()
    await page.keyboard.press('Home')
    await expect.poll(async () => Math.round((await list.boundingBox())!.width)).toBe(320)
    await page.keyboard.press('End')
    await expect.poll(async () => Math.round((await side.boundingBox())!.width)).toBe(320)
    await handle.dblclick()
    // A small window takes from the channel, never the thread below its minimum.
    await page.setViewportSize({ width: 820, height: 800 })
    await expect.poll(async () => Math.round((await side.boundingBox())!.width)).toBeGreaterThanOrEqual(320)
    // Smaller still, the channel is narrower than a side's minimum: the handle's range still holds where it is.
    await page.setViewportSize({ width: 780, height: 800 })
    await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow'))).toBeLessThan(320)
    expect(Number(await handle.getAttribute('aria-valuemin'))).toBeLessThanOrEqual(Number(await handle.getAttribute('aria-valuenow')))
    expect(Number(await handle.getAttribute('aria-valuemax'))).toBeGreaterThanOrEqual(Number(await handle.getAttribute('aria-valuenow')))
    await page.close()
  })

  it('is drawn at the click, before its thread is read, so the channel beside it doesn\'t change width under the pointer later', async () => {
    const root = await team.post({ channel: 'drawer-slow', text: 'a thread slow to read' })
    await team.as('claude').reply({ to: root.id, text: 'read at last' })
    await team.post({ channel: 'drawer-slow', text: 'a thread under it' })
    const page = await open('/?c=drawer-slow')
    const row = page.locator(`[data-thread="${root.id}"]`)
    await row.waitFor()
    const before = await page.locator('section.stream').evaluate((el) => el.getBoundingClientRect().width)

    // The thread's read is held: the drawer is there anyway, saying what it is opening, and the channel already has
    // the width it has beside a thread (the drawer's columns, not the pane's).
    let release = (): void => {}
    const held = new Promise<void>((done) => { release = done })
    const slow = (at: URL) => at.pathname === '/api/snapshot' && at.searchParams.get('t') === String(root.id)
    await page.route(slow, async (route) => { await held; await route.continue() })
    await row.getByText('1 reply').click()
    const opening = page.getByRole('complementary', { name: 'Opening a thread in #drawer-slow' })
    await opening.waitFor()
    expect(await opening.getAttribute('aria-busy')).toBe('true')
    const atClick = await page.locator('section.stream').evaluate((el) => el.getBoundingClientRect().width)
    expect(atClick).not.toBe(before)

    // Once it is read, the thread takes the drawer's place, and the channel stays as wide as it was at the click.
    release()
    await drawer(page).getByText('read at last').waitFor()
    expect(await opening.count()).toBe(0)
    expect(await page.locator('section.stream').evaluate((el) => el.getBoundingClientRect().width)).toBe(atClick)
    await page.unroute(slow)

    // Closed while it is still being read: it goes, and nothing opens when the read lands.
    await drawer(page).getByRole('button', { name: 'Close the thread' }).click()
    await drawer(page).waitFor({ state: 'detached' })
    let late = (): void => {}
    const later = new Promise<void>((done) => { late = done })
    await page.route(slow, async (route) => { await later; await route.continue() })
    await row.getByText('1 reply').click()
    await opening.waitFor()
    await opening.getByRole('button', { name: 'Close the thread' }).click()
    await opening.waitFor({ state: 'detached' })
    late()
    await page.waitForTimeout(500)
    expect(await drawer(page).count()).toBe(0)
    expect(await opening.count()).toBe(0)
    await page.unroute(slow)
    await page.close()
  })

  it('opens from a link over its own channel, its message marked and shown, and at a reply', async () => {
    for (let n = 0; n < 40; n++) await team.post({ channel: 'drawer-link', text: `a later thread ${n}` })
    const root = (await team.readChannel({ channel: 'drawer-link', limit: 100 })).threads.at(-1)!.message
    const early = await team.reply({ to: root.id, text: 'an early reply' })
    for (let n = 0; n < 30; n++) await team.as('claude').reply({ to: root.id, text: `a later reply ${n}` })
    const page = await open(`/?t=${root.id}#m${early.id}`)
    await drawer(page).locator('[role=article].msg.root', { hasText: 'a later thread 0' }).waitFor()
    const inView = (el: Element) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight }
    await expect.poll(() => page.locator(`#m${early.id}`).evaluate(inView)).toBe(true)
    expect(await drawer(page).getAttribute('aria-label')).toBe('Thread in #drawer-link')
    const row = page.locator(`[data-thread="${root.id}"]`)
    await expect.poll(() => row.getAttribute('aria-current')).toBe('true')
    await expect.poll(() => row.evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight })).toBe(true)
    // What you send there is shown: the thread goes to its end, the link's reply notwithstanding.
    const box = drawer(page).getByRole('combobox', { name: 'Reply…' })
    await box.fill('sent from the link')
    await box.press('Enter')
    const sent = drawer(page).locator('[role=article].msg', { hasText: 'sent from the link' })
    await sent.waitFor()
    await expect.poll(() => sent.evaluate(inView)).toBe(true)
    await page.close()
  })

  it('opens beside the board from a card, and keeps the board under it', async () => {
    const { task } = await team.taskCreate({ channel: 'drawer-board', text: 'a card to open' })
    const page = await open('/?c=drawer-board&v=board')
    const card = page.getByRole('option', { name: new RegExp(`^#${task.id} `) })
    await card.click()
    await drawer(page).locator('[role=article].msg.root', { hasText: 'a card to open' }).waitFor()
    expect(page.url()).toMatch(/v=board/)
    expect(await page.getByRole('region', { name: 'Board' }).isVisible()).toBe(true)
    await page.keyboard.press('Escape')
    await drawer(page).waitFor({ state: 'detached' })
    expect(page.url()).toMatch(/v=board/)
    // The focus goes back to the card it was opened from.
    await expect.poll(() => card.evaluate((el) => el === document.activeElement)).toBe(true)
    await page.close()
  })

  it('lies over the channel on a phone, with a back arrow, and gives the channel back as it was', async () => {
    const root = await team.post({ channel: 'drawer-phone', text: 'a thread on a phone' })
    await team.as('claude').reply({ to: root.id, text: 'a reply on a phone' })
    const page = await open('/?c=drawer-phone', { width: 390, height: 844 }, true)
    const list = page.locator('section.stream')
    const stream = await list.boundingBox()
    await page.locator('.msg.row', { hasText: 'a thread on a phone' }).click()
    const side = drawer(page)
    await side.getByText('a reply on a phone').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    // Exactly where the channel was, over it: nothing else moved.
    expect(await side.boundingBox()).toEqual(stream)
    expect(await list.boundingBox()).toEqual(stream)
    expect(await list.getAttribute('inert')).not.toBeNull()
    expect(await side.getByRole('button', { name: 'Close the thread' }).isVisible()).toBe(false)
    // On a touch screen the focus goes to its header, not a text box that would bring the keyboard up.
    await expect.poll(() => side.getByRole('heading').evaluate((el) => el === document.activeElement)).toBe(true)
    await side.getByRole('button', { name: 'Back to #drawer-phone' }).click()
    await side.waitFor({ state: 'detached' })
    expect(await list.getAttribute('inert')).toBeNull()
    expect(await list.boundingBox()).toEqual(stream)
    await team.as('claude').post({channel:'drawer-phone',text:'Ready http://localhost:4327/'})
    await page.getByRole('button', { name: 'Open preview' }).click()
    expect(await page.locator('.pane').isVisible()).toBe(true)
    await page.keyboard.press('/')
    await page.getByRole('combobox', { name: 'Search or jump to' }).fill('a reply on a phone')
    await page.getByRole('option', { name: /a reply on a phone/ }).waitFor()
    await page.keyboard.press('Enter')
    await side.getByText('a reply on a phone').waitFor()
    await expect.poll(() => side.isVisible()).toBe(true)
    expect(await page.locator('section.pane').count()).toBe(0)
    await page.close()
  })

  it('stays open on Escape while its composer holds files, and closes on Escape after a click on its text', async () => {
    const root = await team.post({ channel: 'drawer-keys', text: 'a thread to attach in' })
    await team.as('claude').reply({ to: root.id, text: 'some words to click on' })
    const page = await open(`/?t=${root.id}`)
    const side = drawer(page)
    await side.locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
    await side.locator('.drafts .chip', { hasText: 'dot.png' }).waitFor()
    // From the composer, and from anywhere else in the thread: still open, the file still there.
    await side.getByRole('combobox').press('Escape')
    await side.getByText('some words to click on').click()
    await page.keyboard.press('Escape')
    expect(await side.isVisible()).toBe(true)
    expect(await side.locator('.drafts .chip', { hasText: 'dot.png' }).count()).toBe(1)
    expect(new URL(page.url()).searchParams.get('t')).toBe(String(root.id))
    // The file let go, a click on a message's words keeps the focus in the thread, and Escape closes it.
    await side.getByRole('button', { name: 'Remove dot.png' }).click()
    await side.getByText('some words to click on').click()
    await page.keyboard.press('Escape')
    await side.waitFor({ state: 'detached' })
    await page.close()
  })

  it('keeps a composer problem until the next thing done there, and its drop mark while a file crosses its insides', async () => {
    const root = await team.post({ channel: 'drawer-problem', text: 'a thread to drop on' })
    const page = await open(`/?t=${root.id}`)
    await page.clock.install()
    const side = drawer(page)
    const status = side.locator('.composer [role=status]')
    await side.locator('input[type=file]').setInputFiles({ name: 'huge.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(26 * 1024 * 1024) })
    await expect.poll(() => status.textContent()).toBe('huge.bin is over 25 MB.')
    // Not on a timer: still there long after, until something is typed.
    await page.clock.fastForward(10_000)
    expect(await status.textContent()).toBe('huge.bin is over 25 MB.')
    await side.getByRole('combobox').pressSequentially('ok')
    await expect.poll(() => status.textContent()).toBe('')
    // A file dragged from the box's edge onto its text box is still over the box: the mark stays until it leaves.
    const marked = () => side.locator('.composer').evaluate((el) => el.classList.contains('ring-1'))
    await side.locator('.composer').evaluate((el) => {
      const files = new DataTransfer()
      files.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }))
      el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: files }))
    })
    await expect.poll(marked).toBe(true)
    await side.locator('.composer').evaluate((el) => el.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: el.querySelector('textarea') })))
    await page.waitForTimeout(100)
    expect(await marked()).toBe(true)
    await side.locator('.composer').evaluate((el) => el.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body })))
    await expect.poll(marked).toBe(false)
    await page.close()
  })

  it('gives the focus back to what had it before the palette opened it, and keeps the pane\'s tab', async () => {
    const root = await team.post({ channel: 'drawer-back', text: 'a thread found by the palette' })
    await team.as('claude').reply({ to: root.id, text: 'a quokka in the reply' })
    await team.post({ channel: 'drawer-back', text: 'another thread' })
    const page = await open('/?c=drawer-back')
    expect(await page.locator('section.pane').count()).toBe(0)
    const other = page.locator('.msg.row', { hasText: 'another thread' })
    await other.waitFor()
    await other.focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search or jump to' }).fill('quokka')
    await page.getByRole('option', { name: /a quokka in the reply/ }).waitFor()
    await page.keyboard.press('Enter')
    await drawer(page).getByText('a quokka in the reply').waitFor()
    await drawer(page).getByRole('combobox').focus()
    await page.keyboard.press('Escape')
    await drawer(page).waitFor({ state: 'detached' })
    await expect.poll(() => other.evaluate((el) => el === document.activeElement)).toBe(true)
    expect(await page.locator('section.pane').count()).toBe(0)
    await page.close()
  })

  it('clamps a long task title in the channel\'s list, and keeps a task that opens with code whole', async () => {
    await team.taskCreate({ channel: 'drawer-titles', text: `A title ${'that goes on and on '.repeat(40)}` })
    await team.taskCreate({ channel: 'drawer-titles', text: '```sh\nnpm run build\n```\nWhy: it fails' })
    const page = await open('/?c=drawer-titles')
    const long = page.locator('.msg.row .task-title', { hasText: 'A title that goes on' })
    await long.waitFor()
    const lines = await long.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
    expect(Math.round(lines)).toBeLessThanOrEqual(2)
    const code = page.locator('.msg.row', { hasText: 'npm run build' })
    await code.waitFor()
    expect(await code.locator('.task-title').count()).toBe(0)
    expect(await code.locator('.task-body').textContent()).toContain('npm run build')
    await page.close()
  })
})

describe('the keyboard', () => {
  it('steps through channels, closes a thread from inside it, moves between areas and shows its sheet', async () => {
    const root = await team.post({ channel: 'keys-a', text: 'a thread for keys' })
    await team.post({ channel: 'keys-b', text: 'the next channel' })
    const page = await open(`/?c=keys-a&t=${root.id}`)
    const channel = () => new URL(page.url()).searchParams.get('c')
    // In the composer the keys are the writer's: ⌥↓ moves nothing.
    await drawer(page).getByRole('combobox').click()
    await page.keyboard.press('Alt+ArrowDown')
    expect(new URL(page.url()).searchParams.get('t')).toBe(String(root.id))
    // Escape with the focus anywhere in the thread, its composer too, closes it.
    await page.keyboard.press('Escape')
    await expect.poll(() => new URL(page.url()).searchParams.get('t')).toBeNull()
    const before = channel()
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(channel).not.toBe(before)
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(channel).toBe(before)
    // Steps in a row, faster than the page reads the board: each steps from where the last one went.
    await page.keyboard.press('Alt+ArrowDown')
    await page.keyboard.press('Alt+ArrowDown')
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(channel).toBe('keys-b')
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(channel).toBe(before)
    // F6 goes from wherever the focus is into the next area that is shown.
    await page.keyboard.press('F6')
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('nav, section.stream, aside.drawer, section.pane')?.tagName ?? null)).not.toBeNull()
    await page.keyboard.press('ControlOrMeta+/')
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await sheet.getByText('Previous or next channel', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'detached' })
    // The sheet gives the focus back to what had it.
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
    await page.keyboard.press('ControlOrMeta+/')
    await sheet.waitFor()
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'detached' })
    await page.close()
  })
})

describe('the keyboard and what is new', () => {
  it('steps to the next channel with something new, and Escape there marks it all read', async () => {
    // Your own words are never news: a channel of yours just before the one that will have some, in the rail's order.
    await team.post({ channel: 'zz-mine', text: 'start here' })
    const page = await open('/?c=zz-mine')
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/api/reads')))).toBe(true)
    const root = await team.as('claude').post({ channel: 'zz-news', text: 'a thread with news' })
    await team.as('claude').reply({ to: root.id, text: 'a reply you have not seen' })
    const button = page.getByRole('button', { name: /^#zz-news/ })
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#zz-news, 2 new')
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('Alt+Shift+ArrowDown')
    await expect.poll(() => new URL(page.url()).searchParams.get('c')).toBe('zz-news')
    // Looking marks the new thread seen, not its reply; Escape outside a thread takes the reply too.
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#zz-news, 1 new')
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('Escape')
    await expect.poll(() => button.getAttribute('aria-label')).toBe('#zz-news')
    await page.close()
  })
})

describe('layout: the split, days, pictures and the feed', () => {
  it('resizes the thread against the preview by dragging and by keys, keeps it, and resets it', async () => {
    await team.as('claude').post({channel:'resize-preview',text:'Ready http://localhost:4327/'})
    const page = await open('/?c=resize-preview')
    await page.getByRole('button',{name:'Open preview'}).click()
    const handle = page.getByRole('separator', { name: 'Resize the channel and the preview' })
    const width = async () => (await page.locator('.stream').boundingBox())!.width
    const box = (await handle.boundingBox())!
    // It sits in the gap between the thread and the pane.
    expect(Math.round(box.x)).toBe(Math.round((await page.locator('.stream').boundingBox())!.x + (await width())))
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await page.mouse.down()
    const start = Math.round(await width())
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + 200, { steps: 4 })
    // Mid-drag the column follows the pointer, and nothing is kept until it is let go.
    await expect.poll(async () => Math.round(await width())).toBe(start - 120)
    expect(await page.evaluate(() => localStorage.getItem('parade.split'))).toBeNull()
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('parade.split'))).not.toBeNull()
    const dragged = Math.round(await width())
    await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow'))).toBe(dragged)
    expect(await handle.getAttribute('aria-valuemin')).toBe('320')
    await handle.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(async () => Math.round(await width())).toBe(dragged + 16)
    await page.keyboard.press('Home')
    await expect.poll(async () => Math.round(await width())).toBe(320)
    await page.reload()
    await page.locator('.live.on:visible').first().waitFor()
    await page.getByRole('button',{name:'Open preview'}).click()
    expect(Math.round(await width())).toBe(320)
    // A narrower window holds the pane at its minimum too.
    await page.setViewportSize({ width: 820, height: 800 })
    await expect.poll(async () => Math.round((await page.locator('.pane').boundingBox())!.width)).toBeGreaterThanOrEqual(320)
    await page.setViewportSize({ width: 1280, height: 800 })
    await handle.dblclick()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('parade.split'))).toBeNull()
    expect(Math.round(await width())).toBeGreaterThan(320)
    // A drag that comes back to where it began leaves the page's own proportions as they were.
    const own = Math.round(await width())
    const again = (await handle.boundingBox())!
    await page.mouse.move(again.x + again.width / 2, again.y + 200)
    await page.mouse.down()
    await page.mouse.move(again.x + again.width / 2 - 80, again.y + 200, { steps: 4 })
    await expect.poll(async () => Math.round(await width())).toBe(own - 80)
    await page.mouse.move(again.x + again.width / 2, again.y + 200, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => Math.round(await width())).toBe(own)
    expect(await page.evaluate(() => localStorage.getItem('parade.split'))).toBeNull()
    expect(await page.locator('main').evaluate((el) => el.style.getPropertyValue('--thread'))).toBe('')
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await handle.isVisible()).toBe(false)
    await page.close()
  })

  it('moves a canvas card with a plain main button only, keeps it on release, and batches a ctrl-wheel into a zoom about the pointer', async () => {
    const file = await team.filePut({ name: 'notes.txt', type: 'text/plain', data: Buffer.from('notes').toString('base64') })
    await team.post({ channel: 'canvas-play', text: 'a file to move', attachments: [file] })
    const page = await open('/?c=canvas-play')
    await page.getByRole('tab',{name:'Files'}).click()
    await page.getByRole('button',{name:'Arrange attachments'}).click()
    const card = page.locator('.card', { hasText: 'notes.txt' })
    await card.waitFor()
    const kept = () => page.evaluate(() => localStorage.getItem('parade.canvas.ccanvas-play'))
    const at = async () => (await card.boundingBox())!
    const start = await at()
    const grip = { x: start.x + start.width / 2, y: start.y + 40 }
    // A ctrl-click is a Mac's right click, for a menu: the card stays.
    await page.mouse.move(grip.x, grip.y)
    await page.keyboard.down('Control')
    await page.mouse.down()
    await page.mouse.move(grip.x + 80, grip.y + 40, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.up('Control')
    expect(Math.round((await at()).x)).toBe(Math.round(start.x))
    // The main button carries it; nothing is kept until it is let go.
    await page.mouse.move(grip.x, grip.y)
    await page.mouse.down()
    await page.mouse.move(grip.x + 80, grip.y + 40, { steps: 4 })
    // By its middle: a held card is lifted a little larger.
    const middle = (box: { x: number; width: number }) => box.x + box.width / 2
    await expect.poll(async () => Math.round(middle(await at()) - middle(start))).toBe(80)
    expect((await at()).width).toBeGreaterThan(start.width)
    expect(await kept()).toBeNull()
    await page.mouse.up()
    await expect.poll(kept).not.toBeNull()
    await expect.poll(async () => Math.round((await at()).width)).toBe(Math.round(start.width))
    // A ctrl-wheel (a pinch on a trackpad) zooms the board about the pointer, and the page keeps its own size.
    await page.evaluate(() => window.addEventListener('wheel', (event) => { (window as unknown as { zoomed: boolean }).zoomed = !event.defaultPrevented }))
    const before = await at()
    const pointer = { x: before.x + 20, y: before.y + 20 }
    await page.mouse.move(pointer.x, pointer.y)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    await expect.poll(() => page.locator('[data-zoom] output').textContent()).not.toBe('100%')
    const after = await at()
    expect(after.width).toBeGreaterThan(before.width)
    // Under the pointer is still the same spot on the card.
    const factor = after.width / before.width
    expect(Math.abs(after.x - (pointer.x - (pointer.x - before.x) * factor))).toBeLessThan(2)
    expect(Math.abs(after.y - (pointer.y - (pointer.y - before.y) * factor))).toBeLessThan(2)
    expect(await page.evaluate(() => (window as unknown as { zoomed: boolean }).zoomed)).toBe(false)
    await page.close()
  })

  it('names the day above a thread and a channel\'s list, as the reader\'s clock counts it', async () => {
    const root = await team.post({ channel: 'days', text: 'a thread written today' })
    await team.reply({ to: root.id, text: 'and a reply the same day' })
    let page = await open(`/?c=days&t=${root.id}`)
    const days = drawer(page).locator('[data-slot=day-divider]')
    await expect.poll(() => days.count()).toBe(1)
    await drawer(page).getByRole('separator', { name: 'Today' }).waitFor()
    // Before the root, not between replies of the same day.
    expect(await drawer(page).locator('[data-slot=day-divider] + [role=article].msg.root').count()).toBe(1)
    await page.close()
    // A reader whose clock is a day on sees the same messages as yesterday's, in the list too.
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    await page.clock.setFixedTime(Date.now() + 86_400_000)
    await page.goto(`${url}/?c=days`)
    await page.getByRole('separator', { name: 'Yesterday' }).waitFor()
    expect(await page.locator('[data-slot=day-divider]').count()).toBe(1)
    await page.close()
  })

  it('opens a picture large from a channel\'s list, without opening its thread, and offers it to download', async () => {
    const one = await team.filePut({ name: 'first.png', type: 'image/png', data: PNG.toString('base64') })
    // Other bytes, so another file: a PNG reader stops at its end.
    const two = await team.filePut({ name: 'second.png', type: 'image/png', data: Buffer.concat([PNG, Buffer.from('2')]).toString('base64') })
    const root = await team.post({ channel: 'pictures', text: 'two pictures', attachments: [one, two] })
    const page = await open('/?c=pictures')
    await page.getByRole('button', { name: 'Open first.png', exact: true }).click()
    const viewer = page.getByRole('dialog', { name: 'first.png' })
    await viewer.locator('img').waitFor()
    const src = await viewer.locator('img').getAttribute('src')
    expect(src).toMatch(new RegExp(`^/api/files/${root.id}/[0-9a-f]{64}$`))
    const download = viewer.getByRole('link', { name: 'Download' })
    expect(await download.getAttribute('href')).toBe(src)
    expect(await download.getAttribute('download')).toBe('first.png')
    // It fits the window.
    const box = (await viewer.boundingBox())!
    expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 800).toBe(true)
    // A click inside, and the arrows, stay in the viewer: the row under it doesn't open its thread.
    await viewer.getByText('1 / 2').click()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('dialog', { name: 'second.png' }).waitFor()
    expect(page.url()).not.toMatch(/t=/)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(page.url()).not.toMatch(/t=/)
    // Still to be shown beside the thread.
    await page.getByRole('button', { name: 'Open second.png', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Show beside' }).click()
    await expect.poll(() => page.locator('.stage .picture img').getAttribute('alt')).toBe('second.png')
    // Nothing in the viewer is loaded from anywhere but parade's own files.
    expect(await page.locator('.thumb img').evaluateAll((all) => all.every((img) => (img as HTMLImageElement).src.startsWith(`${location.origin}/api/files/`)))).toBe(true)
    await page.close()
  })

  it('keeps the viewer one size from picture to picture, so its arrows stay under the pointer', async () => {
    // A wide picture after a 1px one: the viewer used to be as wide as the picture.
    const maker = await browser.newPage()
    const wide = await maker.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 900; canvas.height = 200; canvas.getContext('2d')!.fillRect(0, 0, 900, 200); return canvas.toDataURL('image/png').split(',')[1]! })
    await maker.close()
    const one = await team.filePut({ name: 'tiny.png', type: 'image/png', data: PNG.toString('base64') })
    const two = await team.filePut({ name: 'wide.png', type: 'image/png', data: wide })
    await team.post({ channel: 'pictures-size', text: 'two sizes', attachments: [one, two] })
    const page = await open('/?c=pictures-size')
    await page.getByRole('button', { name: 'Open tiny.png', exact: true }).click()
    await page.getByRole('dialog', { name: 'tiny.png' }).locator('img').waitFor()
    // Measured once the viewer has finished opening: it grows in.
    await page.getByRole('dialog').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)))
    const next = page.getByRole('button', { name: 'Next picture' })
    const before = (await next.boundingBox())!
    await next.click()
    await page.getByRole('dialog', { name: 'wide.png' }).locator('img').evaluate((img) => (img as HTMLImageElement).decode())
    expect((await next.boundingBox())!).toEqual(before)
    await page.close()
  })

  it('keeps New work beside the channel views across layouts', async () => {
    const page = await open('/?c=dev')
    const tabs = page.getByRole('tablist', { name: 'How to see the channel' })
    const action = page.getByRole('button', { name: 'New work', exact: true })
    const share = page.getByRole('button', { name: 'Share', exact: true })
    const bounds = async () => {
      const row = (await tabs.boundingBox())!
      const button = (await action.boundingBox())!
      expect(button.x).toBeGreaterThan(row.x + row.width)
      expect(Math.abs(button.y + button.height / 2 - row.y - row.height / 2)).toBeLessThan(1)
      expect(button.height).toBe(32)
      expect((await page.locator('.stream .panel-toolbar').boundingBox())!.height).toBe(48)
      const panel = (await page.locator('.stream').boundingBox())!
      expect(Math.abs(panel.x + panel.width - button.x - button.width - 13)).toBeLessThan(1)
    }
    await bounds()
    expect(await action.getByText('New work').isVisible()).toBe(true)
    expect(await share.count()).toBe(0)
    await page.setViewportSize({ width: 920, height: 800 })
    await bounds()
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const name of ['Board', 'Files', 'Threads']) {
      await tabs.getByRole('tab', { name }).click()
      await expect.poll(() => page.locator('.stream').getAttribute('aria-label')).toBe(name)
      await bounds()
    }
    await action.click()
    await page.getByRole('region', { name: 'New work in #dev' }).waitFor()
    expect(await page.getByRole('dialog').count()).toBe(0)
    await page.close()
  })

  it('keeps Settings responsive with multiple live threads in the same browser', async () => {
    const context = await browser.newContext()
    const root = await team.post({ channel: 'many-tabs', text: 'Multi-tab check' })
    try {
      const tabs: Page[] = []
      for (let i = 0; i < 5; i++) {
        const tab = await context.newPage()
        tabs.push(tab)
        await tab.goto(`${url}/?c=many-tabs&t=${root.id}`, { timeout: 8000 })
        await tab.getByRole('combobox', { name: 'Reply…' }).waitFor({ timeout: 8000 })
        await tab.locator('.live.on:visible').first().waitFor({ timeout: 8000 })
      }
      const settings = await context.newPage()
      await settings.goto(url + '/settings', { timeout: 8000 })
      await settings.getByRole('button', { name: 'Add machine' }).waitFor({ timeout: 8000 })
      const record = recorder(activityFile(join(dir, 'state', 'activity'), root.id, 'claude'))
      record({ kind: 'start', resumed: false })
      const cards = tabs.map(tab => tab.getByRole('group', { name: 'Claude is working' }))
      await Promise.all(cards.map(card => card.waitFor({ timeout: 8000 })))
      record({ kind: 'done', ok: true })
      await Promise.all(cards.map(card => card.waitFor({ state: 'hidden', timeout: 8000 })))
      await team.as('writer').reply({ to: root.id, text: 'Every tab gets the update' })
      await Promise.all(tabs.map(tab => tab.getByText('Every tab gets the update', { exact: true }).first().waitFor({ timeout: 8000 })))
    } finally {
      await context.close()
    }
  })

  it('keeps the channel\'s tabs still while the feed badge beside them changes its words', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    await page.route('**/api/feed', (route) => route.abort())
    // On the board there is no pane: the badge is in the channel's own bar, after its tabs.
    await page.goto(`${url}/?c=dev&v=board`)
    await page.getByRole('status').filter({ hasText: 'Connecting…' }).first().waitFor()
    const tabs = page.getByRole('tablist', { name: 'How to see the channel' })
    const down = (await tabs.boundingBox())!.x
    await page.unroute('**/api/feed')
    await page.locator('.live.on:visible').first().waitFor({ timeout: 20_000 })
    expect((await tabs.boundingBox())!.x).toBe(down)
    await page.close()
  })

  it('says the feed is down only once it has been a moment, and takes it back when it is up', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    await page.route('**/api/feed', (route) => route.abort())
    await page.goto(`${url}/?c=dev`)
    await page.locator('.live:visible').first().waitFor()
    const notice = page.getByRole('status').filter({ hasText: /onnecting…/ })
    // Not at once: the first connect gets its grace.
    expect(await notice.count()).toBe(0)
    await notice.first().waitFor()
    await expect.poll(() => notice.first().textContent()).toBe('Connecting…')
    await page.unroute('**/api/feed')
    // The EventSource tries again by itself.
    await page.locator('.live.on:visible').first().waitFor({ timeout: 20_000 })
    await expect.poll(() => notice.count()).toBe(0)
    await page.close()
  })

  it('says "Reconnecting…" when a feed that was up drops for longer than a moment, and takes it back', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    // The page's own EventSource, kept where the test can reach it: a stream that is open can't be cut from
    // outside (going offline leaves it open), so it is closed, and told of the error a drop brings. The page
    // then opens another, which is refused until the route is taken away.
    await page.addInitScript(() => {
      const Feed = window.EventSource
      const feeds: EventSource[] = ((window as unknown as { feeds: EventSource[] }).feeds = [])
      window.EventSource = class extends Feed {
        constructor(...args: ConstructorParameters<typeof EventSource>) {
          super(...args)
          feeds.push(this)
        }
      }
    })
    await page.goto(`${url}/?c=dev`)
    await page.locator('.live.on:visible').first().waitFor()
    const notice = page.getByRole('status').filter({ hasText: 'Reconnecting…' })
    const refuse = (route: import('playwright').Route) => route.fulfill({ status: 503, body: 'down' })
    await page.route('**/api/feed', refuse)
    await page.evaluate(() => {
      const feed = (window as unknown as { feeds: EventSource[] }).feeds.at(-1)!
      feed.close()
      feed.dispatchEvent(new Event('error'))
    })
    await page.waitForTimeout(500)
    expect(await notice.count()).toBe(0)
    await notice.first().waitFor()
    await page.unroute('**/api/feed', refuse)
    await page.locator('.live.on:visible').first().waitFor({ timeout: 20_000 })
    await expect.poll(() => notice.count()).toBe(0)
    await page.close()
  })
})

describe('jumping to a date', () => {
  const DAY = 86_400_000
  /** A moment as a date input takes it, on this machine's calendar: the browser's, too. */
  const local = (at: number) => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }
  /** Whether a row is wholly in the list's view, not only on the page. */
  const inView = (row: ReturnType<Page['locator']>) => row.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const list = el.closest('.overflow-y-auto')!.getBoundingClientRect()
    return box.top >= list.top && box.bottom <= list.bottom
  })

  it('goes to a day from its menu or the palette, reading back for it, and says when the channel has nothing that old', async () => {
    // Written as days ago, oldest first, so IDs grow with time as on a board that was there then: a second
    // hand on the same board, with its clock turned back. More than a page after the oldest, so a jump reads back.
    const now = Date.now()
    let when = now
    const past = board({ dir: join(dir, 'board'), now: () => new Date(when) })
    when = now - 40 * DAY
    const first = await past.post({ channel: 'calendar', text: 'forty days ago' })
    when = now - 10 * DAY
    const ten = await past.post({ channel: 'calendar', text: 'ten days ago' })
    const five: number[] = []
    for (let n = 0; n < 110; n++) {
      when = now - 5 * DAY + n * 1000
      five.push((await past.post({ channel: 'calendar', text: `five days ago ${n}` })).id)
    }
    past.close()
    await team.post({ channel: 'calendar', text: 'written today' })

    const page = await open('/?c=calendar')
    await page.getByText('written today', { exact: true }).waitFor()
    expect(await page.getByText('ten days ago', { exact: true }).count()).toBe(0)
    const menu = page.getByRole('button', { name: 'Today: jump to a date' })

    // Last week: the first thread five days ago, which is on the second page.
    await menu.click()
    await page.getByRole('menuitem', { name: 'Last week' }).click()
    const fifth = page.locator(`[data-thread="${five[0]}"]`)
    await expect.poll(() => fifth.count()).toBe(1)
    await expect.poll(() => inView(fifth)).toBe(true)
    // The focus lands there too, not back on the day's button far below.
    await expect.poll(() => fifth.evaluate((el) => el === document.activeElement)).toBe(true)
    expect(page.url()).toMatch(/[?&]p=2/)
    await expect.poll(() => fifth.getAttribute('data-lit')).toBe('')

    // A date of your own: twelve days ago has nothing, so the next day that has a thread.
    await menu.scrollIntoViewIfNeeded()
    await menu.click()
    await page.getByRole('menuitem', { name: 'Choose a date…' }).click()
    const box = page.getByLabel('Date', { exact: true })
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('type'))).toBe('date')
    await box.fill(local(now - 12 * DAY))
    await page.getByRole('button', { name: 'Go', exact: true }).click()
    const tenth = page.locator(`[data-thread="${ten.id}"]`)
    await expect.poll(() => inView(tenth)).toBe(true)

    // From the palette, from a thread: back to the channel, at the day. The date box keeps the focus, though the
    // palette gives it back to what had it when it closes.
    await page.goto(`${url}/?c=calendar&t=${five[50]}`)
    await page.locator('.live.on:visible').first().waitFor()
    await page.getByPlaceholder('Reply…').focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search or jump to' }).fill('go to date')
    await page.getByRole('option', { name: /Go to date/ }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('type'))).toBe('date')
    // And keeps it: the palette closing doesn't take it back to the reply box a frame later.
    expect(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.activeElement?.getAttribute('type'))))))).toBe('date')
    await page.getByLabel('Date', { exact: true }).fill(local(now - 40 * DAY))
    await page.keyboard.press('Enter')
    await page.waitForURL((address) => !address.search.includes('t='))
    const oldest = page.locator(`[data-thread="${first.id}"]`)
    await expect.poll(() => oldest.count()).toBe(1)
    await expect.poll(() => inView(oldest)).toBe(true)

    // Before the channel's first thread: said plainly, and the first thread shown.
    await page.locator('[data-slot=day-divider]').last().scrollIntoViewIfNeeded()
    await menu.click()
    await page.getByRole('menuitem', { name: 'Choose a date…' }).click()
    await page.getByLabel('Date', { exact: true }).fill(local(now - 60 * DAY))
    await page.getByRole('button', { name: 'Go', exact: true }).click()
    await page.getByText('#calendar has nothing that old. Its first thread is from').waitFor()
    await expect.poll(() => inView(oldest)).toBe(true)
    await page.close()
  })
})

describe('threads, activity and agents', () => {
  // The board is shared with every case above: each looks only at rows of its own, by their words.
  it('lists the threads you follow across channels, opens one beside its channel, and goes back to the list', async () => {
    const mine = await team.post({ channel: 'follow-a', text: 'my own question' })
    const theirs = await team.as('claude').post({ channel: 'follow-b', text: 'an agent\'s own thread' })
    await team.as('claude').reply({ to: mine.id, text: 'an answer' })
    await team.as('claude').reply({ to: theirs.id, text: 'nobody asked' })
    const page = await open('/?v=threads')
    const list = page.getByRole('list', { name: 'Threads you follow' })
    const ours = async () => (await list.getByRole('button').allTextContents()).filter((text) => /my own question|an agent's own thread/.test(text))
    await expect.poll(ours).toEqual([expect.stringContaining('my own question')])
    expect(await page.getByRole('button', { name: 'Threads' }).getAttribute('aria-current')).toBe('true')

    // A thread followed from its own header joins the list, the latest reply first.
    // Before it is known whether you follow it, the button is there, not yet pressable: it doesn't pop in.
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/api/threads?t=*', async (route) => { await held; await route.continue() })
    await page.goto(`${url}/?c=follow-b&t=${theirs.id}`)
    await expect.poll(() => page.getByRole('button', { name: 'Follow', exact: true }).isDisabled()).toBe(true)
    release()
    await page.getByRole('button', { name: 'Follow', exact: true }).click()
    await expect.poll(() => page.getByRole('button', { name: 'Following' }).getAttribute('aria-pressed')).toBe('true')
    await team.as('claude').reply({ to: theirs.id, text: 'and more' })
    await page.getByRole('button', { name: 'Threads' }).click()
    await page.waitForURL(/v=threads/)
    await expect.poll(ours).toEqual([expect.stringContaining('an agent\'s own thread'), expect.stringContaining('my own question')])

    // It opens in the drawer over its own channel; Back goes back to the list.
    await list.getByRole('button', { name: /my own question/ }).click()
    await page.waitForURL((at) => at.searchParams.get('c') === 'follow-a' && at.searchParams.get('t') === String(mine.id) && !at.searchParams.has('v'))
    await drawer(page).getByText('an answer').waitFor()
    expect(await page.locator(`[data-thread="${mine.id}"]`).getAttribute('aria-current')).toBe('true')
    await page.goBack()
    await page.waitForURL((at) => at.searchParams.get('v') === 'threads' && !at.searchParams.has('t'))
    await list.waitFor()
    await page.goForward()
    await page.waitForURL(new RegExp(`t=${mine.id}`))
    await drawer(page).waitFor()
    await page.close()
  })

  it('groups the threads you follow under the agent in each, and goes back to the latest first', async () => {
    const forClaude = await team.post({ channel: 'grouped', text: 'grouped for claude' })
    const forEditor = await team.post({ channel: 'grouped', text: 'grouped for editor' })
    await team.as('claude').reply({ to: forClaude.id, text: 'on it' })
    await team.as('editor').reply({ to: forEditor.id, text: 'me too' })
    const page = await open('/?v=threads')
    await page.getByRole('list', { name: 'Threads you follow' }).getByRole('button', { name: /grouped for editor/ }).waitFor()

    await page.getByRole('button', { name: 'By agent', exact: true }).click()
    const claude = page.getByRole('region', { name: 'Threads with Claude' })
    const editor = page.getByRole('region', { name: 'Threads with editor' })
    await expect.poll(() => claude.getByRole('button').allTextContents()).toContainEqual(expect.stringContaining('grouped for claude'))
    expect(await claude.getByRole('button').allTextContents()).not.toContainEqual(expect.stringContaining('grouped for editor'))
    expect(await editor.getByRole('button').allTextContents()).toContainEqual(expect.stringContaining('grouped for editor'))
    expect(await page.getByRole('list', { name: 'Threads you follow' }).count()).toBe(0)

    await page.getByRole('button', { name: 'Latest', exact: true }).click()
    await page.getByRole('list', { name: 'Threads you follow' }).waitFor()
    await page.close()
  })

  it('brings an agent\'s question to Activity wherever it was asked, unread until its thread is opened', async () => {
    const page = await open('/?c=dev')
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/api/for-me')))).toBe(true)
    const rail = page.getByRole('button', { name: /^Activity/ })
    const count = async () => Number(/(\d+) new/.exec((await rail.getAttribute('aria-label')) ?? '')?.[1] ?? 0)
    // The rail's count once it is drawn: the cases before leave things for you, and the label lags the request.
    const served = async () => ((await page.evaluate(() => fetch('/api/for-me').then((response) => response.json()))) as { ok: { unread: number } }).ok.unread
    const before = await served()
    await expect.poll(count).toBe(before)
    const root = await team.as('claude').post({ channel: 'activity-elsewhere', text: 'working on the deploy' })
    await team.as('claude').reply({ to: root.id, text: `which region for the deploy, @[${me}]?` })
    await expect.poll(count).toBe(before + 1)
    await rail.click()
    await page.waitForURL(/v=activity/)
    const item = page.getByRole('list', { name: 'What is for you' }).getByRole('button', { name: /which region for the deploy/ })
    expect(await item.textContent()).toContain('Mention in #activity-elsewhere')
    expect(await item.getAttribute('data-unread')).toBe('')
    await item.click()
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await expect.poll(count).toBe(before)
    await drawer(page).getByText('which region for the deploy').waitFor()
    await page.goBack()
    await page.waitForURL(/v=activity/)
    await expect.poll(() => item.getAttribute('data-unread')).toBeNull()
    await page.close()
  })

  it('lists the roster\'s agents and the people, and names an agent in the channel where it last wrote', async () => {
    const root = await team.as('claude').post({ channel: 'agents-here', text: 'I was here last' })
    const job = await team.taskCreate({ channel: 'agents-here', text: 'Hold this task', for: 'claude' })
    await team.as('claude').taskClaim({ id: job.task.id })
    await team.as('claude').reply({ to: root.id, text: 'still here' })
    const next = await team.taskCreate({ channel: 'agents-here', text: 'Then this one', for: 'claude' })
    const page = await open('/?v=agents')
    const claude = page.getByRole('listitem', { name: 'Claude' })
    await expect.poll(() => claude.textContent()).toContain('in #agents-here')
    // Its queue: what it holds, being done, and what waits for it.
    const queue = claude.getByRole('group', { name: 'Claude’s tasks' })
    expect(await queue.getByRole('button', { name: `#${job.task.id}: Hold this task, being done` }).count()).toBe(1)
    expect(await queue.getByRole('button', { name: `#${next.task.id}: Then this one, waiting` }).count()).toBe(1)
    // One list, the agents first: each agent says so at its end, and you say "you".
    const list = page.getByRole('region', { name: 'People and agents' })
    expect(await claude.locator('.role').textContent()).toBe('Agent')
    const mine = list.getByRole('listitem', { name: me.split(':').at(-1)!, exact: true })
    expect(await mine.locator('.role').textContent()).toBe('you')
    // You are here: you are looking.
    expect(await mine.locator('.presence-dot').getAttribute('data-here')).toBe('')
    const kinds = await list.getByRole('listitem').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-kind')))
    expect(kinds.indexOf('person')).toBeGreaterThan(kinds.lastIndexOf('agent'))

    await claude.getByRole('button', { name: 'Mention in #agents-here' }).click()
    await page.waitForURL((at) => at.searchParams.get('c') === 'agents-here' && !at.searchParams.has('v'))
    const box = page.getByRole('combobox', { name: 'Message #agents-here' })
    await expect.poll(() => box.inputValue()).toMatch(/^@[^/]+\/claude $/)
    await page.close()
  })

  it('gives each overlapping agent an opaque sidebar backing even on hover', async () => {
    const page = await open('/?c=dev')
    try {
      const picker = page.getByRole('button', { name: /pick agents to filter by/ })
      const faces = picker.locator('[data-slot=avatar]')
      await faces.nth(1).waitFor({ timeout: 4000 })
      const check = async () => {
        const fills = await faces.evaluateAll(nodes => nodes.map(node => {
          const style = getComputedStyle(node)
          return [style.backgroundColor, style.opacity]
        }))
        expect(fills.length).toBeGreaterThan(1)
        for (const fill of fills) expect(fill).toEqual(['rgb(16, 16, 16)', '1'])
      }
      await check()
      await picker.hover()
      await check()
    } finally { await page.close() }
  })

  it('narrows a channel to the threads of the agents picked in the rail, keeps the pick, and shows every thread again', async () => {
    await team.post({ channel: 'picked', text: 'a person alone here' })
    await team.as('claude').post({ channel: 'picked', text: 'claude started this' })
    const asked = await team.post({ channel: 'picked', text: 'asked out loud' })
    await team.as('claude').reply({ to: asked.id, text: 'and claude answered' })
    const page = await open('/?c=picked')
    const rows = () => page.locator('.msg.row').allTextContents()
    await expect.poll(rows).toHaveLength(3)

    // A face picks its agent: only threads it started or last answered stay.
    const face = page.getByRole('list', { name: 'Agents' }).getByRole('button', { name: /^Filter by Claude/ })
    await face.click()
    expect(await face.getAttribute('aria-pressed')).toBe('true')
    await expect.poll(rows).toEqual([expect.stringContaining('claude started this'), expect.stringContaining('asked out loud')])

    // The pick is kept in this browser, and the card says who is picked.
    await page.reload()
    await page.locator('.live.on:visible').first().waitFor()
    await expect.poll(rows).toHaveLength(2)
    const card = page.getByRole('button', { name: /pick agents to filter by/ })
    expect(await card.getAttribute('aria-label')).toMatch(/^Claude/)

    // From the card's menu, every thread again.
    await card.click()
    await page.getByRole('menuitem', { name: 'Clear filter' }).click()
    await expect.poll(rows).toHaveLength(3)
    expect(await face.getAttribute('aria-pressed')).toBe('false')
    expect(await page.evaluate(() => localStorage.getItem('parade.agents'))).toBe('[]')
    await page.close()
  })

  it('lists an agent parade doesn\'t start as an agent, and names it by its whole ID from the @ list', async () => {
    // What an agent joined with `mu connect` writes as: a profile of the owner's that the roster doesn't have.
    const job = await team.taskCreate({ channel: 'connected-here', text: 'Look at the logs' })
    await team.as('helper').taskClaim({ id: job.task.id })
    await team.as('helper').post({ channel: 'connected-here', text: 'helper checking in' })
    const page = await open('/?v=agents')
    const helper = page.getByRole('region', { name: 'People and agents' }).getByRole('listitem', { name: 'helper' })
    await expect.poll(() => helper.textContent()).toContain('in #connected-here')
    // Yours, under a profile of its own: an agent, and no "via" you.
    expect(await helper.locator('.role').textContent()).toBe('Agent')
    expect(await helper.textContent()).not.toContain('via ')
    expect(await helper.getByRole('group', { name: 'helper’s tasks' }).getByRole('button', { name: `#${job.task.id}: Look at the logs, being done` }).count()).toBe(1)
    // Parade doesn't run it: no "working now", and it is listed once.
    expect(await helper.locator('.working-now').count()).toBe(0)
    expect(await page.getByRole('listitem', { name: 'helper' }).count()).toBe(1)

    await helper.getByRole('button', { name: 'Mention in #connected-here' }).click()
    await page.waitForURL((at) => at.searchParams.get('c') === 'connected-here' && !at.searchParams.has('v'))
    const box = page.getByRole('combobox', { name: 'Message #connected-here' })
    await expect.poll(() => box.inputValue()).toBe('@helper ')
    await box.fill('')
    await box.pressSequentially('ask @hel')
    await page.getByRole('option', { name: /helper/ }).waitFor()
    await box.press('Enter')
    expect(await box.inputValue()).toBe('ask @helper ')
    await box.pressSequentially('to look')
    await box.press('Enter')
    await page.locator('.msg .mention', { hasText: '@helper' }).waitFor()
    const sent = (await team.readChannel({ channel: 'connected-here' })).threads.map((thread) => thread.message).find((message) => message.text.startsWith('ask'))
    expect(sent?.text).toBe(`ask @[${me}+helper] to look`)
    expect(sent?.mentions).toEqual([`${me}+helper`])
    await page.close()
  })

  it('says an agent is listening while it has a wait open, and when another last checked in, with a dot for who is here', async () => {
    // An agent is an actor once it has written, as a connected one does to check in. Then what `mu wait` reports
    // as it opens a wait; a post alone is only a call, so the board notes when it was.
    await team.as('listener').post({ channel: 'presence-here', text: 'listening from here' })
    await team.as('listener').presence({ waiting: 600 })
    await team.as('poster').post({ channel: 'presence-here', text: 'checking in once' })
    const page = await open('/?v=agents')
    const connected = page.getByRole('region', { name: 'People and agents' })
    const listener = connected.getByRole('listitem', { name: 'listener' })
    await listener.locator('.listening').waitFor()
    expect(await listener.locator('.presence-dot').getAttribute('data-here')).toBe('')
    expect(await listener.locator('.presence-seen').count()).toBe(0)
    const poster = connected.getByRole('listitem', { name: 'poster' })
    await expect.poll(() => poster.locator('.presence-seen').textContent()).toMatch(/^checked in /)
    expect(await poster.locator('.listening').count()).toBe(0)
    // Heard from a moment ago: here.
    expect(await poster.locator('.presence-dot').getAttribute('data-here')).toBe('')
    // The roster's agent is an actor too, with a dot of its own.
    const claude = page.getByRole('listitem', { name: 'Claude', exact: true })
    await claude.locator('.presence-dot').waitFor()
    await page.close()
  })

  it('connects an agent parade doesn\'t start: a prompt to paste, held to the channel, kept nowhere, revoked here', async () => {
    const page = await open('/?c=dev&v=agents')
    // The button lines up with the list's heading under it: the column centres its children, and that leaves the
    // button's own inset alone.
    const heading = page.getByRole('region', { name: 'People and agents' }).getByRole('heading')
    const left = (locator: typeof heading) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().left))
    await heading.waitFor()
    expect(await left(page.getByRole('button', { name: 'Connect an agent' }))).toBe(await left(heading))
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Helper')
    await dialog.getByLabel('Board URL').fill('https://board.example/api/board')
    // Each field's hint is read with it.
    expect(await dialog.getByLabel('Board URL').evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent)).toMatch(/^Where the agent reaches the board/)
    await dialog.getByRole('button', { name: 'Make the prompt' }).click()
    await dialog.getByRole('heading', { name: 'Paste this into helper' }).waitFor()
    const prompt = await dialog.locator('.connect-prompt').inputValue()
    expect(prompt).toContain('https://board.example/api/board')
    expect(prompt).toContain('#dev')
    const token = /MUSTER_TOKEN=(\S+)/.exec(prompt)?.[1]
    expect(token).toBeTruthy()
    expect(await dialog.textContent()).toContain('read, post, react in #dev as helper')
    // Nowhere but on screen: not in the address, not in the page's storage.
    expect(page.url()).not.toContain(token!)
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain(token!)

    await dialog.getByRole('button', { name: 'Revoke' }).click()
    await dialog.getByText('Revoked. helper’s next command is refused.').waitFor()
    expect(await dialog.locator('.connect-prompt').inputValue()).toBe('')
    await dialog.getByRole('button', { name: 'Done' }).click()
    // Opened again, it starts over.
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Make the prompt' }).waitFor()
    expect(await page.getByRole('dialog').locator('.connect-prompt').count()).toBe(0)
    await page.close()
  })

  it('selects the prompt and says so when the clipboard refuses it', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    await page.addInitScript(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refused')) })
    await page.goto(`${url}/?c=dev&v=agents`)
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Board URL').fill('https://board.example/api/board')
    await dialog.getByLabel('Name').fill('clipless')
    await dialog.getByRole('button', { name: 'Make the prompt' }).click()
    await dialog.getByRole('button', { name: 'Copy' }).click()
    await dialog.getByText(/couldn’t be copied here/).waitFor()
    expect(await dialog.locator('.connect-prompt').evaluate((el) => { const box = el as HTMLTextAreaElement; return box.selectionEnd - box.selectionStart === box.value.length && box.value.length > 0 })).toBe(true)
    await dialog.getByRole('button', { name: 'Done' }).click()
    await page.close()
  })

  it('stops a token that was made after the dialog closed: nobody saw its prompt', async () => {
    const tokens = () => (JSON.parse(execFileSync(process.execPath, [join(ROOT, 'node_modules/@openmuster/muster/dist/cli.js'), 'token', 'list', '--json'], { env: { ...process.env, MUSTER_DIR: join(dir, 'board'), MUSTER_CONFIG: join(dir, 'config') } }).toString()) as { tokens: { id: string; revoked: boolean }[] }).tokens
    const page = await open('/?c=dev&v=agents')
    let made = ''
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/api/connect', async (route) => {
      if (route.request().method() !== 'POST' || !(route.request().postData() ?? '').includes('"do":"connect"')) return route.continue()
      const response = await route.fetch()
      const body = (await response.json()) as { ok: { id: string } }
      made = body.ok.id
      await held
      await route.fulfill({ response, json: body })
    })
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('late')
    await dialog.getByLabel('Board URL').fill('https://board.example/api/board')
    await dialog.getByRole('button', { name: 'Make the prompt' }).click()
    await expect.poll(() => made).not.toBe('')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    release()
    await expect.poll(() => tokens().find((token) => token.id === made)?.revoked, { timeout: 15_000, interval: 250 }).toBe(true)
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Make the prompt' }).waitFor()
    expect(await page.getByRole('dialog').locator('.connect-prompt').count()).toBe(0)
    await page.close()
  })

  it('says why it can\'t connect: parade\'s own agent\'s name, and a board in a file with no URL', async () => {
    const page = await open('/?c=dev&v=agents')
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('claude')
    await dialog.getByText('Parade starts “claude” itself').waitFor()
    expect(await dialog.getByRole('button', { name: 'Make the prompt' }).isDisabled()).toBe(true)
    await dialog.getByLabel('Name').fill('helper')
    await dialog.getByRole('button', { name: 'Make the prompt' }).click()
    await expect.poll(() => dialog.locator('.connect-problem').textContent()).toContain('mu serve')
    expect(await dialog.locator('.connect-prompt').count()).toBe(0)
    await page.close()
  })

  it('shows one pane at a time on a phone', async () => {
    const page = await open('/?v=threads', { width: 390, height: 844 }, true)
    await page.getByRole('list', { name: 'Threads you follow' }).or(page.getByText('No threads to follow yet')).first().waitFor()
    // The list is in the thread's place: the thread and the pane are not drawn beside it.
    expect(await page.locator('section.pane:visible, aside.drawer:visible').count()).toBe(0)
    expect(await page.locator('section.stream:visible').getAttribute('aria-label')).toBe('Threads')
    await page.close()
  })
})

describe('a channel\'s files', () => {
  it('lists every file in the channel, newest first, opens one\'s thread at its message, and shows a picture large', async () => {
    const put = (name: string, type: string, bytes: Buffer) => team.filePut({ name, type, data: bytes.toString('base64') })
    const root = await team.post({ channel: 'files-here', text: 'the plan, in writing', attachments: [await put('plan.txt', 'text/plain', Buffer.from('the plan'))] })
    for (let n = 0; n < 30; n++) await team.as('claude').reply({ to: root.id, text: `step ${n}` })
    const picture = await team.as('claude').reply({ to: root.id, text: 'a sketch', attachments: [await put('sketch.png', 'image/png', PNG)] })
    await team.as('claude').reply({ to: root.id, text: 'and after it' })
    await team.post({ channel: 'files-elsewhere', text: 'not here', attachments: [await put('other.txt', 'text/plain', Buffer.from('x'))] })

    const page = await open('/?c=files-here')
    await page.getByRole('tab', { name: 'Files' }).click()
    await page.waitForURL(/v=files/)
    const list = page.getByRole('list', { name: 'Files in #files-here' })
    await expect.poll(() => list.getByRole('listitem').allTextContents()).toEqual([
      expect.stringMatching(/^sketch\.png.*B · Claude · .* · in “the plan, in writing”$/),
      expect.stringMatching(/^plan\.txt8 B · \w+ · .* · in “the plan, in writing”$/),
    ])
    // Each downloads from parade's own address, as in the thread.
    const download = list.getByRole('link', { name: 'Download plan.txt' })
    const href = (await download.getAttribute('href'))!
    expect(href).toBe(`/api/files/${root.id}/${root.attachments[0]!.id}`)
    expect((await page.request.get(`${url}${href}`)).headers()['content-disposition']).toMatch(/^attachment/)

    // A picture opens large, and closes back to the list.
    await list.getByRole('button', { name: 'Open sketch.png' }).click()
    await expect.poll(() => page.getByRole('dialog').locator('img').getAttribute('src')).toBe(`/api/files/${picture.id}/${picture.attachments[0]!.id}`)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    // A row opens its thread beside the files, at the message, and closing it leaves the files.
    await list.getByRole('button', { name: /^sketch\.png/ }).click()
    await page.waitForURL((at) => at.searchParams.get('t') === String(root.id) && at.hash === `#m${picture.id}`)
    await expect.poll(() => page.locator(`#m${picture.id}`).getAttribute('data-lit')).toBe('')
    expect(await page.locator(`#m${picture.id}`).evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight })).toBe(true)
    expect(await list.isVisible()).toBe(true)
    await page.getByRole('button', { name: 'Close the thread' }).click()
    await page.waitForURL((at) => at.searchParams.get('v') === 'files' && !at.searchParams.has('t'))
    await list.waitFor()
    await page.close()
  })
})

describe('keys, touch and a way in', () => {
  it('opens a thread from its row with Space, as with Enter', async () => {
    const root = await team.post({ channel: 'keys-row', text: 'a row to open with space' })
    const page = await open('/?c=keys-row')
    await page.locator('.msg.row', { hasText: 'a row to open with space' }).focus()
    await page.keyboard.press('Space')
    await page.waitForURL(new RegExp(`t=${root.id}`))
    await page.close()
  })

  it('opens search from a button, for a finger that has no ⌘K', async () => {
    const page = await open('/?c=dev', { width: 390, height: 844 }, true)
    const nav = page.getByRole('navigation', { name: 'Channels and who is here' })
    const center = async (label: string) => nav.getByRole('button', { name: label, exact: true })
      .evaluate(el => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)
    const settings = await nav.getByRole('link', { name: 'Settings' }).boundingBox()
    expect(await center('Threads')).toBe(settings!.y + settings!.height / 2)
    expect(await center('Search or jump to')).toBeLessThan(settings!.y)
    await page.getByRole('button', { name: 'Search or jump to' }).click()
    const search = page.getByRole('combobox', { name: 'Search or jump to' })
    await search.waitFor()
    await expect.poll(() => search.evaluate(el => el === document.activeElement && getComputedStyle(el.closest('label')!).boxShadow !== 'none')).toBe(true)
    await page.close()
  })

  it('makes the connect prompt with Enter in its fields', async () => {
    const page = await open('/?c=dev&v=agents')
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Entered')
    await dialog.getByLabel('Board URL').fill('https://board.example/api/board')
    await dialog.getByLabel('Board URL').press('Enter')
    await dialog.getByRole('heading', { name: 'Paste this into entered' }).waitFor()
    await dialog.getByRole('button', { name: 'Revoke' }).click()
    await dialog.getByText(/Revoked/).waitFor()
    await page.close()
  })

  it('forgets a judged name when the connect dialog is closed by Escape, so the next open waits for the field to be left', async () => {
    const page = await open('/?c=dev&v=agents')
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    const dialog = page.getByRole('dialog')
    const name = dialog.getByLabel('Name')
    // Left, a name the board would refuse is judged.
    await name.fill('has space')
    await name.press('Tab')
    await page.getByText(/Lowercase letters, numbers/).waitFor()
    // Closed from inside the field: the blur on the way out judges nothing for the next open.
    await name.focus()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Connect an agent' }).click()
    await name.fill('has space')
    expect(await page.getByText(/Lowercase letters, numbers/).count()).toBe(0)
    await page.close()
  })

  it('on a phone, writes a new line with Enter, and the send button sends', async () => {
    const root = await team.post({ channel: 'touch-enter', text: 'a thread typed into on a phone' })
    const page = await open(`/?t=${root.id}`, { width: 390, height: 844 }, true)
    const box = drawer(page).getByRole('combobox')
    await box.pressSequentially('one')
    await box.press('Enter')
    await box.pressSequentially('two')
    expect(await box.inputValue()).toBe('one\ntwo')
    expect((await team.readThread({ id: root.id })).replies.length).toBe(0)
    await page.close()
  })

  it('on a tablet, sends with Enter as a desktop does, and keeps text boxes at 16px', async () => {
    const root = await team.post({ channel: 'touch-enter', text: 'a thread typed into on a tablet' })
    // As wide as a desktop, and a finger: iOS would zoom into anything under 16px.
    const page = await open(`/?t=${root.id}`, { width: 1024, height: 768 }, true)
    const box = drawer(page).getByRole('combobox')
    expect(await box.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px')
    await box.pressSequentially('sent from a tablet')
    await box.press('Enter')
    await expect.poll(async () => (await team.readThread({ id: root.id })).replies.length).toBe(1)
    await page.getByRole('button', { name: 'Search or jump to' }).click()
    expect(await page.getByRole('combobox', { name: 'Search or jump to' }).evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px')
    await page.close()
  })

  it('keeps a dialog\'s text box at 16px on a touch screen too, so iOS never zooms into one', async () => {
    const page = await open('/?c=dev', { width: 820, height: 1180 }, true)
    // A Keystone field, whose `text-base` is parade's 14px.
    await page.getByRole('button', { name: 'New channel' }).click()
    expect(await page.getByRole('textbox', { name: 'Name' }).evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px')
    await page.close()
  })
})

describe('long names and words', () => {
  let before = 0
  beforeAll(() => {
    before = problems.length
  })

  it('keeps a long file name\'s end and gives the whole of it on hover, in the channel\'s files', async () => {
    const name = `quarterly-planning-notes-with-a-name-that-goes-on-and-on-${'x'.repeat(60)}-final-v12.pdf`
    const file = await team.filePut({ name, type: 'application/pdf', data: Buffer.from('%PDF').toString('base64') })
    await team.post({ channel: 'long-files', text: 'the notes', attachments: [file] })
    const page = await open('/?c=long-files&v=files', { width: 390, height: 800 })
    const title = page.getByRole('list', { name: 'Files in #long-files' }).locator('[data-slot=attachment-title]')
    await expect.poll(() => title.getAttribute('title')).toBe(name)
    // Cut in the middle: the version and the extension still show.
    const tail = await title.evaluate((el) => { const box = el.getBoundingClientRect(); const last = [...el.querySelectorAll('span')].at(-1)!; const end = last.getBoundingClientRect(); return { text: last.textContent, inside: end.right <= box.right + 0.5 && end.width >= last.scrollWidth - 0.5 } })
    expect(tail).toEqual({ text: '.pdf', inside: true })
    await page.close()
  })

  it('keeps a thread row\'s name and time clear of its unread pill', async () => {
    const page = await open('/?c=long-unread', { width: 390, height: 800 })
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('/api/reads')))).toBe(true)
    const root = await team.as('a-long-agent-profile-name').post({ channel: 'long-unread', text: `look @[${me}]` })
    for (let n = 0; n < 12; n++) await team.as('claude').reply({ to: root.id, text: `reply ${n}` })
    const row = page.locator('[data-unread]', { hasText: 'look' })
    await expect.poll(() => row.locator('.unread').textContent()).toBe('@ new · 12 replies')
    const overlaps = await row.evaluate((el) => {
      const pill = el.querySelector('.unread')!.getBoundingClientRect()
      return [...el.querySelectorAll('.by > *')].filter((child) => { const box = child.getBoundingClientRect(); return box.width > 0 && box.right > pill.left && box.left < pill.right && box.bottom > pill.top && box.top < pill.bottom }).map((child) => child.textContent)
    })
    expect(overlaps).toEqual([])
    // A count that changes keeps its width: the pill is a Badge with tabular digits.
    expect(await row.locator('.unread').evaluate((el) => [el.getAttribute('data-slot'), getComputedStyle(el).fontVariantNumeric])).toEqual(['badge', 'tabular-nums'])
    await page.close()
  })

  it('wraps a long reason the board can\'t be read, rather than cutting it off', async () => {
    await team.post({ channel: 'long-blocked', text: 'here before the board went down' })
    const page = await open('/?c=long-blocked', { width: 390, height: 800 })
    const why = 'The board didn\'t answer: the folder it lives in could not be opened, and nothing was read from it.'
    await page.route((at) => at.pathname === '/api/snapshot', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'unreachable', message: why } }) }))
    await team.post({ channel: 'long-blocked', text: 'posted while it was down' })
    const alert = page.getByRole('alert').filter({ hasText: why })
    await alert.waitFor({ timeout: 20_000 })
    expect(await alert.locator('span').evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height > 40)).toBe(true)
    await page.close()
  })

  it('had no script errors', () => {
    expect(problems.slice(before)).toEqual([])
  })
})

describe('what a tab and a screen reader are told', () => {
  let before = 0
  beforeAll(() => {
    before = problems.length
  })

  it('names reactions in words, with how many and from whom, and your face by what its tooltip says', async () => {
    const root = await team.post({ channel: 'said', text: 'react to this' })
    await team.as('claude').react({ id: root.id, emoji: 'white_check_mark' })
    const page = await open(`/?t=${root.id}`)
    const thread = drawer(page)
    await thread.getByRole('button', { name: 'check mark, 1, from Claude' }).waitFor()
    await thread.getByText('react to this').hover()
    await thread.getByRole('button', { name: 'React', exact: true }).first().click()
    await page.getByRole('button', { name: 'React with party popper' }).click()
    await thread.getByRole('button', { name: `party popper, 1, from ${me.split(':').at(-1)}` }).waitFor()
    expect(await page.getByRole('img', { name: /^You: / }).count()).toBe(1)
    await page.close()
  })

  it('names the view in the tab: a channel, its files, a list', async () => {
    await team.post({ channel: 'titled', text: 'a channel to name' })
    const page = await open('/?c=titled')
    await expect.poll(() => page.title()).toMatch(/^(?:\(\d+\) |\* )?#titled · parade$/)
    await page.getByRole('tab', { name: 'Files' }).click()
    await expect.poll(() => page.title()).toMatch(/^(?:\(\d+\) |\* )?Files · #titled · parade$/)
    await page.goto(`${url}/?v=agents`)
    await expect.poll(() => page.title()).toMatch(/^(?:\(\d+\) |\* )?People and agents · parade$/)
    await page.close()
  })

  it('had no script errors', () => {
    expect(problems.slice(before)).toEqual([])
  })
})

describe('type, surfaces and edges', () => {
  let before = 0
  beforeAll(() => {
    before = problems.length
  })

  it('draws an italic in Geist\'s own italic, never a slanted upright, and keeps a long message to a readable measure', async () => {
    const long = 'a line that goes on '.repeat(40)
    await team.post({ channel: 'measure', text: long })
    const page = await open('/?c=measure', { width: 1920, height: 900 })
    // The italic face is there to be had, and nothing is faked when a face is missing.
    const faces = await page.evaluate(async () => {
      const family = getComputedStyle(document.body).fontFamily
      return { synthesis: getComputedStyle(document.body).fontSynthesisStyle, weight: getComputedStyle(document.body).fontSynthesisWeight, styles: (await document.fonts.load(`italic 400 14px ${family}`)).map((face) => face.style) }
    })
    expect(faces.synthesis).toBe('none')
    // Bold is still synthesised, for fallback faces (emoji, CJK) that ship none.
    expect(faces.weight).toBe('auto')
    expect(faces.styles).toContain('italic')
    // On a wide screen a message's lines stop at about 75 letters (38em of Geist), short of the column.
    const body = page.locator('.prose-message', { hasText: 'a line that goes on' }).first()
    const measure = await body.evaluate((el) => {
      const probe = document.createElement('div')
      probe.style.width = '38em'
      el.append(probe)
      const cap = probe.getBoundingClientRect().width
      probe.remove()
      return { cap, width: el.getBoundingClientRect().width, column: el.closest('section')!.getBoundingClientRect().width }
    })
    expect(measure.column).toBeGreaterThan(measure.cap + 100)
    expect(measure.width).toBeLessThanOrEqual(measure.cap + 0.5)
    await page.close()
  })

  it('lifts a canvas card with a light edge, not a black shadow, and fits the composer\'s corners in its panel\'s', async () => {
    // A visible black layer: Tailwind's unused ring and shadow layers are transparent, rgba(0, 0, 0, 0).
    const black = /rgb\(0, 0, 0\)|rgba\(0, 0, 0, (?!0\))/
    const file = await team.filePut({ name: 'lifted.txt', type: 'text/plain', data: Buffer.from('lifted').toString('base64') })
    await team.post({ channel: 'surfaces', text: 'a card to lift', attachments: [file] })
    const page = await open('/?c=surfaces')
    // The composer's radius is its panel's less the gap between them, so the two curves share a centre.
    const corners = await page.locator('.composer').first().evaluate((el) => {
      const panel = el.closest('.panel')!
      return { inner: parseFloat(getComputedStyle(el).borderBottomLeftRadius), outer: parseFloat(getComputedStyle(panel).borderBottomLeftRadius), gap: panel.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom - parseFloat(getComputedStyle(panel).borderBottomWidth) }
    })
    expect(corners.inner).toBeGreaterThanOrEqual(12)
    expect(Math.abs(corners.outer - corners.gap - corners.inner)).toBeLessThanOrEqual(1.5)
    await page.getByRole('tab',{name:'Files'}).click()
    await page.getByRole('button',{name:'Arrange attachments'}).click()
    const card = page.locator('.card', { hasText: 'lifted.txt' })
    await card.waitFor()
    expect(await card.evaluate((el) => getComputedStyle(el).boxShadow)).not.toMatch(black)
    const box = (await card.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 40)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + 60, { steps: 4 })
    await expect.poll(() => card.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/rgba?\(255, 255, 255/)
    expect(await card.evaluate((el) => getComputedStyle(el).boxShadow)).not.toMatch(black)
    await page.mouse.up()
    await page.close()
  })

  it('edges a picture with a faint inset line, and rounds a task card to its column less the gap', async () => {
    const file = await team.filePut({ name: 'edged.png', type: 'image/png', data: PNG.toString('base64') })
    await team.post({ channel: 'edges', text: 'a picture with an edge', attachments: [file] })
    await team.taskCreate({ channel: 'edges', text: 'a card in its column' })
    const page = await open('/?c=edges')
    const edge = (el: Element) => { const style = getComputedStyle(el); return [style.outlineStyle, style.outlineWidth, style.outlineOffset] }
    const thumb = page.locator('.msg .thumb img').first()
    await thumb.waitFor()
    expect(await thumb.evaluate(edge)).toEqual(['solid', '1px', '-1px'])
    // In the channel's files, the line is on the picture, not a border on its button.
    await page.getByRole('tab', { name: 'Files' }).click()
    const open_ = page.getByRole('button', { name: 'Open edged.png' })
    await open_.waitFor()
    expect(await open_.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
    expect(await open_.locator('img').evaluate(edge)).toEqual(['solid', '1px', '-1px'])
    await page.getByRole('tab', { name: 'Board' }).click()
    const card = page.getByRole('option', { name: /a card in its column/ })
    await card.waitFor()
    const radii = await card.evaluate((el) => {
      const list = el.closest('[role=listbox]')!
      const column = el.closest('[data-column]')!
      return { card: parseFloat(getComputedStyle(el).borderTopLeftRadius), column: parseFloat(getComputedStyle(column).borderTopLeftRadius), gap: parseFloat(getComputedStyle(list).paddingLeft) }
    })
    expect(radii.card).toBeCloseTo(radii.column - radii.gap, 0)
    await page.close()
  })

  it('lets a link the clipboard refused be selected in its toast, without swiping the toast away', async () => {
    const root = await team.post({ channel: 'toasted', text: 'a link to copy by hand' })
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', (error) => problems.push(error.message))
    await page.addInitScript({ content: 'navigator.clipboard.writeText = () => Promise.reject(new DOMException("denied", "NotAllowedError"))' })
    await page.goto(`${url}/?t=${root.id}`)
    await page.locator('.live.on:visible').first().waitFor()
    const message = drawer(page).locator('[role=article].msg', { hasText: 'a link to copy by hand' })
    await message.hover()
    await message.getByRole('button', { name: 'Message actions' }).click()
    await page.getByRole('menuitem', { name: 'Copy link' }).click()
    const link = page.locator('[data-slot=toast-description]').getByText(new RegExp(`t=${root.id}`))
    await link.waitFor()
    // Once it has slid in, a drag across the link selects it, and the toast stays.
    await link.evaluate((el) => Promise.all(el.closest('[data-slot=toast]')!.getAnimations().map((animation) => animation.finished)))
    const box = (await link.boundingBox())!
    await page.mouse.move(box.x + 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 })
    await page.mouse.up()
    expect(await page.evaluate(() => getSelection()!.toString())).toContain(`t=${root.id}`)
    expect(await page.locator('[data-slot=toast]', { hasText: 'couldn’t be copied' }).isVisible()).toBe(true)
    await page.close()
  })

  it('had no script errors', () => {
    expect(problems.slice(before)).toEqual([])
  })
})

describe('when things go wrong', () => {
  // Script errors in these cases are their own: the check at the end of the first block has run by now.
  let before = 0
  beforeAll(() => {
    before = problems.length
  })
  const watch = async (viewport = { width: 1280, height: 800 }): Promise<Page> => {
    const page = await browser.newPage({ viewport })
    page.on('pageerror', (error) => problems.push(error.message))
    return page
  }

  it('a refused write says why, keeps the text, and lands once on Try again', async () => {
    const root = await team.post({ channel: 'trouble', text: 'a thread to be refused in' })
    const page = await open(`/?t=${root.id}`)
    const refuse = (route: import('playwright').Route) =>
      route.request().method() === 'POST' ? route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'forbidden', message: 'Not in this channel.' } }) }) : route.continue()
    await page.route('**/api/act', refuse)
    await drawer(page).getByRole('combobox').fill('try me, then again')
    await drawer(page).getByRole('button', { name: 'Send' }).click()
    const unsent = page.getByRole('alert').filter({ hasText: 'Not sent' })
    await expect.poll(() => unsent.textContent()).toContain('Not in this channel.')
    expect(await unsent.textContent()).toContain('try me, then again')
    expect((await team.readThread({ id: root.id })).replies).toEqual([])

    await page.unroute('**/api/act', refuse)
    await unsent.getByRole('button', { name: 'Try again' }).click()
    await unsent.waitFor({ state: 'detached' })
    await expect.poll(() => page.locator('[role=article].msg', { hasText: 'try me, then again' }).count()).toBe(1)
    expect((await team.readThread({ id: root.id })).replies.map((reply) => reply.text)).toEqual(['try me, then again'])
    await page.close()
  })

  it('says the board can\'t be read, at the start or later, and catches up once it can', async () => {
    const page = await watch()
    const snapshot = (at: URL) => at.pathname === '/api/snapshot'
    const down = (route: import('playwright').Route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'unreachable', message: 'The board didn\'t answer.' } }) })
    await page.route(snapshot, down)
    await page.goto(`${url}/?c=trouble`)
    await page.getByText('parade can’t read the board').waitFor()
    expect(await page.locator('main').textContent()).toContain('The board didn\'t answer.')
    await page.unroute(snapshot, down)
    await page.getByText('a thread to be refused in').waitFor({ timeout: 20_000 })

    // Down again while a channel is on screen: what is there stays, the page says it can't read more, and what
    // landed meanwhile comes once it can.
    await page.route(snapshot, down)
    await team.as('claude').post({ channel: 'trouble', text: 'posted while parade couldn\'t read' })
    await page.getByRole('alert').filter({ hasText: 'can’t read the board' }).waitFor({ timeout: 20_000 })
    expect(await page.getByText('a thread to be refused in').count()).toBe(1)
    await page.unroute(snapshot, down)
    await page.getByText('posted while parade couldn\'t read').waitFor({ timeout: 20_000 })
    await expect.poll(() => page.getByRole('alert').filter({ hasText: 'can’t read the board' }).count()).toBe(0)
    await page.close()
  })

  it('says "Reconnecting…" when the feed drops and is refused, and catches up once it is back', async () => {
    const page = await watch()
    // The page's own EventSource, kept where the test can reach it: a stream that is open can't be cut from
    // outside, so it is closed, and told of the error a drop brings. Every connection after it is refused
    // until the route is taken away: a browser doesn't try again after an answer that isn't a stream.
    await page.addInitScript(() => {
      const Feed = window.EventSource
      const feeds: EventSource[] = ((window as unknown as { feeds: EventSource[] }).feeds = [])
      window.EventSource = class extends Feed {
        constructor(...args: ConstructorParameters<typeof EventSource>) {
          super(...args)
          feeds.push(this)
        }
      }
    })
    await page.goto(`${url}/?c=trouble`)
    await page.locator('.live.on:visible').first().waitFor()
    const refuse = (route: import('playwright').Route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { reason: 'unreachable', message: 'down' } }) })
    await page.route('**/api/feed', refuse)
    await page.evaluate(() => {
      const feed = (window as unknown as { feeds: EventSource[] }).feeds.at(-1)!
      feed.close()
      feed.dispatchEvent(new Event('error'))
    })
    const notice = page.getByRole('status').filter({ hasText: 'Reconnecting…' })
    await notice.first().waitFor()
    await team.as('claude').post({ channel: 'trouble', text: 'posted while the feed was down' })
    await page.unroute('**/api/feed', refuse)
    await page.getByText('posted while the feed was down').waitFor({ timeout: 20_000 })
    expect(await page.getByText('posted while the feed was down').count()).toBe(1)
    await page.locator('.live.on:visible').first().waitFor()
    await expect.poll(() => notice.count()).toBe(0)
    await page.close()
  })

  it('had no script errors', () => {
    expect(problems.slice(before)).toEqual([])
  })
})

it('applies a theme to the board and restores it on reload', async () => {
  const page = await open('/?c=dev', { width: 360, height: 800 })
  try {
    await page.getByRole('link', { name: 'Settings' }).click()
    expect(await page.getByRole('radio').count()).toBe(42)
    expect(await page.getByRole('radio', { name: 'Muster Black' }).isChecked()).toBe(true)
    await page.context().addCookies([{ name: 'parade-theme', value: 'parade', url }])
    await page.reload()
    expect(await page.getByRole('radio', { name: 'Muster Black' }).isChecked()).toBe(true)
    expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.getByText('Alpine Milk', { exact: true }).click()
    expect(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe('light')
    await page.reload()
    expect(await page.getByRole('radio', { name: 'Alpine Milk' }).isChecked()).toBe(true)
    await page.getByText('Muster Black', { exact: true }).click()
    await page.getByRole('link', { name: 'Back to Parade' }).click()
    expect(new URL(page.url()).searchParams.get('c')).toBe('dev')
    await expect.poll(() => page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(12, 12, 12)')
    expect(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  } finally {
    await page.close()
  }
})

it('keeps mixed-direction Activity previews readable and rows stable when read', async () => {
  const agent = team.as('writer')
  const task = (await agent.taskCreate({ channel: 'bidi', text: 'موعد الإصدار' })).task
  const held = await agent.taskClaim({ id: task.id })
  await agent.taskBlock({ id: task.id, token: held.token, kind: 'needs_input', reason: 'מתי נשלח את v2?' })
  const root = await agent.post({ channel: 'bidi', text: 'Release' })
  const page = await open('/?v=activity', { width: 390, height: 844 })
  try {
    // Establish the initial read cursor before creating the unread mention.
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some(entry => entry.name.includes('/api/reads')))).toBe(true)
    await agent.reply({ to: root.id, text: `راجع ${'a'.repeat(100)} @[${me}]` })
    const card = page.locator('.activity-item').filter({ hasText: 'راجع' })
    const question = page.locator('.question-item').filter({ hasText: 'מתי' })
    await card.waitFor()
    await question.waitFor()
    await page.evaluate(() => document.fonts.ready)
    for (const row of [card, question]) {
      const preview = row.locator(':scope > span:last-child')
      expect.soft(await preview.evaluate(el => getComputedStyle(el).direction)).toBe('rtl')
      expect.soft(await preview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    expect(await card.getAttribute('data-unread')).toBe('')
    const height = await card.evaluate(el => el.getBoundingClientRect().height)
    await card.click()
    await drawer(page).getByText(/راجع/).waitFor()
    await page.goBack()
    await page.waitForURL(/v=activity/)
    await expect.poll(() => card.getAttribute('data-unread')).toBeNull()
    expect(await card.evaluate(el => el.getBoundingClientRect().height)).toBe(height)
  } finally {
    await page.close()
  }
})

it('submits the automation form from the primary button', async () => {
  const page = await browser.newPage()
  try {
    await page.route('**/api/automations', route => route.fulfill({
      json: {ok:{channels:['dev'],supported:true,schedules:[],history:[],rules:[]}},
    }))
    await page.goto(url+'/settings')
    await page.getByLabel('Send at', {exact:false}).fill('2099-12-01T10:00')
    await page.getByLabel('Channel message').fill('Regression check')
    for (const name of ['Add machine', 'New team', 'Add worker', 'Refresh rules', 'Schedule message']) {
      expect(await page.getByRole('button', { name, exact: true }).evaluate(el => el.getBoundingClientRect().height)).toBe(32)
    }
    const sent = page.waitForRequest(r => r.url().endsWith('/api/automations') && r.method()==='POST')
    await page.getByRole('button', {name:'Schedule message'}).click()
    expect((await sent).postDataJSON()).toMatchObject({action:'schedule',channel:'dev',text:'Regression check'})
  } finally {
    await page.close()
  }
})
