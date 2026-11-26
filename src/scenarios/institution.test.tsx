import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import {
  emptyContext,
  guardianContext,
  therapistContext,
  user as account,
} from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

/** 로그인한 상태로 홈(`/`)을 연다. 역할은 서버가 알려 주는 소속으로 정해진다. */
function openHome(handlers: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({ 'GET /users/me': account, ...handlers })
  const router = renderApp(PATHS.home)
  return { api, router }
}

describe('로그인 후 역할 정하기', () => {
  it('기관에 소속된 치료사는 치료사 홈으로 간다', async () => {
    const { router } = openHome({ 'GET /me/context': therapistContext })

    expect(await screen.findByRole('heading', { name: '대시보드' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.therapistHome)
  })

  it('이용자가 연결된 보호자는 부모 홈으로 간다', async () => {
    const { router } = openHome({ 'GET /me/context': guardianContext, [`GET /learners/${guardianContext.familyLearners[0].learnerId}/device`]: { device: null } })

    expect(await screen.findByRole('heading', { name: guardianContext.familyLearners[0].alias + ' 님의 오늘' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.parentHome)
  })

  it('기관에도 가족에도 속하지 않으면 기관 코드 가입 화면으로 간다', async () => {
    const { router } = openHome({ 'GET /me/context': emptyContext })

    expect(
      await screen.findByRole('heading', { name: '기관 코드를 입력해 주세요' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.institutionJoin)
  })

  it('역할 정보를 불러오지 못하면 안내하고, 다시 불러오면 역할에 맞는 화면으로 간다', async () => {
    let attempts = 0
    const { router } = openHome({
      'GET /me/context': () => {
        attempts += 1
        return attempts === 1 ? problem(503, 'SERVICE_UNAVAILABLE') : json(therapistContext)
      },
    })
    const user = userEvent.setup()

    expect(await screen.findByText('내 정보를 불러오지 못했어요')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }))

    expect(await screen.findByRole('heading', { name: '대시보드' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.therapistHome)
  })

  it('다른 역할의 화면 주소로 들어오면 자기 역할의 홈으로 보낸다', async () => {
    mockApi({ 'GET /users/me': account, 'GET /me/context': therapistContext })
    const router = renderApp(PATHS.parentHome)

    expect(await screen.findByRole('heading', { name: '대시보드' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.therapistHome)
  })
})

describe('기관 코드로 치료사 가입', () => {
  /** 기관에 가입하기 전에는 소속이 없고, 가입하면 치료사 소속이 생긴다. */
  async function openJoin(overrides: Parameters<typeof mockApi>[0] = {}) {
    let joined = false
    const api = mockApi({
      'GET /users/me': account,
      'GET /me/context': () => json(joined ? therapistContext : emptyContext),
      'POST /institution-memberships': () => {
        joined = true
        return json(
          { institutionId: 'institution-1', role: 'therapist', status: 'active', canManage: true },
          { status: 201 },
        )
      },
      ...overrides,
    })
    const router = renderApp(PATHS.institutionJoin)
    await screen.findByRole('heading', { name: '기관 코드를 입력해 주세요' })
    return { api, router, user: userEvent.setup() }
  }

  it('코드를 입력해 가입하면 치료사로 가입하고 치료사 홈으로 간다', async () => {
    const { api, router, user } = await openJoin()

    await user.type(screen.getByLabelText('기관 코드'), '  SUN-4821  ')
    await user.click(screen.getByRole('button', { name: '기관에 가입하기' }))

    expect(await screen.findByRole('heading', { name: '대시보드' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.therapistHome)

    // 앞뒤 공백은 지우고, 치료사로 가입한다. 쓰기 요청이라 CSRF 토큰이 붙는다.
    const [request] = api.requests('POST', '/institution-memberships')
    expect(request.body).toEqual({ institutionCode: 'SUN-4821', requestedRole: 'therapist' })
    expect(request.headers.get('X-CSRF-Token')).toBeTruthy()
  })

  it('코드가 맞지 않거나 이메일이 기관에 등록되어 있지 않으면 안내하고 화면에 남는다', async () => {
    const { router, user } = await openJoin({
      'POST /institution-memberships': () => problem(404, 'NOT_FOUND'),
    })

    await user.type(screen.getByLabelText('기관 코드'), 'WRONG-CODE')
    await user.click(screen.getByRole('button', { name: '기관에 가입하기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '기관 코드가 맞지 않거나, 이 계정의 이메일이 기관에 등록되어 있지 않아요.',
    )
    expect(router.state.location.pathname).toBe(PATHS.institutionJoin)
  })

  it('코드가 비었거나 6자보다 짧으면 요청하지 않고 안내한다', async () => {
    const { api, user } = await openJoin()

    await user.click(screen.getByRole('button', { name: '기관에 가입하기' }))
    expect(await screen.findByText('기관 코드를 입력해 주세요.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('기관 코드'), 'ABC')
    await user.click(screen.getByRole('button', { name: '기관에 가입하기' }))
    expect(
      await screen.findByText('기관 코드는 6자 이상 80자 이하로 입력해 주세요.'),
    ).toBeInTheDocument()

    expect(api.requests('POST', '/institution-memberships')).toHaveLength(0)
  })

  it('이미 기관에 소속된 계정이 이 주소로 들어오면 홈으로 보낸다', async () => {
    mockApi({ 'GET /users/me': account, 'GET /me/context': therapistContext })
    const router = renderApp(PATHS.institutionJoin)

    expect(await screen.findByRole('heading', { name: '대시보드' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.therapistHome)
  })

  it('로그인하지 않았으면 로그인 화면으로 보낸다', async () => {
    mockApi({ 'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED') })
    const router = renderApp(PATHS.institutionJoin)

    expect(await screen.findByRole('heading', { name: '로그인' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.login)
  })
})
