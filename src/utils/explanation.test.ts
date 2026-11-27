import { describe, expect, it } from 'vitest'
import type { Explanation, PhoneAssessment } from '../api/types.ts'
import {
  canRegenerate,
  channelSummary,
  combinedSummary,
  decisionLabel,
  feedbackText,
  sentencesUsing,
  verifyExplanation,
} from './explanation.ts'

function explanation(overrides: Partial<Explanation> = {}): Explanation {
  return {
    explanationId: 'e1',
    attemptId: 'a1',
    status: 'draft',
    revision: 1,
    generationCount: 0,
    reviewedAt: null,
    sentences: [
      {
        id: 's0',
        text: '목표 소리 ‘ㅜ’ 자리에 ‘ㅗ’ 소리가 인식됐어요.',
        practice: '입술을 모아 보세요.',
        evidenceIds: ['c1'],
        verification: 'grounded_comparison',
      },
      {
        id: 's2',
        text: '이 구간에서 ‘ㅁ’ 소리를 확인하기 어려웠어요.',
        practice: null,
        evidenceIds: ['c1', 'c2'],
        verification: 'grounded_comparison',
      },
    ],
    evidence: [
      { chunk_id: 'c1', review_status: 'approved' },
      { chunk_id: 'c2', review_status: 'draft' },
    ],
    fixedText: '입술 모양을 다시 연습해 보세요.',
    decision: 'close_to_target',
    omittedSentenceIds: [],
    ...overrides,
  }
}

const assessment: PhoneAssessment = {
  decision: 'close_to_target',
  summary: '',
  lipDecision: null,
  soundDecision: null,
  segments: [],
}

describe('AI 설명 검토 문구와 확인', () => {
  it('판정과 입술·소리 결과를 문구로 바꾼다', () => {
    expect(decisionLabel('close_to_target').label).toBe('목표에 가까워요')
    expect(decisionLabel('difficult_to_assess').tone).toBe('neutral')
    expect(decisionLabel('something_new').label).toBe('something_new')
    expect(
      channelSummary({
        decision: 'x',
        phones: [
          { targetPhoneId: 1, observedPhoneId: 1, decision: 'match' },
          { targetPhoneId: 2, observedPhoneId: 3, decision: 'substitution' },
          { targetPhoneId: 3, observedPhoneId: null, decision: 'difficult_to_assess' },
        ],
      }),
    ).toBe('판단한 소리 2개 중 1개가 맞았어요')
    expect(channelSummary(null)).toBe('이 신호는 받지 못했어요')
  })

  it('입술·소리를 함께 분석한 결과는 소리 구간 기준으로 줄인다', () => {
    const segments = [
      { targetPhoneId: 1, operation: 'match', confidence: 0.9 },
      { targetPhoneId: 2, operation: 'substitution', confidence: 0.9 },
      { targetPhoneId: 3, operation: 'match', confidence: 0.2 },
    ]

    // 신뢰도가 낮은 구간은 세지 않는다.
    expect(combinedSummary({ ...assessment, segments })).toBe('판단한 소리 2개 중 1개가 맞았어요')
    expect(combinedSummary({ ...assessment, segments: [] })).toBe('판단하기 어려웠어요')
    expect(combinedSummary({ ...assessment, decisionReason: 'input_quality', segments })).toBe(
      '판단하기 어려웠어요',
    )
    expect(combinedSummary(null)).toBe('판단하기 어려웠어요')
  })

  it('판정이 같고 문장마다 근거가 이어졌으면 통과로 본다', () => {
    const checks = verifyExplanation(explanation(), assessment)

    expect(checks[0]).toEqual({ tone: 'ok', text: '판정을 바꾸지 않았어요' })
    expect(checks[1]).toEqual({ tone: 'ok', text: '문장 2개 모두 근거가 이어졌어요' })
    // 근거 하나가 아직 초안이라 확정되지 않았다고 알린다.
    expect(checks.at(-1)).toEqual({
      tone: 'warn',
      text: '연결된 근거 1개의 검수 상태가 확정되지 않았어요',
    })
  })

  it('판정이 달라졌거나 근거가 없는 문장이 있으면 오류로 본다', () => {
    const changed = verifyExplanation(explanation({ decision: 'difficult_to_assess' }), assessment)
    expect(changed[0].tone).toBe('error')

    const broken = verifyExplanation(
      explanation({
        sentences: [{ id: 's0', text: 'a', practice: null, evidenceIds: [], verification: 'x' }],
        omittedSentenceIds: ['s1'],
      }),
      assessment,
    )
    expect(broken.map((check) => check.tone)).toContain('error')
    expect(broken.some((check) => check.text.includes('빠진 문장이 1개'))).toBe(true)
  })

  it('설명 없이 판정 문구만 보내는 상태를 알린다', () => {
    const checks = verifyExplanation(
      explanation({ status: 'fixed_fallback', sentences: [], evidence: [] }),
      assessment,
    )

    expect(checks.map((check) => check.text)).toContain('보호자에게 가는 내용은 판정 문구뿐이에요')
  })

  it('보호자에게 보내는 글을 만든다', () => {
    expect(feedbackText(explanation()).split('\n')).toEqual([
      '목표 소리 ‘ㅜ’ 자리에 ‘ㅗ’ 소리가 인식됐어요. 입술을 모아 보세요.',
      '이 구간에서 ‘ㅁ’ 소리를 확인하기 어려웠어요.',
    ])
    expect(feedbackText(explanation({ sentences: [] }))).toBe('입술 모양을 다시 연습해 보세요.')
  })

  it('근거를 쓴 문장의 번호를 찾고, 다시 만들 수 있는지 본다', () => {
    expect(sentencesUsing(explanation(), 'c1')).toEqual([1, 2])
    expect(sentencesUsing(explanation(), 'c2')).toEqual([2])
    expect(canRegenerate(explanation())).toBe(true)
    expect(canRegenerate(explanation({ generationCount: 2 }))).toBe(false)
    expect(canRegenerate(explanation({ status: 'approved' }))).toBe(false)
  })
})
