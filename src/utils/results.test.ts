import { describe, expect, it } from 'vitest'
import type { ResultDetail } from '../api/types.ts'
import { formatRate, groupByWord, rate, statusOf } from './results.ts'

function result(
  word: string,
  recordedAt: string,
  options: {
    lip?: string[]
    sound?: string[]
    segments?: Array<[string, number]>
    reason?: string
  } = {},
): ResultDetail {
  const phones = (decisions: string[] = []) => ({
    decision: 'x',
    phones: decisions.map((decision, index) => ({
      targetPhoneId: index + 1,
      observedPhoneId: null,
      decision,
    })),
  })
  return {
    attemptId: `${word}-${recordedAt}`,
    sessionId: 's',
    word,
    recordedAt,
    status: 'completed',
    assessment: {
      decision: 'x',
      summary: '',
      decisionReason: options.reason,
      lipDecision: phones(options.lip),
      soundDecision: phones(options.sound),
      segments: (options.segments ?? []).map(([operation, confidence], index) => ({
        targetPhoneId: index + 1,
        operation,
        confidence,
      })),
    },
  }
}

describe('단어별 결과', () => {
  it('판단하기 어려운 소리는 빼고 입술·소리 맞은 비율을 센다', () => {
    const [word] = groupByWord([
      result('국물', '2026-11-24T01:00:00Z', {
        lip: ['match', 'substitution', 'difficult_to_assess'],
        sound: ['match', 'match'],
        segments: [
          ['match', 0.9],
          ['substitution', 0.9],
        ],
      }),
    ])

    expect(rate(word.lip)).toBe(0.5)
    expect(rate(word.sound)).toBe(1)
    expect(rate(word.both)).toBe(0.5)
  })

  it('같은 단어의 여러 번 연습을 합치고, 가장 최근에 연습한 단어를 앞에 둔다', () => {
    const words = groupByWord([
      result('국물', '2026-11-20T01:00:00Z', { segments: [['match', 1]] }),
      result('앞', '2026-11-25T01:00:00Z', { segments: [['substitution', 1]] }),
      result('국물', '2026-11-22T01:00:00Z', { segments: [['substitution', 1]] }),
    ])

    expect(words.map((word) => word.word)).toEqual(['앞', '국물'])
    expect(words[1].attempts).toBe(2)
    expect(rate(words[1].both)).toBe(0.5)
    expect(words[1].recordedAt).toBe('2026-11-22T01:00:00Z')
  })

  it('신뢰도가 낮은 구간과 입력 품질 때문에 판단하지 못한 결과는 모두 맞은 비율에서 뺀다', () => {
    const [word] = groupByWord([
      result('밥', '2026-11-24T01:00:00Z', { segments: [['match', 0.2]] }),
      result('밥', '2026-11-24T02:00:00Z', { segments: [['match', 1]], reason: 'input_quality' }),
    ])

    expect(rate(word.both)).toBeNull()
    expect(statusOf(word)).toBe('unclear')
  })

  it('모두 맞은 비율로 상태를 정한다', () => {
    const [close] = groupByWord([
      result('가', '2026-11-24T01:00:00Z', {
        segments: [
          ['match', 1],
          ['match', 1],
          ['substitution', 1],
          ['match', 1],
        ],
      }),
    ])
    const [practice] = groupByWord([
      result('나', '2026-11-24T01:00:00Z', {
        segments: [
          ['match', 1],
          ['substitution', 1],
        ],
      }),
    ])

    expect(statusOf(close)).toBe('close')
    expect(statusOf(practice)).toBe('practice')
  })

  it('비율을 퍼센트로 보여 주고 값이 없으면 줄표로 보여 준다', () => {
    expect(formatRate(0.583)).toBe('58%')
    expect(formatRate(1)).toBe('100%')
    expect(formatRate(null)).toBe('—')
  })
})
