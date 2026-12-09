import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrgContext } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const family: OrgContext = {
  memberships: [],
  familyLearners: [
    {
      learnerId: 'learner-9',
      institutionId: 'institution-1',
      alias: '서아',
      learnerType: 'child',
      status: 'active',
    },
  ],
}

const pairing = {
  pairingId: 'pairing-1',
  code: '739204',
  expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
}

const session = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }

const device = {
  name: 'iPad (아이패드)',
  linkedAt: '2026-11-27T05:02:00.000Z',
  lastSeenAt: '2026-11-28T01:12:00.000Z',
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('아이패드 연결 (아이패드)', () => {
  it('연결 코드를 보여 주고 부모님을 기다린다', async () => {
    const api = mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /device-pairings': () => json(pairing, { status: 201 }),
    })
    renderApp(PATHS.deviceConnect)

    expect(await screen.findByLabelText('연결 코드 7 3 9 2 0 4')).toBeInTheDocument()
    expect(screen.getByText('부모님을 기다리는 중')).toBeInTheDocument()
    expect(api.requests('POST', '/device-pairings')[0].body).toEqual({
      deviceName: 'iPad (아이패드)',
    })
  })

  it('부모님이 승인하면 연결을 마치고 완료 화면에서 시작한다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let polls = 0
    const api = mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /device-pairings': () => json(pairing, { status: 201 }),
      'GET /device-pairings/pairing-1': () => {
        polls += 1
        return json({ status: polls === 1 ? 'pending' : 'approved' })
      },
      'POST /device-pairings/pairing-1/exchange': () => json(session),
    })
    const router = renderApp(PATHS.deviceConnect)
    await screen.findByLabelText('연결 코드 7 3 9 2 0 4')

    await vi.advanceTimersByTimeAsync(2600)
    expect(screen.queryByText('서아의 아이패드가 됐어요!')).not.toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(2600)

    expect(await screen.findByText('서아의 아이패드가 됐어요!')).toBeInTheDocument()
    expect(api.requests('POST', '/device-pairings/pairing-1/exchange')).toHaveLength(1)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: '시작하기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidWho))
  })

  it('승인이 아직 반영되지 않아 교환이 거절되면 다음 확인 때 다시 시도한다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let exchanges = 0
    const api = mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /device-pairings': () => json(pairing, { status: 201 }),
      'GET /device-pairings/pairing-1': { status: 'approved' },
      'POST /device-pairings/pairing-1/exchange': () => {
        exchanges += 1
        return exchanges === 1 ? problem(409, 'PAIRING_NOT_APPROVED') : json(session)
      },
    })
    renderApp(PATHS.deviceConnect)
    await screen.findByLabelText('연결 코드 7 3 9 2 0 4')

    await vi.advanceTimersByTimeAsync(2600)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(2600)

    expect(await screen.findByText('서아의 아이패드가 됐어요!')).toBeInTheDocument()
    expect(api.requests('POST', '/device-pairings/pairing-1/exchange')).toHaveLength(2)
  })

  it('코드가 만료되면 알리고 새 코드를 받을 수 있다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let issued = 0
    mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /device-pairings': () => {
        issued += 1
        return json({ ...pairing, code: issued === 1 ? '111111' : '222222' }, { status: 201 })
      },
      'GET /device-pairings/pairing-1': { status: 'expired' },
    })
    renderApp(PATHS.deviceConnect)
    await screen.findByLabelText('연결 코드 1 1 1 1 1 1')

    await vi.advanceTimersByTimeAsync(2600)
    expect(await screen.findByText('코드가 만료됐어요')).toBeInTheDocument()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: '새 코드 받기' }))

    expect(await screen.findByLabelText('연결 코드 2 2 2 2 2 2')).toBeInTheDocument()
  })

  it('보호자 동의가 없으면 연결을 마치지 못한다고 알린다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /device-pairings': () => json(pairing, { status: 201 }),
      'GET /device-pairings/pairing-1': { status: 'approved' },
      'POST /device-pairings/pairing-1/exchange': () => problem(403, 'CONSENT_REQUIRED'),
    })
    renderApp(PATHS.deviceConnect)
    await screen.findByLabelText('연결 코드 7 3 9 2 0 4')

    await vi.advanceTimersByTimeAsync(2600)

    expect(await screen.findByRole('alert')).toHaveTextContent('보호자 동의가 필요해요')
  })

  it('로그인 화면에서 연결 코드로 시작하기로 들어올 수 있다', async () => {
    mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /device-pairings': () => json(pairing, { status: 201 }),
    })
    const router = renderApp(PATHS.login)

    await userEvent.setup().click(await screen.findByRole('link', { name: '연결 코드로 시작하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.deviceConnect))
  })
})

describe('연결된 아이 기기 이어 쓰기', () => {
  it('새로고침해도 기기 쿠키로 아이 기기 세션을 이어 받아 아이 화면을 연다', async () => {
    const api = mockApi({
      'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
      'POST /device-sessions/resume': () => json(session),
    })
    const router = renderApp(PATHS.home)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidWho))
    expect(api.requests('POST', '/device-sessions/resume')).toHaveLength(1)
    // 사용자 정보와 소속은 읽지 못하게 막혀 있어서 부르지 않는다.
    expect(api.requests('GET', '/me/context')).toHaveLength(0)
  })

  it('이어 받지 못하면(연결이 풀림) 로그인 화면으로 간다', async () => {
    mockApi({
      'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
      'POST /device-sessions/resume': () => problem(404, 'NOT_FOUND'),
    })
    const router = renderApp(PATHS.home)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.login))
  })
})

describe('부모 홈 (연결 전·후)', () => {
  function openHome(overrides: Parameters<typeof mockApi>[0] = {}) {
    const api = mockApi({
      'GET /users/me': account,
      'GET /me/context': family,
      ...overrides,
    })
    const router = renderApp(PATHS.parentHome)
    return { api, router, user: userEvent.setup() }
  }

  it('아이패드를 연결하기 전에는 연결 안내를 보여 주고, 연결하기로 이동한다', async () => {
    const { router, user } = openHome({ 'GET /learners/learner-9/device': { device: null } })

    expect(await screen.findByRole('heading', { name: '서아 님의 오늘' })).toBeInTheDocument()
    expect(await screen.findByText('아이패드를 연결해 주세요')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '아이패드 연결하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentDevice))
  })

  it('연결하기 전에는 연습 기록이 아직 없다고 안내한다', async () => {
    openHome({ 'GET /learners/learner-9/device': { device: null } })

    const card = await screen.findByRole('region', { name: '연습 기록' })
    expect(within(card).getByText('아직 연습 기록이 없어요')).toBeInTheDocument()
  })

  it('나중에 할게요를 누르면 안내를 접는다', async () => {
    const { user } = openHome({ 'GET /learners/learner-9/device': { device: null } })

    await user.click(await screen.findByRole('button', { name: '나중에 할게요' }))

    expect(screen.queryByText('아이패드를 연결해 주세요')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '아이패드 연결하기' })).toBeInTheDocument()
  })

  it('연결된 뒤에는 연결 안내 대신 오늘의 연습 홈을 보여 준다', async () => {
    const day = '2026-11-27'
    const usage = {
      from: day,
      to: day,
      timezone: 'Asia/Seoul',
      learners: 1,
      participating: 0,
      notPracticed: 1,
      attempts: 0,
      daily: [],
      assignedOccurrences: 0,
      completedOccurrences: 0,
      completionRate: null,
    }
    openHome({
      'GET /learners/learner-9/device': { device },
      'GET /learners/learner-9/statistics': () => json(usage),
      'GET /learners/learner-9/today': { date: day, assignments: [] },
      'GET /learners/learner-9/feedback': { items: [] },
      'GET /learners/learner-9/stickers': { earned: 0, items: [] },
    })

    expect(
      await screen.findByRole('heading', { name: '오늘은 아직 연습하지 않았어요' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('아이패드를 연결해 주세요')).not.toBeInTheDocument()
  })
})

describe('아이패드 연결 (부모 휴대폰)', () => {
  function openDevice(overrides: Parameters<typeof mockApi>[0] = {}) {
    const api = mockApi({
      'GET /users/me': account,
      'GET /me/context': family,
      ...overrides,
    })
    const router = renderApp(PATHS.parentDevice)
    return { api, router, user: userEvent.setup() }
  }

  it('6자리를 모두 입력해야 연결할 수 있고, 숫자만 받는다', async () => {
    const { user } = openDevice({ 'GET /learners/learner-9/device': { device: null } })

    const input = await screen.findByLabelText('연결 코드')
    const connect = screen.getByRole('button', { name: '연결하기' })
    expect(connect).toBeDisabled()
    await user.type(input, '12ab345')
    expect(input).toHaveValue('12345')
    expect(connect).toBeDisabled()
    await user.type(input, '67')

    expect(input).toHaveValue('123456')
    expect(connect).toBeEnabled()
  })

  it('코드를 승인하면 이용자와 코드를 보내고, 새 기기가 나타나면 연결 정보를 보여 준다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let approved = false
    const { api } = openDevice({
      'GET /learners/learner-9/device': () => json({ device: approved ? device : null }),
      'POST /device-pairings/approve': () => {
        approved = true
        return json({ pairingId: 'pairing-1', status: 'approved' })
      },
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    await user.type(await screen.findByLabelText('연결 코드'), '739204')
    await user.click(screen.getByRole('button', { name: '연결하기' }))

    expect(await screen.findByText(/승인했어요/)).toBeInTheDocument()
    expect(api.requests('POST', '/device-pairings/approve')[0].body).toEqual({
      learnerId: 'learner-9',
      code: '739204',
    })
    await vi.advanceTimersByTimeAsync(3100)

    expect(await screen.findByText('서아의 아이패드가 연결됐어요')).toBeInTheDocument()
    expect(screen.getByText('iPad (아이패드) · 서아')).toBeInTheDocument()
  })

  it('코드가 틀리면 알려 주고, 동의가 없으면 동의 화면으로 안내한다', async () => {
    let reply = () => problem(404, 'NOT_FOUND')
    const { user } = openDevice({
      'GET /learners/learner-9/device': { device: null },
      'POST /device-pairings/approve': () => reply(),
    })
    const input = await screen.findByLabelText('연결 코드')

    await user.type(input, '000000')
    await user.click(screen.getByRole('button', { name: '연결하기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('코드를 찾지 못했어요')

    reply = () => problem(403, 'CONSENT_REQUIRED')
    await user.click(screen.getByRole('button', { name: '연결하기' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('보호자 동의가 필요해요'),
    )
    expect(screen.getByRole('link', { name: '보호자 동의하러 가기' })).toHaveAttribute(
      'href',
      PATHS.familyConsent,
    )
  })

  it('연결된 기기의 이름·연결한 날·마지막 사용을 보여 준다', async () => {
    openDevice({ 'GET /learners/learner-9/device': { device } })

    expect(await screen.findByText('서아의 아이패드가 연결됐어요')).toBeInTheDocument()
    expect(screen.getByText('iPad (아이패드) · 서아')).toBeInTheDocument()
    expect(screen.getByText('연결한 날')).toBeInTheDocument()
    expect(screen.getByText('11.27 (금) 14:02')).toBeInTheDocument()
    expect(screen.getByText('마지막 사용')).toBeInTheDocument()
    expect(screen.getByText('연결 방법')).toBeInTheDocument()
    expect(screen.getByText('연결 코드')).toBeInTheDocument()
    expect(screen.getByText(/서아의 기록과 스티커는 그대로예요/)).toBeInTheDocument()
  })

  it('연결을 끊으면 확인한 뒤 요청하고, 코드 입력으로 돌아가 안내한다', async () => {
    let linked = true
    const { api, user } = openDevice({
      'GET /learners/learner-9/device': () => json({ device: linked ? device : null }),
      'DELETE /learners/learner-9/device': () => {
        linked = false
        return new Response(null, { status: 204 })
      },
    })

    await user.click(await screen.findByRole('button', { name: '연결 끊기' }))
    const dialog = await screen.findByRole('dialog')
    expect(api.requests('DELETE', '/learners/learner-9/device')).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: '연결 끊기' }))

    // 기기 정보를 다시 불러온 뒤 코드 입력 화면에 안내가 남아 있다.
    expect(await screen.findByLabelText('연결 코드')).toBeInTheDocument()
    expect(screen.getByText('연결을 끊었어요. 아이패드는 로그아웃돼요.')).toBeInTheDocument()
    expect(api.requests('DELETE', '/learners/learner-9/device')).toHaveLength(1)
  })

  it('다른 아이패드로 바꾸기를 누르면 코드 입력으로 가고, 취소하면 돌아온다', async () => {
    const { user } = openDevice({ 'GET /learners/learner-9/device': { device } })

    await user.click(await screen.findByRole('button', { name: '다른 아이패드로 바꾸기' }))
    expect(await screen.findByLabelText('연결 코드')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '취소' }))

    expect(await screen.findByText('서아의 아이패드가 연결됐어요')).toBeInTheDocument()
  })
})
