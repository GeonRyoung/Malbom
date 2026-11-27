import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PATHS } from '../routes/paths.ts'
import { mockApi, problem } from '../test/api.ts'
import { user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

describe('로그인이 필요한 화면', () => {
  it('로그인하지 않고 연습 화면을 열면 로그인 화면으로 보낸다', async () => {
    mockApi({ 'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED') })
    const router = renderApp(PATHS.kidRecording)

    expect(await screen.findByRole('heading', { name: '로그인' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.login)
  })

  it('약관 재동의가 필요한 사용자는 동의하기 전에는 연습 화면 대신 약관 화면으로 보낸다', async () => {
    mockApi({ 'GET /users/me': { ...account, policyConsentRequired: true } })
    const router = renderApp(PATHS.kidRecording)

    await screen.findByRole('heading', { level: 1 })
    expect(router.state.location.pathname).toBe(PATHS.consent)
  })
})
