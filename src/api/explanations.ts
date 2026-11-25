import { apiRequest } from './client.ts'
import { isExplanation } from './guards.ts'
import type { Explanation } from './types.ts'

/**
 * 연습 결과의 AI 설명 초안을 만듭니다(202). 근거에 이어진 문장만 들어가고, 이어진 근거가 없으면 설명 없이 판정 문구만 담긴
 * 상태(fixed_fallback)로 만들어집니다. `assessmentRevision`은 결과 상세의 assessment.contentRevision이고, 다르면 409입니다.
 * `idempotencyKey`(UUID v4)로 같은 요청을 다시 보내면 새로 만들지 않고 같은 설명을 돌려줍니다(24시간).
 */
export function createExplanation(
  learnerId: string,
  attemptId: string,
  assessmentRevision: number,
  idempotencyKey: string,
): Promise<Explanation> {
  return apiRequest(
    `/learners/${encodeURIComponent(learnerId)}/results/${encodeURIComponent(attemptId)}/explanations`,
    {
      method: 'POST',
      body: { assessmentRevision, locale: 'ko' },
      headers: { 'Idempotency-Key': idempotencyKey },
      validate: isExplanation,
    },
  )
}

/** 설명 한 건(검토 상태 포함) */
export function getExplanation(explanationId: string, signal?: AbortSignal): Promise<Explanation> {
  return apiRequest(`/explanations/${encodeURIComponent(explanationId)}`, {
    signal,
    validate: isExplanation,
  })
}

/**
 * 고른 문장을 다시 만듭니다(202). 초안(draft)이나 돌려보낸(returned) 설명만, 최대 2번까지 다시 만들 수 있습니다(아니면 409).
 * 다시 만들면 그 문장의 표현만 바뀌고 판정은 바뀌지 않습니다. `revision`은 설명의 현재 revision입니다.
 */
export function regenerateExplanation(
  explanationId: string,
  revision: number,
  failedSentenceIds: string[],
): Promise<Explanation> {
  return apiRequest(`/explanations/${encodeURIComponent(explanationId)}/regenerate`, {
    method: 'POST',
    body: { revision, failedSentenceIds },
    validate: isExplanation,
  })
}

/**
 * 설명을 검토합니다. 승인(approve)하려면 모든 문장의 id를 sentenceIds에 담아야 합니다(아니면 409 REVIEW_INCOMPLETE).
 * 돌려보내기(return)를 두 번 만든 설명에 하면 설명 없이 판정 문구만 보내는 상태(fixed_fallback)가 됩니다.
 */
export function reviewExplanation(
  explanationId: string,
  review: {
    decision: 'approve' | 'return'
    revision: number
    sentenceIds: string[]
    note?: string
  },
): Promise<Explanation> {
  return apiRequest(`/explanations/${encodeURIComponent(explanationId)}/review`, {
    method: 'POST',
    body: review,
    validate: isExplanation,
  })
}
