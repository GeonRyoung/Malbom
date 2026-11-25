import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrgContext, OrgLearner, UsageView } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import { addMonths } from '../utils/percent.ts'
import { todayInSeoul } from '../utils/week.ts'

const saved = vi.hoisted(() => ({ calls: [] as Array<{ blob: Blob; filename: string }> }))
vi.mock('../utils/download.ts', () => ({
  saveBlob: (blob: Blob, filename: string) => saved.calls.push({ blob, filename }),
}))

const ORG = '/institutions/institution-1'
const thisMonth = todayInSeoul().slice(0, 7)

function learner(id: string, alias: string, status: string): OrgLearner {
  return {
    learnerId: id,
    institutionId: 'institution-1',
    alias,
    learnerType: 'child',
    status,
    learningPlan: { stage: 'stabilization', unit: 'word' },
    shareResults: false,
    revision: 1,
  }
}

const learners = [
  learner('learner-1', '김하늘', 'active'),
  learner('learner-2', '박도윤', 'active'),
  learner('learner-3', '정서아', 'invited'),
  learner('learner-4', '한지우', 'archived'),
  learner('learner-5', '오현수', 'deletion_requested'),
]

function usage(overrides: Partial<UsageView> = {}): UsageView {
  return {
    from: `${thisMonth}-01`,
    to: `${thisMonth}-30`,
    timezone: 'Asia/Seoul',
    learners: 8,
    participating: 7,
    notPracticed: 1,
    attempts: 40,
    daily: [
      { date: `${thisMonth}-02`, attempts: 4 },
      { date: `${thisMonth}-03`, attempts: 6 },
    ],
    assignedOccurrences: 24,
    completedOccurrences: 17,
    completionRate: 0.72,
    initialAssessments: 8,
    finalAssessments: 5,
    combinedAccuracy: 0.583,
    ...overrides,
  }
}

const report = {
  summary: usage(),
  nextGoals: [
    { learnerId: 'learner-1', alias: '김하늘', nextGoal: '안정화 · 단어 → 구로 올리기' },
    { learnerId: 'learner-2', alias: '박도윤', nextGoal: '받침 ㅇ을 단어에서 더 연습' },
  ],
  notice: '연습 기록 요약이며 진단 결과가 아닙니다.',
}

const subscription = {
  plan: 'pilot',
  seatsUsed: 8,
  seatsIncluded: 10,
  estimate: null,
  currency: 'KRW',
  requestedPlan: null,
  revision: 3,
}

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}, context?: OrgContext) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': context ?? therapistContext,
    [`GET ${ORG}/learners`]: () => json({ items: learners }),
    [`GET ${ORG}/reports/monthly`]: (call) =>
      json(
        call.query.get('month') === thisMonth
          ? report
          : { ...report, summary: usage({ participating: 6 }), nextGoals: [] },
      ),
    'GET /learners/learner-1/statistics': () => json(usage({ learners: 1, attempts: 12 })),
    'GET /learners/learner-2/statistics': () =>
      json(usage({ learners: 1, attempts: 3, initialAssessments: 0, finalAssessments: 0 })),
    [`GET ${ORG}/subscription`]: () => json(subscription),
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

beforeEach(() => {
  saved.calls.length = 0
})

describe('결과 보고서', () => {
  it('이번 달 요약을 서버 값으로 보여 주고 지난달과 비교한다', async () => {
    open(PATHS.therapistReports)

    const tiles = await screen.findByRole('region', { name: /요약/ })
    expect(within(tiles).getByText('7 / 8명')).toBeInTheDocument()
    await waitFor(() =>
      expect(within(tiles).getByText('지난달보다 1명 늘었어요')).toBeInTheDocument(),
    )
    expect(within(tiles).getByText('58%')).toBeInTheDocument()
    expect(within(tiles).getByText('72%')).toBeInTheDocument()
    expect(within(tiles).getByText('배정 24회 중 17회')).toBeInTheDocument()
    expect(within(tiles).getByText('5 / 8명')).toBeInTheDocument()
    expect(within(tiles).getByText('시작 평가 8명 완료')).toBeInTheDocument()
  })

  it('이용자별 이번 달 연습을 표로 보여 준다', async () => {
    open(PATHS.therapistReports)

    const table = await screen.findByRole('table')
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3))
    const first = within(table).getAllByRole('row')[1].querySelectorAll('th,td')
    expect([...first].map((cell) => cell.textContent)).toEqual([
      '김하늘',
      '안정화 · 단어',
      '2일',
      '12회',
      '58%',
      '완료',
      '완료',
    ])
    // 평가를 마치지 않은 이용자는 줄표로 보여 준다.
    const second = within(table).getAllByRole('row')[2].querySelectorAll('th,td')
    expect([...second].slice(5).map((cell) => cell.textContent)).toEqual(['—', '—'])
  })

  it('달을 옮기면 그 달 보고서를 다시 불러오고, 이번 달 뒤로는 갈 수 없다', async () => {
    const { api, user } = open(PATHS.therapistReports)

    const next = await screen.findByRole('button', { name: '다음 달' })
    expect(next).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '이전 달' }))

    await waitFor(() => {
      const months = api
        .requests('GET', `${ORG}/reports/monthly`)
        .map((call) => call.query.get('month'))
      expect(months).toContain(addMonths(thisMonth, -1))
    })
    expect(screen.getByRole('button', { name: '다음 달' })).toBeEnabled()
  })

  it('이름 가리기는 기본으로 켜져 있고, 켜져 있으면 다음 목표를 고를 수 없다', async () => {
    open(PATHS.therapistReports)
    await screen.findByRole('region', { name: /요약/ })

    expect(screen.getByRole('switch', { name: '이름 가리기' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /김하늘/ })).toBeDisabled()
    expect(
      screen.getByText('이름을 가리면 다음 목표는 보고서에 들어가지 않아요.'),
    ).toBeInTheDocument()
  })

  it('이름을 가리지 않으면 고른 다음 목표만 넣어 내보낸다', async () => {
    const { api, user } = open(PATHS.therapistReports, {
      [`POST ${ORG}/report-exports`]: () =>
        json({ exportId: 'export-1', status: 'ready' }, { status: 202 }),
      'GET /report-exports/export-1/file': () =>
        new Response('월,이용자\n', { headers: { 'Content-Type': 'text/csv' } }),
    })
    await screen.findByRole('region', { name: /요약/ })

    await user.click(screen.getByRole('switch', { name: '이름 가리기' }))
    await user.click(screen.getByRole('checkbox', { name: /박도윤/ }))
    await user.click(screen.getByRole('button', { name: '내보내기' }))

    expect(await screen.findByRole('status')).toHaveTextContent('내려받았어요')
    const [created] = api.requests('POST', `${ORG}/report-exports`)
    expect(created.body).toEqual({
      month: thisMonth,
      format: 'csv',
      anonymize: false,
      includedGoals: ['learner-2'],
    })
    expect(created.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(saved.calls).toHaveLength(1)
    expect(saved.calls[0].filename).toBe(`monthly-report-${thisMonth}.csv`)
  })

  it('위쪽 "CSV로 내보내기"도 같은 선택으로 내보내고, 이름이 들어가면 확인하라고 알린다', async () => {
    const { api, user } = open(PATHS.therapistReports, {
      [`POST ${ORG}/report-exports`]: () =>
        json({ exportId: 'export-1', status: 'ready' }, { status: 202 }),
      'GET /report-exports/export-1/file': () =>
        new Response('월\n', { headers: { 'Content-Type': 'text/csv' } }),
    })
    await screen.findByRole('region', { name: /요약/ })
    expect(screen.queryByText(/이름이 들어간 보고서예요/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: '이름 가리기' }))
    expect(screen.getByText(/이름이 들어간 보고서예요/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'CSV로 내보내기' }))

    await screen.findByText('보고서(CSV)를 내려받았어요.')
    expect(api.requests('POST', `${ORG}/report-exports`)[0].body).toMatchObject({
      anonymize: false,
    })
  })

  it('기본은 이름을 가리고 다음 목표는 넣지 않는다', async () => {
    const { api, user } = open(PATHS.therapistReports, {
      [`POST ${ORG}/report-exports`]: () =>
        json({ exportId: 'export-1', status: 'ready' }, { status: 202 }),
      'GET /report-exports/export-1/file': () =>
        new Response('월\n', { headers: { 'Content-Type': 'text/csv' } }),
    })
    await screen.findByRole('region', { name: /요약/ })

    await user.click(screen.getByRole('button', { name: '내보내기' }))

    await screen.findByText('보고서(CSV)를 내려받았어요.')
    expect(api.requests('POST', `${ORG}/report-exports`)[0].body).toMatchObject({
      anonymize: true,
      includedGoals: [],
    })
  })

  it('보고서를 받을 수 있는 시간이 지나면 다시 내보내라고 알린다', async () => {
    const { user } = open(PATHS.therapistReports, {
      [`POST ${ORG}/report-exports`]: () =>
        json({ exportId: 'export-1', status: 'ready' }, { status: 202 }),
      'GET /report-exports/export-1/file': () => problem(410, 'EXPORT_EXPIRED'),
    })
    await screen.findByRole('region', { name: /요약/ })

    await user.click(screen.getByRole('button', { name: '내보내기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('다시 내보내 주세요')
    expect(saved.calls).toHaveLength(0)
  })

  it('기관 관리자가 아니면 안내만 보여 준다', async () => {
    open(
      PATHS.therapistReports,
      {},
      {
        ...therapistContext,
        memberships: [{ ...therapistContext.memberships[0], canManage: false }],
      },
    )

    expect(await screen.findByText('기관 관리자만 볼 수 있어요')).toBeInTheDocument()
  })
})

describe('구독·이용자 관리', () => {
  it('요금제와 이용자 수, 다음 결제 예정을 서버 값으로 보여 준다', async () => {
    open(PATHS.therapistSubscription)

    const plan = await screen.findByRole('region', { name: '현재 요금제' })
    expect(within(plan).getAllByText('시범 운영')).not.toHaveLength(0)
    expect(within(plan).getByText('아직 정해진 요금이 없어요.')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: '이용자 수' })).toHaveAttribute(
      'aria-valuenow',
      '8',
    )
    expect(screen.getByText('2명 더 초대할 수 있어요.')).toBeInTheDocument()
    expect(screen.getByText('요금이 정해지면 이곳에 보여 드려요.')).toBeInTheDocument()
  })

  it('정해진 금액이 있으면 합계로 보여 준다', async () => {
    open(PATHS.therapistSubscription, {
      [`GET ${ORG}/subscription`]: () => json({ ...subscription, estimate: 110000 }),
    })

    expect(await screen.findByText('110,000원')).toBeInTheDocument()
  })

  it('사용 중·보관 탭으로 이용자를 나눠 보여 준다', async () => {
    const { user } = open(PATHS.therapistSubscription)

    expect(await screen.findByRole('radio', { name: '사용 중 3' })).toBeChecked()
    const table = screen.getByRole('table')
    expect(within(table).getByText('김하늘')).toBeInTheDocument()
    expect(within(table).queryByText('한지우')).not.toBeInTheDocument()
    // 삭제 요청 중인 이용자는 어느 탭에서든 처리 중으로 보인다.
    expect(within(table).getByText('삭제를 요청해 처리 중이에요')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '보관 1' }))
    expect(within(screen.getByRole('table')).getByText('한지우')).toBeInTheDocument()
  })

  it('이용자를 보관하고, 보관한 이용자를 되돌린다', async () => {
    const { api, user } = open(PATHS.therapistSubscription, {
      'PATCH /learners/learner-1/lifecycle': () => json(learner('learner-1', '김하늘', 'archived')),
      'PATCH /learners/learner-4/lifecycle': () => json(learner('learner-4', '한지우', 'active')),
    })

    await user.click(await screen.findByRole('button', { name: '김하늘 보관' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '보관하기' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent('김하늘 님을 보관했어요.')
    expect(api.requests('PATCH', '/learners/learner-1/lifecycle')[0].body).toEqual({
      status: 'archived',
      revision: 1,
    })

    await user.click(screen.getByRole('radio', { name: /보관/ }))
    await user.click(await screen.findByRole('button', { name: '한지우 사용 중으로 되돌리기' }))
    await waitFor(() =>
      expect(api.requests('PATCH', '/learners/learner-4/lifecycle')[0].body).toEqual({
        status: 'active',
        revision: 1,
      }),
    )
  })

  it('보관하기 전에 확인하고, 돌아가면 요청하지 않는다', async () => {
    const { api, user } = open(PATHS.therapistSubscription)

    await user.click(await screen.findByRole('button', { name: '김하늘 보관' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/이용자 기기 연결이 끊기고/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '돌아가기' }))

    expect(api.requests('PATCH', '/learners/learner-1/lifecycle')).toHaveLength(0)
  })

  it('보관한 뒤에도 보던 탭을 그대로 보여 준다', async () => {
    const { user } = open(PATHS.therapistSubscription, {
      'PATCH /learners/learner-4/lifecycle': () => json(learner('learner-4', '한지우', 'active')),
    })

    await user.click(await screen.findByRole('radio', { name: '보관 1' }))
    await user.click(await screen.findByRole('button', { name: '한지우 사용 중으로 되돌리기' }))

    expect(await screen.findByRole('status')).toHaveTextContent('다시 사용 중으로 바꿨어요')
    // 목록을 다시 불러온 뒤에도 보관 탭에 머문다.
    expect(screen.getByRole('radio', { name: /^보관/ })).toBeChecked()
  })

  it('다른 곳에서 먼저 바뀌었으면 최신 내용으로 다시 불러온다', async () => {
    const { api, user } = open(PATHS.therapistSubscription, {
      'PATCH /learners/learner-1/lifecycle': () => problem(412, 'REVISION_MISMATCH'),
    })
    await screen.findByRole('button', { name: '김하늘 보관' })
    const before = api.requests('GET', `${ORG}/learners`).length

    await user.click(screen.getByRole('button', { name: '김하늘 보관' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '보관하기' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('최신 내용으로 다시 불러왔어요')
    await waitFor(() =>
      expect(api.requests('GET', `${ORG}/learners`).length).toBeGreaterThan(before),
    )
  })

  it('삭제는 범위를 고르고 확인해야 요청할 수 있다', async () => {
    const { api, user } = open(PATHS.therapistSubscription, {
      'DELETE /institutions/institution-1/learners/learner-2': () =>
        json({ deletionRequestId: 'deletion-1', status: 'pending_review' }, { status: 202 }),
    })

    await user.click(await screen.findByRole('button', { name: '박도윤 삭제' }))
    const dialog = await screen.findByRole('dialog')
    const submit = within(dialog).getByRole('button', { name: '삭제 요청하기' })
    // 확인하기 전에는 보낼 수 없다.
    expect(submit).toBeDisabled()
    await user.click(within(dialog).getByRole('radio', { name: '연습 기록만' }))
    await user.click(within(dialog).getByRole('checkbox', { name: /되돌릴 수 없다는 것/ }))
    await user.click(submit)

    expect(await screen.findByText('박도윤 님의 삭제를 요청했어요.')).toBeInTheDocument()
    expect(
      api.requests('DELETE', '/institutions/institution-1/learners/learner-2')[0].body,
    ).toEqual({ scope: 'practice_records', confirmation: true })
  })

  it('요금제 변경은 이름을 적어 요청하고, 구독의 revision을 함께 보낸다', async () => {
    const { api, user } = open(PATHS.therapistSubscription, {
      [`PATCH ${ORG}/subscription`]: () =>
        json({ requestedPlan: '기본형', revision: 4, status: 'requested', effectiveAt: null }),
    })

    await user.click(await screen.findByRole('button', { name: '요금제 변경' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '변경 요청하기' }))
    expect(await within(dialog).findByText('원하는 요금제를 입력해 주세요.')).toBeInTheDocument()

    await user.type(within(dialog).getByLabelText('원하는 요금제'), ' 기본형 ')
    await user.click(within(dialog).getByRole('button', { name: '변경 요청하기' }))

    expect(await screen.findByText(/요금제 변경\(기본형\)을 요청했어요/)).toBeInTheDocument()
    expect(api.requests('PATCH', `${ORG}/subscription`)[0].body).toEqual({
      requestedPlan: '기본형',
      revision: 3,
    })
  })

  it('기관 관리자가 아니면 안내만 보여 준다', async () => {
    open(
      PATHS.therapistSubscription,
      {},
      {
        ...therapistContext,
        memberships: [{ ...therapistContext.memberships[0], canManage: false }],
      },
    )

    expect(await screen.findByText('기관 관리자만 볼 수 있어요')).toBeInTheDocument()
  })
})
