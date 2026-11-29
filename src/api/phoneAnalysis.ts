import { apiRequest } from './client'
import { isPracticeAttempt } from './guards'
import type { PracticeAttempt } from './types'
import { MODEL_VERSION, type PhoneObservation, type QualityFlag } from '../practice/phoneTypes'

interface Job {
  jobId: string
  status: string
  attemptId?: string | null
  assessment?: unknown
}
function isJob(data: unknown): data is Job {
  return (
    typeof data === 'object' &&
    data !== null &&
    'jobId' in data &&
    typeof data.jobId === 'string' &&
    'status' in data &&
    ['queued', 'processing', 'failed', 'canceled', 'succeeded'].includes(String(data.status)) &&
    (!('attemptId' in data) || data.attemptId === null || typeof data.attemptId === 'string')
  )
}

export async function savePhoneAnalysis(
  sessionId: string,
  key: string,
  durationMs: number,
  observations: PhoneObservation[],
  signal: AbortSignal,
  onAnalysisComplete: () => void,
  /** 이 기기가 녹음에서 찾은 입력 품질 문제. 없으면 `qualitySignals`를 보내지 않습니다. */
  qualityFlags: readonly QualityFlag[] = [],
) {
  const session = '/practice-sessions/' + encodeURIComponent(sessionId)
  const path = session + '/analysis-jobs'
  // Construct the wire format explicitly. Local capture objects never reach the HTTP client.
  let job = await apiRequest(path, {
    method: 'POST',
    signal,
    validate: isJob,
    headers: { 'Idempotency-Key': key },
    body: {
      modelVersion: MODEL_VERSION,
      practiceDurationMs: durationMs,
      utteranceDurationMs: durationMs,
      ...(qualityFlags.length > 0 && {
        qualitySignals: { captureVersion: 'local-quality-v1', flags: [...qualityFlags] },
      }),
      observations: observations.map(({ phoneId, startMs, endMs, confidence }) => ({
        phoneId,
        startMs,
        endMs,
        confidence,
      })),
    },
  })
  // 다른 작업·시도의 응답이 섞여 들어오면 성공으로 보지 않도록, 요청한 것과 같은 id인지 확인합니다.
  const jobId = job.jobId
  for (let poll = 0; poll < 120 && ['queued', 'processing'].includes(job.status); poll++) {
    await new Promise((resolve) => setTimeout(resolve, 750))
    signal.throwIfAborted()
    job = await apiRequest(path + '/' + encodeURIComponent(jobId), {
      signal,
      validate: (value): value is Job => isJob(value) && value.jobId === jobId,
    })
  }
  if (job.status === 'failed' || job.status === 'canceled') {
    throw new TerminalJobError('서버 분석이 끝나지 않았어요. 다시 녹음해 주세요.')
  }
  if (job.status !== 'succeeded' || !job.attemptId)
    throw new Error('아직 분석 중이에요. 결과를 다시 확인해 주세요.')
  onAnalysisComplete()
  const attemptId = job.attemptId
  const attempt = await apiRequest(session + '/attempts/' + encodeURIComponent(attemptId), {
    signal,
    validate: (value): value is PracticeAttempt =>
      isPracticeAttempt(value) && value.id === attemptId,
  })
  return { attempt, assessment: job.assessment }
}
export class TerminalJobError extends Error {}
