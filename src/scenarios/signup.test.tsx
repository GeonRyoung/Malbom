import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { mockApi, problem } from '../test/api.ts'
import { accepted, policies } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'
import { PATHS } from '../routes/paths.ts'

const PASSWORD = 'correct-horse-battery-1'

/** 가입 화면을 열고 약관 정보를 불러올 때까지 기다린다. */
async function openSignup(overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
    'GET /policies/current': policies,
    ...overrides,
  })
  const router = renderApp(PATHS.signup)
  await screen.findByRole('heading', { name: '회원가입' })
  await waitFor(() => expect(api.requests('GET', '/policies/current')).toHaveLength(1))
  return { api, router, user: userEvent.setup() }
}

async function fillForm(user: ReturnType<typeof userEvent.setup>, password = PASSWORD) {
  await user.type(screen.getByLabelText('이름'), '서아')
  await user.type(screen.getByLabelText('이메일'), 'seoa@example.com')
  await user.type(screen.getByLabelText('비밀번호'), password)
  await user.type(screen.getByLabelText('비밀번호 확인'), password)
}

/** 체크박스의 이름에는 "필수" 표시가 붙어 있어서 앞부분으로 찾는다. */
const termsCheckbox = () => screen.getByRole('checkbox', { name: /^이용약관 동의/ })

async function agreeToTerms(user: ReturnType<typeof userEvent.setup>) {
  await user.click(termsCheckbox())
  await user.click(screen.getByRole('checkbox', { name: /^개인정보 수집·이용 동의/ }))
}

describe('처음 가입', () => {
  it('정보를 입력하고 약관에 동의하면 가입을 요청하고 인증 메일 안내 화면으로 간다', async () => {
    const { api, router, user } = await openSignup({ 'POST /auth/registrations': accepted })

    await fillForm(user)
    await agreeToTerms(user)
    await user.click(screen.getByRole('button', { name: '가입하고 메일 인증하기' }))

    expect(await screen.findByRole('heading', { name: '메일을 확인해 주세요' })).toBeInTheDocument()
    expect(screen.getByText('seoa@example.com')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.verifyEmail)

    // 가입 요청에는 지금 시행 중인 약관 버전이 함께 가고, 비밀번호 확인 값은 서버로 보내지 않는다.
    const [request] = api.requests('POST', '/auth/registrations')
    expect(request.body).toEqual({
      email: 'seoa@example.com',
      password: PASSWORD,
      displayName: '서아',
      consent: {
        termsVersion: 'terms-v3',
        privacyVersion: 'privacy-v2',
        termsAccepted: true,
        privacyAccepted: true,
      },
    })
    // 쓰기 요청에는 CSRF 토큰이 붙는다.
    expect(request.headers.get('X-CSRF-Token')).toBe('csrf-anonymous')
  })

  it('"전체 동의"를 누르면 두 필수 약관이 함께 선택되고, 다시 누르면 함께 해제된다', async () => {
    const { user } = await openSignup()

    await user.click(screen.getByRole('checkbox', { name: '전체 동의' }))
    expect(termsCheckbox()).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /^개인정보 수집·이용 동의/ })).toBeChecked()

    await user.click(screen.getByRole('checkbox', { name: '전체 동의' }))
    expect(termsCheckbox()).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /^개인정보 수집·이용 동의/ })).not.toBeChecked()
  })

  it('가입 화면에 기관 치료사용 문구를 두지 않고, 백엔드에 없는 기관 코드 입력도 두지 않는다', async () => {
    await openSignup()

    expect(screen.queryByText('기관 치료사용')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('기관 코드')).not.toBeInTheDocument()
  })

  it('필수 약관에 동의하지 않으면 가입을 요청하지 않는다', async () => {
    const { api, user } = await openSignup()

    await fillForm(user)
    await user.click(screen.getByRole('button', { name: '가입하고 메일 인증하기' }))

    expect(await screen.findAllByText('필수 항목에 모두 동의해 주세요.')).not.toHaveLength(0)
    expect(api.requests('POST', '/auth/registrations')).toHaveLength(0)
  })

  it('비밀번호가 너무 짧거나 서로 다르면 해당 칸에 안내하고 요청하지 않는다', async () => {
    const { api, user } = await openSignup()

    await user.type(screen.getByLabelText('이름'), '서아')
    await user.type(screen.getByLabelText('이메일'), 'seoa@example.com')
    await user.type(screen.getByLabelText('비밀번호'), 'short')
    await user.type(screen.getByLabelText('비밀번호 확인'), 'different')
    await agreeToTerms(user)
    await user.click(screen.getByRole('button', { name: '가입하고 메일 인증하기' }))

    expect(await screen.findByText('비밀번호는 15자 이상으로 입력해 주세요.')).toBeInTheDocument()
    expect(screen.getByText('비밀번호가 서로 달라요.')).toBeInTheDocument()
    expect(api.requests('POST', '/auth/registrations')).toHaveLength(0)
  })

  it('약관이 그사이 바뀌었으면 동의를 다시 받고 최신 약관 정보를 다시 불러온다', async () => {
    const { api, user } = await openSignup({
      'POST /auth/registrations': () => problem(409, 'POLICY_VERSION_MISMATCH'),
    })

    await fillForm(user)
    await agreeToTerms(user)
    await user.click(screen.getByRole('button', { name: '가입하고 메일 인증하기' }))

    expect(
      await screen.findByText('약관이 바뀌었어요. 내용을 확인하고 다시 동의해 주세요.'),
    ).toBeInTheDocument()
    expect(termsCheckbox()).not.toBeChecked()
    await waitFor(() => expect(api.requests('GET', '/policies/current')).toHaveLength(2))
  })
})
