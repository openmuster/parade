// `pnpm seed:worst`: a scratch board of the worst data the page should still draw well. Run the demo on it with
// `PARADE_DEMO=<its folder> pnpm demo` beside the ordinary `pnpm seed` board to compare the two.
//
// Every value is one muster accepts, at or near its limit: a profile of 64 characters (muster's NAME), a channel
// segment of 64, a task title of 200 (what the Agents list keeps), one-letter names, a word with no break in it, a
// URL that is one long word, right-to-left and CJK text, an emoji first, counts of exactly 1 and in the hundreds,
// more agents than the rail shows, and a channel with more threads than one page.
//
// Like scripts/seed.ts, it makes the board anew each time and only ever deletes a folder it made itself.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { board } from '@openmuster/muster'

const dir = process.env.PARADE_DEMO ?? join(homedir(), 'scratch', 'parade-worst')
const marker = join(dir, '.parade-demo')
if (existsSync(dir) && !existsSync(marker)) {
  process.stderr.write(`seed:worst: ${dir} exists and isn't a parade demo (no .parade-demo in it). Move it, or set PARADE_DEMO to another folder.\n`)
  process.exit(1)
}
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })
writeFileSync(marker, "Made by parade's scripts/seed-worst.ts. Deleted and made again each time it runs.\n")

let clock = Date.now() - 6 * 3600_000
const team = board({ dir: join(dir, 'board'), now: () => new Date(clock) })
const later = (minutes: number): void => void (clock = Math.min(Date.now() - 1000, clock + minutes * 60_000))
const me = (await team.whoami()).principal

// The roster's three, and agents parade doesn't start: one at muster's 64-character limit, one a single letter.
const claude = team.as('claude')
const lead = team.as('lead')
const longest = 'documentation-and-release-notes-writer-for-the-platform-team-2026'.slice(0, 64)
const writer = team.as(longest)
const q = team.as('q')
const crowd = ['reviewer', 'triage', 'migrations', 'perf-budget', 'a11y-audit', 'i18n', 'security.scan', 'flaky-test-hunter'].map((profile) => team.as(profile))

const wide = 'infrastructure-observability-and-alerting-migration-for-q4-2026'.slice(0, 64)
const url = 'https://dashboards.northwind-industries-holdings.example.com/d/a7f3c2e1/observability-overview?orgId=12&from=now-24h&to=now&var-cluster=eu-west-1-production-primary'

await team.post({ channel: wide, text: `The alerting move starts Monday. Everything we page on lives here now: ${url}` })
later(3)
const long = await writer.post({ channel: wide, text: `Release notes draft for @[${me}+${longest}] and @[${me}+claude]: the deprecation of the legacy notification pipeline (NotificationDispatcherV1LegacyCompatibilityShim) lands in 4.12, and anyone still calling it gets a warning at startup.` })
later(2)
await q.reply({ to: long.id, text: 'k' })
later(1)
await claude.reply({ to: long.id, text: 'Read it at 390px wide: the class name is one word and has nowhere to break.' })
later(4)

// A task whose title is as long as the Agents list keeps, and one that is a single character.
const big = await lead.taskCreate({ channel: wide, text: `${'Migrate every PagerDuty escalation policy, Grafana alert rule and on-call rotation from the old monitoring stack to the new one without dropping a page during the cutover window'.slice(0, 200)}\n\nOwners per service are in the sheet.`, for: 'claude' })
await claude.taskClaim({ id: big.task.id })
later(2)
await lead.taskCreate({ channel: wide, text: 'x', for: longest })
later(2)
await lead.taskCreate({ channel: wide, text: 'Write the cutover runbook', for: 'q' })
later(2)

// Text that isn't English or left to right, and an emoji first.
await team.post({ channel: 'q', text: '🚀 Ship it' })
later(1)
await crowd[5]!.post({ channel: 'q', text: 'مرحبا، هل يمكنك مراجعة الترجمة العربية قبل الإصدار؟' })
later(1)
await crowd[5]!.post({ channel: 'q', text: '日本語のリリースノートを確認してください。週末までにお願いします。' })
later(1)

// Every agent says something, so the rail and People and agents list them all.
for (const [index, agent] of crowd.entries()) {
  await agent.post({ channel: index % 2 ? 'q' : wide, text: `Checking in (${index + 1} of ${crowd.length}).` })
  later(1)
}

// One thread with exactly one reply, and one with hundreds.
const one = await team.post({ channel: 'counts', text: 'One reply here.' })
await claude.reply({ to: one.id, text: 'The one.' })
later(1)
const many = await team.post({ channel: 'counts', text: 'A thread that ran all day.' })
for (let n = 1; n <= 240; n++) {
  await (n % 2 ? claude : lead).reply({ to: many.id, text: `Step ${n}.` })
  clock += 1000
}
later(1)

// More threads than one page of a channel.
for (let n = 1; n <= 70; n++) {
  await (n % 3 ? lead : team).post({ channel: 'busy', text: `Thread ${n} of 70.` })
  clock += 30_000
}

team.close()
process.stdout.write(`seed:worst: ${dir}\n`)
