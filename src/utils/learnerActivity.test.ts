import { describe, expect, it } from 'vitest'
import type { UsageView } from '../api/types.ts'
import {
  needsCheck,
  restDays,
  latestPracticeDate,
  summarizeActivity,
  type LearnerActivity,
} from './learnerActivity.ts'

function usage(overrides: Partial<UsageView>): UsageView {
  return {
    from: '2026-11-23',
    to: '2026-11-29',
    timezone: 'Asia/Seoul',
    learners: 1,
    participating: 0,
    notPracticed: 1,
    attempts: 0,
    daily: [],
    assignedOccurrences: 0,
    completedOccurrences: 0,
    completionRate: null,
    ...overrides,
  }
}

describe('이용자 활동 계산', () => {
  it('연습이 있었던 날 중 가장 늦은 날을 찾고, 횟수가 0인 날은 센 것으로 보지 않는다', () => {
    expect(
      latestPracticeDate([
        { date: '2026-11-24', attempts: 2 },
        { date: '2026-11-26', attempts: 1 },
        { date: '2026-11-27', attempts: 0 },
      ]),
    ).toBe('2026-11-26')
    expect(latestPracticeDate([])).toBeNull()
  })

  it('이번 주에 연습했으면 이번 주 안의 마지막 날이 마지막 연습이다', () => {
    const week = usage({
      attempts: 3,
      daily: [{ date: '2026-11-25', attempts: 3 }],
      assignedOccurrences: 4,
      completedOccurrences: 1,
    })
    expect(summarizeActivity(week, null)).toEqual({
      weekAttempts: 3,
      assigned: 4,
      completed: 1,
      lastPractice: '2026-11-25',
    })
  })

  it('이번 주에 연습이 없으면 지난 주들의 마지막 날을 쓰고, 거기에도 없으면 null이다', () => {
    const earlier = usage({ daily: [{ date: '2026-11-10', attempts: 1 }] })
    expect(summarizeActivity(usage({}), earlier).lastPractice).toBe('2026-11-10')
    expect(summarizeActivity(usage({}), usage({})).lastPractice).toBeNull()
  })

  it('마지막 연습 뒤 쉰 날 수를 센다', () => {
    expect(restDays('2026-11-27', '2026-11-27')).toBe(0)
    expect(restDays('2026-11-24', '2026-11-27')).toBe(3)
    expect(restDays(null, '2026-11-27')).toBeNull()
  })

  it('3일 이상 쉬었거나 기록이 없으면 확인이 필요하다', () => {
    const base: LearnerActivity = { weekAttempts: 0, assigned: 0, completed: 0, lastPractice: null }
    expect(needsCheck({ ...base, lastPractice: '2026-11-26' }, '2026-11-27')).toBe(false)
    expect(needsCheck({ ...base, lastPractice: '2026-11-25' }, '2026-11-27')).toBe(false)
    expect(needsCheck({ ...base, lastPractice: '2026-11-24' }, '2026-11-27')).toBe(true)
    expect(needsCheck(base, '2026-11-27')).toBe(true)
  })
})
