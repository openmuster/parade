// Exercise a packaged build on a private scratch board. No provider or real workspace is used.
import { chromium } from 'playwright'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

const standalone = process.argv.includes('--web')
const resources = resolve(process.argv[2], standalone ? '.' : 'Contents/Resources')
const root = mkdtempSync(join(tmpdir(), 'parade-onboarding-'))
const key = randomUUID()
const launchID = randomUUID()
const port = 4394
const url = 'http://127.0.0.1:' + port
const repo = join(root, 'sample')
mkdirSync(repo)
const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=sample', '-c', 'user.email=a@b.c', '-c', 'commit.gpgsign=false', ...args])
git('init', '-b', 'trunk')
writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'true' } }))
git('add', 'package.json')
git('commit', '-m', 'sample')
const occupied = createServer(socket => socket.end())
occupied.listen(0, '127.0.0.1')
await once(occupied, 'listening')
const env = {
  PARADE_JOB_TEST: '1', PARADE_TEST_PORT: String(occupied.address().port),
  PARADE_AGENT: '/usr/bin/false',
  HOME: root, USER: process.env.USER, TMPDIR: tmpdir(), LANG: 'en_US.UTF-8',
  PATH: resources + ':' + readFileSync(join(resources, 'paths'), 'utf8').trim().split('\n').join(':') + ':/usr/bin:/bin:/usr/sbin:/sbin',
  MUSTER_BOARD: 'sandbox', MUSTER_CONFIG: join(root, 'config'), MUSTER_DIR: join(root, 'board'),
  PARADE_STATE: join(root, 'state'), PARADE_WORK: join(root, 'work'), PARADE_WORKTREES: join(root, 'trees'),
  PARADE_KEY: key, PARADE_DESKTOP: launchID, PARADE_PORT: String(port), PARADE_WAKE: '1',
}
if (standalone) env.PARADE_SERVICE = 'login'
const fixture = process.argv.includes('--fixture')
if (fixture) {
  env.PARADE_WORKER_COMMAND = JSON.stringify(['bash', '-ec', [
    'echo "fixture" > README.md',
    'git add README.md',
    'git -c user.name=sample -c user.email=a@b.c commit -m sample',
    'mu tasks complete "$MUSTER_TASK" "Updated readme"',
  ].join('\n')])
}
const swarm = process.argv.includes('--swarm')
if (swarm) {
  const { seed } = await import('./swarm.mjs')
  await seed(root, env, repo)
}
console.log('Scratch workspace', root)
const child = spawn(join(resources, 'node'), ['scripts/dev.ts', '--prod'], { cwd: join(resources, 'web'), env, stdio: 'inherit' })
let browser
try {
  for (let n = 0; n < 120; n++) {
    if (await fetch(url + '/api/ready').then(r => r.text(), () => '') === launchID) break
    if (child.exitCode != null || n === 119) throw Error('Service did not start')
    await sleep(500)
  }
  for (const route of ['projects','workspace','jobs']) assert.equal((await fetch(url + '/api/' + route)).status, 401)
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 375, height: 740 } })
  page.setDefaultTimeout(180000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url + '/?setup=1#k=' + key)
  await button('Reconnect').waitFor()
  if (standalone) await page.getByText('Local service · sandbox').waitFor({ timeout: 8000 })
  await page.screenshot({path: join(root, 'settings.png')})
  await page.getByLabel('Budget per task ($)').fill('7')
  await button('Save agent settings').click()
  await page.getByText(/^Saved for future work/).waitFor()
  await page.reload()
  await button('Reconnect').waitFor()
  assert.equal(await page.getByLabel('Budget per task ($)').inputValue(), '7')
  occupied.close()
  await button('Reconnect').click()
  for (let i=0; i<60 && !existsSync(join(root, 'state/host.json')); i++) await sleep(500)
  await button('Refresh').click()
  await page.getByText('Host online').waitFor()
  await page.getByRole('link', {name:'Back to Parade'}).click()
  if (swarm) {
    const { exercise } = await import('./swarm.mjs')
    await exercise(page, root, repo)
    assert.deepEqual(errors, [])
    console.log('Swarm approval, pause, recovery and local merges passed')
  } else {
    await button('+ New').click()
    await page.getByLabel('Describe the work').fill('Update `README.md`')
    await button('Goal').click()
    await page.getByRole('button', { name: /^Repo:/ }).click()
    await page.getByLabel('Repo, a full path').fill(repo)
    let lookups = 0
    page.on('request', request => { if (request.url().includes('/api/projects?repo=')) lookups++ })
    await button('Use').click()
    await button('test').click()
    assert.equal(lookups, 1)
    await page.screenshot({path: join(root, 'goal.png')})
    assert.equal(await page.getByLabel('Check', {exact:true}).inputValue(), 'pnpm run test')
    await button('Review and start').click()
    const lines = page.getByRole('region', {name: 'What will run'})
    await lines.waitFor()
    await lines.filter({ hasText: 'pnpm run test' }).waitFor()
    await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity), null, {timeout: 3000}).catch(() => {})
    assert.match(await lines.innerText(), /pnpm run test/)
    assert.match(await lines.innerText(), /trunk/)
    assert.match(await lines.innerText(), /Budget \$7/)
    await page.screenshot({path: join(root, 'review.png')})
    if (fixture) {
      await button('Back').click()
      await page.getByLabel('Check', {exact:true}).fill('')
      await button('Agent').click()
      // Muster supports sandboxing provider adapters only. This local script uses its custom-command interface.
      await page.getByText(/^Advanced ·/).click()
      await page.getByRole('button', { name: /^Access/ }).click()
      await page.getByLabel('Access', { exact: true }).selectOption('full')
      await page.keyboard.press('Escape')
      await button('Review and start').click()
      await lines.filter({ hasText: 'check: none' }).waitFor()
      await page.getByRole('checkbox', { name: /full access/i }).click()
      await page.getByRole('button', { name: /^Start 1 task/ }).click()
      await button('Thread').click()
      await page.getByRole('button', { name: /^Back to #/ }).click()
      await button('View diff').click({timeout: 120000})
      await button('Merge into trunk').click()
      assert.equal(existsSync(join(repo, 'README.md')), false)
      await button('Confirm local merge').click()
      await page.getByText('Merged locally into trunk').waitFor()
      assert.equal(readFileSync(join(repo, 'README.md'), 'utf8').trim(), 'fixture')
      console.log('Fixture worker through local merge passed')
    }
    assert.deepEqual(errors, [])
    console.log('Onboarding, reconnect, project and start preview passed', root)
  }
} catch (e) {
  console.error(root)
  console.error((await browser?.contexts()[0]?.pages()[0]?.locator('body').innerText())?.slice(-1400))
  throw e
} finally {
  if (occupied.listening) occupied.close()
  await browser?.close()
  if (child.exitCode == null) {
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    await stopped
  }
}
