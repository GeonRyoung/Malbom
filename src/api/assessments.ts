import { apiRequest } from './client.ts'
import { isTaskList, isTaskView } from './guards.ts'
import type { TaskList, TaskView } from './types.ts'

/**
 * 이용자에게 지정된 평가 목록(시작 평가 포함)을 조회합니다. 아이 기기 세션으로도 부를 수 있습니다.
 * status에는 서버가 쓰는 평가 상태 문자열을 넘겨 걸러 볼 수 있습니다.
 */
export function listLearnerAssessments(learnerId: string, signal?: AbortSignal): Promise<TaskList> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/assessments`, {
    signal,
    validate: isTaskList,
  })
}

/**
 * 시작 평가를 마칩니다. 평가 문항 8개를 모두 마친 연습 세션 번호 8개를 순서대로 보내야 하고(아니면 422),
 * 마치면 지정이 자동으로 해제됩니다. 이미 끝났거나 해제된 평가는 409입니다.
 */
export function completeAssessment(
  assessmentId: string,
  sessionIds: string[],
  signal?: AbortSignal,
): Promise<TaskView> {
  return apiRequest(`/assessments/${encodeURIComponent(assessmentId)}/complete`, {
    method: 'POST',
    body: { sessionIds },
    signal,
    validate: isTaskView,
  })
}

/**
 * 이용자에게 평가를 지정합니다(201). 시작 평가는 `initial`, 마침 평가는 `final`입니다.
 * 이용자가 평가를 마치면 지정은 자동으로 해제됩니다.
 */
export function assignAssessment(
  learnerId: string,
  kind: 'initial' | 'final',
  signal?: AbortSignal,
): Promise<TaskView> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/assessments`, {
    method: 'POST',
    body: { kind },
    signal,
    validate: isTaskView,
  })
}

/** 지정한 평가를 해제합니다(200). */
export function cancelAssessment(assessmentId: string, signal?: AbortSignal): Promise<TaskView> {
  return apiRequest(`/assessments/${encodeURIComponent(assessmentId)}/cancel`, {
    method: 'POST',
    signal,
    validate: isTaskView,
  })
}

/** 이용자에게 배정한 과제 목록(GET /learners/{id}/assignments). */
export function listLearnerAssignments(learnerId: string, signal?: AbortSignal): Promise<TaskList> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/assignments`, {
    signal,
    validate: isTaskList,
  })
}
