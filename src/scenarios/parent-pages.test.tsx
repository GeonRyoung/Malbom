import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Explanation, OrgContext, ResultDetail, UsageView } from '../api/types.ts'
import { PATHS, parentResultPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import { addDays, mondayOf, todayInSeoul } from '../utils/week.ts'

const L = '/learners/learner-9'

const family: OrgContext = {
  memberships: [],
  familyLearners: [
    {
      learnerId: 'learner-9',
      institutionId: 'institution-1',
      alias: '서아',
      learnerType: 'child',
      status: 'active',
      learningPlan: { stage: 'stabilization', unit: 'word', nextGoal: '구 단계' },
      shareResults: true,
    },
  ],
}

const today = todayInSeoul()
const monday = mondayOf(today)

function usage(overrides: Partial<UsageView> = {}): UsageView {
  return {
    from: monday,
    to: addDays(monday, 6),
    timezone: 'Asia/Seoul',
    learners: 1,
    participating: 1,
    notPracticed: 0,
    attempts: 0,
    daily: [],
    assignedOccurrences: 0,
    completedOccurrences: 0,
    completionRate: null,
    ...overrides,
  }
}

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': family,
    'GET /me/notifications': { unreadCount: 0, items: [] },
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('부모 홈 (연결 뒤)', () => {
  const connected = {
    'GET /learners/learner-9/device': {
      device: {
        name: 'iPad',
        linkedAt: '2026-11-27T05:02:00.000Z',
        lastSeenAt: '2026-11-28T01:12:00.000Z',
      },
    },
  }

  function home(overrides: Parameters<typeof mockApi>[0] = {}) {
    return open(PATHS.parentHome, {
      ...connected,
      [`GET ${L}/statistics`]: (call) =>
        json(
          call.query.get('from') === monday
            ? usage({ daily: [{ date: today, attempts: 3 }], attempts: 3, combinedAccuracy: 0.5 })
            : usage({ combinedAccuracy: 0.2 }),
        ),
      [`GET ${L}/today`]: { date: today, assignments: [] },
      [`GET ${L}/feedback`]: {
        items: [
          {
            feedbackId: 'fb-1',
            body: 'ㅜ를 낼 때 입술을 앞으로 모으는 게 좋아졌어요.',
            attemptId: null,
            explanationId: null,
            revision: 1,
            status: 'published',
            publishedAt: new Date().toISOString(),
          },
        ],
      },
      [`GET ${L}/stickers`]: { earned: 12, items: [] },
      ...overrides,
    })
  }

  it('오늘 연습을 마쳤고 이번 주 흐름·최신 피드백·스티커를 보여 준다', async () => {
    home()

    expect(await screen.findByRole('heading', { name: '오늘 연습을 마쳤어요' })).toBeInTheDocument()
    expect(screen.getByText('오늘 3번 연습했어요')).toBeInTheDocument()
    expect(screen.getByText('안정화 · 단어')).toBeInTheDocument()
    // 지난주 20% → 이번 주 50%
    expect(screen.getByText('20% → 50%')).toBeInTheDocument()
    const feedback = await screen.findByRole('region', { name: /치료사 · 오늘/ })
    expect(within(feedback).getByText(/입술을 앞으로 모으는 게/)).toBeInTheDocument()
    expect(within(feedback).getByRole('img', { name: '새 피드백' })).toBeInTheDocument()
    expect(await screen.findByText('칭찬 스티커 12장')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '피드백 전체 보기' })).toHaveAttribute(
      'href',
      PATHS.parentFeedback,
    )
  })

  const notice = (id: string, learnerId = 'learner-9') => ({
    notificationId: id,
    learnerId,
    type: 'gift',
    createdAt: new Date().toISOString(),
    readAt: null,
  })

  it('안 읽은 선물 알림이 있으면 선물 소식 카드로 알리고 선물 스티커판으로 안내한다', async () => {
    const { api } = home({
      'GET /me/notifications': {
        unreadCount: 3,
        // 다른 이용자의 알림은 세지 않는다.
        items: [notice('n-1'), notice('n-2'), notice('n-3', 'learner-other')],
      },
    })

    const card = await screen.findByRole('region', { name: '선물 소식이 2개 있어요' })
    expect(within(card).getByText('오늘 도착했어요')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: '확인하기' })).toHaveAttribute(
      'href',
      PATHS.parentGifts,
    )
    // 안 읽은 선물 알림만 요청한다.
    const [request] = api.requests('GET', '/me/notifications')
    expect(request.query.get('unread')).toBe('true')
    expect(request.query.get('type')).toBe('gift')
  })

  it('안 읽은 선물 알림이 없으면 카드를 보여 주지 않는다', async () => {
    home()

    expect(await screen.findByRole('heading', { name: '오늘 연습을 마쳤어요' })).toBeInTheDocument()
    expect(await screen.findByText('칭찬 스티커 12장')).toBeInTheDocument()
    expect(screen.queryByText(/선물 소식이/)).not.toBeInTheDocument()
  })

  it('알림을 불러오지 못해도 홈의 나머지는 그대로 보인다', async () => {
    home({ 'GET /me/notifications': () => problem(503, 'UNAVAILABLE') })

    expect(await screen.findByRole('heading', { name: '오늘 연습을 마쳤어요' })).toBeInTheDocument()
    expect(await screen.findByText('칭찬 스티커 12장')).toBeInTheDocument()
    expect(screen.queryByText(/선물 소식이/)).not.toBeInTheDocument()
  })

  it('이미 본 피드백에는 새 표시를 달지 않는다', async () => {
    // 피드백이 만들어지는 시각보다 뒤로 잡아, 시계가 한 틱 넘어가도 이미 본 것으로 계산되게 합니다.
    window.localStorage.setItem(
      'malbom:feedback-seen:learner-9',
      new Date(Date.now() + 60_000).toISOString(),
    )
    home()

    await screen.findByText(/입술을 앞으로 모으는 게/)
    expect(screen.queryByRole('img', { name: '새 피드백' })).not.toBeInTheDocument()
  })

  it('남은 치료사 숙제가 있으면 남았다고 알려 준다', async () => {
    home({ [`GET ${L}/today`]: { date: today, assignments: [{ id: 'a1' }, { id: 'a2' }] } })

    expect(
      await screen.findByRole('heading', { name: '오늘 연습이 남아 있어요' }),
    ).toBeInTheDocument()
    expect(screen.getByText('치료사 숙제 2개가 남았어요')).toBeInTheDocument()
  })

  it('오늘 연습한 기록이 없으면 시작을 권한다', async () => {
    home({ [`GET ${L}/statistics`]: () => json(usage()) })

    expect(
      await screen.findByRole('heading', { name: '오늘은 아직 연습하지 않았어요' }),
    ).toBeInTheDocument()
  })

  it('치료사가 결과를 공유하기 전(404)에는 볼 수 없다고 안내한다', async () => {
    home({ [`GET ${L}/statistics`]: () => problem(404, 'NOT_FOUND') })

    expect(await screen.findByText('아직 연습 기록를 볼 수 없어요')).toBeInTheDocument()
  })
})

describe('부모 학습 통계·단계', () => {
  function statistics(overrides: Parameters<typeof mockApi>[0] = {}) {
    return open(PATHS.parentStatistics, {
      [`GET ${L}/statistics`]: (call) => {
        const from = call.query.get('from')
        if (from === monday) {
          return json(
            usage({
              daily: [
                { date: monday, attempts: 3 },
                { date: addDays(monday, 1), attempts: 6 },
              ],
              attempts: 9,
              // 일요일에는 이번 주와 최근 7일이 같은 조회다.
              combinedAccuracy: 0.62,
              learningPlan: { stage: 'stabilization', unit: 'word', nextGoal: '구 단계' },
            }),
          )
        }
        // 7일 비교: 지금(오늘 포함 7일) 62%, 그 앞 7일 45%
        return json(
          from === addDays(today, -6)
            ? usage({ combinedAccuracy: 0.62 })
            : usage({ combinedAccuracy: 0.45 }),
        )
      },
      [`GET ${L}/learning-plan/history`]: {
        items: [
          { id: 'h1', createdAt: '2026-10-01T00:00:00.000Z', stage: 'establishment' },
          {
            id: 'h2',
            createdAt: '2026-10-28T03:00:00.000Z',
            stage: 'stabilization',
            unit: 'syllable',
          },
        ],
      },
      ...overrides,
    })
  }

  it('이번 주 연습 횟수, 이전 → 지금 비율, 학습 단계와 다음 목표를 보여 준다', async () => {
    statistics()

    expect(await screen.findByText('2일 · 9번')).toBeInTheDocument()
    // 입술·소리를 나누지 않고 모두 맞은 비율 하나만 보여 준다.
    expect(screen.getByText('모두 맞은 비율')).toBeInTheDocument()
    expect(screen.getByText('45% → 62%')).toBeInTheDocument()
    expect(screen.queryByText('입술이 맞은 비율')).not.toBeInTheDocument()
    expect(screen.queryByText('소리가 맞은 비율')).not.toBeInTheDocument()
    expect(screen.getByText('치료사와 센터에서 마쳤어요 (10.28)')).toBeInTheDocument()
    expect(screen.getByText('음절 ✓ → 단어 (진행 중) → 구 → 문장')).toBeInTheDocument()
    expect(screen.getByText('집·학교에서 써 보기')).toBeInTheDocument()
    expect(screen.getByText('다음 목표: 구 단계 (치료사가 정해요)')).toBeInTheDocument()
  })

  it('기간을 30일로 바꾸면 그 기간으로 다시 불러온다', async () => {
    const { api, user } = statistics()

    await screen.findByText('2일 · 9번')
    await user.click(screen.getByRole('radio', { name: '30일' }))

    await waitFor(() =>
      expect(
        api
          .requests('GET', `${L}/statistics`)
          .some((call) => call.query.get('from') === addDays(today, -29)),
      ).toBe(true),
    )
  })

  it('이전 기간을 알 수 없으면 지금 비율만 보여 준다', async () => {
    statistics({
      [`GET ${L}/statistics`]: (call) =>
        call.query.get('from') === addDays(today, -13)
          ? problem(500, 'INTERNAL')
          : json(usage({ combinedAccuracy: 0.62 })),
    })

    expect(await screen.findByText('62%')).toBeInTheDocument()
    expect(screen.queryByText(/% → /)).not.toBeInTheDocument()
  })

  it('치료사가 결과를 공유하기 전(404)에는 볼 수 없다고 안내한다', async () => {
    statistics({ [`GET ${L}/statistics`]: () => problem(404, 'NOT_FOUND') })

    expect(await screen.findByText('아직 학습 통계를 볼 수 없어요')).toBeInTheDocument()
  })
})

function result(
  attemptId: string,
  word: string,
  recordedAt: string,
  ok: boolean,
  published: Explanation | null = null,
): ResultDetail {
  return {
    attemptId,
    sessionId: 'session-1',
    word,
    recordedAt,
    status: 'completed',
    assessment: {
      decision: ok ? 'close_to_target' : 'practice_recommended',
      summary: '',
      lipDecision: null,
      soundDecision: null,
      // 입술·소리를 함께 분석한 소리 구간: 모두 맞으면 ok, 하나라도 다르면 아님
      segments: [
        { targetPhoneId: 1, operation: 'match', confidence: 0.9 },
        { targetPhoneId: 2, operation: ok ? 'match' : 'substitution', confidence: 0.9 },
      ],
    },
    publishedExplanation: published,
  }
}

describe('부모 연습 결과 (목록·상세)', () => {
  const now = new Date().toISOString()
  const lastWeek = `${addDays(monday, -3)}T03:00:00.000Z`
  const results = [
    result('a1', '국물', now, false),
    result('a2', '앞', now, false),
    result('a3', '마음', lastWeek, true),
  ]

  function list(overrides: Parameters<typeof mockApi>[0] = {}) {
    return open(PATHS.parentResults, {
      [`GET ${L}/results`]: {
        items: results.map(({ attemptId, sessionId, word, recordedAt, status }) => ({
          attemptId,
          sessionId,
          word,
          recordedAt,
          status,
        })),
      },
      ...Object.fromEntries(
        results.map((item) => [`GET ${L}/results/${item.attemptId}`, item] as const),
      ),
      ...overrides,
    })
  }

  it('이번 주 연습을 날짜별로 묶어 소리와 입 모양을 함께 본 요약과 보여 준다', async () => {
    list()

    expect((await screen.findAllByText('맞은 부분과 연습할 부분을 안내했어요')).length).toBe(2)
    expect(screen.getByText('국물')).toBeInTheDocument()
    expect(screen.queryByText('마음')).not.toBeInTheDocument()
    // 입술·소리를 나눠 말하지 않고 동그라미 하나로 보여 준다.
    expect(screen.getByText(/동그라미는 소리와 입 모양을 함께 본 결과/)).toBeInTheDocument()
    expect(screen.queryByText(/왼쪽 동그라미는 입술/)).not.toBeInTheDocument()
  })

  it('기간을 지난주·전체로 바꾼다', async () => {
    const { user } = list()

    await screen.findByText('국물')
    await user.click(screen.getByRole('radio', { name: '지난주' }))
    expect(await screen.findByText('모두 맞았어요')).toBeInTheDocument()
    expect(screen.getByText('마음')).toBeInTheDocument()
    expect(screen.queryByText('국물')).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '전체' }))
    expect(await screen.findByText('국물')).toBeInTheDocument()
    expect(screen.getByText('마음')).toBeInTheDocument()
  })

  it('연습을 누르면 상세로 간다', async () => {
    const { router, user } = list()

    await user.click(await screen.findByRole('link', { name: /국물/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe(parentResultPath('a1')))
  })

  it('판정을 불러오지 못해도 단어는 보이고 눌러서 자세히 볼 수 있다', async () => {
    list({ [`GET ${L}/results/a1`]: () => problem(500, 'INTERNAL') })

    const row = await screen.findByRole('link', { name: /국물/ })
    await waitFor(() => expect(within(row).getByText('자세히 보기')).toBeInTheDocument())
  })

  it('결과가 없으면 안내한다', async () => {
    list({ [`GET ${L}/results`]: { items: [] } })

    expect(await screen.findByText('이 기간의 연습 결과가 없어요')).toBeInTheDocument()
  })

  it('치료사가 결과를 공유하기 전(404)에는 볼 수 없다고 안내한다', async () => {
    list({ [`GET ${L}/results`]: () => problem(404, 'NOT_FOUND') })

    expect(await screen.findByText('아직 연습 결과를 볼 수 없어요')).toBeInTheDocument()
  })

  const explanation: Explanation = {
    explanationId: 'ex-1',
    attemptId: 'a1',
    status: 'approved',
    revision: 1,
    generationCount: 1,
    reviewedAt: now,
    sentences: [
      {
        id: 's0',
        text: 'ㅜ를 낼 때 입술이 옆으로 퍼져 있어요. 앞으로 동그랗게 모아 보세요.',
        practice: null,
        evidenceIds: ['c1'],
        verification: 'grounded_comparison',
      },
    ],
    evidence: [
      {
        chunk_id: 'c1',
        title: '입술 모으기 (ㅜ) · 거울 연습',
        display_policy: 'paraphrase_only',
        review_status: 'draft',
      },
      { chunk_id: 'c2', title: '치료사만 보는 자료', display_policy: 'internal_only' },
    ],
    fixedText: '',
    decision: 'practice_recommended',
    omittedSentenceIds: [],
  }

  it('상세에서 판정, 소리와 입 모양, 치료사가 확인한 AI 설명과 근거를 보여 준다', async () => {
    open(parentResultPath('a1'), {
      [`GET ${L}/results/a1`]: result('a1', '국물', now, false, explanation),
    })

    expect(await screen.findByText('연습 권장')).toBeInTheDocument()
    expect(screen.getByText('국물')).toBeInTheDocument()
    // 입술·소리를 나눈 두 칸이 아니라 함께 본 결과 한 칸만 있다.
    expect(screen.getByText('소리와 입 모양')).toBeInTheDocument()
    expect(screen.getByText('판단한 소리 2개 중 1개가 맞았어요')).toBeInTheDocument()
    expect(screen.queryByText('입술')).not.toBeInTheDocument()
    expect(screen.getByText('말봄 AI 설명')).toBeInTheDocument()
    expect(screen.getByText(/ㅜ를 낼 때 입술이 옆으로 퍼져 있어요/)).toBeInTheDocument()
    expect(screen.getByText('치료사가 설명 문장을 확인하고 보냈어요')).toBeInTheDocument()
    expect(screen.getByText('• 입술 모으기 (ㅜ) · 거울 연습')).toBeInTheDocument()
    expect(screen.queryByText('치료사만 보는 자료')).not.toBeInTheDocument()
    expect(screen.getByText('검수 상태: 초안 · 이용 조건: 쉬운 말로만 써요')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '연습 결과' })).toHaveAttribute(
      'href',
      PATHS.parentResults,
    )
  })

  it('치료사가 보낸 설명이 없으면 그렇다고 알려 준다', async () => {
    open(parentResultPath('a2'), { [`GET ${L}/results/a2`]: result('a2', '앞', now, false) })

    expect(await screen.findByText('치료사가 확인해 보낸 설명이 아직 없어요.')).toBeInTheDocument()
    expect(screen.queryByText('말봄 AI 설명')).not.toBeInTheDocument()
  })

  it('없는 연습이면 찾지 못했다고 알려 준다', async () => {
    open(parentResultPath('zzz'), { [`GET ${L}/results/zzz`]: () => problem(404, 'NOT_FOUND') })

    expect(await screen.findByText('연습 결과를 찾지 못했어요')).toBeInTheDocument()
  })
})

describe('부모 설정·동의', () => {
  const consent = {
    policyVersion: 'family-v1',
    revision: 1,
    choices: {
      practiceStorage: true,
      phoneObservationTransfer: true,
      localMediaProcessing: true,
      research: false,
    },
    updatedAt: '2026-11-01T00:00:00.000Z',
  }
  const prefs = { feedback: true, gift: true, inactivity: false }

  function settings(overrides: Parameters<typeof mockApi>[0] = {}) {
    return open(PATHS.parentSettings, {
      [`GET ${L}/device`]: {
        device: {
          name: 'iPad',
          linkedAt: '2026-11-27T05:02:00.000Z',
          lastSeenAt: '2026-11-28T01:12:00.000Z',
        },
      },
      [`GET ${L}/consents`]: consent,
      'GET /me/notification-preferences': prefs,
      [`GET ${L}/gift-budget`]: { currency: 'KRW', maxAmount: 50000, defaultStickers: 20 },
      ...overrides,
    })
  }

  it('가족 계정, 아이패드 연결 상태, 동의, 알림, 선물 예산을 보여 준다', async () => {
    settings()

    expect(await screen.findByText('아이패드 연결 · 연결됨')).toBeInTheDocument()
    expect(screen.getByText(account.email)).toBeInTheDocument()
    expect(screen.getByText('서아 · 아동')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /아이패드 연결/ })).toHaveAttribute(
      'href',
      PATHS.parentDevice,
    )
    expect(screen.getByRole('switch', { name: '연습 기록 저장' })).toBeChecked()
    expect(screen.getByRole('switch', { name: '연구 참여' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: '치료사 피드백이 오면 알려줘요' })).toBeChecked()
    expect(
      screen.getByRole('switch', { name: '연습을 안 한 날 저녁에 알려줘요' }),
    ).not.toBeChecked()
    expect(await screen.findByText('선물 예산 · 5만 원 이하')).toBeInTheDocument()
  })

  it('선택 동의(연구 참여)는 바로 저장하고 필수 항목은 지금 값 그대로 함께 보낸다', async () => {
    const { api, user } = settings({
      [`PUT ${L}/consents`]: (call) =>
        json({
          ...consent,
          revision: 2,
          choices: Object.fromEntries(
            (call.body as { choices: { kind: string; accepted: boolean }[] }).choices.map((c) => [
              c.kind,
              c.accepted,
            ]),
          ),
        }),
    })

    await user.click(await screen.findByRole('switch', { name: '연구 참여' }))

    await waitFor(() => expect(screen.getByRole('switch', { name: '연구 참여' })).toBeChecked())
    const [call] = api.requests('PUT', `${L}/consents`)
    expect(call.body).toEqual({
      policyVersion: 'family-v1',
      choices: [
        { kind: 'practiceStorage', accepted: true },
        { kind: 'phoneObservationTransfer', accepted: true },
        { kind: 'localMediaProcessing', accepted: true },
        { kind: 'research', accepted: true },
      ],
    })
  })

  it('필수 동의를 거두려면 한 번 더 묻고, 취소하면 저장하지 않는다', async () => {
    const { api, user } = settings()

    await user.click(await screen.findByRole('switch', { name: '연습 기록 저장' }))
    const dialog = await screen.findByRole('dialog', { name: '동의를 거둘까요?' })
    expect(dialog).toHaveTextContent('아이패드 연결이 끊기고')
    await user.click(within(dialog).getByRole('button', { name: '취소' }))

    expect(api.requests('PUT', `${L}/consents`)).toHaveLength(0)
    expect(screen.getByRole('switch', { name: '연습 기록 저장' })).toBeChecked()
  })

  it('필수 동의를 거두기로 하면 저장한다', async () => {
    const { api, user } = settings({
      [`PUT ${L}/consents`]: {
        ...consent,
        revision: 2,
        choices: { ...consent.choices, localMediaProcessing: false },
      },
    })

    await user.click(await screen.findByRole('switch', { name: '영상은 기기 안에서만 처리' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: '동의를 거둘까요?' })).getByRole('button', {
        name: '동의 거두기',
      }),
    )

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: '영상은 기기 안에서만 처리' })).not.toBeChecked(),
    )
    const [call] = api.requests('PUT', `${L}/consents`)
    expect((call.body as { choices: unknown[] }).choices).toContainEqual({
      kind: 'localMediaProcessing',
      accepted: false,
    })
  })

  it('동의를 저장하지 못하면 알려 주고 스위치는 그대로 둔다', async () => {
    const { user } = settings({ [`PUT ${L}/consents`]: () => problem(503, 'UNAVAILABLE') })

    await user.click(await screen.findByRole('switch', { name: '연구 참여' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('동의를 바꾸지 못했어요')
    expect(screen.getByRole('switch', { name: '연구 참여' })).not.toBeChecked()
  })

  it('알림을 바꾸면 세 가지를 모두 보내 저장한다', async () => {
    const { api, user } = settings({
      'PUT /me/notification-preferences': (call) => json(call.body as object),
    })

    await user.click(await screen.findByRole('switch', { name: '연습을 안 한 날 저녁에 알려줘요' }))

    await waitFor(() =>
      expect(screen.getByRole('switch', { name: '연습을 안 한 날 저녁에 알려줘요' })).toBeChecked(),
    )
    expect(api.requests('PUT', '/me/notification-preferences')[0].body).toEqual({
      feedback: true,
      gift: true,
      inactivity: true,
    })
  })

  it('기록 삭제를 요청하려면 확인을 거치고, 접수되면 알려 준다', async () => {
    const { api, user } = settings({
      [`POST ${L}/deletion-requests`]: () =>
        json({ deletionRequestId: 'del-1', status: 'requested' }, { status: 202 }),
    })

    await user.click(await screen.findByRole('button', { name: /기록 삭제 요청/ }))
    const dialog = await screen.findByRole('dialog', { name: '기록 삭제를 요청할까요?' })
    await user.click(within(dialog).getByRole('button', { name: '삭제 요청' }))

    expect(await screen.findByText(/기록 삭제를 요청했어요/)).toBeInTheDocument()
    expect(api.requests('POST', `${L}/deletion-requests`)[0].body).toEqual({
      scope: 'practice_records',
      confirmation: true,
    })
  })

  it('로그아웃하면 로그인 화면으로 간다', async () => {
    const { router, user } = settings({
      'POST /auth/logout': () => new Response(null, { status: 204 }),
    })

    await user.click(await screen.findByRole('button', { name: '로그아웃' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.login))
  })
})
