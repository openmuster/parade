import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stateDir } from '../lib/activity.ts'
import { jobsDir } from '../lib/jobs.ts'

describe('the test setup (I5)', () => {
  it('points parade\'s state, muster\'s config and the default board at a temporary folder, never the owner\'s', () => {
    const temp = realpathSync(tmpdir())
    for (const path of [stateDir(), jobsDir(), process.env.MUSTER_CONFIG ?? '', process.env.MUSTER_DIR ?? '']) {
      expect(realpathSync(path).startsWith(temp)).toBe(true)
    }
    expect(stateDir()).not.toBe(join(homedir(), 'scratch', 'parade', 'state'))
    expect(process.env.MUSTER_URL).toBeUndefined()
  })
})

describe('the test setup, after a test that deleted its folders (I5)', () => {
  it('a test deletes PARADE_STATE, as some clean up after themselves', () => {
    delete process.env.PARADE_STATE
  })

  it('the next test has its temporary state folder back', () => {
    expect(realpathSync(stateDir()).startsWith(realpathSync(tmpdir()))).toBe(true)
  })
})
