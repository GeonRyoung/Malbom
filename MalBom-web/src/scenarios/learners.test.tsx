import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { FamilyInvite, OrgLearner } from '../api/types.ts'
import {
  PATHS,
  therapistAssignmentPath,
  therapistResultPath,
  therapistUserPath,
} from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import { addDays, todayInSeoul } from '../utils/week.ts'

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
  learnerId: 'learner-3',
  institutionId: 'institution-1',
  alias: '정서아',
  learnerType: 'child',
  status: 'invited',
  learningPlan: { stage: 'establishment' },
  shareResults: false,
  revision: 1,
}

const invitation: FamilyInvite = {
  invitationId: 'invitation-1',
  learnerId: 'learner-3',
  status: 'pending',
  expiresAt: '2026-12-01T00:00:00.000Z',
  deliveryStatus: 'sent',
}

const subscription = { plan: 'basic', seatsUsed: 8, seatsIncluded: 10, estimate: null }

const emptyWeek = {
  from: '2026-01-01',
  to: '2026-01-07',
  timezone: 'Asia/Seoul',
  learners: 0,
  participating: 0,
  notPracticed: 0,
  attempts: 0,
  daily: [],
  assignedOccurrences: 0,
  completedOccurrences: 0,
  completionRate: null,
}

/** 치료사로 로그인해 해당 화면을 연다. 이용자 목록·구독·초대 목록의 기본 응답을 깔아 둔다. */
function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': therapistContext,
    [`GET ${ORG}/dashboard`]: emptyWeek,
    [`GET ${ORG}/learners`]: { items: [active, invited] },
    [`GET ${ORG}/subscription`]: subscription,
    [`GET ${ORG}/invitations`]: { items: [invitation] },
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

describe('이용자 초대', () => {
  async function openInvite(overrides: Parameters<typeof mockApi>[0] = {}) {
    const result = open(PATHS.therapistHome, {
      [`POST ${ORG}/invitations`]: () =>
        json(
          { ...invitation, invitationId: 'invitation-9', learnerId: 'learner-9' },
          { status: 201 },
        ),
      ...overrides,
    })
    await result.user.click(await screen.findByRole('button', { name: '이용자 초대' }))
    const dialog = await screen.findByRole('dialog')
    return { ...result, dialog }
  }

  it('구분·이름·이메일·옵션을 보내 초대하고, 결과를 알린 뒤 이용자 목록을 다시 불러온다', async () => {
    const { api, user, dialog } = await openInvite()
    await within(dialog).findByText('현재 이용자 8 / 10명')

    await user.click(within(dialog).getByRole('radio', { name: '청소년·성인' }))
    await user.click(within(dialog).getByRole('radio', { name: '아동' }))
    await user.type(within(dialog).getByLabelText('이름 (또는 별칭)'), '  정서아 ')
    await user.type(within(dialog).getByLabelText('보호자 이메일'), 'guardian@example.com')
    await user.click(within(dialog).getByRole('checkbox', { name: /시작 평가/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /연습 결과 공유/ }))
    const before = api.requests('GET', `${ORG}/learners`).length
    await user.click(within(dialog).getByRole('button', { name: '초대 보내기' }))

    expect(await within(dialog).findByRole('status')).toHaveTextContent(
      '정서아 님의 초대를 guardian@example.com(으)로 보냈어요.',
    )
    expect(within(dialog).getByRole('status')).toHaveTextContent('메일을 보냈어요')

    // 앞뒤 공백을 지운 값이 가고, 쓰기 요청에는 중복 방지 키와 CSRF 토큰이 붙는다.
    const [request] = api.requests('POST', `${ORG}/invitations`)
    expect(request.body).toEqual({
      learnerType: 'child',
      alias: '정서아',
      guardianEmail: 'guardian@example.com',
      startAssessment: true,
      shareResults: true,
    })
    expect(request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(request.headers.get('X-CSRF-Token')).toBeTruthy()

    // 이용자 목록을 다시 불러온다(새 이용자가 "초대 중"으로 보이도록).
    await waitFor(() =>
      expect(api.requests('GET', `${ORG}/learners`).length).toBeGreaterThan(before),
    )
  })

  it('성인을 고르면 초대 메일을 받을 이메일을 묻는다', async () => {
    const { user, dialog } = await openInvite()

    await user.click(within(dialog).getByRole('radio', { name: '청소년·성인' }))

    expect(within(dialog).getByLabelText('초대 메일을 받을 이메일')).toBeInTheDocument()
  })

  it('이름이 없거나 이메일 형식이 맞지 않으면 요청하지 않고 안내한다', async () => {
    const { api, user, dialog } = await openInvite()

    await user.click(within(dialog).getByRole('button', { name: '초대 보내기' }))
    expect(await within(dialog).findByText('이름을 입력해 주세요.')).toBeInTheDocument()

    await user.type(within(dialog).getByLabelText('이름 (또는 별칭)'), '정서아')
    await user.type(within(dialog).getByLabelText('보호자 이메일'), '보호자@예시.com')
    await user.click(within(dialog).getByRole('button', { name: '초대 보내기' }))
    expect(
      await within(dialog).findByText('영문·숫자로 된 이메일 형식을 확인해 주세요.'),
    ).toBeInTheDocument()

    expect(api.requests('POST', `${ORG}/invitations`)).toHaveLength(0)
  })

  it('같은 내용을 다시 보낼 때는 같은 중복 방지 키를, 내용을 고치면 새 키를 쓴다', async () => {
    let attempts = 0
    const { api, user, dialog } = await openInvite({
      [`POST ${ORG}/invitations`]: () => {
        attempts += 1
        return attempts <= 2
          ? problem(503, 'SERVICE_UNAVAILABLE', '서버가 바빠요.')
          : json(invitation, { status: 201 })
      },
    })
    await user.type(within(dialog).getByLabelText('이름 (또는 별칭)'), '정서아')
    await user.type(within(dialog).getByLabelText('보호자 이메일'), 'guardian@example.com')

    await user.click(within(dialog).getByRole('button', { name: '초대 보내기' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('서버가 바빠요.')
    await user.click(within(dialog).getByRole('button', { name: '초대 보내기' }))
    await waitFor(() => expect(api.requests('POST', `${ORG}/invitations`)).toHaveLength(2))
    await user.type(within(dialog).getByLabelText('이름 (또는 별칭)'), '2')
    await user.click(within(dialog).getByRole('button', { name: '초대 보내기' }))
    await within(dialog).findByRole('status')

    const keys = api
      .requests('POST', `${ORG}/invitations`)
      .map((request) => request.headers.get('Idempotency-Key'))
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
  })

  it('취소를 누르면 요청 없이 창을 닫는다', async () => {
    const { api, user, dialog } = await openInvite()

    await user.click(within(dialog).getByRole('button', { name: '취소' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.requests('POST', `${ORG}/invitations`)).toHaveLength(0)
  })
})

describe('이용자 목록', () => {
  it('이용자 메뉴에서 담당 이용자를 보고, 이름을 누르면 상세로 갈 수 있다', async () => {
    open(PATHS.therapistUsers, { 'GET /learners/learner-1/assignments': { items: [] } })

    const link = await screen.findByRole('link', { name: '김하늘' })
    expect(link).toHaveAttribute('href', therapistUserPath('learner-1'))
    expect(screen.getByRole('link', { name: '정서아' })).toHaveAttribute(
      'href',
      therapistUserPath('learner-3'),
    )
    expect(screen.getByRole('button', { name: '이용자 초대' })).toBeInTheDocument()
  })

  it('구분은 열 대신 이름 아래에 작게 보이고, 이용 중은 칩 없이 글자로만 보인다', async () => {
    open(PATHS.therapistUsers, { 'GET /learners/learner-1/assignments': { items: [] } })

    const row = await screen.findByRole('row', { name: /김하늘/ })
    expect(screen.queryByRole('columnheader', { name: '구분' })).not.toBeInTheDocument()
    expect(within(row).getByText('아동')).toHaveClass('learners__type')
    expect(within(row).getByText('이용 중')).not.toHaveClass('learners__badge')
    // 주의가 필요한 초대 중은 칩으로 남는다.
    expect(within(screen.getByRole('row', { name: /정서아/ })).getByText('초대 중')).toHaveClass(
      'learners__badge',
    )
  })

  it('이용 중인 이용자 행에서 과제 배정·결과 보기로 바로 가고, 초대 중인 이용자에게는 없다', async () => {
    open(PATHS.therapistUsers, { 'GET /learners/learner-1/assignments': { items: [] } })

    expect(await screen.findByRole('link', { name: '김하늘 과제 배정' })).toHaveAttribute(
      'href',
      therapistAssignmentPath('learner-1'),
    )
    expect(screen.getByRole('link', { name: '김하늘 결과 보기' })).toHaveAttribute(
      'href',
      therapistResultPath('learner-1'),
    )
    expect(screen.queryByRole('link', { name: '정서아 과제 배정' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '정서아 결과 보기' })).not.toBeInTheDocument()
  })

  it('이용자마다 진행 중인 과제 수를 보여 주고, 마감이 지난 과제와 해제한 과제는 세지 않는다', async () => {
    const task = (id: string, status: string, dueDate: string) => ({
      id,
      learnerId: 'learner-1',
      kind: 'assignment',
      status,
      revision: 1,
      createdAt: '2026-11-20T00:00:00.000Z',
      dueDate,
    })
    open(PATHS.therapistUsers, {
      'GET /learners/learner-1/assignments': {
        items: [
          task('a1', 'assigned', addDays(todayInSeoul(), 3)),
          task('a2', 'assigned', '2020-01-01'),
          task('a3', 'canceled', addDays(todayInSeoul(), 3)),
        ],
      },
    })

    const row = await screen.findByRole('row', { name: /김하늘/ })
    expect(await within(row).findByText('진행 중 1개')).toBeInTheDocument()
  })

  it('진행 중인 과제를 불러오지 못해도 표와 바로가기는 그대로 보인다', async () => {
    open(PATHS.therapistUsers, {
      'GET /learners/learner-1/assignments': () => problem(503, 'SERVICE_UNAVAILABLE'),
    })

    expect(await screen.findByRole('link', { name: '김하늘 과제 배정' })).toBeInTheDocument()
  })

  it('이용자 없이 열던 예전 과제·결과 주소는 이용자 목록으로 보낸다', async () => {
    const first = open('/therapist/assignments', {
      'GET /learners/learner-1/assignments': { items: [] },
    })
    await waitFor(() => expect(first.router.state.location.pathname).toBe(PATHS.therapistUsers))
  })

  it('왼쪽 메뉴에는 과제·결과·피드백 따로 없고, 이용자 한 명의 화면에서도 "이용자"가 켜져 있다', async () => {
    open(therapistAssignmentPath('learner-1'), {
      'GET /learners/learner-1': active,
      'GET /learners/learner-1/assignments': { items: [] },
      'GET /content-categories': { items: [] },
      'GET /contents': () =>
        json({ items: [], page: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 } }),
      'GET /practice-catalog': { categories: [], words: [] },
    })

    const menu = within(await screen.findByRole('navigation', { name: '치료사 메뉴' }))
    expect(menu.queryByRole('link', { name: '과제' })).not.toBeInTheDocument()
    expect(menu.queryByRole('link', { name: '결과·피드백' })).not.toBeInTheDocument()
    expect(menu.getByRole('link', { name: '이용자' })).toHaveClass('therapist__item--active')
    // 메뉴마다 글자색을 따라가는 아이콘이 있고, 글자만으로 뜻이 통하도록 스크린리더에는 숨긴다.
    const links = menu.getAllByRole('link')
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
  })
})

describe('이용자 상세', () => {
  const plan = '/learners/learner-1/learning-plan'
  const daily = [
    { date: todayInSeoul(), attempts: 3 },
    { date: addDays(todayInSeoul(), -2), attempts: 1 },
  ]

  function openDetail(overrides: Parameters<typeof mockApi>[0] = {}) {
    return open(therapistUserPath('learner-1'), {
      'GET /learners/learner-1': active,
      'GET /learners/learner-1/statistics': { ...emptyWeek, attempts: 4, daily },
      ...overrides,
    })
  }

  it('이름·구분·단계와 학습 단계 선택지, 최근 7일 연습 횟수를 보여 준다', async () => {
    openDetail()

    expect(await screen.findByRole('heading', { level: 1, name: '김하늘' })).toBeInTheDocument()
    expect(screen.getByText('아동')).toBeInTheDocument()
    expect(screen.getByText('안정화 · 단어 단계')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '← 이용자 목록' })).toHaveAttribute(
      'href',
      PATHS.therapistUsers,
    )
    expect(screen.getByRole('radio', { name: '안정화' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '단어' })).toBeChecked()

    expect(await screen.findByText('지난 7일 · 4회')).toBeInTheDocument()
    const days = within(screen.getByRole('list', { name: '최근 7일 연습 횟수' })).getAllByRole(
      'listitem',
    )
    expect(days).toHaveLength(7)
    expect(days.at(-1)).toHaveTextContent('3회')
  })

  it('학습 단계를 바꾸면 이용자의 revision과 함께 저장하고 바뀐 값을 보여 준다', async () => {
    const { api, user } = openDetail({
      [`PATCH ${plan}`]: (call) =>
        json({
          ...active,
          learningPlan: { ...active.learningPlan, stage: (call.body as { stage: string }).stage },
          revision: 2,
        }),
    })
    await screen.findByRole('radio', { name: '전이' })

    await user.click(screen.getByRole('radio', { name: '전이' }))

    expect(await screen.findByText('저장했어요.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '전이' })).toBeChecked()
    expect(api.requests('PATCH', plan)[0].body).toEqual({ revision: 1, stage: 'transfer' })
    expect(api.requests('PATCH', plan)[0].headers.get('X-CSRF-Token')).toBeTruthy()
  })

  it('안정화로 바꿀 때 단위가 없으면 음절부터 시작한다', async () => {
    const { api, user } = open(therapistUserPath('learner-1'), {
      'GET /learners/learner-1': {
        ...active,
        learningPlan: { stage: 'establishment' },
      },
      'GET /learners/learner-1/statistics': emptyWeek,
      [`PATCH ${plan}`]: json({
        ...active,
        learningPlan: { stage: 'stabilization', unit: 'syllable' },
        revision: 2,
      }),
    })
    await screen.findByRole('radio', { name: '안정화' })
    expect(screen.queryByRole('radio', { name: '음절' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '안정화' }))

    expect(await screen.findByRole('radio', { name: '음절' })).toBeChecked()
    expect(api.requests('PATCH', plan)[0].body).toEqual({
      revision: 1,
      stage: 'stabilization',
      unit: 'syllable',
    })
  })

  it('안정화 단계에서는 연습 단위를 바꿀 수 있다', async () => {
    const { api, user } = openDetail({
      [`PATCH ${plan}`]: json({
        ...active,
        learningPlan: { stage: 'stabilization', unit: 'sentence' },
        revision: 2,
      }),
    })
    await screen.findByRole('radio', { name: '문장' })

    await user.click(screen.getByRole('radio', { name: '문장' }))

    await screen.findByText('저장했어요.')
    expect(api.requests('PATCH', plan)[0].body).toEqual({ revision: 1, unit: 'sentence' })
  })

  it('그사이 다른 곳에서 바뀌었으면 최신 내용을 다시 불러오고 안내한다', async () => {
    let reads = 0
    const { user } = openDetail({
      'GET /learners/learner-1': () => {
        reads += 1
        return json(
          reads === 1 ? active : { ...active, learningPlan: { stage: 'maintenance' }, revision: 5 },
        )
      },
      [`PATCH ${plan}`]: () => problem(412, 'REVISION_MISMATCH'),
    })
    await screen.findByRole('radio', { name: '전이' })

    await user.click(screen.getByRole('radio', { name: '전이' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('다른 곳에서 먼저 바뀌어서')
    await waitFor(() => expect(screen.getByRole('radio', { name: '유지' })).toBeChecked())
  })

  it('보호자 앱 결과 공유를 켜고 끌 수 있다', async () => {
    const { api, user } = openDetail({
      [`PATCH ${plan}`]: json({ ...active, shareResults: true, revision: 2 }),
    })
    const toggle = await screen.findByRole('switch', { name: '보호자 앱에 결과 공유' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('보호자 인증 완료')).toBeInTheDocument()

    await user.click(toggle)

    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    expect(api.requests('PATCH', plan)[0].body).toEqual({ revision: 1, shareResults: true })
  })

  it('내 담당이 아니거나 없는 이용자는 찾을 수 없다고 안내한다', async () => {
    open(therapistUserPath('learner-1'), {
      'GET /learners/learner-1': () => problem(404, 'NOT_FOUND'),
    })

    expect(await screen.findByText('찾을 수 없는 이용자예요')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '이용자 목록으로' })).toHaveAttribute(
      'href',
      PATHS.therapistUsers,
    )
  })
})

describe('초대 중인 이용자', () => {
  const openInvited = (overrides: Parameters<typeof mockApi>[0] = {}) =>
    open(therapistUserPath('learner-3'), { 'GET /learners/learner-3': invited, ...overrides })

  it('초대 상태와 메일 발송 상태, 유효 기간을 보여 주고 최근 연습은 보여 주지 않는다', async () => {
    const { api } = openInvited()

    expect(await screen.findByText('응답을 기다리고 있어요')).toBeInTheDocument()
    expect(screen.getByText(/메일을 보냈어요 · 초대는 2026\.12\.01까지/)).toBeInTheDocument()
    expect(screen.getByText('보호자 초대 대기 중')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '최근 연습' })).not.toBeInTheDocument()
    expect(api.requests('GET', '/learners/learner-3/statistics')).toHaveLength(0)
  })

  it('초대를 다시 보낼 수 있다', async () => {
    const { api, user } = openInvited({
      'POST /invitations/invitation-1/resend': () => json(invitation, { status: 202 }),
    })

    await user.click(await screen.findByRole('button', { name: '초대 다시 보내기' }))

    expect(await screen.findByText('초대를 다시 보냈어요.')).toBeInTheDocument()
    expect(api.requests('POST', '/invitations/invitation-1/resend')).toHaveLength(1)
  })

  it('이미 닫힌 초대를 다시 보내면 안내한다', async () => {
    const { user } = openInvited({
      'POST /invitations/invitation-1/resend': () => problem(409, 'INVITATION_CLOSED'),
    })

    await user.click(await screen.findByRole('button', { name: '초대 다시 보내기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('이미 수락되었거나 취소된 초대예요.')
  })

  it('초대 취소를 확인하면 취소하고 이용자 목록으로 돌아간다', async () => {
    const { api, router, user } = openInvited({
      'DELETE /invitations/invitation-1': () => new Response(null, { status: 204 }),
    })

    await user.click(await screen.findByRole('button', { name: '초대 취소' }))
    expect(await screen.findByRole('heading', { name: '초대를 취소할까요?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '초대 취소하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.therapistUsers))
    expect(api.requests('DELETE', '/invitations/invitation-1')).toHaveLength(1)
  })

  it('"돌아가기"를 누르면 취소하지 않는다', async () => {
    const { api, router, user } = openInvited()

    await user.click(await screen.findByRole('button', { name: '초대 취소' }))
    await user.click(await screen.findByRole('button', { name: '돌아가기' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.requests('DELETE', '/invitations/invitation-1')).toHaveLength(0)
    expect(router.state.location.pathname).toBe(therapistUserPath('learner-3'))
  })
})
