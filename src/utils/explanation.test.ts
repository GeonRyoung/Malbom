import { describe, expect, it } from 'vitest'
import type { Explanation, PhoneAssessment } from '../api/types.ts'
import {
  canRegenerate,
  channelSummary,
  combinedSummary,
  decisionLabel,
  feedbackText,
  quoteLabel,
  sentenceParts,
  sentencesUsing,
  sourceUrl,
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
        omittedSentenceIds: ['s1', 's2'],
      }),
      {
        ...assessment,
        segments: [
          { segmentId: 's1', operation: 'deletion' },
          { segmentId: 's2', operation: 'match' },
        ],
      },
    )
    expect(broken.map((check) => check.tone)).toContain('error')
    expect(broken.some((check) => check.text.includes('보류한 음소 구간이 1개'))).toBe(true)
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

  describe('근거 원문 인용', () => {
    const quote = '표준 발음법 제18항: 받침 ‘ㄱ’은 ‘ㅁ’ 앞에서 [ㅇ]으로 발음한다.'
    const evidence = [
      {
        chunk_id: 'c1',
        text: quote,
        url: 'https://example.org/spr/18',
        display_policy: 'paraphrase_only',
        review_status: 'draft',
      },
    ]
    const lead = '목표 소리 ‘ㅇ’ 자리에 ‘ㄱ’ 소리가 인식됐어요.'
    const sentence = (overrides = {}) => ({
      id: 's0',
      text: `${lead} ${quote}`,
      practice: null,
      evidenceIds: ['c1'],
      verification: 'grounded_comparison',
      ...overrides,
    })

    it('문장 뒤에 이어 붙은 근거 원문을 찾아 비교 문장과 나눈다', () => {
      const parts = sentenceParts(sentence(), evidence)

      expect(parts.lead).toBe(lead)
      expect(parts.quotes.map((item) => item.text)).toEqual([quote])
      expect(parts.unquoted).toEqual([])
    })

    it('서버가 따로 준 인용은 그대로 쓰고, 근거 원문과 다르면 알린다', () => {
      const same = sentenceParts(
        sentence({ text: lead, quotes: [{ evidenceId: 'c1', text: quote }] }),
        evidence,
      )
      expect(same.lead).toBe(lead)
      expect(same.mismatched).toEqual([])

      const changed = sentenceParts(
        sentence({ text: lead, quotes: [{ evidenceId: 'c1', text: `${quote} 아마도` }] }),
        evidence,
      )
      expect(changed.mismatched).toHaveLength(1)
    })

    it('원문이 있는데 문장에 인용되지 않은 근거를 알린다', () => {
      const parts = sentenceParts(sentence({ text: lead }), evidence)

      expect(parts.quotes).toEqual([])
      expect(parts.unquoted.map((item) => item.chunk_id)).toEqual(['c1'])
    })

    it('인용이 원문과 같으면 통과, 다르거나 규칙 비교가 아닌 방식이면 오류로 본다', () => {
      const ok = verifyExplanation(
        explanation({ sentences: [sentence()], evidence, generator: 'comparison' }),
        assessment,
      )
      expect(ok.map((check) => check.text)).toContain(
        '근거 원문을 그대로 인용한 글 1개가 원문과 같아요',
      )
      expect(ok.some((check) => check.tone === 'error')).toBe(false)

      const changed = verifyExplanation(
        explanation({
          sentences: [sentence({ text: lead, quotes: [{ evidenceId: 'c1', text: '바뀐 글' }] })],
          evidence,
        }),
        assessment,
      )
      expect(changed.map((check) => check.text)).toContain(
        '근거 원문과 다르게 인용한 글이 1개 있어요',
      )

      const model = verifyExplanation(
        explanation({ sentences: [sentence()], evidence, generator: 'local_model' }),
        assessment,
      )
      expect(model).toContainEqual({
        tone: 'error',
        text: '규칙 비교가 아닌 방식으로 만든 설명이에요',
      })
    })

    it('보호자에게 보내는 글에는 따로 받은 인용도 빠지지 않고 들어간다', () => {
      const text = feedbackText(
        explanation({
          sentences: [
            sentence({
              text: lead,
              practice: '입술을 모아 보세요.',
              quotes: [{ evidenceId: 'c1', text: quote }],
            }),
          ],
          evidence,
        }),
      )

      expect(text).toBe(`${lead} ${quote} 입술을 모아 보세요.`)
      // 이미 문장 안에 있는 인용은 두 번 붙이지 않는다.
      expect(
        feedbackText(
          explanation({
            sentences: [sentence({ quotes: [{ evidenceId: 'c1', text: quote }] })],
            evidence,
          }),
        ),
      ).toBe(`${lead} ${quote}`)
    })

    it('원문 링크는 https만 열고, 인용에 붙일 이름을 검수 상태에 맞춰 정한다', () => {
      expect(sourceUrl({ chunk_id: 'a', url: 'https://example.org' })).toBe('https://example.org')
      expect(sourceUrl({ chunk_id: 'a', url: 'javascript:alert(1)' })).toBeNull()
      expect(sourceUrl({ chunk_id: 'a' })).toBeNull()
      expect(quoteLabel({ chunk_id: 'a', display_policy: 'verbatim' })).toBe('원문 그대로')
      expect(
        quoteLabel({ chunk_id: 'a', display_policy: 'paraphrase_only', review_status: 'draft' }),
      ).toBe('팀 작성 설명 · 전문가 검수 전')
      expect(
        quoteLabel({ chunk_id: 'a', display_policy: 'paraphrase_only', review_status: 'approved' }),
      ).toBe('팀 작성 설명')
    })
  })

  it('근거를 쓴 문장의 번호를 찾고, 다시 만들 수 있는지 본다', () => {
    expect(sentencesUsing(explanation(), 'c1')).toEqual([1, 2])
    expect(sentencesUsing(explanation(), 'c2')).toEqual([2])
    expect(canRegenerate(explanation())).toBe(true)
    expect(canRegenerate(explanation({ generationCount: 2 }))).toBe(false)
    expect(canRegenerate(explanation({ status: 'approved' }))).toBe(false)
  })
})
