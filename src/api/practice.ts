import { apiRequest, apiRequestWithEtag } from './client.ts'
import { isAssignedMaterial, isPracticeAttempt, isPracticeSession, isRecord } from './guards.ts'
import type { PracticeAttempt, PracticeAttemptRequest, PracticeSession } from './types.ts'

/** 세션과 그 시점의 ETag. 완료·중단 요청의 If-Match에 이 값을 그대로 보냅니다. */
export interface SessionSnapshot {
  session: PracticeSession
  etag: string | null
}

export interface AssignedLesson {
  id: string
  instruction: string
  repetitionsPerDay: number
  materials: PracticeSession['content'][]
}

export async function getAssignedLessons(learnerId: string, signal?: AbortSignal) {
  const { assignments } = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/today`, {
    signal,
    validate: (v): v is { assignments: AssignedLesson[] } =>
      isRecord(v) &&
      Array.isArray(v.assignments) &&
      v.assignments.every(
        (task) =>
          isRecord(task) &&
          typeof task.id === 'string' &&
          typeof task.instruction === 'string' &&
          typeof task.repetitionsPerDay === 'number' &&
          Array.isArray(task.materials) &&
          task.materials.every(isAssignedMaterial),
      ),
  })
  return assignments
}

export function creditAssignment(assignmentId: string, sessionId: string) {
  return apiRequest(`/assignments/${encodeURIComponent(assignmentId)}/completions`, {
    method: 'POST',
    body: { sessionId, occurrenceId: sessionId },
    validate: (v): v is { completionId: string } =>
      isRecord(v) && typeof v.completionId === 'string',
  })
}

/**
 * 연습 세션을 만듭니다(201). 사용자당 진행 중인 세션은 하나라서, 이미 있으면 409(`ACTIVE_SESSION_EXISTS`),
 * 콘텐츠가 그사이 바뀌었으면 409(`CONTENT_REVISION_MISMATCH`), 약관 재동의가 필요하면 403(`POLICY_CONSENT_REQUIRED`)입니다.
 *
 * `Idempotency-Key`는 필수입니다. 같은 요청을 다시 보낼 때(예: 네트워크 오류 뒤 재시도) 같은 키를 쓰면
 * 세션이 둘 만들어지지 않고 같은 결과가 돌아옵니다. 그래서 키는 호출하는 쪽에서 정해 넘깁니다.
 */
export async function createPracticeSession(
  target:
    | { contentId: string; contentRevision: number; assignmentId?: string }
    | { catalogKey: string }
    | { customText: string },
  idempotencyKey: string,
): Promise<SessionSnapshot> {
  const { data, etag } = await apiRequestWithEtag('/practice-sessions', {
    method: 'POST',
    body: target,
    headers: { 'Idempotency-Key': idempotencyKey },
    validate: isPracticeSession,
  })
  return { session: data, etag }
}

/** 연습 세션 하나를 조회합니다. 응답의 ETag는 완료·중단 요청의 If-Match에 씁니다. 내 세션이 아니면 404입니다. */
export async function getPracticeSession(
  sessionId: string,
  signal?: AbortSignal,
): Promise<SessionSnapshot> {
  const { data, etag } = await apiRequestWithEtag(
    `/practice-sessions/${encodeURIComponent(sessionId)}`,
    { signal, validate: isPracticeSession },
  )
  return { session: data, etag }
}

/**
 * 진행 중인 연습을 중단합니다. `etag`는 방금 조회한 값이어야 하고(다르면 412 `REVISION_MISMATCH`),
 * 이미 끝난 세션이면 409(`SESSION_NOT_ACTIVE`)입니다. 중단된 세션의 기록은 분석·저장되지 않습니다.
 */
export async function abandonPracticeSession(
  sessionId: string,
  etag: string,
  idempotencyKey: string,
): Promise<PracticeSession> {
  const { data } = await apiRequestWithEtag(
    `/practice-sessions/${encodeURIComponent(sessionId)}/abandon`,
    {
      method: 'POST',
      headers: { 'If-Match': etag, 'Idempotency-Key': idempotencyKey },
      validate: isPracticeSession,
    },
  )
  return data
}

/**
 * 연습 시도 한 번을 저장합니다(201). 세션이 진행 중이 아니면 409(`SESSION_NOT_ACTIVE`),
 * 세션당 100번을 넘으면 409(`ATTEMPT_LIMIT_REACHED`)입니다.
 *
 * `Idempotency-Key`는 필수이고 호출하는 쪽이 정합니다. 같은 시도를 다시 보낼 때(예: 네트워크 오류 뒤 재시도)
 * 같은 키를 써야 시도가 두 번 저장되지 않습니다.
 */
export function createPracticeAttempt(
  sessionId: string,
  body: PracticeAttemptRequest,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<PracticeAttempt> {
  return apiRequest(`/practice-sessions/${encodeURIComponent(sessionId)}/attempts`, {
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': idempotencyKey },
    signal,
    validate: isPracticeAttempt,
  })
}

/**
 * 연습을 마칩니다(완료). 저장된 시도가 하나도 없으면 409(`NO_ATTEMPTS`), 이미 끝난 세션이면 409(`SESSION_NOT_ACTIVE`)입니다.
 * 사용자당 진행 중인 세션은 하나라서, 다른 단어를 연습하려면 먼저 마쳐야 합니다.
 * `etag`는 방금 조회한 값이어야 합니다(다르면 412 `REVISION_MISMATCH`).
 */
export async function completePracticeSession(
  sessionId: string,
  etag: string,
  idempotencyKey: string,
): Promise<PracticeSession> {
  const { data } = await apiRequestWithEtag(
    `/practice-sessions/${encodeURIComponent(sessionId)}/complete`,
    {
      method: 'POST',
      headers: { 'If-Match': etag, 'Idempotency-Key': idempotencyKey },
      validate: isPracticeSession,
    },
  )
  return data
}
