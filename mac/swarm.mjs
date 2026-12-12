// Used only by smoke.mjs --swarm. Real local board, watcher, job runner and Git.
// Replace only model output with deterministic Lead and worker scripts.
import { join } from 'node:path'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'

export async function seed(root, env, repo) {
  process.env.MUSTER_CONFIG = env.MUSTER_CONFIG
  process.env.MUSTER_DIR = env.MUSTER_DIR
  const { board } = await import('@openmuster/muster')
  const team = board({dir: env.MUSTER_DIR, name: env.MUSTER_BOARD})
  try {
    const channel = 'lobby'
    const thread = await team.post({channel, text: 'Release checklist for the design team'})
    await team.as('designer').reply({to:thread.id, text:'Navigation looks good. Please double-check the mobile layout.'})
    await team.taskCreate({channel, text:'Review keyboard navigation'})
    const held = (await team.taskCreate({channel, text:'Pick the launch date'})).task
    const worker = team.as('editor')
    const claim = await worker.taskClaim({id:held.id})
    await worker.taskBlock({id:held.id,token:claim.token,kind:'needs_input',reason:'Monday or Tuesday?'})
    const file = await team.filePut({name:'release-notes.txt',type:'text/plain',data:Buffer.from('Sample release notes').toString('base64')})
    await team.post({channel,text:'Draft for review',attachments:[file]})
  } finally { team.close() }
  const task = (title, waitsOn) => ({title,text:'Write a short release note.',worker:'worker',waitsOn,check:null})
  const proposal = {type:'plan', title:'Document the release', repo, base:'trunk', questions:'owner', access:'sandboxed',
    hosts:[], budget:7, timeout:'45m', estimate:4, tasks:[task('Draft notes',[]),task('Write checklist',[0])]}
  const lead = join(root,'lead.sh')
  writeFileSync(lead, [
    'set -eu','cat >/dev/null',"cat >reply.md <<'END'", '```parade-proposal',JSON.stringify(proposal),'```','END',
    'lead-reply "$PARADE_LEAD_THREAD"'
  ].join('\n'))
  env.PARADE_AGENT = 'bash ' + lead
  const worker = join(root,'worker.sh')
  writeFileSync(worker, [
    'set -eu',
    'file="release-$MUSTER_TASK.md"',
    'if mu read "$MUSTER_TASK" --json | grep -q "APPROVED"; then',
    '  mu tasks complete "$MUSTER_TASK" "Release note ready"',
    'else',
    '  echo "Release note $MUSTER_TASK" > "$file"',
    '  git add "$file"',
    '  git -c user.name=sample -c user.email=a@b.c commit -m "Add release note"',
    '  mu tasks block "$MUSTER_TASK" "ready to merge: branch $(git rev-parse --abbrev-ref HEAD)" --kind awaiting_approval',
    'fi',
  ].join('\n'))
  env.PARADE_WORKER_COMMAND = JSON.stringify(['bash',worker])
}

export async function exercise(page, root, repo) {
  const button = name => page.getByRole('button',{name,exact:true})
  const snap = async name => {
    await page.screenshot({path:join(root,name+'.png'),animations:'disabled'})
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),name)
  }
  await page.setViewportSize({width:1440,height:940})
  await page.locator('.live.on:visible').first().waitFor()
  await page.getByRole('tab',{name:'Board',exact:true}).click()
  await page.getByText('Pick the launch date').first().waitFor()
  await snap('board')
  const board = page.getByRole('group', {name:'Tasks in #lobby'})
  assert(await board.evaluate(el => el.scrollWidth <= el.clientWidth), 'Board columns fit on desktop')
  await page.getByRole('tab',{name:'Files',exact:true}).click()
  await page.getByText('release-notes.txt').first().waitFor()
  await snap('files')
  await page.getByRole('tab',{name:'Threads',exact:true}).click()
  await button('New work').click()
  await button('Swarm').click()
  await page.getByLabel('Describe the work').fill('Write release notes and a checklist')
  await page.getByRole('button',{name:/^Repo:/}).click()
  await button('sample ›').click()
  await button('Use this project').click()
  await page.getByRole('button',{name:'Base: trunk',exact:true}).click()
  await button('trunk').waitFor()
  await snap('branches')
  await button('trunk').click()
  await button('Create plan').click()
  const plan = page.getByRole('group',{name:/^lead’s proposal/})
  await plan.waitFor()
  await snap('proposal')
  const repoLabel = plan.locator('dt').filter({hasText:'Repo'})
  assert(await repoLabel.evaluate(el => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1), 'Repo label stays on one line')
  const inPlan = name => plan.getByRole('button',{name,exact:true})
  await inPlan('Edit').click()
  await inPlan('Add task').click()
  await plan.getByLabel('Task 3 title').fill('Extra task')
  await inPlan('Remove last task').click()
  await plan.getByLabel('Task 2 title').fill('Publish checklist')
  const dependency = plan.getByRole('checkbox',{name:'Task 1'})
  await dependency.uncheck()
  await dependency.check()
  await plan.getByLabel('Questions go to').selectOption('owner')
  await plan.getByLabel('Access',{exact:true}).selectOption('full')
  await inPlan('Done').click()
  await inPlan('Start').click()
  const start = page.getByRole('button',{name:/^Start 2 tasks/})
  const lines = page.getByRole('region',{name:'What will run'})
  await lines.filter({hasText:'Publish checklist'}).waitFor()
  assert(await start.isDisabled())
  await snap('approval')
  await page.getByRole('checkbox',{name:/full access/i}).click()
  await start.click()
  const cards = page.locator('li.work-task')
  const approve = async i => {
    const card = cards.nth(i)
    await card.getByRole('button',{name:'Approve',exact:true}).waitFor()
    const id = await card.getAttribute('data-task')
    await card.getByPlaceholder(/Approve/).fill('APPROVED')
    await snap('worker-'+i)
    await card.getByRole('button',{name:'Approve',exact:true}).click()
    return join(repo, 'release-'+id+'.md')
  }
  await button('Approve').waitFor()
  await page.getByText(/^Original proposal · already started/).waitFor()
  assert.equal(await inPlan('Start').count(),0)
  await button('Pause queue').click()
  await button('Resume queue').waitFor()
  const first = await approve(0)
  assert.equal(await cards.count(),2)
  await button('Resume queue').click()
  await cards.first().getByRole('button',{name:'View diff'}).waitFor()
  const second = await approve(1)
  await cards.last().getByRole('button',{name:'View diff'}).waitFor()
  await snap('completed')
  for (const [i,file] of [first,second].entries()) {
    await cards.nth(i).getByRole('button',{name:'View diff'}).click()
    await button('Discard').click()
    await button('Restore').click()
    await button('Merge into trunk').click()
    assert(!existsSync(file))
    await snap('review-'+i)
    await button('Confirm local merge').click()
    await page.getByText('Merged locally into trunk').waitFor()
    assert.match(readFileSync(file,'utf8'),/^Release note/)
    await page.keyboard.press('Escape')
  }
  const work = new URL(page.url()).searchParams.get('w')
  assert(work)
  await page.getByRole('link', {name:'Settings',exact:true}).click()
  await page.getByText('Host online').waitFor()
  await snap('preferences')
  const choices = page.locator('label:has(input[name=theme])')
  assert.equal(await choices.count(),42)
  for (const choice of await choices.all()) {
    await choice.click()
    assert(await choice.locator('input').isChecked())
  }
  await page.getByText('Alpine Milk',{exact:true}).click()
  await page.reload()
  await page.getByText('Host online').waitFor()
  assert(await page.getByRole('radio',{name:'Alpine Milk'}).isChecked())
  await page.setViewportSize({width:375,height:740})
  await page.getByRole('link',{name:'Back to Parade'}).scrollIntoViewIfNeeded()
  assert(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth))
  await snap('mobile-settings')
  await page.getByRole('link',{name:'Back to Parade'}).click()
  await cards.last().waitFor()
  assert.equal(new URL(page.url()).searchParams.get('w'),work)
  assert.equal(await page.getByRole('tablist',{name:'Pane'}).count(),0)
  await snap('mobile-job')
}
