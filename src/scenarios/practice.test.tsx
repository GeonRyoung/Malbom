import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { session, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

describe('로그인', () => {
  it('로그인 정보가 틀리면 안내하고 로그인 화면에 남는다', async () => {
    mockApi({
      'GET /users/me': () => problem(401, 'AUTHENTICATION_REQUIRED'),
      'POST /auth/login': () =>
        problem(401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 맞지 않아요.'),
    })
    const router = renderApp(PATHS.login)
    const user = userEvent.setup()

    await screen.findByRole('heading', { name: '로그인' })
    await user.type(screen.getByLabelText('이메일'), account.email)
    await user.type(screen.getByLabelText('비밀번호'), 'wrong-password-123')
    await user.click(screen.getByRole('button', { name: '로그인' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '이메일 또는 비밀번호가 맞지 않아요.',
    )
    expect(router.state.location.pathname).toBe(PATHS.login)
  })
})

describe('연습 중간에 그만두기', () => {
  /** 로그인한 상태로, 서버에 진행 중인 연습의 녹음 화면을 연다. */
  async function openRecording(overrides: Parameters<typeof mockApi>[0] = {}) {
    const api = mockApi({
      'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
      'POST /device-sessions/resume': {
        learnerId: 'learner-9',
        alias: '서아',
        csrfToken: 'csrf-device',
      },
      'GET /practice-sessions/session-1': () => json(session, { headers: { ETag: '"1"' } }),
      ...overrides,
    })
    const router = renderApp(PATHS.kidRecording, { sessionId: session.id })
    await screen.findByRole('heading', { level: 1, name: session.content.practiceText })
    return { api, router, user: userEvent.setup() }
  }

  it('연습 중단을 확인하면 서버의 연습을 중단하고 중단 화면으로 간다', async () => {
    const { api, router, user } = await openRecording({
      'POST /practice-sessions/session-1/abandon': { ...session, status: 'abandoned' },
    })

    await user.click(screen.getByRole('button', { name: '연습 중단' }))
    expect(await screen.findByRole('heading', { name: '연습을 중단할까요?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '중단하고 나가기' }))

    expect(await screen.findByRole('heading', { name: '쉬었다 해도 괜찮아요' })).toBeInTheDocument()
    expect(screen.getByText(session.content.practiceText)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidStopped)

    // 중단 요청은 방금 조회한 ETag를 If-Match로 보내고, 같은 요청을 다시 보내도 안전하도록 Idempotency-Key를 붙인다.
    const [abandon] = api.requests('POST', '/practice-sessions/session-1/abandon')
    expect(abandon.headers.get('If-Match')).toBe('"1"')
    expect(abandon.headers.get('Idempotency-Key')).toBeTruthy()
    expect(abandon.headers.get('X-CSRF-Token')).toBeTruthy()
  })

  it('"계속 연습하기"를 누르면 연습을 중단하지 않고 녹음 화면에 남는다', async () => {
    const { api, router, user } = await openRecording()

    await user.click(screen.getByRole('button', { name: '연습 중단' }))
    await user.click(await screen.findByRole('button', { name: '계속 연습하기' }))

    expect(router.state.location.pathname).toBe(PATHS.kidRecording)
    expect(api.requests('POST', '/practice-sessions/session-1/abandon')).toHaveLength(0)
  })

  it('이미 끝난 연습이어도 중단된 것으로 보고 중단 화면으로 보낸다', async () => {
    const { router, user } = await openRecording({
      'POST /practice-sessions/session-1/abandon': () => problem(409, 'SESSION_NOT_ACTIVE'),
    })

    await user.click(screen.getByRole('button', { name: '연습 중단' }))
    await user.click(await screen.findByRole('button', { name: '중단하고 나가기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidStopped))
    expect(await screen.findByRole('heading', { name: '쉬었다 해도 괜찮아요' })).toBeInTheDocument()
  })

  it('서버에 닿지 못하면 안내하고 모달에 남아 다시 시도할 수 있다', async () => {
    const { router, user } = await openRecording({
      'POST /practice-sessions/session-1/abandon': () => {
        throw new TypeError('Failed to fetch')
      },
    })

    await user.click(screen.getByRole('button', { name: '연습 중단' }))
    await user.click(await screen.findByRole('button', { name: '중단하고 나가기' }))

    expect(await screen.findByText('네트워크 연결을 확인해 주세요.')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidRecording)
    expect(screen.getByRole('button', { name: '중단하고 나가기' })).toBeEnabled()
  })

  it('중단한 뒤 "같은 내용 다시 시작"을 누르면 새 연습을 만들어 녹음 화면으로 돌아간다', async () => {
    const { api, router, user } = await openRecording({
      'GET /practice-sessions/session-1': () =>
        json({ ...session, assignmentId: 'assign-1' }, { headers: { ETag: '"1"' } }),
      'POST /practice-sessions/session-1/abandon': { ...session, status: 'abandoned' },
      'POST /practice-sessions': () =>
        json({ ...session, id: 'session-2' }, { status: 201, headers: { ETag: '"1"' } }),
      'GET /practice-sessions/session-2': () =>
        json({ ...session, id: 'session-2' }, { headers: { ETag: '"1"' } }),
    })

    await user.click(screen.getByRole('button', { name: '연습 중단' }))
    await user.click(await screen.findByRole('button', { name: '중단하고 나가기' }))
    await user.click(await screen.findByRole('button', { name: '같은 내용 다시 시작' }))

    await screen.findByRole('heading', { level: 1, name: session.content.practiceText })
    expect(router.state.location.pathname).toBe(PATHS.kidRecording)
    expect(router.state.location.state).toEqual({ sessionId: 'session-2' })

    // 같은 단어(내용과 개정 번호)로, 중복 생성을 막는 Idempotency-Key와 함께 만든다.
    const [create] = api.requests('POST', '/practice-sessions')
    expect(create.body).toEqual({
      contentId: 'content-1',
      contentRevision: 1,
      assignmentId: 'assign-1',
    })
    expect(create.headers.get('Idempotency-Key')).toBeTruthy()
  })
})
