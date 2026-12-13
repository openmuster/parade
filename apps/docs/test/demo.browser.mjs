// With the docs site running, use PARADE_DOCS_URL=http://127.0.0.1:3000 node --test test/demo.browser.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'

const site = process.env.PARADE_DOCS_URL ?? 'http://127.0.0.1:3000'

test('the homepage plays only the matching demo and keeps a manual pause', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(7500)
  const requests = new Set()
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('.mp4')) requests.add(path)
  })

  await page.goto(site)
  const video = page.locator('figure video')
  await page.waitForFunction(() => document.querySelector('video')?.poster.endsWith('/parade-phone-fleet.webp'))
  assert.equal(await video.evaluate((v) => v.paused), true)
  assert.equal(requests.size, 0)

  assert.equal(await page.locator('figure figcaption, figure button').count(), 0)
  assert.ok(await video.evaluate((v) => v.controls && v.muted && v.playsInline))
  await video.press('Space')
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return v.readyState >= 2 && !v.paused && v.currentTime > 0
  })
  assert.deepEqual([...requests], ['/parade-phone-fleet.mp4'])

  await video.press('Space')
  await page.waitForFunction(() => document.querySelector('video').paused)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.waitForFunction(() => document.querySelector('video').poster.endsWith('/parade-fleet.webp'))
  assert.equal(await video.evaluate((v) => v.paused), true)

  await video.press('Space')
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return v.readyState >= 2 && !v.paused && v.currentTime > 0
  })
  assert.ok(requests.has('/parade-fleet.mp4'))
  assert.ok(await video.evaluate((v) => v.muted && v.loop))
  assert.ok(Math.abs((await video.evaluate((v) => v.duration)) - 40) < 0.1)
  await video.evaluate((v) => { v.muted = false })
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return !v.paused && !v.muted && !v.loop && v.controls
  })
  await video.evaluate((v) => { v.textTracks[0].mode = 'showing' })
  await page.waitForFunction(() => document.querySelector('video').textTracks[0].cues?.length > 0)
  const captions = await video.evaluate((v) => Array.from(v.textTracks[0].cues, (cue) => cue.text))
  assert.equal(captions[0], 'Introducing Parade.')
  assert.ok(captions.some((line) => line.includes('Linux server')))
  assert.ok(captions.some((line) => line.includes('approve the diff from my phone')))
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.waitForFunction(() => document.querySelector('video').paused)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForFunction(() => document.querySelector('video').getBoundingClientRect().top < innerHeight)
  assert.ok(await video.evaluate((v) => v.paused))
})
