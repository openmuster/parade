import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from './activity.ts'
import { DURATION } from './card-rules.ts'

type Env = Record<string, string | undefined>
export type Preferences = { model: string; budget: number; timeout: string; maxRuns: number; questions: 'owner' | 'lead' }

export function preferences(value: unknown): Preferences {
  const p = value as Preferences
  if (!p || typeof p.model !== 'string' || (p.model && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(p.model)) ||
      typeof p.timeout !== 'string' || !DURATION.test(p.timeout) || !(parseInt(p.timeout) > 0) ||
      !Number.isInteger(p.maxRuns) || p.maxRuns < 1 || p.maxRuns > 12 ||
      !Number.isFinite(p.budget) || p.budget <= 0 || p.budget > 10000 ||
      !['owner', 'lead'].includes(p.questions)) throw Error('Check the model, positive budget, time limit and concurrency (1–12).')
  return { model: p.model, budget: p.budget, timeout: p.timeout, maxRuns: p.maxRuns, questions: p.questions }
}

export function workspace(env?: Env): Preferences | null {
  try { return preferences(JSON.parse(readFileSync(join(stateDir(env), 'workspace.json'), 'utf8'))) }
  catch { return null }
}

export function saveWorkspace(value: unknown, env?: Env) {
  const next = preferences(value)
  const dir = stateDir(env)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, randomUUID() + '.tmp')
  writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
  renameSync(temp, join(dir, 'workspace.json'))
  return next
}
