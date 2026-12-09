import type { DailyAttempts } from '../api/types.ts'
import { formatClock, toSeoulDate } from './date.ts'

/**
 * 기관 대시보드·통계의 한 주 계산. 서버가 한국 날짜(Asia/Seoul)로 월요일~일요일을 한 주로 세므로 같은 기준을 씁니다.
 * 날짜는 모두 YYYY-MM-DD 문자열이고, 시간대 때문에 하루가 밀리지 않도록 UTC 날짜로만 계산합니다.
 */

const DAY_MS = 24 * 60 * 60 * 1000

function toTime(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

function fromTime(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}

/** 오늘(Asia/Seoul)의 날짜 */
export function todayInSeoul(now: Date = new Date()): string {
  return toSeoulDate(now)
}

export function addDays(date: string, days: number): string {
  return fromTime(toTime(date) + days * DAY_MS)
}

/** `from`에서 `to`까지 며칠인지(같은 날이면 0, `to`가 더 앞이면 음수) */
export function daysBetween(from: string, to: string): number {
  return Math.round((toTime(to) - toTime(from)) / DAY_MS)
}

/** 그 날짜가 속한 주의 월요일 */
export function mondayOf(date: string): string {
  const weekday = new Date(toTime(date)).getUTCDay() // 0 일요일 ~ 6 토요일
  return addDays(date, -((weekday + 6) % 7))
}

/** 월요일부터 일요일까지 */
export function weekRange(monday: string): { from: string; to: string } {
  return { from: monday, to: addDays(monday, 6) }
}

/** 11.24처럼 월.일로 줄여 보여 줍니다. */
export function formatMonthDay(date: string): string {
  return `${date.slice(5, 7)}.${date.slice(8, 10)}`
}

/** 가장 오래된 주부터 current(이번 주 월요일)까지 count개 주의 월요일 */
export function recentMondays(current: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(current, (index - (count - 1)) * 7))
}

/** 연습이 있었던 날만 담긴 일별 횟수를 주(월요일 기준)별 합계로 바꿉니다. 범위 밖 날짜는 무시합니다. */
export function attemptsPerWeek(daily: DailyAttempts[], mondays: string[]): number[] {
  const totals = new Map(mondays.map((monday) => [monday, 0]))
  for (const { date, attempts } of daily) {
    const monday = mondayOf(date)
    const total = totals.get(monday)
    if (total !== undefined) totals.set(monday, total + attempts)
  }
  return mondays.map((monday) => totals.get(monday) ?? 0)
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

/** 11.15 (토)처럼 월.일과 요일을 함께 보여 줍니다. */
export function formatMonthDayWeekday(date: string): string {
  return `${formatMonthDay(date)} (${WEEKDAYS[new Date(toTime(date)).getUTCDay()]})`
}

/** 11월 27일 (목)처럼 한글로 월·일과 요일을 보여 줍니다. */
export function formatKoreanDate(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 (${WEEKDAYS[new Date(toTime(date)).getUTCDay()]})`
}

/** 11.27 (목) 14:02처럼 월.일·요일·시각을 함께 보여 줍니다(Asia/Seoul). 올바르지 않은 값이면 빈 문자열입니다. */
export function formatMonthDayWeekdayTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${formatMonthDayWeekday(toSeoulDate(date))} ${formatClock(iso)}`
}
