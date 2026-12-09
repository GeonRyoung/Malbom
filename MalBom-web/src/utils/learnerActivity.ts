import type { DailyAttempts, UsageView } from '../api/types.ts'
import { daysBetween } from './week.ts'

/**
 * 기관 대시보드 이용자 표의 "이번 주 연습·과제 수행·마지막 연습"(Figma 02).
 * 목록 API에는 없어서, 이용자 한 명의 통계(GET /learners/{id}/statistics)를 이용자마다 한 번씩 읽어 만듭니다.
 */

/** 이 날 수 이상 연습하지 않으면 "확인이 필요해요"로 표시합니다(시안 02 기준). */
export const REST_ALERT_DAYS = 3

/** 이번 주에 연습이 없을 때 마지막 연습을 찾아보는 지난 주 수 */
export const LOOKBACK_WEEKS = 8

export interface LearnerActivity {
  /** 이번 주(월~일) 연습 횟수 */
  weekAttempts: number
  /** 이번 주 배정된 과제 수와 끝낸 수 */
  assigned: number
  completed: number
  /** 마지막으로 연습한 날(YYYY-MM-DD). 이번 주와 지난 주 수 안에 없으면 null */
  lastPractice: string | null
}

/** 연습이 있었던 날 중 가장 늦은 날짜. 없으면 null */
export function latestPracticeDate(daily: DailyAttempts[]): string | null {
  let latest: string | null = null
  for (const { date, attempts } of daily) {
    if (attempts > 0 && (latest === null || date > latest)) latest = date
  }
  return latest
}

/**
 * 이번 주 통계(와 이번 주에 연습이 없을 때만 지난 주들의 통계)에서 이용자의 활동을 만듭니다.
 * `earlier`는 이번 주 연습이 없을 때만 필요합니다.
 */
export function summarizeActivity(week: UsageView, earlier: UsageView | null): LearnerActivity {
  const inWeek = latestPracticeDate(week.daily)
  return {
    weekAttempts: week.attempts,
    assigned: week.assignedOccurrences,
    completed: week.completedOccurrences,
    lastPractice: inWeek ?? (earlier ? latestPracticeDate(earlier.daily) : null),
  }
}

/** 마지막 연습 이후 쉰 날 수(오늘 연습했으면 0). 마지막 연습이 없으면 null */
export function restDays(lastPractice: string | null, today: string): number | null {
  return lastPractice === null ? null : Math.max(0, daysBetween(lastPractice, today))
}

/** 연습을 3일 이상 쉬었거나 지난 주 수 안에 한 번도 하지 않았으면 확인이 필요합니다. */
export function needsCheck(activity: LearnerActivity, today: string): boolean {
  const rest = restDays(activity.lastPractice, today)
  return rest === null || rest >= REST_ALERT_DAYS
}
