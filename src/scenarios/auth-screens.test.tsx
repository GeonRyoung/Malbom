import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { policies, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

it('계정 프로필 접근이 제한된 아이 기기도 연결한 이용자로 복원한다', async () => {
  mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json({ learnerId: 'learner-1', alias: '연습', csrfToken: 'device-token' }),
  })
  renderApp(PATHS.kidWelcome)
  expect(await screen.findByRole('heading', { name: '누구예요?' })).toBeInTheDocument()
})

describe('치료사 로그인 화면', () => {
  it('치료사 · 보호자 안내와 링크, 이용자 안내를 보여 준다', async () => {
    mockApi({ 'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED') })
    renderApp(PATHS.login)

    await screen.findByRole('heading', { name: '로그인' })
    expect(screen.getByText('치료사 · 보호자')).toBeInTheDocument()
    expect(
      screen.getByText('계정으로 로그인해 연습과 가족 연결을 이어가세요.'),
    ).toBeInTheDocument()

    expect(screen.getByRole('link', { name: '비밀번호 찾기' })).toHaveAttribute(
      'href',
      PATHS.forgotPassword,
    )
    expect(screen.getByRole('link', { name: '회원가입' })).toHaveAttribute(
      'href',
      PATHS.signup,
    )
    // 기관 도입 문의는 연결 주소를 제공하지 않는다.
    expect(screen.getByText('기관 도입 문의')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '기관 도입 문의' })).not.toBeInTheDocument()
    expect(screen.getByText('아이와 함께 시작하시나요?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '아이 기기 연결' })).toHaveAttribute('href', PATHS.deviceConnect)
  })
})

describe('약관 재동의', () => {
  /** 약관이 바뀐 계정으로 로그인해 있다가, 동의하면 약관 재동의가 필요 없는 계정이 된다. */
  async function openConsent(overrides: Parameters<typeof mockApi>[0] = {}) {
    let consented = false
    const api = mockApi({
      'GET /users/me': () =>
        json(consented ? account : { ...account, policyConsentRequired: true }, {
          headers: { ETag: '"1"' },
        }),
      'GET /policies/current': policies,
      'POST /users/me/policy-consents': () => {
        consented = true
        return new Response(null, { status: 204 })
      },
      ...overrides,
    })
    // 로그인 후 가려던 샘플 화면으로 들어가면 약관 재동의 화면으로 보낸다.
    const router = renderApp(PATHS.sample)
    await screen.findByRole('heading', { name: '약관이 바뀌었어요' })
    return { api, router, user: userEvent.setup() }
  }

  it('새 약관의 시행일과 버전, 전문 보기 링크를 카드로 보여 준다', async () => {
    const { router } = await openConsent()

    expect(router.state.location.pathname).toBe(PATHS.consent)
    // 약관 정보는 화면이 뜬 뒤에 불러오므로 기다린다.
    expect(await screen.findByText(/2026\.01\.01부터 새 약관이 적용돼요/)).toBeInTheDocument()

    const terms = screen
      .getByText('이용약관', { selector: '.checkbox__label' })
      .closest('.consent__card')!
    expect(within(terms as HTMLElement).getByText(/버전 terms-v3/)).toBeInTheDocument()
    expect(
      within(terms as HTMLElement).getByRole('link', { name: '이용약관 전문 보기 (새 창)' }),
    ).toHaveAttribute('href', 'https://example.com/terms')

    const privacy = screen
      .getByText('개인정보 처리방침', { selector: '.checkbox__label' })
      .closest('.consent__card')!
    expect(within(privacy as HTMLElement).getByText(/버전 privacy-v2/)).toBeInTheDocument()

    // 모두 동의하기 전에는 계속할 수 없다.
    expect(screen.getByRole('button', { name: '동의하고 계속하기' })).toBeDisabled()
  })

  it('모두 동의하고 계속하면 지금 약관 버전으로 동의를 저장하고 가려던 화면으로 돌아간다', async () => {
    const { api, router, user } = await openConsent()

    await user.click(screen.getByRole('checkbox', { name: '변경된 약관에 모두 동의해요' }))
    expect(screen.getByRole('checkbox', { name: /^이용약관/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /^개인정보 처리방침/ })).toBeChecked()
    await user.click(screen.getByRole('button', { name: '동의하고 계속하기' }))

    expect(await screen.findByRole('heading', { name: '샘플로 체험' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.sample)
    expect(api.requests('POST', '/users/me/policy-consents')[0].body).toEqual({
      termsVersion: 'terms-v3',
      privacyVersion: 'privacy-v2',
      termsAccepted: true,
      privacyAccepted: true,
    })
  })

  it('동의하는 사이 약관이 또 바뀌었으면 동의를 다시 받고 최신 약관을 다시 불러온다', async () => {
    const { api, user } = await openConsent({
      'POST /users/me/policy-consents': () => problem(409, 'POLICY_VERSION_MISMATCH'),
    })

    await user.click(screen.getByRole('checkbox', { name: '변경된 약관에 모두 동의해요' }))
    await user.click(screen.getByRole('button', { name: '동의하고 계속하기' }))

    expect(
      await screen.findByText('약관이 또 바뀌었어요. 내용을 확인하고 다시 동의해 주세요.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '변경된 약관에 모두 동의해요' })).not.toBeChecked()
    await screen.findByRole('checkbox', { name: /^이용약관/ })
    expect(api.requests('GET', '/policies/current')).toHaveLength(2)
  })

  it('동의하지 않고 로그아웃하면 로그인 화면으로 간다', async () => {
    const { router, user } = await openConsent({
      'POST /auth/logout': () => new Response(null, { status: 204 }),
    })

    await user.click(screen.getByRole('button', { name: '동의하지 않고 로그아웃' }))

    expect(await screen.findByRole('heading', { name: '로그인' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.login)
  })
})
