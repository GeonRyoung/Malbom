import { describe, expect, it } from 'vitest'
import type { PhoneAssessment } from '../api/types.ts'
import { assessmentOk, attemptSummary } from './parent.ts'

function assessment(overrides: Partial<PhoneAssessment> = {}): PhoneAssessment {
  return {
    decision: 'close_to_target',
    summary: '',
    lipDecision: null,
    soundDecision: null,
    segments: [
      { targetPhoneId: 1, operation: 'match', confidence: 0.9 },
      { targetPhoneId: 2, operation: 'match', confidence: 0.9 },
    ],
    ...overrides,
  }
}

describe('입술·소리를 함께 본 판정', () => {
  it('소리 구간이 모두 맞으면 맞고, 하나라도 다르면 아니다', () => {
    expect(assessmentOk(assessment())).toBe(true)
    expect(
      assessmentOk(
        assessment({
          segments: [
            { targetPhoneId: 1, operation: 'match', confidence: 0.9 },
            { targetPhoneId: 2, operation: 'deletion', confidence: 0.9 },
          ],
        }),
      ),
    ).toBe(false)
  })

  it('입술·소리를 따로 준 판단은 쓰지 않는다', () => {
    const channel = (decision: string) => ({
      decision,
      phones: [{ targetPhoneId: 1, observedPhoneId: 1, decision }],
    })

    expect(
      assessmentOk(
        assessment({
          lipDecision: channel('substitution'),
          soundDecision: channel('substitution'),
        }),
      ),
    ).toBe(true)
  })

  it('판단한 소리가 없거나 입력 품질 때문에 판단하지 못했으면 알 수 없다', () => {
    expect(assessmentOk(null)).toBeNull()
    expect(assessmentOk(assessment({ segments: [] }))).toBeNull()
    expect(assessmentOk(assessment({ decisionReason: 'input_quality' }))).toBeNull()
  })

  it('한 줄 요약은 점수 대신 안내를 말한다', () => {
    expect(attemptSummary(true)).toBe('모두 맞았어요')
    expect(attemptSummary(false)).toBe('맞은 부분과 연습할 부분을 안내했어요')
    expect(attemptSummary(null)).toBe('판단하기 어려웠어요')
  })
})
