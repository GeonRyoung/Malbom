import { describe, expect, it } from 'vitest'
import { kidResultView, qualityChecks } from './kidResult.ts'

/** 목표 "궁물"(ㄱㅜㅇ ㅁㅜㄹ)에서 받침 ㅇ이 안 들린 분석 결과 */
function assessment(overrides: Record<string, unknown> = {}) {
  const match = (id: number, index: number) => ({
    segmentId: `s${index}`,
    operation: 'match',
    targetPhoneId: id,
    observedPhoneId: id,
    confidence: 0.9,
  })
  return {
    vocabularyVersion: 'olkavs-46-v1',
    targetPhoneIds: [1, 32, 46, 7, 32, 43],
    observedPhoneIds: [1, 32, 7, 32, 43],
    segments: [
      match(1, 0),
      match(32, 1),
      {
        segmentId: 's2',
        operation: 'deletion',
        targetPhoneId: 46,
        observedPhoneId: null,
        confidence: null,
      },
      match(7, 3),
      match(32, 4),
      match(43, 5),
    ],
    decision: 'close_to_target',
    decisionReason: 'comparison_available',
    qualityFlags: [],
    evidence: [],
    lipDecision: null,
    soundDecision: null,
    ...overrides,
  }
}

const allMatch = () =>
  assessment({
    observedPhoneIds: [1, 32, 46, 7, 32, 43],
    segments: [1, 32, 46, 7, 32, 43].map((id, index) => ({
      segmentId: `s${index}`,
      operation: 'match',
      targetPhoneId: id,
      observedPhoneId: id,
      confidence: 0.9,
    })),
  })

describe('결과 화면 판단', () => {
  it('분석 자료가 없으면 서버 안내 카드만 보여 주는 모양이다', () => {
    expect(kidResultView(undefined, '국물')).toEqual({ kind: 'plain' })
    expect(kidResultView(null, '국물')).toEqual({ kind: 'plain' })
  })

  it('입력 품질 문제가 있으면 다시 녹음하게 하고 문제가 된 것만 표시한다', () => {
    const view = kidResultView(
      assessment({ decisionReason: 'input_quality', qualityFlags: ['noise_detected'] }),
      '국물',
    )

    expect(view.kind).toBe('retake')
    if (view.kind !== 'retake') return
    expect(view.checks).toEqual([
      { id: 'sound', label: '소리', ok: false, text: '주변 소리가 커요' },
      { id: 'mouth', label: '입', ok: true, text: '입이 잘 보여요' },
      { id: 'video', label: '영상', ok: true, text: '잘 보여요' },
    ])
  })

  it('품질 문제 표시만 있어도 다시 녹음하게 한다', () => {
    expect(kidResultView(assessment({ qualityFlags: ['mouth_occluded'] }), '국물').kind).toBe(
      'retake',
    )
  })

  it('품질 문제 종류마다 알맞은 점검 칸이 걸린다', () => {
    expect(qualityChecks(['audio_clipped'])[0]).toMatchObject({
      ok: false,
      text: '소리가 너무 커요',
    })
    expect(qualityChecks(['mouth_occluded'])[1]).toMatchObject({
      ok: false,
      text: '입이 안 보여요',
    })
    expect(qualityChecks(['signal_missing'])[2]).toMatchObject({ ok: false })
    expect(qualityChecks([]).every((check) => check.ok)).toBe(true)
  })

  it('서버가 판단하기 어렵다고 하면 맞다·틀리다를 말하지 않고, 설명 자료가 없는지도 알려 준다', () => {
    expect(kidResultView(assessment({ decision: 'difficult_to_assess' }), '국물')).toEqual({
      kind: 'unclear',
      noExplanation: true,
    })
    expect(
      kidResultView(
        assessment({ decision: 'difficult_to_assess', evidence: [{ chunk_id: 'c1' }] }),
        '국물',
      ),
    ).toEqual({ kind: 'unclear', noExplanation: false })
  })

  it('소리를 비교하지 못하면 판단하기 어려운 것으로 본다', () => {
    expect(kidResultView({ decision: 'close_to_target' }, '국물').kind).toBe('unclear')
  })

  it('모두 목표에 가깝게 들렸으면 잘했다고 한다', () => {
    const view = kidResultView(allMatch(), '국물')

    expect(view.kind).toBe('great')
    if (view.kind !== 'great') return
    expect(view.target).toBe('궁물')
    expect(view.heard).toBe('궁물')
    expect(view.letters.every((letter) => !letter.different)).toBe(true)
  })

  it('다르게 들린 소리가 있으면 글자를 표시하고 입술·혀 안내를 한꺼번에 준다', () => {
    const view = kidResultView(assessment(), '국물')

    expect(view.kind).toBe('result')
    if (view.kind !== 'result') return
    expect(view.letters).toEqual([
      { text: '국', different: true },
      { text: '물', different: false },
    ])
    expect(view.target).toBe('궁물')
    expect(view.heard).toBe('구물')
    expect(view.focus).toBe(0)
    expect(view.syllable).toBe('궁')
    expect(view.heardText).toBe('받침 [ㅇ]이 안 들렸어요.')
    // 입술과 소리는 함께 분석하므로 단계를 나누지 않고 둘 다 알려 준다
    expect(view.lipGuide).toBe('입술을 동그랗게 “오” 해요')
    expect(view.tongueGuide).toBe('혀 안쪽을 위로 올려요')
    expect(view).not.toHaveProperty('stage')
  })

  it('서버가 입술·소리 판단을 따로 줘도 화면은 나누지 않는다', () => {
    const plain = kidResultView(assessment(), '국물')
    const withChannels = kidResultView(
      assessment({
        lipDecision: {
          decision: 'close_to_target',
          phones: [{ targetPhoneId: 32, observedPhoneId: 32, decision: 'match' }],
        },
        soundDecision: {
          decision: 'needs_practice',
          phones: [{ targetPhoneId: 46, observedPhoneId: null, decision: 'deletion' }],
        },
      }),
      '국물',
    )

    expect(withChannels).toEqual(plain)
  })

  it('글자 수와 목표 음절 수가 다르면 어느 글자가 다른지 표시하지 않는다', () => {
    const view = kidResultView(assessment(), '국물 먹어요')

    expect(view.kind).toBe('result')
    if (view.kind !== 'result') return
    expect(view.letters.some((letter) => letter.different)).toBe(false)
    expect(view.focus).toBe(0)
  })

  it('소리가 바뀐 것과 더 들린 것도 쉬운 말로 알려 준다', () => {
    // 목표 "구"(ㄱㅜ)를 "고"(ㄱㅗ)로 읽고 ㄴ이 끼어든 경우
    const view = kidResultView(
      {
        vocabularyVersion: 'olkavs-46-v1',
        targetPhoneIds: [1, 32],
        observedPhoneIds: [1, 27, 3],
        segments: [
          {
            segmentId: 's0',
            operation: 'match',
            targetPhoneId: 1,
            observedPhoneId: 1,
            confidence: 0.9,
          },
          {
            segmentId: 's1',
            operation: 'substitution',
            targetPhoneId: 32,
            observedPhoneId: 27,
            confidence: 0.9,
          },
          {
            segmentId: 's2',
            operation: 'insertion',
            targetPhoneId: null,
            observedPhoneId: 3,
            confidence: 0.8,
          },
        ],
        decision: 'close_to_target',
      },
      '구',
    )

    expect(view.kind).toBe('result')
    if (view.kind !== 'result') return
    expect(view.heardText).toContain('[ㅜ]가 [ㅗ] 같았어요')
    expect(view.heardText).toContain('[ㄴ] 소리가 더 들렸어요')
  })
})
