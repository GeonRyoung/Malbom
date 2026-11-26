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

  it('다르게 들린 소리가 있으면 글자를 표시하고 입술부터 알려 준다', () => {
    const view = kidResultView(assessment(), '국물')

    expect(view.kind).toBe('result')
    if (view.kind !== 'result') return
    expect(view.stage).toBe('lips')
    expect(view.letters).toEqual([
      { text: '국', different: true },
      { text: '물', different: false },
    ])
    expect(view.target).toBe('궁물')
    expect(view.heard).toBe('구물')
    expect(view.focus).toBe(0)
    expect(view.syllable).toBe('궁')
    // 입술이 어땠는지는 알 수 없으므로 "목표 소리의 입술 모양"만 알려 준다
    expect(view.lips).toBe('unknown')
    expect(view.lipText).toBe('“궁” 소리는 입술을 동그랗게 “오” 해요.')
    expect(view.soundText).toBe('받침 [ㅇ]이 안 들렸어요. 입술부터 하고 다시 해 봐요.')
  })

  it('입술이 맞다고 판단됐을 때만 혀·숨 안내로 넘어간다', () => {
    const view = kidResultView(
      assessment({
        lipDecision: {
          decision: 'close_to_target',
          phones: [{ targetPhoneId: 32, observedPhoneId: 32, decision: 'match' }],
        },
      }),
      '국물',
    )

    expect(view.kind).toBe('result')
    if (view.kind !== 'result') return
    expect(view.stage).toBe('sound')
    expect(view.lips).toBe('ok')
    expect(view.lipText).toBe('입술이 좋아졌어요! 그대로 해 봐요.')
    expect(view.soundText).toBe('받침 [ㅇ]이 안 들렸어요. 혀 안쪽을 위로 올려요.')
    expect(view.callout).toBe('혀 안쪽을 위로 올려요')
  })

  it('입술이 다르다고 판단되면 입술부터 알려 준다', () => {
    const view = kidResultView(
      assessment({
        lipDecision: {
          decision: 'needs_practice',
          phones: [{ targetPhoneId: 32, observedPhoneId: 27, decision: 'substitution' }],
        },
      }),
      '국물',
    )

    expect(view.kind === 'result' && view.stage).toBe('lips')
    expect(view.kind === 'result' && view.lips).toBe('differs')
  })

  it('판단하기 어려운 소리뿐인 입술 판단은 알 수 없음으로 본다', () => {
    const view = kidResultView(
      assessment({
        lipDecision: {
          decision: 'difficult_to_assess',
          phones: [{ targetPhoneId: 32, observedPhoneId: null, decision: 'difficult_to_assess' }],
        },
      }),
      '국물',
    )

    expect(view.kind === 'result' && view.lips).toBe('unknown')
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
    expect(view.soundText).toContain('[ㅜ]가 [ㅗ] 같았어요')
    expect(view.soundText).toContain('[ㄴ] 소리가 더 들렸어요')
  })
})
