import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { OrgLearner } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { policies, therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const ORG = '/institutions/institution-1'

function learner(id: string): OrgLearner {
  return {
    learnerId: id,
    institutionId: 'institution-1',
    alias: id,
    learnerType: 'child',
    status: 'active',
    learningPlan: {},
    shareResults: false,
    revision: 1,
  }
}

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': () => json(account, { headers: { ETag: '"v1"' } }),
    'GET /me/context': therapistContext,
    'GET /policies/current': policies,
    [`GET ${ORG}/learners`]: { items: [learner('a'), learner('b'), learner('c')] },
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

describe('치료사 내 정보', () => {
  it('계정 정보와 소속 기관, 담당 이용자 수, 약관 버전을 보여 준다', async () => {
    open(PATHS.therapistAccount)

    expect(await screen.findByRole('heading', { name: '내 정보' })).toBeInTheDocument()
    const profile = screen.getByRole('region', { name: account.displayName })
    expect(within(profile).getByText('햇살 언어재활센터')).toBeInTheDocument()
    expect(within(profile).getByText(account.email)).toBeInTheDocument()
    await waitFor(() => expect(within(profile).getByText('3명')).toBeInTheDocument())
    const policyCard = screen.getByRole('region', { name: '약관·동의 기록' })
    expect(await within(policyCard).findByText('이용약관 vterms-v3')).toBeInTheDocument()
    expect(within(policyCard).getByText('개인정보 처리방침 vprivacy-v2')).toBeInTheDocument()
  })

  it('프로필 수정·비밀번호 변경·계정 삭제로 치료사 틀 안에서 이동한다', async () => {
    const { router, user } = open(PATHS.therapistAccount)
    // 처음 여는 화면은 코드 조각(lazy)을 불러오느라 화면이 한 번 더 바뀔 수 있어, 눌러도 이동하지 않았으면 다시 누른다.
    const goTo = (name: string, path: string) =>
      waitFor(
        async () => {
          if (router.state.location.pathname !== path) {
            await user.click(await screen.findByRole('link', { name }))
          }
          expect(router.state.location.pathname).toBe(path)
        },
        { timeout: 8000 },
      )

    await goTo('비밀번호 변경', PATHS.therapistAccountPassword)
    // 왼쪽 메뉴가 그대로 있다.
    expect(screen.getByRole('link', { name: '대시보드' })).toBeInTheDocument()

    await router.navigate(PATHS.therapistAccount)
    await goTo('계정 삭제', PATHS.therapistAccountDelete)
  }, 20_000)
  it('왼쪽 아래 내 정보 카드로 들어온다', async () => {
    const { router, user } = open(PATHS.therapistHome)

    await user.click(await screen.findByRole('link', { name: '내 정보' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.therapistAccount))
  })

  it('프로필을 저장하면 내 정보로 돌아가 안내한다', async () => {
    const { api, router, user } = open(PATHS.therapistAccountProfile, {
      'PATCH /users/me': () =>
        json({ ...account, displayName: '새 이름', revision: 2 }, { headers: { ETag: '"v2"' } }),
    })

    const name = await screen.findByLabelText('표시 이름')
    await user.clear(name)
    await user.type(name, '새 이름')
    await user.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.therapistAccount))
    expect(await screen.findByRole('status')).toHaveTextContent('프로필을 저장했어요.')
    const [patch] = api.requests('PATCH', '/users/me')
    expect(patch.body).toEqual({ displayName: '새 이름' })
    expect(patch.headers.get('If-Match')).toBe('"v1"')
    // 내 정보 카드에 바꾼 이름이 보인다.
    expect(screen.getByRole('heading', { name: '새 이름' })).toBeInTheDocument()
  })

  it('프로필 수정 화면은 바꾼 이름이 보호자에게 보이는 예시를 보여 준다', async () => {
    open(PATHS.therapistAccountProfile)

    expect(await screen.findByText('보호자에게 이렇게 보여요')).toBeInTheDocument()
    expect(screen.getByText(`${account.displayName} 치료사`)).toBeInTheDocument()
  })

  it('비밀번호를 바꾸면 내 정보로 돌아가 안내한다', async () => {
    const { api, router, user } = open(PATHS.therapistAccountPassword, {
      'POST /users/me/password': () => new Response(null, { status: 204 }),
    })

    await user.type(await screen.findByLabelText('현재 비밀번호'), 'old-password-1234567')
    await user.type(screen.getByLabelText('새 비밀번호'), 'new-password-1234567')
    await user.type(screen.getByLabelText('새 비밀번호 확인'), 'new-password-1234567')
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.therapistAccount))
    expect(await screen.findByRole('status')).toHaveTextContent('비밀번호를 바꿨어요.')
    expect(api.requests('POST', '/users/me/password')[0].body).toEqual({
      currentPassword: 'old-password-1234567',
      newPassword: 'new-password-1234567',
    })
  })

  it('새 비밀번호는 백엔드 규칙(15자 이상)을 안내한다', async () => {
    const { user } = open(PATHS.therapistAccountPassword)

    await user.type(await screen.findByLabelText('새 비밀번호'), 'short')

    expect(screen.getByText('새 비밀번호는 15자 이상으로 정해요.')).toBeInTheDocument()
    expect(screen.getByText('15자 이상')).toBeInTheDocument()
  })

  it('취소는 치료사 내 정보로 돌아간다', async () => {
    const { router, user } = open(PATHS.therapistAccountPassword)

    await user.click(await screen.findByRole('link', { name: '취소' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.therapistAccount))
  })

  it('계정 삭제는 확인과 비밀번호가 있어야 하고, 완료하면 삭제 완료 화면으로 간다', async () => {
    const { api, router, user } = open(PATHS.therapistAccountDelete, {
      'POST /users/me/deletion': () => new Response(null, { status: 204 }),
    })

    await user.click(await screen.findByRole('button', { name: /삭제/, hidden: false }))
    expect(await screen.findByText('삭제되는 내용을 확인해 주세요.')).toBeInTheDocument()
    expect(api.requests('POST', '/users/me/deletion')).toHaveLength(0)

    await user.click(screen.getByRole('checkbox', { name: /위 내용을 확인했어요/ }))
    await user.type(screen.getByLabelText('비밀번호 확인'), 'my-password-1234567')
    await user.click(screen.getByRole('button', { name: /삭제/ }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.accountDeleted))
    expect(api.requests('POST', '/users/me/deletion')[0].body).toEqual({
      currentPassword: 'my-password-1234567',
      confirmation: 'DELETE',
    })
  })

  it('현재 비밀번호가 틀리면 그 칸에 알려 준다', async () => {
    const { user } = open(PATHS.therapistAccountPassword, {
      'POST /users/me/password': () => problem(422, 'VALIDATION_ERROR', '입력값을 확인해 주세요.'),
    })

    await user.type(await screen.findByLabelText('현재 비밀번호'), 'wrong-password-12345')
    await user.type(screen.getByLabelText('새 비밀번호'), 'new-password-1234567')
    await user.type(screen.getByLabelText('새 비밀번호 확인'), 'new-password-1234567')
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
