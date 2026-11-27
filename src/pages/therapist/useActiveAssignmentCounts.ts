import { useEffect, useState } from 'react'
import { listLearnerAssignments } from '../../api/assessments.ts'
import type { OrgLearner } from '../../api/types.ts'
import { activeAssignments } from '../../utils/assignments.ts'
import { todayInSeoul } from '../../utils/week.ts'

/** 이용자 한 명의 진행 중인 과제 수: 불러오는 중이면 undefined, 못 불러왔으면 null */
export type AssignmentCount = number | null | undefined

/**
 * 이용 중인 이용자마다 진행 중인 과제(마감 전, 해제하지 않은 것) 수를 읽습니다.
 * 한 명이 실패해도 다른 행은 그대로 보여 주도록 이용자마다 따로 기록합니다.
 */
export function useActiveAssignmentCounts(
  learners: OrgLearner[] | undefined,
  enabled: boolean,
): (learnerId: string) => AssignmentCount {
  const key = enabled
    ? (learners ?? [])
        .filter((learner) => learner.status === 'active')
        .map((learner) => learner.learnerId)
        .join(',')
    : ''
  const [result, setResult] = useState<{ key: string; byId: Record<string, number | null> }>({
    key: '',
    byId: {},
  })

  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const today = todayInSeoul()
    const record = (id: string, count: number | null) =>
      setResult((previous) => ({
        key,
        byId: { ...(previous.key === key ? previous.byId : {}), [id]: count },
      }))
    for (const id of key.split(',')) {
      listLearnerAssignments(id, controller.signal).then(
        (list) => record(id, activeAssignments(list.items, today).length),
        () => {
          if (!controller.signal.aborted) record(id, null)
        },
      )
    }
    return () => controller.abort()
  }, [key])

  return (learnerId) => (result.key === key ? result.byId[learnerId] : undefined)
}
