import { apiRequest, apiRequestVoid } from './client'
import { isPracticeAttempt } from './guards'
import { MODEL_VERSION, type PhoneObservation } from '../practice/phoneTypes'

interface Job {
  jobId: string
  status: string
  attemptId?: string | null
  assessment?: unknown
  reviewAudioAllowed?: boolean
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
  reviewPcm?: Blob,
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
      observations: observations.map(({ phoneId, startMs, endMs, confidence }) => ({
        phoneId,
        startMs,
        endMs,
        confidence,
      })),
    },
  })
  const jobId = job.jobId
  // An idempotent replay can already be complete. The detail response checks current consent.
  if (job.status === 'succeeded' && reviewPcm) {
    job = await apiRequest(path + '/' + encodeURIComponent(jobId), {
      signal, validate: (value): value is Job => isJob(value) && value.jobId === jobId,
    })
  }
  for (let poll = 0; poll < 120 && ['queued', 'processing'].includes(job.status); poll++) {
    await new Promise((resolve) => setTimeout(resolve, 750))
    signal.throwIfAborted()
    job = await apiRequest(path + '/' + encodeURIComponent(jobId), {
      signal, validate: (value): value is Job => isJob(value) && value.jobId === jobId,
    })
  }
  if (job.status === 'failed' || job.status === 'canceled') {
    throw new TerminalJobError('서버 분석이 끝나지 않았어요. 다시 녹음해 주세요.')
  }
  if (job.status !== 'succeeded' || !job.attemptId)
    throw new Error('아직 분석 중이에요. 결과를 다시 확인해 주세요.')
  onAnalysisComplete()
  const attempt = await apiRequest(session + '/attempts/' + encodeURIComponent(job.attemptId), {
    signal,
    validate: (value): value is import('./types').PracticeAttempt =>
      isPracticeAttempt(value) && value.id === job.attemptId,
  })
  let reviewAudioFailed = false
  if (job.reviewAudioAllowed === true && reviewPcm) {
    try {
      const bytes = new Uint8Array(await reviewPcm.arrayBuffer())
      const chunks: string[] = []
      for (let i = 0; i < bytes.length; i += 8192)
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
      await apiRequestVoid(session + '/attempts/' + encodeURIComponent(attempt.id) + '/review-audio', {
        method: 'PUT', signal, body: { pcmBase64: btoa(chunks.join('')) },
      })
    } catch {
      signal.throwIfAborted()
      reviewAudioFailed = true
    }
  }
  return { attempt, assessment: job.assessment, reviewAudioFailed }
}
export class TerminalJobError extends Error {}
