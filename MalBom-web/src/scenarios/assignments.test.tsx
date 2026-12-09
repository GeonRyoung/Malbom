import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ContentSummary, OrgLearner } from '../api/types.ts'
import { therapistAssignmentPath, therapistResultPath, therapistUserPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { therapistContext, user as account } from '../test/fixtures.ts'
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
    'GET /learners/learner-1/assignments': { items: [] },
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
  it('이용자 목록에서 이용 중인 이용자의 "과제 배정"을 누르면 그 이용자의 배정 화면으로 간다', async () => {
    const { router, user } = open('/therapist/users')

    expect(screen.queryByRole('link', { name: '정서아 과제 배정' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('link', { name: '김하늘 과제 배정' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(therapistAssignmentPath('learner-1')),
    )
    expect(await screen.findByRole('heading', { name: '소리·단어 고르기' })).toBeInTheDocument()
  })
})

describe('이미 과제를 받은 이용자', () => {
  const inAWeek = addDays(todayInSeoul(), 7)
  const running = {
    id: 'assignment-0',
    learnerId: 'learner-1',
    kind: 'assignment',
    status: 'assigned',
    revision: 1,
    createdAt: '2026-11-20T00:00:00.000Z',
    contentIds: ['content-1'],
    completedContentIds: [],
    dueDate: inAWeek,
    repetitionsPerDay: 2,
  }
  const withRunning = {
    'GET /learners/learner-1/assignments': {
      items: [
        running,
        // 마감이 지난 과제와 해제한 과제는 진행 중으로 세지 않는다.
        { ...running, id: 'assignment-old', dueDate: '2020-01-01' },
        { ...running, id: 'assignment-canceled', status: 'canceled' },
      ],
    },
    'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
  }

  it('배정 화면 위쪽에 진행 중인 과제를 먼저 보여 준다', async () => {
    open(therapistAssignmentPath('learner-1'), withRunning)

    const notice = await screen.findByRole('region', { name: '이미 진행 중인 과제가 1개 있어요' })
    expect(within(notice).getByText('단어 1개')).toBeInTheDocument()
    expect(within(notice).getByText(/하루 2번/)).toBeInTheDocument()
    expect(within(notice).getByText(/스티커는 하루에/)).toBeInTheDocument()
  })

  it('진행 중인 과제가 없으면 안내를 보여 주지 않고 바로 배정한다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })

    await user.click(await screen.findByRole('checkbox', { name: '밥' }))
    expect(screen.queryByRole('region', { name: /이미 진행 중인 과제/ })).not.toBeInTheDocument()
    // 데스크탑 화면이라 작은(40px) 버튼을 쓴다.
    expect(screen.getByRole('button', { name: '배정하기' })).toHaveClass('btn--md')
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    expect(api.requests('POST', '/learners/learner-1/assignments')).toHaveLength(1)
  })

  it('"배정하기"를 누르면 먼저 한 번 더 묻고, 돌아가기를 누르면 배정하지 않는다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), withRunning)

    await user.click(await screen.findByRole('checkbox', { name: '밥' }))
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    const dialog = await screen.findByRole('dialog', { name: '이미 진행 중인 과제가 있어요' })
    expect(api.requests('POST', '/learners/learner-1/assignments')).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: '돌아가기' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.requests('POST', '/learners/learner-1/assignments')).toHaveLength(0)
    expect(router.state.location.pathname).toBe(therapistAssignmentPath('learner-1'))
  })

  it('"추가로 배정하기"를 누르면 그때 배정한다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), withRunning)

    await user.click(await screen.findByRole('checkbox', { name: '밥' }))
    await user.click(screen.getByRole('button', { name: '배정하기' }))
    const dialog = await screen.findByRole('dialog', { name: '이미 진행 중인 과제가 있어요' })
    await user.click(within(dialog).getByRole('button', { name: '추가로 배정하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    expect(api.requests('POST', '/learners/learner-1/assignments')).toHaveLength(1)
  })

  it('이미 배정된 단어를 또 고르면 그 단어를 알려 준다', async () => {
    const { user } = open(therapistAssignmentPath('learner-1'), withRunning)

    await user.click(await screen.findByRole('checkbox', { name: '국물 [궁물]' }))
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    const dialog = await screen.findByRole('dialog', { name: '이미 진행 중인 과제가 있어요' })
    expect(within(dialog).getByText('이미 배정된 단어가 들어 있어요')).toBeInTheDocument()
    expect(within(dialog).getByText('국물')).toBeInTheDocument()
    // 진행 중인 과제도 창 안에서 함께 보여 준다.
    expect(within(dialog).getByText('단어 1개')).toBeInTheDocument()
  })

  it('진행 중인 과제를 불러오지 못해도 배정은 할 수 있고, 확인하지 못했다고 알려 준다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'GET /learners/learner-1/assignments': () => problem(503, 'SERVICE_UNAVAILABLE'),
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })

    expect(await screen.findByText(/진행 중인 과제를 확인하지 못했어요/)).toBeInTheDocument()
    await user.click(await screen.findByRole('checkbox', { name: '밥' }))
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    expect(api.requests('POST', '/learners/learner-1/assignments')).toHaveLength(1)
  })

  it('진행 중인 과제가 3개 이상이면 2개만 풀어서 보여 주고 나머지는 개수로 알린다', async () => {
    open(therapistAssignmentPath('learner-1'), {
      'GET /learners/learner-1/assignments': {
        items: ['a', 'b', 'c'].map((id) => ({ ...running, id: `assignment-${id}` })),
      },
    })

    const notice = await screen.findByRole('region', { name: '이미 진행 중인 과제가 3개 있어요' })
    expect(within(notice).getAllByText('단어 1개')).toHaveLength(2)
    expect(within(notice).getByText('외 1개 더 있어요')).toBeInTheDocument()
  })

  it('확인 창에서는 안전한 "돌아가기"가 주 버튼이다', async () => {
    const { user } = open(therapistAssignmentPath('learner-1'), withRunning)

    await user.click(await screen.findByRole('checkbox', { name: '밥' }))
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    const dialog = await screen.findByRole('dialog', { name: '이미 진행 중인 과제가 있어요' })
    expect(within(dialog).getByRole('button', { name: '돌아가기' })).toHaveClass('btn--primary')
    expect(within(dialog).getByRole('button', { name: '추가로 배정하기' })).toHaveClass(
      'btn--secondary',
    )
  })
})

describe('이용자 화면 사이 오가기', () => {
  it('과제 배정 화면에서 탭으로 결과·피드백에 이용자를 다시 고르지 않고 간다', async () => {
    const { router, user } = open(therapistAssignmentPath('learner-1'))

    const tabs = within(await screen.findByRole('navigation', { name: '이용자 정보' }))
    expect(tabs.getByText('과제')).toHaveAttribute('aria-current', 'page')
    expect(tabs.getByRole('link', { name: '개요' })).toHaveAttribute(
      'href',
      therapistUserPath('learner-1'),
    )
    expect(tabs.getByRole('link', { name: '결과·피드백' })).toHaveAttribute(
      'href',
      therapistResultPath('learner-1'),
    )
    await user.click(tabs.getByRole('link', { name: '개요' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
  })

  it('"← 이용자 목록"으로 다른 이용자를 고르러 돌아간다', async () => {
    const { router, user } = open(therapistAssignmentPath('learner-1'))

    await user.click(await screen.findByRole('link', { name: '← 이용자 목록' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/therapist/users'))
  })
})

describe('과제 배정', () => {
  it('단어가 많으면 처음에는 일부만 보여 주고, 더보기를 누르면 아래로 더 펼친다', async () => {
    const many = Array.from({ length: 20 }, (_, index) =>
      content(`content-${index + 1}`, `단어${index + 1}`, 'cat-1'),
    )
    const { user } = open(therapistAssignmentPath('learner-1'), {
      'GET /contents': () =>
        json({ items: many, page: { page: 1, pageSize: 100, totalItems: 20, totalPages: 1 } }),
    })

    expect(await screen.findByRole('checkbox', { name: '단어1' })).toBeInTheDocument()
    expect(screen.getAllByRole('checkbox')).toHaveLength(8)
    expect(screen.queryByRole('checkbox', { name: '단어9' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '더보기 (12개 더)' }))
    expect(screen.getAllByRole('checkbox')).toHaveLength(16)
    expect(screen.getByRole('checkbox', { name: '단어9' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '더보기 (4개 더)' }))
    expect(screen.getAllByRole('checkbox')).toHaveLength(20)
    // 다 펼치면 버튼이 사라진다.
    expect(screen.queryByRole('button', { name: /더보기/ })).not.toBeInTheDocument()
  })

  it('단어를 고르고 설정을 정해 배정한다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })

    expect(await screen.findByRole('heading', { level: 1, name: '김하늘' })).toBeInTheDocument()
    expect(screen.getByText('안정화 · 단어 단계')).toBeInTheDocument()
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

  it('목록 단어와 자유 단어·문장을 함께 배정하고 입력 중인 마지막 문장도 포함한다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })
    const input = await screen.findByRole('textbox', { name: '자유 단어·문장' })
    await user.type(input, '토끼{Enter}')
    await user.click(screen.getByRole('checkbox', { name: '국물 [궁물]' }))
    await user.type(input, '  토끼가  풀을 먹어요.  ')
    const preview = screen.getByRole('complementary', { name: '아이 아이패드 미리보기' })
    expect(within(preview).getByText('토끼 · 국물 · 토끼가 풀을 먹어요.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '배정하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    expect(api.requests('POST', '/learners/learner-1/assignments')[0].body).toMatchObject({
      targets: [
        { customText: '토끼' },
        { contentId: 'content-1' },
        { customText: '토끼가 풀을 먹어요.' },
      ],
    })
  })

  it('직접 입력한 문구만 배정할 수 있고, 중복 문구와 잘못된 입력은 전송하지 않는다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })
    const input = await screen.findByRole('textbox', { name: '자유 단어·문장' })
    const add = screen.getByRole('button', { name: '추가' })
    const submit = screen.getByRole('button', { name: '배정하기' })
    await user.type(input, '밥을 먹어요.')
    await user.click(add)
    await user.type(input, '밥을  먹어요.')
    await user.click(add)
    expect(input).toHaveAccessibleDescription('이미 추가한 문구예요.')
    await user.clear(input)
    await user.type(input, 'ABC')
    await user.click(submit)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(api.requests('POST', '/learners/learner-1/assignments')).toHaveLength(0)
    await user.clear(input)
    await user.click(screen.getByRole('button', { name: '밥을 먹어요. 삭제' }))
    expect(submit).toBeDisabled()
    await user.type(input, '밖에 나가요.')
    await user.click(submit)

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    expect(api.requests('POST', '/learners/learner-1/assignments')[0].body).toMatchObject({
      targets: [{ customText: '밖에 나가요.' }],
    })
  })

  it('분류를 누르면 그 분류의 단어만 보여 준다', async () => {
    const { user } = open(therapistAssignmentPath('learner-1'))

    await screen.findByRole('checkbox', { name: '국물 [궁물]' })
    // 전체를 볼 때는 단어마다 분류가 보이고, 분류를 하나 고르면 같은 말이라 숨긴다.
    expect(screen.getByRole('radio', { name: '전체' })).toBeChecked()
    expect(document.querySelectorAll('.assign__word-tag').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('radio', { name: '받침' }))
    expect(document.querySelectorAll('.assign__word-tag')).toHaveLength(0)

    expect(screen.getByRole('checkbox', { name: '밥' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: '앞 [압]' })).not.toBeInTheDocument()
  })

  it('서버에 연습 콘텐츠가 없으면 앱에 정해 둔 단어를 소리 종류별로 고르게 하고, 단어 키로 배정한다', async () => {
    const { api, router, user } = open(therapistAssignmentPath('learner-1'), {
      'GET /content-categories': { items: [] },
      'GET /practice-catalog': {
        categories: [
          { id: 'contrast', name: '입술' },
          { id: 'sibilant', name: 'ㅅ / ㅆ' },
        ],
        words: [
          { id: 'server-bul', text: '불', pron: '불', category: 'contrast' },
          { id: 'pul', text: '풀', pron: '풀', category: 'contrast' },
        ],
      },
      'GET /contents': () =>
        json({ items: [], page: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 } }),
      'POST /learners/learner-1/assignments': () => json(created, { status: 201 }),
    })

    // 비어 있다는 안내 대신 단어와 소리 종류가 나온다.
    await user.click(await screen.findByRole('checkbox', { name: '불' }))
    expect(screen.queryByText('고를 수 있는 단어가 아직 없어요.')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'ㅅ / ㅆ' })).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: '풀' }))
    expect(screen.getByText('2개 선택')).toBeInTheDocument()

    // 소리 종류를 누르면 그 종류의 단어만 보인다.
    await user.click(screen.getByRole('radio', { name: 'ㅅ / ㅆ' }))
    expect(screen.queryByRole('checkbox', { name: '불' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '배정하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(therapistUserPath('learner-1')))
    const [request] = api.requests('POST', '/learners/learner-1/assignments')
    expect(request.body).toMatchObject({
      targets: [{ catalogKey: 'server-bul' }, { catalogKey: 'pul' }],
      targetPhones: [],
      unit: 'word',
    })
    expect(request.body).not.toHaveProperty('contentIds')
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
