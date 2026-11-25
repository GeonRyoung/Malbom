import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { OrgContext } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { loginResponse, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const TOKEN = 'a'.repeat(64)

const preview = {
  institutionName: '햇살 청각언어센터',
  alias: '정서아',
  expiresAt: '2026-12-01T00:00:00.000Z',
}

const linked: OrgContext = {
  memberships: [],
  familyLearners: [
    {
      learnerId: 'learner-9',
      institutionId: 'institution-1',
      alias: '정서아',
      learnerType: 'child',
      status: 'active',
    },
  ],
}

const consentNone = { policyVersion: 'family-v1', revision: 0, choices: {}, updatedAt: null }

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'POST /family-invitations/preview': preview,
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe('가족 계정 만들기(초대 수락)', () => {
  it('메일 링크의 토큰으로 초대를 확인하고, 로그인하지 않았으면 가입·로그인을 안내한다', async () => {
    const { api } = open(`${PATHS.familyJoin}#token=${TOKEN}`)

    expect(await screen.findByRole('region', { name: '초대 확인' })).toHaveTextContent(
      '햇살 청각언어센터',
    )
    expect(screen.getByText('초대받은 이용자: 정서아')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '계정 만들기' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '로그인' })).toBeInTheDocument()
    expect(api.requests('POST', '/family-invitations/preview')[0].body).toEqual({ token: TOKEN })
    // 로그인·가입하는 동안 잃지 않도록 이 탭에 기억한다.
    await waitFor(() => expect(window.sessionStorage.getItem('malbom.familyInvite')).toBe(TOKEN))
    // 토큰은 주소에서 지운다.
    expect(window.location.hash).toBe('')
  })

  it('로그인하면 초대 화면으로 돌아와 수락할 수 있다', async () => {
    const { router, user } = open(`${PATHS.familyJoin}#token=${TOKEN}`, {
      'POST /auth/login': loginResponse,
      'GET /me/context': linked,
    })

    await user.click(await screen.findByRole('link', { name: '로그인' }))
    await user.type(await screen.findByLabelText('이메일'), 'guardian@example.com')
    await user.type(screen.getByLabelText('비밀번호'), 'a-long-enough-password-1')
    await user.click(screen.getByRole('button', { name: '로그인' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.familyJoin))
    expect(await screen.findByRole('button', { name: '초대 수락하기' })).toBeInTheDocument()
  })

  it('링크 없이 들어오면 초대 링크가 필요하다고 알려 준다', async () => {
    open(PATHS.familyJoin)

    expect(await screen.findByText('초대 링크가 필요해요')).toBeInTheDocument()
  })

  it('기억해 둔 토큰이 있으면 링크 없이도 이어서 보여 준다', async () => {
    window.sessionStorage.setItem('malbom.familyInvite', TOKEN)
    open(PATHS.familyJoin)

    expect(await screen.findByRole('region', { name: '초대 확인' })).toBeInTheDocument()
  })

  it('만료된 초대는 알려 준다', async () => {
    open(`${PATHS.familyJoin}#token=${TOKEN}`, {
      'POST /family-invitations/preview': () => problem(410, 'INVITATION_EXPIRED'),
    })

    expect(await screen.findByText('초대를 확인하지 못했어요')).toBeInTheDocument()
    expect(screen.getByText(/초대가 만료됐어요/)).toBeInTheDocument()
  })

  it('로그인한 계정으로 수락하면 동의 화면으로 가고, 기억한 토큰을 지운다', async () => {
    const { api, router, user } = open(`${PATHS.familyJoin}#token=${TOKEN}`, {
      'GET /users/me': account,
      'GET /me/context': linked,
      'POST /family-invitations/accept': () =>
        json(
          { familyId: 'user-1', learnerId: 'learner-9', consentRequired: true },
          { status: 201 },
        ),
      'GET /learners/learner-9/consents': consentNone,
    })

    await user.click(await screen.findByRole('button', { name: '초대 수락하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.familyConsent))
    expect(api.requests('POST', '/family-invitations/accept')[0].body).toEqual({ token: TOKEN })
    expect(window.sessionStorage.getItem('malbom.familyInvite')).toBeNull()
    expect(await screen.findByText('정서아 님의 보호자 동의')).toBeInTheDocument()
  })

  it('초대받은 이메일이 아닌 계정이면 안내하고 토큰은 그대로 둔다', async () => {
    const { user } = open(`${PATHS.familyJoin}#token=${TOKEN}`, {
      'GET /users/me': account,
      'GET /me/context': { memberships: [], familyLearners: [] },
      'POST /family-invitations/accept': () => problem(404, 'NOT_FOUND'),
    })

    await user.click(await screen.findByRole('button', { name: '초대 수락하기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '초대를 받은 이메일의 계정으로 로그인',
    )
    expect(window.sessionStorage.getItem('malbom.familyInvite')).toBe(TOKEN)
  })

  it('이미 수락한 초대면 알리고 기억한 토큰을 지운다', async () => {
    const { user } = open(`${PATHS.familyJoin}#token=${TOKEN}`, {
      'GET /users/me': account,
      'GET /me/context': { memberships: [], familyLearners: [] },
      'POST /family-invitations/accept': () => problem(409, 'INVITATION_CLOSED'),
    })

    await user.click(await screen.findByRole('button', { name: '초대 수락하기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('이미 수락했거나 취소된 초대예요')
    expect(window.sessionStorage.getItem('malbom.familyInvite')).toBeNull()
  })
})

describe('보호자 동의', () => {
  function openConsent(overrides: Parameters<typeof mockApi>[0] = {}) {
    return open(PATHS.familyConsent, {
      'GET /users/me': account,
      'GET /me/context': linked,
      'GET /learners/learner-9/consents': consentNone,
      ...overrides,
    })
  }

  it('필수 3가지에 모두 동의해야 시작할 수 있다', async () => {
    const { user } = openConsent()

    const start = await screen.findByRole('button', { name: '필수 항목에 동의하고 시작' })
    expect(start).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /연습 기록 저장/ }))
    await user.click(screen.getByRole('checkbox', { name: /음성·결과 서버 전송/ }))
    expect(start).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /영상은 기기 안에서만/ }))

    expect(start).toBeEnabled()
  })

  it('동의를 저장하고 누가 쓰나요? 화면으로 간다(연구 참여는 고른 대로)', async () => {
    const { api, router, user } = openConsent({
      'PUT /learners/learner-9/consents': () =>
        json({ policyVersion: 'family-v1', revision: 1, choices: {}, updatedAt: null }),
    })

    await user.click(await screen.findByRole('checkbox', { name: /연습 기록 저장/ }))
    await user.click(screen.getByRole('checkbox', { name: /음성·결과 서버 전송/ }))
    await user.click(screen.getByRole('checkbox', { name: /영상은 기기 안에서만/ }))
    await user.click(screen.getByRole('checkbox', { name: /연구 참여/ }))
    await user.click(screen.getByRole('button', { name: '필수 항목에 동의하고 시작' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.familyRole))
    expect(api.requests('PUT', '/learners/learner-9/consents')[0].body).toEqual({
      policyVersion: 'family-v1',
      choices: [
        { kind: 'practiceStorage', accepted: true },
        { kind: 'phoneObservationTransfer', accepted: true },
        { kind: 'localMediaProcessing', accepted: true },
        { kind: 'research', accepted: true },
      ],
    })
  })

  it('연구 참여를 고르지 않으면 동의하지 않음으로 보낸다', async () => {
    const { api, user } = openConsent({
      'PUT /learners/learner-9/consents': () =>
        json({ policyVersion: 'family-v1', revision: 1, choices: {}, updatedAt: null }),
    })

    for (const name of [/연습 기록 저장/, /음성·결과 서버 전송/, /영상은 기기 안에서만/]) {
      await user.click(await screen.findByRole('checkbox', { name }))
    }
    await user.click(screen.getByRole('button', { name: '필수 항목에 동의하고 시작' }))

    await waitFor(() =>
      expect(api.requests('PUT', '/learners/learner-9/consents')[0].body).toMatchObject({
        choices: expect.arrayContaining([{ kind: 'research', accepted: false }]),
      }),
    )
  })

  it('이전에 동의한 내용을 채워서 보여 준다', async () => {
    openConsent({
      'GET /learners/learner-9/consents': {
        policyVersion: 'family-v1',
        revision: 2,
        choices: {
          practiceStorage: true,
          phoneObservationTransfer: true,
          localMediaProcessing: true,
          research: false,
        },
        updatedAt: '2026-11-25T00:00:00Z',
      },
    })

    expect(await screen.findByRole('checkbox', { name: /연습 기록 저장/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /연구 참여/ })).not.toBeChecked()
    expect(screen.getByRole('button', { name: '필수 항목에 동의하고 시작' })).toBeEnabled()
  })

  it('동의하지 않아요를 누르면 안내하고, 동의 없이 계속할 수 있다', async () => {
    const { api, router, user } = openConsent()

    await user.click(await screen.findByRole('button', { name: '동의하지 않아요' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      '영상·음성을 쓰는 연습을 시작할 수 없어요',
    )
    await user.click(screen.getByRole('button', { name: '동의 없이 계속하기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.familyRole))
    // 동의하지 않았으니 저장하지 않는다.
    expect(api.requests('PUT', '/learners/learner-9/consents')).toHaveLength(0)
  })

  it('저장에 실패하면 알린다', async () => {
    const { user } = openConsent({
      'PUT /learners/learner-9/consents': () => problem(422, 'CONSENT_CHOICES_INVALID'),
    })

    for (const name of [/연습 기록 저장/, /음성·결과 서버 전송/, /영상은 기기 안에서만/]) {
      await user.click(await screen.findByRole('checkbox', { name }))
    }
    await user.click(screen.getByRole('button', { name: '필수 항목에 동의하고 시작' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('동의 항목을 다시 확인해 주세요')
  })
})

describe('누가 쓰나요?', () => {
  function openRole() {
    return open(PATHS.familyRole, {
      'GET /users/me': account,
      'GET /me/context': linked,
    })
  }

  it('부모를 고르면 부모 홈으로 가고, 고른 사람을 기억한다', async () => {
    const { router, user } = openRole()

    await user.click(await screen.findByRole('button', { name: /부모예요/ }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentHome))
    expect(window.localStorage.getItem(`malbom.familyLastRole.${account.id}`)).toBe('parent')
  })

  it('아이를 고르면 아이패드 사용 안내를 보여 준다', async () => {
    const { router, user } = openRole()

    await user.click(await screen.findByRole('button', { name: /아이예요/ }))

    expect(await screen.findByText('아이는 아이패드에서 연습해요')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.familyRole)
    expect(window.localStorage.getItem(`malbom.familyLastRole.${account.id}`)).toBe('child')
    await user.click(screen.getByRole('button', { name: '다시 고르기' }))
    expect(await screen.findByRole('button', { name: /부모예요/ })).toBeInTheDocument()
  })

  it('지난번에 고른 사람을 알려 준다', async () => {
    window.localStorage.setItem(`malbom.familyLastRole.${account.id}`, 'child')
    openRole()

    expect(await screen.findByText(/지난번에 고른 사람: 아이/)).toBeInTheDocument()
    void within
  })
})
