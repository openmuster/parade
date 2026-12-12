import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { folders, project } from '../lib/projects.ts'
import { saveWorkspace, workspace } from '../lib/workspace.ts'
import { pageCard, sheetLines } from '../lib/job-start.ts'
import { workDefaults } from '../lib/jobs.ts'

it('browses real project folders and binds saved settings to the review', async () => {
  const root = process.env.PARADE_STATE!
  const repo = join(root, 'demo')
  mkdirSync(repo, { recursive: true })
  symlinkSync('/', join(root, 'link'))
  expect(() => folders(root, 'link')).toThrow()
  expect(() => folders(root, '..')).toThrow()
  await expect(project(repo)).rejects.toThrow()
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=me', '-c', 'user.email=a@b.c', '-c', 'commit.gpgsign=false', ...args])
  git('init', '-b', 'trunk')
  git('commit', '--allow-empty', '-m', 'start')
  expect(folders(root).children).toContain('demo')
  expect(await project(repo)).toMatchObject({ base: 'trunk', branches: ['trunk'] })
  const prefs = { model: 'sonnet', budget: 4, timeout: '30m', questions: 'owner', maxRuns: 2 }
  saveWorkspace(prefs)
  expect(() => saveWorkspace({ ...prefs, maxRuns: -1 })).toThrow()
  expect(workspace()).toEqual(prefs)
  const { worker, ...defaults } = workDefaults('dev')
  expect(defaults.budget).toBe(4)
  const input = { ...defaults, channel: 'dev', repo, base: 'trunk', questions: 'lead', tasks: [{ text: 'fix', worker, check: null }] }
  const { card, sha, hash } = pageCard(input)
  expect(card.questions).toBe('owner')
  expect(sheetLines(card, sha).join(' ')).toContain('sonnet')
  saveWorkspace({ ...prefs, model: 'opus' })
  expect(pageCard(input).hash).not.toBe(hash)
})
