import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { OrgLearner } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { emptyContext, therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import {
  addDays,
  formatMonthDayWeekday,
  mondayOf,
  recentMondays,
  todayInSeoul,
} from '../utils/week.ts'

const ORG = '/institutions/institution-1'
const monday = mondayOf(todayInSeoul())

const usage = {
  from: monday,
  to: addDays(monday, 6),
  timezone: 'Asia/Seoul',
  learners: 8,
  participating: 6,
  notPracticed: 2,
  attempts: 38,
  daily: [{ date: monday, attempts: 38 }],
  assignedOccurrences: 25,
  completedOccurrences: 18,
  completionRate: 0.72,
}

const learners: OrgLearner[] = [
  {
    learnerId: 'learner-1',
    institutionId: 'institution-1',
    alias: '김하늘',
    learnerType: 'child',
    status: 'active',
    learningPlan: { stage: 'stabilization', unit: 'word' },
    shareResults: false,
    revision: 1,
  },
  {
    learnerId: 'learner-2',
    institutionId: 'institution-1',
    alias: '최민준',
    learnerType: 'adult',
    status: 'invited',
    learningPlan: { stage: 'transfer', unit: 'sentence' },
    shareResults: true,
    revision: 1,
  },
]

const subscription = { plan: 'basic', seatsUsed: 8, seatsIncluded: 10, estimate: null }

/** 기관 관리자(또는 일반 치료사)로 로그인해 치료사 화면을 연다. */
function openTherapist(
  path: string,
  overrides: Parameters<typeof mockApi>[0] = {},
  { canManage = true }: { canManage?: boolean } = {},
) {
  const context = {
    ...therapistContext,
    memberships: [{ ...therapistContext.memberships[0], canManage }],
  }
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': context,
    [`GET ${ORG}/dashboard`]: (call) =>
      json(
        call.query.get('weekOf') === monday ? usage : { ...usage, participating: 5, attempts: 30 },
      ),
    [`GET ${ORG}/learners`]: (call) => {
      const q = call.query.get('q') ?? ''
      return json({ items: learners.filter((learner) => learner.alias.includes(q)) })
    },
    [`GET ${ORG}/subscription`]: subscription,
    // 이용자 표의 연습·과제·마지막 연습: 기본은 한 번도 연습하지 않은 이용자
    'GET /learners/learner-1/statistics': json({ ...usage, attempts: 0, daily: [] }),
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

describe('기관 대시보드', () => {
  it('이번 주 지표 네 가지를 보여 주고 지난주와 비교한다', async () => {
    const { api } = openTherapist(PATHS.therapistHome)

    const tiles = await screen.findByRole('region', { name: '이번 주 지표' })
    // 기관 관리자는 요금제의 이용자 한도까지 보인다.
    expect(await within(tiles).findByText('8 / 10명')).toBeInTheDocument()
    expect(within(tiles).getByText('2명 더 초대할 수 있어요')).toBeInTheDocument()
    expect(within(tiles).getByText('6명')).toBeInTheDocument()
    expect(within(tiles).getByText('지난주보다 +1명')).toBeInTheDocument()
    expect(within(tiles).getByText('72%')).toBeInTheDocument()
    expect(within(tiles).getByText('배정 과제 25개 중 18개')).toBeInTheDocument()
    expect(within(tiles).getByText('이번 주 연습 안 한 이용자')).toBeInTheDocument()
    expect(within(tiles).getByText('2명')).toBeInTheDocument()

    // 이번 주와 지난주를 각각 요청한다(주의 기준은 월요일).
    const weeks = api.requests('GET', `${ORG}/dashboard`).map((call) => call.query.get('weekOf'))
    expect(weeks).toEqual(expect.arrayContaining([monday, addDays(monday, -7)]))
  })

  it('내가 담당하는 이용자의 이름·구분·현재 단계·상태를 목록으로 보여 준다', async () => {
    openTherapist(PATHS.therapistHome)

    const table = await screen.findByRole('table')
    const first = within(table).getByRole('row', { name: /김하늘/ })
    expect(within(first).getByText('아동')).toBeInTheDocument()
    expect(within(first).getByText('안정화 · 단어')).toBeInTheDocument()
    expect(within(first).getByText('이용 중')).toBeInTheDocument()

    const second = within(table).getByRole('row', { name: /최민준/ })
    expect(within(second).getByText('성인')).toBeInTheDocument()
    expect(within(second).getByText('전이 · 문장')).toBeInTheDocument()
    expect(within(second).getByText('초대 중')).toBeInTheDocument()
  })

  it('이름으로 찾으면 서버에 검색어를 보내 목록을 좁힌다', async () => {
    const { api, user } = openTherapist(PATHS.therapistHome)
    await screen.findByRole('table')

    await user.type(screen.getByRole('searchbox', { name: '이름으로 찾기' }), '하늘')

    // 검색어가 서버로 가서 목록이 좁혀질 때까지 기다린다.
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /최민준/ })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('row', { name: /김하늘/ })).toBeInTheDocument()
    expect(api.requests('GET', `${ORG}/learners`).at(-1)?.query.get('q')).toBe('하늘')
  })

  it('찾는 이용자가 없으면 안내한다', async () => {
    const { user } = openTherapist(PATHS.therapistHome)
    await screen.findByRole('table')

    await user.type(screen.getByRole('searchbox', { name: '이름으로 찾기' }), '없는이름')

    expect(await screen.findByText('찾는 이용자가 없어요')).toBeInTheDocument()
  })

  it('이용 중인 이용자의 이번 주 연습·과제 수행·마지막 연습을 이용자 통계로 채운다', async () => {
    const today = todayInSeoul()
    const { api } = openTherapist(PATHS.therapistHome, {
      'GET /learners/learner-1/statistics': json({
        ...usage,
        attempts: 4,
        daily: [{ date: today, attempts: 4 }],
        assignedOccurrences: 3,
        completedOccurrences: 2,
      }),
    })

    const row = await screen.findByRole('row', { name: /김하늘/ })
    expect(await within(row).findByText('4회')).toBeInTheDocument()
    expect(within(row).getByText('2 / 3개')).toBeInTheDocument()
    expect(within(row).getByText(formatMonthDayWeekday(today))).toBeInTheDocument()
    // 오늘 연습했으니 쉰 날이 없어 확인 필요 표시는 없다.
    expect(within(row).queryByText('확인 필요')).not.toBeInTheDocument()

    // 이번 주에 연습했으면 한 번만 읽고, 이번 주(월~일)를 기준으로 요청한다.
    const requests = api.requests('GET', '/learners/learner-1/statistics')
    expect(requests).toHaveLength(1)
    expect(requests[0].query.get('from')).toBe(monday)
    expect(requests[0].query.get('to')).toBe(addDays(monday, 6))
    // 초대 중인 이용자는 연습이 없어 통계를 읽지 않는다.
    expect(api.requests('GET', '/learners/learner-2/statistics')).toHaveLength(0)
  })

  it('이번 주 연습이 없으면 지난 8주에서 마지막 연습을 찾고, 3일 넘게 쉬었으면 확인 필요로 표시한다', async () => {
    const lastDay = addDays(monday, -10)
    const { api } = openTherapist(PATHS.therapistHome, {
      'GET /learners/learner-1/statistics': (call) =>
        json(
          call.query.get('from') === monday
            ? { ...usage, attempts: 0, daily: [], assignedOccurrences: 0, completedOccurrences: 0 }
            : { ...usage, attempts: 2, daily: [{ date: lastDay, attempts: 2 }] },
        ),
    })

    const row = await screen.findByRole('row', { name: /김하늘/ })
    expect(await within(row).findByText(formatMonthDayWeekday(lastDay))).toBeInTheDocument()
    expect(within(row).getByText('0회')).toBeInTheDocument()
    expect(within(row).getByText('과제 없음')).toBeInTheDocument()
    expect(within(row).getByText('확인 필요')).toBeInTheDocument()

    const earlier = api.requests('GET', '/learners/learner-1/statistics')[1]
    expect(earlier.query.get('from')).toBe(addDays(monday, -56))
    expect(earlier.query.get('to')).toBe(addDays(monday, -1))
  })

  it('한 이용자의 통계를 못 불러와도 표의 나머지는 그대로 보여 준다', async () => {
    openTherapist(PATHS.therapistHome, {
      'GET /learners/learner-1/statistics': () => problem(503, 'SERVICE_UNAVAILABLE'),
    })

    const row = await screen.findByRole('row', { name: /김하늘/ })
    await waitFor(() => expect(within(row).queryByText('불러오는 중')).not.toBeInTheDocument())
    expect(within(row).getByText('이용 중')).toBeInTheDocument()
    expect(within(row).getByText('안정화 · 단어')).toBeInTheDocument()
    expect(within(row).getAllByText('-')).toHaveLength(3)
  })

  it('기관 관리자가 아니면 요금제를 요청하지 않고 담당 이용자 수만 보여 준다', async () => {
    const { api } = openTherapist(
      PATHS.therapistHome,
      { [`GET ${ORG}/subscription`]: () => problem(403, 'FORBIDDEN') },
      { canManage: false },
    )

    const tiles = await screen.findByRole('region', { name: '이번 주 지표' })
    expect(within(tiles).getByText('8명')).toBeInTheDocument()
    expect(within(tiles).getByText('내가 담당하는 이용자')).toBeInTheDocument()
    expect(api.requests('GET', `${ORG}/subscription`)).toHaveLength(0)
  })

  it('왼쪽 메뉴에 기관 이름과 이용자 수를 보여 준다', async () => {
    openTherapist(PATHS.therapistHome)

    expect(await screen.findByText('햇살 언어재활센터')).toBeInTheDocument()
    expect(await screen.findByText('이용자 8 / 10명')).toBeInTheDocument()
  })

  it('이번 주 현황을 불러오지 못하면 안내하고, 다시 불러오면 지표를 보여 준다', async () => {
    let attempts = 0
    const { user } = openTherapist(PATHS.therapistHome, {
      [`GET ${ORG}/dashboard`]: () => {
        attempts += 1
        return attempts <= 2 ? problem(503, 'SERVICE_UNAVAILABLE') : json(usage)
      },
    })

    expect(await screen.findByText('이번 주 현황을 불러오지 못했어요')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: '다시 불러오기' })[0])

    expect(await screen.findByRole('region', { name: '이번 주 지표' })).toBeInTheDocument()
  })

  it('이번 주 배정 과제가 없으면 과제 수행을 "-"로 안내한다', async () => {
    openTherapist(PATHS.therapistHome, {
      [`GET ${ORG}/dashboard`]: () =>
        json({ ...usage, assignedOccurrences: 0, completedOccurrences: 0, completionRate: null }),
    })

    const tiles = await screen.findByRole('region', { name: '이번 주 지표' })
    expect(within(tiles).getByText('이번 주 배정된 과제가 없어요')).toBeInTheDocument()
    expect(within(tiles).getByText('-')).toBeInTheDocument()
  })
})

describe('기관 소속이 없는 계정', () => {
  it('개발용 역할 스위처로 치료사 화면을 열어도 빈 기관으로 요청하지 않고 안내한다', async () => {
    // 개발 서버에서는 기억한 역할이 서버 소속보다 우선한다(개발용 역할 스위처).
    window.localStorage.setItem(`malbom.role.${account.id}`, 'therapist')
    const api = mockApi({ 'GET /users/me': account, 'GET /me/context': emptyContext })
    renderApp(PATHS.therapistHome)

    expect(await screen.findByText('소속된 기관이 없어요')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '기관 코드 입력하기' })).toHaveAttribute(
      'href',
      PATHS.institutionJoin,
    )
    expect(api.calls.some((call) => call.path.startsWith('/institutions'))).toBe(false)
  })

  it('안내의 기관 코드 입력하기를 누르면 홈으로 되돌아가지 않고 기관 코드 화면이 열린다', async () => {
    // 스위처로 고른 역할이 있어도 서버에 소속이 없으면 가입할 수 있어야 한다.
    window.localStorage.setItem(`malbom.role.${account.id}`, 'therapist')
    mockApi({ 'GET /users/me': account, 'GET /me/context': emptyContext })
    const router = renderApp(PATHS.therapistHome)

    await userEvent.setup().click(await screen.findByRole('link', { name: '기관 코드 입력하기' }))

    expect(
      await screen.findByRole('heading', { name: '기관 코드를 입력해 주세요' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.institutionJoin)
  })
})

describe('학습 통계', () => {
  const weekly = [22, 26, 31, 28, 33, 30, 32, 38]
  const mondays = recentMondays(monday, 8)
  const statistics = {
    ...usage,
    from: mondays[0],
    daily: mondays.map((date, index) => ({ date, attempts: weekly[index] })),
  }

  it('기관 관리자는 이번 주 지표와 최근 8주 연습 횟수를 본다', async () => {
    const { api } = openTherapist(PATHS.therapistStatistics, {
      [`GET ${ORG}/statistics`]: statistics,
    })

    const tiles = await screen.findByRole('region', { name: '이번 주 지표' })
    expect(within(tiles).getByText('38회')).toBeInTheDocument()
    expect(within(tiles).getByText('지난주보다 6회 늘었어요')).toBeInTheDocument()
    // 연습한 이용자와 연습 안 한 이용자 두 지표가 모두 "전체 8명 중"을 보여 준다.
    expect(within(tiles).getAllByText('전체 8명 중')).toHaveLength(2)
    expect(within(tiles).getByText('72%')).toBeInTheDocument()

    // 막대는 오래된 주부터 이번 주 순서로 8개이고 횟수가 글자로도 보인다.
    const bars = within(await screen.findByRole('list', { name: '주별 연습 횟수' })).getAllByRole(
      'listitem',
    )
    expect(bars.map((bar) => bar.querySelector('.stats__bar-value')?.textContent)).toEqual(
      weekly.map(String),
    )

    // 통계는 8주 전 월요일부터 이번 주 일요일까지 한 번에 요청한다.
    const [request] = api.requests('GET', `${ORG}/statistics`)
    expect(request.query.get('from')).toBe(mondays[0])
    expect(request.query.get('to')).toBe(addDays(monday, 6))
  })

  it('기관 관리자가 아니면 통계를 요청하지 않고 안내한다', async () => {
    const { api } = openTherapist(PATHS.therapistStatistics, {}, { canManage: false })

    expect(await screen.findByText('기관 관리자만 볼 수 있어요')).toBeInTheDocument()
    expect(api.requests('GET', `${ORG}/statistics`)).toHaveLength(0)
  })

  it('서버가 권한이 없다고 답해도 같은 안내를 보여 준다', async () => {
    openTherapist(PATHS.therapistStatistics, {
      [`GET ${ORG}/statistics`]: () => problem(403, 'FORBIDDEN'),
    })

    expect(await screen.findByText('기관 관리자만 볼 수 있어요')).toBeInTheDocument()
  })

  it('통계를 불러오지 못하면 안내하고 다시 불러올 수 있다', async () => {
    let attempts = 0
    const { user } = openTherapist(PATHS.therapistStatistics, {
      [`GET ${ORG}/statistics`]: () => {
        attempts += 1
        return attempts === 1 ? problem(503, 'SERVICE_UNAVAILABLE') : json(statistics)
      },
    })

    expect(await screen.findByText('학습 통계를 불러오지 못했어요')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }))

    expect(await screen.findByRole('list', { name: '주별 연습 횟수' })).toBeInTheDocument()
  })
})
