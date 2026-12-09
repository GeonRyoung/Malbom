import { useEffect, useState } from 'react'
import { getLearnerStatistics } from '../../api/institution.ts'
import type { OrgLearner } from '../../api/types.ts'
import {
  LOOKBACK_WEEKS,
  latestPracticeDate,
  summarizeActivity,
  type LearnerActivity,
} from '../../utils/learnerActivity.ts'
import { addDays, weekRange } from '../../utils/week.ts'

/** 이용자 한 명의 활동 상태: 불러오는 중, 못 불러옴, 또는 값 */
export type ActivityState = 'loading' | 'error' | LearnerActivity

async function loadActivity(
  learnerId: string,
  monday: string,
  signal: AbortSignal,
): Promise<LearnerActivity> {
  const week = await getLearnerStatistics(learnerId, weekRange(monday), signal)
  // 이번 주에 연습했으면 마지막 연습이 이번 주 안에 있으니 더 읽지 않습니다.
  if (latestPracticeDate(week.daily) !== null) return summarizeActivity(week, null)
  const earlier = await getLearnerStatistics(
    learnerId,
    { from: addDays(monday, -LOOKBACK_WEEKS * 7), to: addDays(monday, -1) },
    signal,
  )
  return summarizeActivity(week, earlier)
}

/**
 * 이용자 표에 보여 줄 이번 주 활동. 이용 중인 이용자만 읽고(초대 중인 이용자는 연습이 없습니다),
 * 한 명이 실패해도 다른 행은 그대로 보여 주도록 이용자마다 따로 기록합니다.
 */
export function useLearnerActivity(
  learners: OrgLearner[] | undefined,
  monday: string,
): (learnerId: string) => ActivityState | undefined {
  const activeIds = (learners ?? [])
    .filter((learner) => learner.status === 'active')
    .map((learner) => learner.learnerId)
  const key = `${monday}:${activeIds.join(',')}`
  const [result, setResult] = useState<{ key: string; byId: Record<string, ActivityState> }>({
    key: '',
    byId: {},
  })

  useEffect(() => {
    const controller = new AbortController()
    const record = (id: string, state: ActivityState) =>
      setResult((previous) => ({
        key,
        byId: { ...(previous.key === key ? previous.byId : {}), [id]: state },
      }))
    for (const id of activeIds) {
      loadActivity(id, monday, controller.signal).then(
        (activity) => record(id, activity),
        (error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return
          record(id, 'error')
        },
      )
    }
    return () => controller.abort()
    // activeIds는 key로 관리합니다.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key])

  return (learnerId) => {
    if (!activeIds.includes(learnerId)) return undefined
    return (result.key === key ? result.byId[learnerId] : undefined) ?? 'loading'
  }
}
