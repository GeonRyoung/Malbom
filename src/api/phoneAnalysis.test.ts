import { expect, it } from 'vitest'
import { mockApi } from '../test/api'
import { savePhoneAnalysis } from './phoneAnalysis'

it.each([true, false])(
  'uploads audio only when the current job permits review (%s)',
  async (allowed) => {
    const session = '/practice-sessions/session'
    const path = session + '/analysis-jobs'
    const result = session + '/attempts/attempt'
    const job = { jobId: 'job', status: 'succeeded', attemptId: 'attempt' }
    const api = mockApi({
      ['POST ' + path]: job,
      ['GET ' + path + '/job']: { ...job, reviewAudioAllowed: allowed },
      ['GET ' + result]: {
        id: 'attempt',
        sessionId: 'session',
        ordinal: 1,
        practiceDurationMs: 1000,
        selfRating: null,
        analysisStatus: 'succeeded',
        analysisSummary: null,
        recordedAt: '2026-11-25T00:00:00Z',
      },
      ['PUT ' + result + '/review-audio']: new Response(null, { status: 204 }),
    })
    const pcm = { arrayBuffer: async () => new Uint8Array([1, 0, 255, 255]).buffer } as Blob
    const saved = await savePhoneAnalysis(
      'session',
      'key',
      1000,
      [],
      new AbortController().signal,
      () => {},
      pcm,
    )
    expect(saved.reviewAudioFailed).toBe(false)
    expect(api.requests('PUT', result + '/review-audio').map((call) => call.body)).toEqual(
      allowed ? [{ pcmBase64: 'AQD//w==' }] : [],
    )
  },
)
