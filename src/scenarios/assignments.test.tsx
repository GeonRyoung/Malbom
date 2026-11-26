import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ContentSummary, OrgLearner } from '../api/types.ts'
import { therapistAssignmentPath, therapistUserPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { session, therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import { addDays, formatMonthDayWeekday, todayInSeoul } from '../utils/week.ts'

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
  learningPlan: { stage: 'establishment' },
}

function content(id: string, practiceText: string, categoryId: string, pronunciationText?: string) {
  return {
    id,
    revision: 1,
    categoryId,
    kind: 'word',
    difficulty: 'beginner',
    practiceText,
    pronunciationText: pronunciationText ?? null,
    summary: '',
    estimatedSeconds: 30,
    sortOrder: 0,
  } satisfies ContentSummary
}

const categories = {
  items: [
    { id: 'cat-1', code: 'nasal', name: '비음화', description: '', sortOrder: 0 },
    { id: 'cat-2', code: 'final', name: '받침', description: '', sortOrder: 1 },
  ],
}

const contents = [
  content('content-1', '국물', 'cat-1', '궁물'),
  content('content-2', '앞', 'cat-1', '압'),
  content('content-3', '밥', 'cat-2'),
]

const created = {
  assignmentId: 'assignment-1',
  learnerId: 'learner-1',
  status: 'assigned',
  revision: 1,
  contentIds: ['content-1', 'content-2'],
  dueDate: '2026-12-01',
  repetitionsPerDay: 1,
  rewardPolicy: { stickersPerCompletion: 1 },
}

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': therapistContext,
    [`GET ${ORG}/learners`]: { items: [active, invited] },
    'GET /learners/learner-1': active,
    'GET /learners/learner-3': invited,
    'GET /content-categories': categories,
    'GET /contents': () =>
      json({ items: contents, page: { page: 1, pageSize: 100, totalItems: 3, totalPages: 1 } }),
    'GET /learners/learner-1/statistics': () =>
      json({
        from: '2026-01-01',
        to: '2026-01-07',
        timezone: 'Asia/Seoul',
        learners: 1,
        participating: 0,
        notPracticed: 1,
        attempts: 0,
        daily: [],
        assignedOccurrences: 0,
        completedOccurrences: 0,
        completionRate: null,
      }),
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

describe('과제를 배정할 이용자 고르기', () => {
  it('이용 중인 이용자만 보여 주고, 누르면 그 이용자의 배정 화면으로 간다', async () => {
    const { router, user } = open('/therapist/assignments')

    const link = await screen.findByRole('link', { name: /김하늘/ })
    expect(screen.queryByText('정서아')).not.toBeInTheDocument()
    await user.click(link)

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistAssignmentPath('learner-1')),
    )
    expect(await screen.findByRole('heading', { name: '소리·단어 고르기' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '취소' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/therapist/assignments'))
  })
})

describe('과제 배정', () => {
  it('직접 입력한 문장과 최소대립쌍 단어를 선택한 순서로 배정한다', async () => {
    const { api, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })
    const field = await screen.findByLabelText('단어·문장 직접 입력')
    await user.type(field, '  새 모자를 써요  ')
    await user.click(screen.getByRole('button', { name: '과제에 추가' }))
    await user.click(screen.getByRole('radio', { name: '평음·격음·경음' }))
    await user.click(screen.getByRole('radio', { name: '불 ↔ 풀 ↔ 뿔' }))
    await user.click(screen.getByRole('checkbox', { name: '풀 [풀]' }))
    expect(screen.getByText('새 모자를 써요 · 풀')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '배정하기' }))
    await waitFor(() =>
      expect(api.requests('POST', '/learners/learner-1/assignments')[0]?.body).toMatchObject({
        targets: [{ customText: '새 모자를 써요' }, { catalogKey: 'pul' }],
      }),
    )
  })
  it('단어를 고르고 설정을 정해 배정한다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })

    expect(await screen.findByText('김하늘 · 안정화 · 단어 단계')).toBeInTheDocument()
    // 아무것도 고르지 않았으면 배정할 수 없다.
    expect(screen.getByRole('button', { name: '배정하기' })).toBeDisabled()

    await user.click(await screen.findByRole('checkbox', { name: '국물 [궁물]' }))
    await user.click(screen.getByRole('checkbox', { name: '앞 [압]' }))
    expect(screen.getByText('2개 선택')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '14일' }))
    await user.click(screen.getByRole('button', { name: '하루 연습 횟수 늘리기' }))
    await user.click(screen.getByRole('button', { name: '하루 연습 횟수 늘리기' }))
    await user.type(screen.getByLabelText(/치료사 지시/), '  입술을 먼저 모아요. ')
    await user.click(screen.getByRole('radio', { name: '구' }))

    // 미리보기가 고른 내용을 그대로 보여 준다.
    const preview = screen.getByRole('complementary', { name: '아이 아이패드 미리보기' })
    expect(within(preview).getByText('국물 · 앞')).toBeInTheDocument()
    expect(within(preview).getByText('“입술을 먼저 모아요.”')).toBeInTheDocument()
    expect(within(preview).getByText(/하루 3번/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '배정하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    const [request] = api.requests('POST', '/learners/learner-1/assignments')
    expect(request.body).toEqual({
      contentIds: ['content-1', 'content-2'],
      targetPhones: [],
      unit: 'phrase',
      dueDate: addDays(todayInSeoul(), 14),
      repetitionsPerDay: 3,
      instruction: '입술을 먼저 모아요.',
      feedbackOrder: 'lip_then_sound',
    })
    expect(request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(request.headers.get('X-CSRF-Token')).toBeTruthy()
    // 이용자 상세로 돌아오면 배정했다고 알려 준다.
    expect(await screen.findByText(/과제를 배정했어요/)).toBeInTheDocument()
  })

  it('마감일은 기간(기본 7일)에 맞춰 보여 주고, 연습 단위는 이용자의 현재 단위로 시작한다', async () => {
    open(therapistAssignmentPath('learner-1'))

    const due = formatMonthDayWeekday(addDays(todayInSeoul(), 7))
    expect(await screen.findAllByText(`마감 ${due}`)).not.toHaveLength(0)
    expect(screen.getByRole('radio', { name: '7일' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '단어' })).toBeChecked()
  })

  it('분류를 누르면 그 분류의 단어만 보여 준다', async () => {
    const { user } = open(therapistAssignmentPath('learner-1'))

    await screen.findByRole('checkbox', { name: '국물 [궁물]' })
    await user.click(screen.getByRole('radio', { name: '받침' }))

    expect(screen.getByRole('checkbox', { name: '밥' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: '앞 [압]' })).not.toBeInTheDocument()
  })

  it('하루 연습 횟수는 1~30번 안에서만 바꾼다', async () => {
    const { user } = open(therapistAssignmentPath('learner-1'))

    await screen.findByText('1번씩')
    expect(screen.getByRole('button', { name: '하루 연습 횟수 줄이기' })).toBeDisabled()
    for (let count = 0; count < 29; count += 1) {
      await user.click(screen.getByRole('button', { name: '하루 연습 횟수 늘리기' }))
    }
    expect(screen.getByText('30번씩')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '하루 연습 횟수 늘리기' })).toBeDisabled()
  })

  it('실패하면 안내하고 화면에 머무르며, 같은 내용을 다시 보낼 때는 같은 키를 쓴다', async () => {
    let attempts = 0
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => {
        attempts += 1
        return attempts === 1
          ? problem(503, 'SERVICE_UNAVAILABLE', '서버가 바빠요.')
          : json(created, { status: 201 })
      },
    })
    await user.click(await screen.findByRole('checkbox', { name: '국물 [궁물]' }))

    await user.click(screen.getByRole('button', { name: '배정하기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('서버가 바빠요.')
    expect(router.state.location.pathname).toBe(therapistAssignmentPath('learner-1'))

    await user.click(screen.getByRole('button', { name: '배정하기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    const [first, second] = api.requests('POST', '/learners/learner-1/assignments')
    expect(second.headers.get('Idempotency-Key')).toBe(first.headers.get('Idempotency-Key'))
  })

  it('서버가 고른 단어를 거절하면 그 이유를 알려 준다', async () => {
    const { user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => problem(422, 'CONTENT_INVALID'),
    })
    await user.click(await screen.findByRole('checkbox', { name: '국물 [궁물]' }))
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('지금은 쓸 수 없는 것이 있어요')
  })

  it('이용 중이 아닌 이용자에게는 배정 화면 대신 안내한다', async () => {
    open(therapistAssignmentPath('learner-3'))

    expect(await screen.findByText('아직 과제를 배정할 수 없어요')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '배정하기' })).not.toBeInTheDocument()
  })

  it('없는 이용자면 찾을 수 없다고 알려 준다', async () => {
    open(therapistAssignmentPath('learner-9'), {
      'GET /learners/learner-9': () => problem(404, 'NOT_FOUND'),
    })

    expect(await screen.findByText('찾을 수 없는 이용자예요')).toBeInTheDocument()
  })

  it('이용자 상세에서 이용 중인 이용자는 "과제 배정"으로 들어갈 수 있다', async () => {
    const { router, user } = open(therapistUserPath('learner-1'))

    await user.click(await screen.findByRole('link', { name: '과제 배정' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistAssignmentPath('learner-1')),
    )
  })
})

it('연결된 아이가 오늘의 자유 문장 과제를 열면 배정에 연결된 세션을 만든다', async () => {
  const user = userEvent.setup()
  const material = { ...session.content, practiceText: '새 모자를 써요', kind: 'sentence' }
  const api = mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': {
      learnerId: 'learner-1',
      alias: '아이',
      csrfToken: 'csrf-device',
    },
    'GET /learners/learner-1/today': {
      assignments: [
        {
          id: 'task-1',
          instruction: '또박또박 읽어요',
          repetitionsPerDay: 2,
          materials: [material],
        },
      ],
    },
    'POST /practice-sessions': () => json({ ...session, content: material }, { status: 201 }),
    'GET /practice-sessions/session-1': { ...session, content: material, assignmentId: 'task-1' },
  })
  renderApp('/kid')
  await user.click(await screen.findByRole('link', { name: '새 모자를 써요 과제 시작' }))
  expect(await screen.findByRole('heading', { name: '새 모자를 써요' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '말하기 시작' }))
  await waitFor(() =>
    expect(api.requests('POST', '/practice-sessions')[0]?.body).toEqual({
      contentId: material.contentId,
      contentRevision: material.contentRevision,
      assignmentId: 'task-1',
    }),
  )
})
