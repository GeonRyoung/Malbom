import { describe, expect, it } from 'vitest'
import {
  addDays,
  attemptsPerWeek,
  daysBetween,
  formatMonthDay,
  formatKoreanDate,
  formatMonthDayWeekdayTime,
  formatMonthDayWeekday,
  mondayOf,
  recentMondays,
  todayInSeoul,
  weekRange,
} from './week.ts'

describe('한 주(월~일) 계산', () => {
  it('날짜가 속한 주의 월요일을 구한다', () => {
    expect(mondayOf('2026-11-24')).toBe('2026-11-23') // 화요일
    expect(mondayOf('2026-11-23')).toBe('2026-11-23') // 월요일
    expect(mondayOf('2026-11-29')).toBe('2026-11-23') // 일요일은 그 주의 마지막 날
    expect(mondayOf('2026-11-30')).toBe('2026-11-30') // 다음 월요일은 새 주
  })

  it('월 경계와 연 경계를 넘어도 날짜를 맞게 더한다', () => {
    expect(addDays('2026-11-28', 3)).toBe('2026-12-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(mondayOf('2026-01-01')).toBe('2025-12-29')
  })

  it('두 날짜 사이의 날 수를 센다', () => {
    expect(daysBetween('2026-11-24', '2026-11-24')).toBe(0)
    expect(daysBetween('2026-11-28', '2026-12-01')).toBe(3)
    expect(daysBetween('2026-12-01', '2026-11-28')).toBe(-3)
  })

  it('월요일부터 일요일까지의 범위를 만든다', () => {
    expect(weekRange('2026-11-23')).toEqual({ from: '2026-11-23', to: '2026-11-29' })
  })

  it('월.일로 줄여 보여 준다', () => {
    expect(formatMonthDay('2026-11-04')).toBe('11.04')
  })

  it('오늘은 한국 날짜 기준이다(UTC로는 아직 전날인 새벽 한 시)', () => {
    expect(todayInSeoul(new Date('2026-11-23T16:00:00Z'))).toBe('2026-11-24')
  })

  it('가장 오래된 주부터 이번 주까지의 월요일을 만든다', () => {
    expect(recentMondays('2026-11-23', 3)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23'])
  })

  it('연습이 있었던 날만 담긴 일별 횟수를 주별로 합치고 범위 밖은 무시한다', () => {
    const mondays = ['2026-11-16', '2026-11-23']
    const daily = [
      { date: '2026-11-15', attempts: 9 }, // 범위 밖(이전 주 일요일)
      { date: '2026-11-16', attempts: 2 },
      { date: '2026-11-22', attempts: 3 }, // 일요일은 같은 주
      { date: '2026-11-24', attempts: 4 },
    ]
    expect(attemptsPerWeek(daily, mondays)).toEqual([5, 4])
    expect(attemptsPerWeek([], mondays)).toEqual([0, 0])
  })
})

describe('월.일 (요일) 표기', () => {
  it('요일을 한글로 붙인다', () => {
    expect(formatMonthDayWeekday('2026-11-15')).toBe('11.15 (일)')
    expect(formatMonthDayWeekday('2026-11-23')).toBe('11.23 (월)')
  })
})

describe('한글 날짜', () => {
  it('월·일과 요일을 한글로 쓴다', () => {
    expect(formatKoreanDate('2026-11-27')).toBe('11월 27일 (금)')
    expect(formatKoreanDate('2026-01-05')).toBe('1월 5일 (월)')
  })
})

describe('월.일·요일·시각', () => {
  it('한국 시간 기준으로 보여 준다', () => {
    // 11월 27일 05:02(UTC) = 14:02(한국)
    expect(formatMonthDayWeekdayTime('2026-11-27T05:02:00.000Z')).toBe('11.27 (금) 14:02')
    expect(formatMonthDayWeekdayTime('올바르지 않아요')).toBe('')
  })
})
