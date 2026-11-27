import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Feedback, OrgLearner, ResultDetail } from '../api/types.ts'
import { therapistAssignmentPath, therapistResultPath, therapistUserPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import { todayInSeoul } from '../utils/week.ts'

const ORG = '/institutions/institution-1'

const active: OrgLearner = {
  learnerId: 'learner-1',
  institutionId: 'institution-1',
  alias: '김하늘',
  learnerType: 'child',
  status: 'active',
  learningPlan: { stage: 'stabilization', unit: 'word' },
  shareResults: false,
  revision: 1,
}

const invited: OrgLearner = {
  ...active,
  learnerId: 'learner-3',
  alias: '정서아',
  status: 'invited',
}

function result(
  attemptId: string,
  word: string,
  recordedAt: string,
  segments: Array<[string, number]>,
  options: { reason?: string } = {},
): ResultDetail {
  return {
    attemptId,
    sessionId: 'session-1',
    word,
    recordedAt,
    status: 'completed',
    assessment: {
      decision: 'x',
      summary: '',
      decisionReason: options.reason,
      lipDecision: null,
      soundDecision: null,
      segments: segments.map(([operation, confidence], index) => ({
        targetPhoneId: index + 1,
        operation,
        confidence,
      })),
    },
  }
}

const details = [
  result(
    'a1',
    '국물',
    '2026-11-24T01:00:00Z',
    [
      ['match', 1],
      ['substitution', 1],
    ],
    {},
  ),
  result(
    'a2',
    '앞',
    '2026-11-23T01:00:00Z',
    [
      ['match', 1],
      ['match', 1],
    ],
    {},
  ),
  result('a3', '밥', '2026-11-22T01:00:00Z', [['match', 1]], { reason: 'input_quality' }),
]

const stats = {
  from: '2026-11-23',
  to: '2026-11-29',
  timezone: 'Asia/Seoul',
  learners: 1,
  participating: 1,
  notPracticed: 0,
  attempts: 9,
  daily: [
    { date: '2026-11-23', attempts: 4 },
    { date: '2026-11-24', attempts: 5 },
  ],
  assignedOccurrences: 10,
  completedOccurrences: 4,
  completionRate: 0.4,
  combinedAccuracy: 0.583,
}

const thisMonth = todayInSeoul().slice(0, 7)
const sent: Feedback = {
  feedbackId: 'feedback-1',
  body: '입술을 앞으로 모으는 게 좋아졌어요.',
  attemptId: null,
  explanationId: null,
  revision: 2,
  status: 'published',
  publishedAt: `${thisMonth}-02T03:00:00.000Z`,
}
const draft: Feedback = {
  ...sent,
  feedbackId: 'feedback-2',
  body: '쓰다 만 초안',
  status: 'draft',
  publishedAt: null,
}

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': therapistContext,
    [`GET ${ORG}/learners`]: { items: [active, invited] },
    'GET /learners/learner-1': active,
    'GET /learners/learner-3': invited,
    'GET /learners/learner-1/statistics': () => json(stats),
    'GET /learners/learner-1/results': () =>
      json({
        items: details.map(({ attemptId, sessionId, word, recordedAt, status }) => ({
          attemptId,
          sessionId,
          word,
          recordedAt,
          status,
        })),
      }),
    ...Object.fromEntries(
      details.map((detail) => [
        `GET /learners/learner-1/results/${detail.attemptId}`,
        () => json(detail),
      ]),
    ),
    'GET /learners/learner-1/feedback': () => json({ items: [sent, draft] }),
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

/** 화면 위쪽과 피드백 칸에 같은 이름의 버튼이 있어서, 피드백 칸(마지막) 것을 누른다. */
function submitButton() {
  return screen.getAllByRole('button', { name: '보호자에게 보내기' }).at(-1)!
}

describe('결과·피드백 이용자 고르기', () => {
  it('이용자 목록에서 이용 중인 이용자의 "결과 보기"를 누르면 그 이용자의 결과·피드백으로 간다', async () => {
    const { router, user } = open('/therapist/users', {
      'GET /learners/learner-1/assignments': { items: [] },
    })

    expect(screen.queryByRole('link', { name: '정서아 결과 보기' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('link', { name: '김하늘 결과 보기' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistResultPath('learner-1')),
    )
  })
})

describe('결과·피드백', () => {
  it('이용자 탭으로 개요·과제에 이용자를 다시 고르지 않고 갈 수 있고, 이용자 목록으로 돌아갈 수 있다', async () => {
    const { router, user } = open(therapistResultPath('learner-1'))

    const tabs = within(await screen.findByRole('navigation', { name: '이용자 정보' }))
    expect(tabs.getByText('결과·피드백')).toHaveAttribute('aria-current', 'page')
    // 참고용 안내는 탭과 지표 사이에 떠 있지 않고 안내 칸에 담긴다.
    expect(
      screen.getByText(/참고용 · 의료적 진단이 아니에요/).closest('.results__notice'),
    ).not.toBeNull()
    expect(tabs.getByRole('link', { name: '과제' })).toHaveAttribute(
      'href',
      therapistAssignmentPath('learner-1'),
    )
    await user.click(screen.getByRole('link', { name: '← 이용자 목록' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/therapist/users'))
  })

  it('이번 주 요약을 서버 값으로 보여 준다', async () => {
    open(therapistResultPath('learner-1'))

    const tiles = await screen.findByRole('region', { name: '이번 주 요약' })
    expect(within(tiles).getByText('2일')).toBeInTheDocument()
    expect(within(tiles).getByText('이번 주 연습 9회')).toBeInTheDocument()
    expect(within(tiles).getByText('58%')).toBeInTheDocument()
    expect(within(tiles).getByText('40%')).toBeInTheDocument()
    expect(within(tiles).getByText('4 / 10번')).toBeInTheDocument()
    // 보낸 피드백만 센다(초안은 제외).
    await waitFor(() => expect(within(tiles).getByText('1건')).toBeInTheDocument())
  })

  it('최근 연습 결과를 단어별 표로 모아 보여 준다', async () => {
    open(therapistResultPath('learner-1'))

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    // 가장 최근에 연습한 단어가 앞에 온다.
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      '국물',
      '앞',
      '밥',
    ])
    const cells = within(rows[0])
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
    // 입술·소리를 나눈 칸 없이 모두 맞은 비율만 있다.
    expect(cells).toEqual(['1번', '50%', '연습을 권장해요'])
    expect(within(table).queryByRole('columnheader', { name: '입술 맞음' })).not.toBeInTheDocument()
    expect(within(table).queryByRole('columnheader', { name: '소리 맞음' })).not.toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: '모두 맞은 비율' })).toBeInTheDocument()
    expect(within(rows[1]).getByText('목표에 가까워요')).toBeInTheDocument()
    // 입력 품질 때문에 판단하지 못한 단어는 비율 대신 줄표와 안내를 보여 준다.
    expect(within(rows[2]).getByText('판단하기 어려워요')).toBeInTheDocument()
    expect(screen.getByText(/점수가 아니라 비율이에요/)).toBeInTheDocument()
  })

  it('결과 한 건을 받지 못해도 나머지로 표를 보여 준다', async () => {
    open(therapistResultPath('learner-1'), {
      'GET /learners/learner-1/results/a2': () => problem(500, 'INTERNAL_ERROR'),
    })

    const table = await screen.findByRole('table')
    expect(within(table).queryByText('앞')).not.toBeInTheDocument()
    expect(within(table).getByText('국물')).toBeInTheDocument()
  })

  it('연습 결과가 없으면 안내한다', async () => {
    open(therapistResultPath('learner-1'), {
      'GET /learners/learner-1/results': { items: [] },
    })

    expect(await screen.findByText('아직 연습 결과가 없어요')).toBeInTheDocument()
  })

  it('최근 보낸 피드백에는 보낸 것만 넣고, 초안은 따로 접어 둔다', async () => {
    open(therapistResultPath('learner-1'))

    const sentItem = await screen.findByText('입술을 앞으로 모으는 게 좋아졌어요.')
    const recent = sentItem.closest('ul') as HTMLElement
    expect(within(recent).queryByText(/쓰다 만 초안/)).not.toBeInTheDocument()
    expect(screen.getByText('보내지 않은 초안 1개')).toBeInTheDocument()
  })

  it('보내지 않은 초안을 불러와 새로 만들지 않고 그 초안을 보낸다', async () => {
    const { api, user } = open(therapistResultPath('learner-1'), {
      'POST /feedback/feedback-2/publish': () => json({ ...sent, feedbackId: 'feedback-2' }),
    })

    await user.click(await screen.findByText('보내지 않은 초안 1개'))
    await user.click(screen.getByRole('button', { name: /불러오기 · 쓰다 만 초안/ }))
    expect(screen.getByLabelText(/보호자에게 보낼 글/)).toHaveValue('쓰다 만 초안')
    await user.click(submitButton())

    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    expect(api.requests('POST', '/learners/learner-1/feedback')).toHaveLength(0)
    expect(api.requests('POST', '/feedback/feedback-2/publish')).toHaveLength(1)
  })

  it('쓰던 글이 있으면 초안을 불러와 덮어쓰지 못한다', async () => {
    const { user } = open(therapistResultPath('learner-1'))

    await screen.findByText('입술을 앞으로 모으는 게 좋아졌어요.')
    await user.type(screen.getByLabelText(/보호자에게 보낼 글/), '쓰고 있던 글')
    await user.click(screen.getByText('보내지 않은 초안 1개'))

    expect(screen.getByRole('button', { name: /불러오기 · 쓰다 만 초안/ })).toBeDisabled()
  })

  it('결과 공유가 꺼진 이용자에게는 보낼 수 없다고 보내기 전에 알려 준다', async () => {
    open(therapistResultPath('learner-1'), {
      'GET /learners/learner-1': { ...active, shareResults: false },
    })

    expect(
      await screen.findByText(/결과 공유가 꺼져 있어서 지금은 보호자에게 보낼 수 없어요/),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '이용자 상세로 가기' })).toHaveAttribute(
      'href',
      therapistUserPath('learner-1'),
    )
  })

  it('결과 공유가 켜져 있으면 그 안내는 없다', async () => {
    open(therapistResultPath('learner-1'), {
      'GET /learners/learner-1': { ...active, shareResults: true },
    })

    await screen.findByText('입술을 앞으로 모으는 게 좋아졌어요.')
    expect(screen.queryByText(/결과 공유가 꺼져 있어서/)).not.toBeInTheDocument()
  })

  it('피드백을 써서 만들고 보낸 뒤, 보낸 목록을 다시 불러온다', async () => {
    let published = false
    const { api, user } = open(therapistResultPath('learner-1'), {
      'GET /learners/learner-1/feedback': () => json({ items: published ? [sent] : [] }),
      'POST /learners/learner-1/feedback': () => json(draft, { status: 201 }),
      'POST /feedback/feedback-2/publish': () => {
        published = true
        return json({ ...sent, feedbackId: 'feedback-2' })
      },
    })
    await screen.findByText('아직 보낸 피드백이 없어요.')

    // 비어 있으면 보낼 수 없다.
    expect(submitButton()).toBeDisabled()
    await user.type(screen.getByLabelText(/보호자에게 보낼 글/), '  입술을 모아 주세요. ')
    await user.click(submitButton())

    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    const [created] = api.requests('POST', '/learners/learner-1/feedback')
    expect(created.body).toEqual({ body: '입술을 모아 주세요.' })
    expect(created.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    const [publish] = api.requests('POST', '/feedback/feedback-2/publish')
    expect(publish.body).toEqual({ revision: 2 })
    expect(await screen.findByText('입술을 앞으로 모으는 게 좋아졌어요.')).toBeInTheDocument()
    expect(screen.getByLabelText(/보호자에게 보낼 글/)).toHaveValue('')
  })

  it('초안을 만든 뒤 보내기에 실패하면, 다시 눌렀을 때 새로 만들지 않고 그 초안을 보낸다', async () => {
    let attempts = 0
    const { api, user } = open(therapistResultPath('learner-1'), {
      'POST /learners/learner-1/feedback': () => json(draft, { status: 201 }),
      'POST /feedback/feedback-2/publish': () => {
        attempts += 1
        return attempts === 1
          ? problem(503, 'SERVICE_UNAVAILABLE', '서버가 바빠요.')
          : json({ ...sent, feedbackId: 'feedback-2' })
      },
    })
    await screen.findByText('입술을 앞으로 모으는 게 좋아졌어요.')
    await user.type(screen.getByLabelText(/보호자에게 보낼 글/), '입술을 모아 주세요.')

    await user.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('서버가 바빠요.')
    expect(screen.getByLabelText(/보호자에게 보낼 글/)).toHaveValue('입술을 모아 주세요.')

    await user.click(submitButton())
    expect(await screen.findByRole('status')).toHaveTextContent('보호자에게 보냈어요')
    expect(api.requests('POST', '/learners/learner-1/feedback')).toHaveLength(1)
    expect(api.requests('POST', '/feedback/feedback-2/publish')).toHaveLength(2)
  })

  it('위쪽 "보호자에게 보내기"도 피드백 칸과 같은 글을 보낸다', async () => {
    const { api, user } = open(therapistResultPath('learner-1'), {
      'POST /learners/learner-1/feedback': () => json(draft, { status: 201 }),
      'POST /feedback/feedback-2/publish': () => json({ ...sent, feedbackId: 'feedback-2' }),
    })
    const top = (await screen.findAllByRole('button', { name: '보호자에게 보내기' }))[0]
    expect(top).toBeDisabled()

    await user.type(screen.getByLabelText(/보호자에게 보낼 글/), '거울 앞에서 같이 해 주세요.')
    expect(screen.getByText('16 / 2000')).toBeInTheDocument()
    await user.click(top)

    await waitFor(() =>
      expect(api.requests('POST', '/feedback/feedback-2/publish')).toHaveLength(1),
    )
    expect(api.requests('POST', '/learners/learner-1/feedback')[0].body).toEqual({
      body: '거울 앞에서 같이 해 주세요.',
    })
  })

  it('이용 중이 아닌 이용자는 결과 대신 안내한다', async () => {
    open(therapistResultPath('learner-3'))

    expect(await screen.findByText('아직 볼 결과가 없어요')).toBeInTheDocument()
  })

  it('없는 이용자면 찾을 수 없다고 알려 준다', async () => {
    open(therapistResultPath('learner-9'), {
      'GET /learners/learner-9': () => problem(404, 'NOT_FOUND'),
    })

    expect(await screen.findByText('찾을 수 없는 이용자예요')).toBeInTheDocument()
  })

  it('이용자 상세에서 이용 중인 이용자는 "결과·피드백"으로 들어갈 수 있다', async () => {
    const { router, user } = open(therapistUserPath('learner-1'))

    // 왼쪽 메뉴에도 같은 이름의 링크가 있어서, 이 이용자의 결과로 가는 링크를 찾는다.
    const link = await waitFor(() => {
      const found = screen
        .getAllByRole('link', { name: '결과·피드백' })
        .find((item) => item.getAttribute('href')?.endsWith('/learner-1'))
      if (!found) throw new Error('이용자 상세의 결과·피드백 링크가 아직 없어요.')
      return found
    })
    await user.click(link)

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistResultPath('learner-1')),
    )
  })
})
