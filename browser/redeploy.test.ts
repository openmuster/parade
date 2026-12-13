// Run with PARADE_TEST_WEB pointing at a production build's web directory.
// The launcher and its browser stay separate. All board interactions go through the UI.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'

async function port() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const address = probe.address()
  probe.close()
  if (!address || typeof address === 'string') throw Error('Expected a TCP port')
  return address.port
}

it.skipIf(!process.env.PARADE_TEST_WEB)('reconnects open threads after production restarts without refreshing the tabs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parade-redeploy-'))
  const browser = await chromium.launch()
  const context = await browser.newContext()
  context.setDefaultTimeout(10000)
  const webPort = await port()
  const workPort = await port()
  const origin = 'http://127.0.0.1:' + webPort
  let service: ChildProcess | undefined
  const stop = async () => {
    if (!service || service.exitCode !== null || service.signalCode !== null) return
    const exited = once(service, 'exit')
    service.kill('SIGTERM')
    await exited
  }
  async function start() {
    service = spawn(process.execPath, ['scripts/dev.ts', '--prod'], {
      cwd: process.env.PARADE_TEST_WEB, stdio: 'inherit',
      env: {
        NODE_ENV: 'production', PATH: process.env.PATH, HOME: dir, MUSTER_DIR: join(dir, 'board'), MUSTER_CONFIG: join(dir, 'config'),
        PARADE_STATE: join(dir, 'state'), PARADE_WORK: join(dir, 'work'), PARADE_WAKE: '0',
        PARADE_DESKTOP: 'test', PARADE_PORT: String(webPort), PARADE_WORK_PORT: String(workPort),
      },
    })
    const settings = await context.newPage()
    try {
      await expect.poll(async () => {
        await settings.goto(origin + '/settings', { timeout: 3000 }).catch(() => null)
        return settings.getByRole('button', { name: 'Add machine' }).isVisible()
      }, { timeout: 15000 }).toBe(true)
    } finally { await settings.close() }
  }
  const reply = (page: Page) => page.getByRole('combobox', { name: 'Reply…' })
  try {
    await start()
    const first = await context.newPage()
    await first.goto(origin + '/?c=lobby')
    const composer = first.getByRole('combobox', { name: 'Message #lobby' })
    await composer.fill('Check browser connections')
    await composer.press('Enter')
    await first.locator('.msg.row', { hasText: 'Check browser connections' }).click()
    await reply(first).waitFor()
    await first.waitForURL(/t=\d+/)
    const tabs = [first]
    for (let i = 0; i < 5; i++) {
      const tab = await context.newPage()
      tabs.push(tab)
      await tab.goto(first.url())
      await reply(tab).waitFor()
    }
    const live = (page: Page) => page.locator('.live.on:visible').first()
    await Promise.all(tabs.map(tab => live(tab).waitFor()))
    await reply(first).fill('Unsaved draft')
    await stop()
    await Promise.all(tabs.map(tab => live(tab).waitFor({ state: 'hidden' })))
    await start()
    await Promise.all(tabs.map(tab => live(tab).waitFor()))
    expect(await reply(first).inputValue()).toBe('Unsaved draft')
    const sender = reply(tabs.at(-1)!)
    await sender.fill('Delivered after restart')
    await sender.press('Enter')
    await Promise.all(tabs.map(tab => tab.getByText('Delivered after restart', { exact: true }).first().waitFor()))
  } finally {
    await browser.close()
    await stop()
    rmSync(dir, { recursive: true, force: true })
  }
}, 90000)
