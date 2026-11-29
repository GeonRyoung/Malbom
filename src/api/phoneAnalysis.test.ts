import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, mockApi } from '../test/api.ts'
import { ApiError } from './client.ts'
import { savePhoneAnalysis } from './phoneAnalysis.ts'

const SESSION = '/practice-sessions/session-1'

function attempt(id: string) {
  return {
    id,
    sessionId: 'session-1',
    ordinal: 1,
    practiceDurationMs: 1200,
    selfRating: null,
    analysisStatus: 'succeeded',
    analysisSummary: null,
    recordedAt: '2026-11-26T01:00:00.000Z',
  }
}

function save(qualityFlags?: Parameters<typeof savePhoneAnalysis>[6]) {
  return savePhoneAnalysis(
    'session-1',
    'key-1',
    1200,
    [],
    new AbortController().signal,
    () => {},
    qualityFlags,
  )
}

afterEach(() => {
  vi.useRealTimers()
})

describe('음소 분석 저장', () => {
  it('작업이 끝나면 그 작업의 시도를 가져와 돌려준다', async () => {
    mockApi({
      [`POST ${SESSION}/analysis-jobs`]: () =>
        json({ jobId: 'job-1', status: 'succeeded', attemptId: 'attempt-1', assessment: {} }),
      [`GET ${SESSION}/attempts/attempt-1`]: () => json(attempt('attempt-1')),
    })

    const result = await save()

    expect(result.attempt.id).toBe('attempt-1')
  })

  it('이 기기가 찾은 입력 품질 문제는 qualitySignals로 함께 보낸다', async () => {
    let body: Record<string, unknown> = {}
    mockApi({
      [`POST ${SESSION}/analysis-jobs`]: (call) => {
        body = call.body as Record<string, unknown>
        return json({ jobId: 'job-1', status: 'succeeded', attemptId: 'attempt-1', assessment: {} })
      },
      [`GET ${SESSION}/attempts/attempt-1`]: () => json(attempt('attempt-1')),
    })

    await save(['audio_clipped'])

    expect(body.qualitySignals).toEqual({
      captureVersion: 'local-quality-v1',
      flags: ['audio_clipped'],
    })
  })

  it('찾은 문제가 없으면 qualitySignals를 보내지 않는다', async () => {
    let body: Record<string, unknown> = {}
    mockApi({
      [`POST ${SESSION}/analysis-jobs`]: (call) => {
        body = call.body as Record<string, unknown>
        return json({ jobId: 'job-1', status: 'succeeded', attemptId: 'attempt-1', assessment: {} })
      },
      [`GET ${SESSION}/attempts/attempt-1`]: () => json(attempt('attempt-1')),
    })

    await save()

    expect(body).not.toHaveProperty('qualitySignals')
  })

  it('요청한 시도가 아닌 다른 시도가 오면 성공으로 보지 않는다', async () => {
    mockApi({
      [`POST ${SESSION}/analysis-jobs`]: () =>
        json({ jobId: 'job-1', status: 'succeeded', attemptId: 'attempt-1', assessment: {} }),
      [`GET ${SESSION}/attempts/attempt-1`]: () => json(attempt('attempt-other')),
    })

    await expect(save()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('확인할 때 다른 작업의 응답이 오면 성공으로 보지 않는다', async () => {
    vi.useFakeTimers()
    mockApi({
      [`POST ${SESSION}/analysis-jobs`]: () => json({ jobId: 'job-1', status: 'queued' }),
      [`GET ${SESSION}/analysis-jobs/job-1`]: () =>
        json({ jobId: 'job-other', status: 'succeeded', attemptId: 'attempt-1', assessment: {} }),
    })

    const result = save()
    const assertion = expect(result).rejects.toBeInstanceOf(ApiError)
    await vi.advanceTimersByTimeAsync(1000)

    await assertion
    await expect(result).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('작업이 처리되는 동안은 같은 작업을 다시 확인한 뒤 결과를 돌려준다', async () => {
    vi.useFakeTimers()
    let polls = 0
    mockApi({
      [`POST ${SESSION}/analysis-jobs`]: () => json({ jobId: 'job-1', status: 'queued' }),
      [`GET ${SESSION}/analysis-jobs/job-1`]: () => {
        polls += 1
        return json({
          jobId: 'job-1',
          status: polls < 2 ? 'processing' : 'succeeded',
          attemptId: polls < 2 ? null : 'attempt-1',
          assessment: {},
        })
      },
      [`GET ${SESSION}/attempts/attempt-1`]: () => json(attempt('attempt-1')),
    })

    const result = save()
    await vi.advanceTimersByTimeAsync(2000)

    expect((await result).attempt.id).toBe('attempt-1')
    expect(polls).toBe(2)
  })
})
