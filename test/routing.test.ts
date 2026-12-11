import { describe, expect, it } from 'vitest'
import { cardHash, type Job } from '../lib/jobs.ts'
import { APPROVAL, ESCALATE_AFTER, routeOf } from '../lib/routing.ts'

const approved = { board: '/boards/main.db', channel: 'dev', repo: '/work/repo', base: 'main', access: 'sandboxed' as const, hosts: [], budget: 5, timeout: '45m', questions: 'lead' as const, tasks: [{ id: 7, worker: 'claude', check: null }] }
const job = (over: Partial<Job> = {}): Job => ({ id: 'job-a-1111', ...approved, card: cardHash(approved), approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false, ...over })

const now = Date.parse('2026-12-11T12:00:00.000Z')
const fresh = new Date(now - 60_000).toISOString()
const ask = { kind: 'needs_input', job: job(), taskId: 7, askedAt: fresh, now }

describe('who a question is for', () => {
  it('lead first inside a job', () => {
    expect(routeOf(ask)).toBe('lead')
  })

  it('the owner outside any job, as today', () => {
    expect(routeOf({ ...ask, job: null })).toBe('owner')
  })

  it('the owner once escalated', () => {
    expect(routeOf({ ...ask, job: job({ escalated: [7] }) })).toBe('owner')
    // Another task's escalation is not this one's.
    expect(routeOf({ ...ask, job: job({ escalated: [8] }) })).toBe('lead')
  })

  it('the owner after 10 minutes', () => {
    expect(routeOf({ ...ask, askedAt: new Date(now - ESCALATE_AFTER + 1).toISOString() })).toBe('lead')
    expect(routeOf({ ...ask, askedAt: new Date(now - 600_001).toISOString() })).toBe('owner')
    expect(routeOf({ ...ask, askedAt: new Date(now - ESCALATE_AFTER).toISOString() })).toBe('owner')
  })

  it('the owner when the job says questions: owner', () => {
    expect(routeOf({ ...ask, job: job({ questions: 'owner' }) })).toBe('owner')
  })

  it('approvals route like questions', () => {
    expect(routeOf({ ...ask, kind: APPROVAL })).toBe('lead')
    expect(routeOf({ ...ask, kind: APPROVAL, job: job({ escalated: [7] }) })).toBe('owner')
    expect(routeOf({ ...ask, kind: APPROVAL, askedAt: new Date(now - 600_001).toISOString() })).toBe('owner')
    // A job-less approval is the owner's by this rule; questions.ts decides whether it is listed at all.
    expect(routeOf({ ...ask, kind: APPROVAL, job: null })).toBe('owner')
  })

  it('the owner for any other kind of hold, and when the time is missing or unreadable', () => {
    expect(routeOf({ ...ask, kind: 'failing' })).toBe('owner')
    expect(routeOf({ ...ask, askedAt: '' })).toBe('owner')
    expect(routeOf({ ...ask, askedAt: 'last tuesday' })).toBe('owner')
  })
})
