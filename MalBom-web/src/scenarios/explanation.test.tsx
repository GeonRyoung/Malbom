import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Explanation, Feedback, OrgLearner, ResultDetail } from '../api/types.ts'
import { therapistExplanationPath, therapistResultPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const active: OrgLearner = {
  learnerId: 'learner-1',
  institutionId: 'institution-1',
  alias: '김하늘',
  learnerType: 'child',
  status: 'active',
  learningPlan: { stage: 'stabilization', unit: 'word' },
  shareResults: true,
  revision: 1,
}

const evidence = [
  {
    chunk_id: 'c1',
    source_id: 'rule-1',
    display_policy: 'paraphrase_only',
    review_status: 'draft',
  },
  { chunk_id: 'c2', title: '연습법 · 입술 모으기', review_status: 'approved' },
]

function detail(attemptId: string, word: string, recordedAt: string): ResultDetail {
  return {
    attemptId,
    sessionId: 'session-1',
    word,
    recordedAt,
    status: 'completed',
    assessment: {
      decision: 'close_to_target',
      summary: '입술 모양을 다시 연습해 보세요.',
      inputQuality: '좋음',
      contentRevision: 7,
      evidence,
      lipDecision: {
        decision: 'x',
        phones: [
          { targetPhoneId: 1, observedPhoneId: 1, decision: 'match' },
          { targetPhoneId: 2, observedPhoneId: 3, decision: 'substitution' },
        ],
      },
      soundDecision: { decision: 'difficult_to_assess', phones: [] },
      segments: [
        {
          segmentId: 's0',
          targetPhoneId: 1,
          operation: 'match',
          confidence: 0.9,
          message: 'ㅜ를 낼 때 입술이 옆으로 퍼져요.',
          evidenceIds: ['c1'],
        },
        {
          segmentId: 's1',
          targetPhoneId: 2,
          operation: 'deletion',
          confidence: 0.9,
          message: '받침 ㅇ이 빠졌어요.',
          evidenceIds: [],
        },
      ],
    },
    publishedExplanation: null,
  }
}

const attempts = [
  detail('a2', '앞', '2026-11-24T05:00:00Z'),
  detail('a1', '국물', '2026-11-24T01:00:00Z'),
]

function draft(overrides: Partial<Explanation> = {}): Explanation {
  return {
    explanationId: 'expl-1',
    attemptId: 'a2',
    status: 'draft',
    revision: 1,
    generationCount: 0,
    reviewedAt: null,
    sentences: [
      {
        id: 's0',
        text: '목표 소리 ‘ㅜ’ 자리에 ‘ㅗ’ 소리가 인식됐어요.',
        practice: '입술을 모아 보세요.',
        evidenceIds: ['c1', 'c2'],
        verification: 'grounded_comparison',
      },
    ],
    evidence,
    fixedText: '입술 모양을 다시 연습해 보세요.',
    decision: 'close_to_target',
    omittedSentenceIds: ['s1'],
    generator: 'comparison',
    ...overrides,
  }
}

const fallback = draft({
  status: 'fixed_fallback',
  sentences: [],
  evidence: [],
  omittedSentenceIds: ['s0', 's1'],
})

const sentFeedback: Feedback = {
  feedbackId: 'feedback-1',
  body: '',
  attemptId: 'a2',
  explanationId: 'expl-1',
  revision: 1,
  status: 'draft',
  publishedAt: null,
}

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': therapistContext,
    'GET /learners/learner-1': active,
    'GET /learners/learner-1/results': () =>
      json({
        items: attempts.map(({ attemptId, sessionId, word, recordedAt, status }) => ({
          attemptId,
          sessionId,
          word,
          recordedAt,
          status,
        })),
      }),
    'GET /learners/learner-1/results/a1': () => json(attempts[1]),
    'GET /learners/learner-1/results/a2': () => json(attempts[0]),
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

beforeEach(() => {
  window.sessionStorage.clear()
})

describe('AI 설명·근거 검토', () => {
  it('시도를 고르지 않으면 가장 최근 시도를 열고, 모델 판정을 보여 준다', async () => {
    const { router } = open(therapistExplanationPath('learner-1'))

    expect(await screen.findByRole('heading', { name: 'AI 설명 · 근거 검토' })).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistExplanationPath('learner-1', 'a2')),
    )
    const decision = screen.getByRole('region', { name: /모델 판정/ })
    // 입술·소리를 나누지 않고 한 판정(배지 + 함께 분석한 결과 + 요약)으로만 보여 준다.
    expect(within(decision).getByText('목표에 가까워요')).toBeInTheDocument()
    expect(within(decision).getByText('판단한 소리 2개 중 1개가 맞았어요')).toBeInTheDocument()
    expect(within(decision).getByText('입술 모양을 다시 연습해 보세요.')).toBeInTheDocument()
    expect(within(decision).queryByText('입술')).not.toBeInTheDocument()
    expect(within(decision).queryByText('소리')).not.toBeInTheDocument()
    // 왼쪽 목록에서 다른 시도로 옮길 수 있다.
    expect(screen.getByRole('link', { name: /국물/ })).toBeInTheDocument()
  })

  it('음소 비교만 있으면 관찰 문장을 보여 주고 근거란 없이 확인할 수 있다', async () => {
    const lead = '‘영남대학교’의 ‘남’에서 목표 소리 ‘ㄴ’ 자리에 ‘ㅁ’ 소리가 인식됐어요.'
    const comparison = draft({
      sentences: [
        {
          id: 's0',
          text: lead,
          verification: 'observed_comparison',
          evidenceIds: [],
          quotes: [],
          practice: null,
        },
      ],
      evidence: [],
    })
    const { user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(comparison, { status: 202 }),
    })
    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))
    expect(await screen.findByText(lead)).toBeInTheDocument()
    expect(screen.getByText('인식 결과')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /근거 \(검색된 자료\)/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: '1번 문장을 확인했어요' }))
    expect(screen.getByRole('button', { name: '승인하고 보호자에게 보내기' })).toBeEnabled()
  })

  it('AI 설명을 만들면 문장·근거·검증을 보여 준다', async () => {
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(draft(), { status: 202 }),
    })

    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))

    expect(
      await screen.findByText('목표 소리 ‘ㅜ’ 자리에 ‘ㅗ’ 소리가 인식됐어요.'),
    ).toBeInTheDocument()
    const [created] = api.requests('POST', '/learners/learner-1/results/a2/explanations')
    expect(created.body).toEqual({ assessmentRevision: 7, locale: 'ko' })
    expect(created.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(
      screen.getByText('치료사 확인이 필요한 음소 구간 1개').closest('details'),
    ).toHaveAttribute('open')
    expect(screen.getByText('받침 ㅇ이 빠졌어요.')).toBeInTheDocument()
    const evidenceCard = screen.getByRole('region', { name: /근거 \(검색된 자료\)/ })
    expect(within(evidenceCard).getAllByText('쓰인 문장 1번')).toHaveLength(2)
    expect(within(evidenceCard).getByText('검수 상태: draft')).toBeInTheDocument()
    expect(within(evidenceCard).getByText('바꿔 쓴 설명만 보여 줘요')).toBeInTheDocument()
    const verify = screen.getByRole('region', { name: /응답 검증/ })
    expect(within(verify).getByText('판정을 바꾸지 않았어요')).toBeInTheDocument()
    expect(within(verify).getByText('문장 1개 모두 근거가 이어졌어요')).toBeInTheDocument()
  })

  it('근거가 이어지지 않아 빠진 구간이 많으면 하나로 접어서 개수만 보여 준다', async () => {
    const noisy = detail('a2', '불', '2026-11-24T05:00:00Z')
    const extra = Array.from({ length: 5 }, (_, index) => ({
      segmentId: `x${index}`,
      targetPhoneId: 1,
      operation: 'insertion',
      confidence: 0.5,
      message: `추가 소리 ${index + 1}번이 인식됐어요.`,
      evidenceIds: [],
    }))
    noisy.assessment = {
      ...noisy.assessment!,
      segments: [...noisy.assessment!.segments!, ...extra],
    }
    const { user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'GET /learners/learner-1/results/a2': () => json(noisy),
      'POST /learners/learner-1/results/a2/explanations': () =>
        json(draft({ omittedSentenceIds: ['s1', ...extra.map((segment) => segment.segmentId)] }), {
          status: 202,
        }),
    })

    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))

    const summary = await screen.findByText('치료사 확인이 필요한 음소 구간 6개')
    const omitted = summary.closest('details')!
    expect(omitted.open).toBe(false)
    await user.click(summary)
    expect(omitted.open).toBe(true)
    expect(within(omitted).getByText('추가 소리 5번이 인식됐어요.')).toBeInTheDocument()
  })

  describe('근거 원문 인용', () => {
    const quote = '표준 발음법 제18항: 받침 ‘ㄱ’은 ‘ㅁ’ 앞에서 [ㅇ]으로 발음한다.'
    const lead = '목표 소리 ‘ㅇ’ 자리에 ‘ㄱ’ 소리가 인식됐어요.'
    const quoted = draft({
      sentences: [
        {
          id: 's0',
          text: `${lead} ${quote}`,
          practice: null,
          evidenceIds: ['c1'],
          verification: 'grounded_comparison',
        },
      ],
      evidence: [
        {
          chunk_id: 'c1',
          title: '표준 발음법 제18항',
          text: quote,
          url: 'https://example.org/spr/18',
          license: 'CC BY-SA 2.0 KR',
          display_policy: 'paraphrase_only',
          review_status: 'draft',
        },
      ],
    })

    it('비교 문장과 근거 원문 인용을 나누고, 출처 링크와 검수 전 표시를 함께 보여 준다', async () => {
      const { user } = open(therapistExplanationPath('learner-1', 'a2'), {
        'POST /learners/learner-1/results/a2/explanations': () => json(quoted, { status: 202 }),
      })
      await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))

      expect(
        await screen.findByText(lead, { selector: 'p.expl__sentence-text' }),
      ).toBeInTheDocument()
      const sentence = screen.getByText(quote, { selector: 'blockquote' })
      const figure = sentence.closest('figure') as HTMLElement
      expect(within(figure).getByText('팀 작성 설명 · 전문가 검수 전')).toBeInTheDocument()
      expect(within(figure).getByRole('link', { name: '원문 보기' })).toHaveAttribute(
        'href',
        'https://example.org/spr/18',
      )
      const evidenceCard = screen.getByRole('region', { name: /근거 \(검색된 자료\)/ })
      expect(within(evidenceCard).getByText(quote)).toBeInTheDocument()
      expect(within(evidenceCard).getByText('이용조건 CC BY-SA 2.0 KR')).toBeInTheDocument()
      expect(screen.getByText('음소 비교 · 발음 자료')).toBeInTheDocument()
      const verify = screen.getByRole('region', { name: /응답 검증/ })
      expect(
        within(verify).getByText('근거 원문을 그대로 인용한 글 1개가 원문과 같아요'),
      ).toBeInTheDocument()
    })

    it('규칙 비교가 아닌 방식으로 만든 설명은 보호자에게 보내지 못한다', async () => {
      const { user } = open(therapistExplanationPath('learner-1', 'a2'), {
        'POST /learners/learner-1/results/a2/explanations': () =>
          json({ ...quoted, generator: 'local_model' }, { status: 202 }),
      })
      await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))
      await user.click(await screen.findByRole('checkbox', { name: '1번 문장을 확인했어요' }))

      expect(
        await screen.findByText('규칙 비교가 아닌 방식으로 만든 설명이에요'),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '승인하고 보호자에게 보내기' })).toBeDisabled()
    })
  })

  it('모든 문장을 확인해야 승인하고 보낼 수 있고, 승인·피드백·공개를 이어서 한다', async () => {
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(draft(), { status: 202 }),
      'POST /explanations/expl-1/review': () => json(draft({ status: 'approved', revision: 2 })),
      'POST /learners/learner-1/feedback': () => json(sentFeedback, { status: 201 }),
      'POST /feedback/feedback-1/publish': () =>
        json({ ...sentFeedback, status: 'published', publishedAt: '2026-11-25T00:00:00Z' }),
    })
    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))
    const send = await screen.findByRole('button', { name: '승인하고 보호자에게 보내기' })
    expect(send).toBeDisabled()

    await user.click(screen.getByRole('checkbox', { name: '1번 문장을 확인했어요' }))
    expect(send).toBeEnabled()
    await user.click(send)

    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    expect(api.requests('POST', '/explanations/expl-1/review')[0].body).toEqual({
      decision: 'approve',
      revision: 1,
      sentenceIds: ['s0'],
    })
    expect(api.requests('POST', '/learners/learner-1/feedback')[0].body).toEqual({
      body: '목표 소리 ‘ㅜ’ 자리에 ‘ㅗ’ 소리가 인식됐어요. 입술을 모아 보세요.',
      attemptId: 'a2',
      explanationId: 'expl-1',
    })
    expect(api.requests('POST', '/feedback/feedback-1/publish')[0].body).toEqual({ revision: 1 })
    expect(screen.getByRole('button', { name: '보냈어요' })).toBeDisabled()
  })

  it('문장을 다시 만들면 확인을 처음부터 다시 하고, 2번을 다 쓰면 더 만들 수 없다', async () => {
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(draft(), { status: 202 }),
      'POST /explanations/expl-1/regenerate': () =>
        json(draft({ revision: 2, generationCount: 2 }), { status: 202 }),
    })
    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))
    await user.click(await screen.findByRole('checkbox', { name: '1번 문장을 확인했어요' }))

    await user.click(screen.getByRole('button', { name: '1번 문장 다시 만들기' }))

    await waitFor(() =>
      expect(api.requests('POST', '/explanations/expl-1/regenerate')[0].body).toEqual({
        revision: 1,
        failedSentenceIds: ['s0'],
      }),
    )
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: '1번 문장을 확인했어요' })).not.toBeChecked(),
    )
    expect(screen.getByRole('button', { name: '1번 문장 다시 만들기' })).toBeDisabled()
    expect(screen.getByText(/다시 만들기 2 \/ 2/)).toBeInTheDocument()
  })

  it('근거가 없어 설명을 만들지 못하면 판정 문구만 보낸다', async () => {
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(fallback, { status: 202 }),
      'POST /learners/learner-1/feedback': () => json(sentFeedback, { status: 201 }),
      'POST /feedback/feedback-1/publish': () => json({ ...sentFeedback, status: 'published' }),
    })
    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))

    expect(await screen.findByText('생성하지 않았어요')).toBeInTheDocument()
    expect(
      screen.getByText('입술 모양을 다시 연습해 보세요.', { selector: 'p.expl__sentence' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '판정 문구만 보내기' }))

    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    // 설명 없이 판정 문구만 보내는 상태는 승인 단계가 없다.
    expect(api.requests('POST', '/explanations/expl-1/review')).toHaveLength(0)
    expect(api.requests('POST', '/learners/learner-1/feedback')[0].body).toMatchObject({
      body: '입술 모양을 다시 연습해 보세요.',
      explanationId: 'expl-1',
    })
  })

  it('예전 빈 설명을 다시 열면 차이가 난 구간만 골라 근거 조회를 재시도한다', async () => {
    window.sessionStorage.setItem('malbom.explanation.a2', 'expl-1')
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'GET /explanations/expl-1': () => json(fallback),
      'POST /explanations/expl-1/regenerate': () =>
        json(draft({ revision: 2, generationCount: 1 })),
    })
    expect(await screen.findByText('치료사 확인이 필요한 음소 구간 1개')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '음절별 근거 다시 찾기' }))
    expect(await screen.findByRole('checkbox', { name: '1번 문장을 확인했어요' })).not.toBeChecked()
    expect(api.requests('POST', '/explanations/expl-1/regenerate')[0].body).toEqual({
      revision: 1,
      failedSentenceIds: ['s1'],
    })
  })

  it('긴 승인 설명은 결과에 그대로 연결하고 피드백에는 판정과 열람 안내를 보낸다', async () => {
    const approved = draft({ status: 'approved' })
    approved.sentences[0].text = '목표 소리와 인식된 소리를 비교했어요. '.repeat(120)
    window.sessionStorage.setItem('malbom.explanation.a2', approved.explanationId)
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'GET /explanations/expl-1': () => json(approved),
      'POST /learners/learner-1/feedback': () => json(sentFeedback, { status: 201 }),
      'POST /feedback/feedback-1/publish': () => json({ ...sentFeedback, status: 'published' }),
    })
    await user.click(await screen.findByRole('button', { name: '보호자에게 보내기' }))
    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    expect(api.requests('POST', '/learners/learner-1/feedback')[0].body).toMatchObject({
      body: expect.stringContaining('결과 상세에서 확인'),
      explanationId: approved.explanationId,
    })
  })

  it('보내기에 실패하면 다시 눌렀을 때 만든 피드백을 이어서 보낸다', async () => {
    let publishes = 0
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(fallback, { status: 202 }),
      'POST /learners/learner-1/feedback': () => json(sentFeedback, { status: 201 }),
      'POST /feedback/feedback-1/publish': () => {
        publishes += 1
        return publishes === 1
          ? problem(403, 'CONSENT_REQUIRED')
          : json({ ...sentFeedback, status: 'published' })
      },
    })
    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))
    await user.click(await screen.findByRole('button', { name: '판정 문구만 보내기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('결과 공유 동의가 없어서')
    await user.click(screen.getByRole('button', { name: '판정 문구만 보내기' }))

    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    expect(api.requests('POST', '/learners/learner-1/feedback')).toHaveLength(1)
    expect(api.requests('POST', '/feedback/feedback-1/publish')).toHaveLength(2)
  })

  it('만들어 둔 설명이 있으면 화면을 다시 열어도 이어서 검토한다', async () => {
    window.sessionStorage.setItem('malbom.explanation.a2', 'expl-1')
    const { api } = open(therapistExplanationPath('learner-1', 'a2'), {
      'GET /explanations/expl-1': () => json(draft()),
    })

    expect(
      await screen.findByText('목표 소리 ‘ㅜ’ 자리에 ‘ㅗ’ 소리가 인식됐어요.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'AI 설명 만들기' })).not.toBeInTheDocument()
    expect(api.requests('POST', '/learners/learner-1/results/a2/explanations')).toHaveLength(0)
  })

  it('이 설명을 쓰지 않으면 돌려보낸다', async () => {
    const { api, user } = open(therapistExplanationPath('learner-1', 'a2'), {
      'POST /learners/learner-1/results/a2/explanations': () => json(draft(), { status: 202 }),
      'POST /explanations/expl-1/review': () => json(draft({ status: 'returned', revision: 2 })),
    })
    await user.click(await screen.findByRole('button', { name: 'AI 설명 만들기' }))

    await user.click(await screen.findByRole('button', { name: '이 설명 쓰지 않기' }))

    await waitFor(() =>
      expect(api.requests('POST', '/explanations/expl-1/review')[0].body).toEqual({
        decision: 'return',
        revision: 1,
        sentenceIds: [],
      }),
    )
    expect(await screen.findByText(/돌려보냈어요/)).toBeInTheDocument()
  })

  it('분석이 끝나지 않은 시도는 설명을 만들 수 없다', async () => {
    open(therapistExplanationPath('learner-1', 'a2'), {
      'GET /learners/learner-1/results/a2': () => json({ ...attempts[0], assessment: null }),
    })

    expect(await screen.findByRole('button', { name: 'AI 설명 만들기' })).toBeDisabled()
    expect(screen.getByText('아직 분석이 끝나지 않았어요.')).toBeInTheDocument()
  })

  it('이미 보호자에게 보낸 설명이면 알려 준다', async () => {
    open(therapistExplanationPath('learner-1', 'a2'), {
      'GET /learners/learner-1/results/a2': () =>
        json({ ...attempts[0], publishedExplanation: draft({ status: 'approved' }) }),
    })

    expect(
      await screen.findByText('이 시도의 설명은 이미 보호자에게 보냈어요.'),
    ).toBeInTheDocument()
  })

  it('시도가 하나도 없으면 안내한다', async () => {
    open(therapistExplanationPath('learner-1'), {
      'GET /learners/learner-1/results': { items: [] },
    })

    expect(await screen.findByText('아직 연습한 시도가 없어요')).toBeInTheDocument()
  })

  it('결과·피드백 화면의 "AI 설명 검토하기"로 들어온다', async () => {
    const { router, user } = open(therapistResultPath('learner-1'), {
      'GET /learners/learner-1/statistics': () =>
        json({
          from: '2026-11-23',
          to: '2026-11-29',
          timezone: 'Asia/Seoul',
          learners: 1,
          participating: 1,
          notPracticed: 0,
          attempts: 1,
          daily: [],
          assignedOccurrences: 0,
          completedOccurrences: 0,
          completionRate: null,
        }),
      'GET /learners/learner-1/feedback': { items: [] },
    })

    await user.click(await screen.findByRole('link', { name: 'AI 설명 검토하기' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistExplanationPath('learner-1', 'a2')),
    )
  })
})
