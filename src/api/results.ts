import { apiRequest } from './client.ts'
import { isFeedback, isFeedbackList, isResultDetail, isResultList } from './guards.ts'
import type { Feedback, ResultDetail, ResultEntry } from './types.ts'

/** 이용자의 연습 결과 목록(기록 시각 순서는 서버가 정하지 않으므로 화면에서 정렬합니다). */
export async function listLearnerResults(
  learnerId: string,
  signal?: AbortSignal,
): Promise<ResultEntry[]> {
  const { items } = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/results`, {
    signal,
    validate: isResultList,
  })
  return items
}

/** 연습 한 건의 상세: 입술·소리 판단과 소리별 결과를 담은 assessment가 들어 있습니다. */
export function getLearnerResult(
  learnerId: string,
  attemptId: string,
  signal?: AbortSignal,
): Promise<ResultDetail> {
  return apiRequest(
    `/learners/${encodeURIComponent(learnerId)}/results/${encodeURIComponent(attemptId)}`,
    { signal, validate: isResultDetail },
  )
}

/** 이용자의 보호자 피드백 목록(초안과 보낸 것 모두) */
export async function listLearnerFeedback(
  learnerId: string,
  signal?: AbortSignal,
): Promise<Feedback[]> {
  const { items } = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/feedback`, {
    signal,
    validate: isFeedbackList,
  })
  return items
}

/**
 * 보호자 피드백 초안을 만듭니다(201). 1~2000자이고, 보호자에게는 아직 보이지 않습니다. 보내려면 publishFeedback을 부릅니다.
 * `idempotencyKey`(UUID v4)로 같은 요청을 다시 보내도 새로 만들지 않습니다(24시간).
 * `link`로 연습 한 건(attemptId)과 그 AI 설명(explanationId)에 묶을 수 있고, 묶은 설명은 승인되거나 설명 없이 판정 문구만 보내는
 * 상태여야 공개할 수 있습니다(아니면 409 REVIEW_REQUIRED).
 */
export function createFeedback(
  learnerId: string,
  body: string,
  idempotencyKey: string,
  link: { attemptId: string; explanationId: string } | null = null,
): Promise<Feedback> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/feedback`, {
    method: 'POST',
    body: link ? { body, ...link } : { body },
    headers: { 'Idempotency-Key': idempotencyKey },
    validate: isFeedback,
  })
}

/** 초안을 보호자에게 보냅니다(공개). \`revision\`은 초안의 현재 revision입니다. */
export function publishFeedback(feedbackId: string, revision: number): Promise<Feedback> {
  return apiRequest(`/feedback/${encodeURIComponent(feedbackId)}/publish`, {
    method: 'POST',
    body: { revision },
    validate: isFeedback,
  })
}
