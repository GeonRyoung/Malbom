import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskView } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { renderApp } from '../test/render.tsx'

// 카메라·마이크·모델은 jsdom에 없어서, 한 번 녹음해 저장하는 흐름(usePhoneTake)은 "말하기 시작"을 누르면 바로 저장되는 대역으로 바꾼다.
vi.mock('../pages/practice/usePhoneTake.ts', () => ({
  usePhoneTake: ({
    resolveSession,
    onSaved,
  }: {
    resolveSession: () => Promise<{ id: string }>
    onSaved: (saved: { session: { id: string }; attempt: unknown; assessment: unknown }) => unknown
  }) => {
    const [phase, setPhase] = useState('idle')
    const video = useRef(null)
    return {
      video,
      phase,
      message: '',
      stopOpen: false,
      levels: [],
      elapsed: 0,
      playback: null,
      connecting: false,
      serverError: undefined,
      connectCamera: async () => setPhase('ready'),
      record: async () => {
        setPhase('saving')
        const session = await resolveSession()
        await onSaved({ session, attempt: {}, assessment: null })
      },
      retrySave: async () => undefined,
      finishRecording: () => undefined,
      retake: () => undefined,
      requestStop: () => undefined,
      resume: () => undefined,
    }
  },
}))

const session = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }
const keys = ['bul', 'pul', 'ppul', 'dal', 'tal', 'ttal', 'gul', 'kul']
const texts = ['불', '풀', '뿔', '달', '탈', '딸', '굴', '쿨']

const assessment: TaskView = {
  id: 'task-1',
  learnerId: 'learner-9',
  kind: 'assessment',
  status: 'assigned',
  revision: 1,
  createdAt: '2026-11-20T00:00:00.000Z',
  assessmentKind: 'initial',
  catalogKeys: keys,
}

function practiceSession(id: string, key: string) {
  return {
    id,
    content: {
      contentId: `content-${key}`,
      contentRevision: 1,
      categoryId: 'contrast',
      kind: 'word',
      difficulty: 'beginner',
      practiceText: key,
      pronunciationText: key,
      guideSteps: [],
    },
    status: 'in_progress',
    attemptCount: 0,
    totalPracticeDurationMs: 0,
    createdAt: '2026-11-26T00:00:00.000Z',
    expiresAt: '2026-11-27T00:00:00.000Z',
    finishedAt: null,
    revision: 1,
  }
}

/** 서버는 평가를 마치면 지정을 해제한다(목록에서 completed로 돌아온다). 문지기가 돌아온 화면에서 다시 읽기 때문에 가짜 서버도 같게 한다. */
let assessmentDone = false
const finishAssessment = () => {
  assessmentDone = true
}

function assessmentApi(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  let created = 0
  return mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json(session),
    'GET /learners/learner-9/assessments': () =>
      json({ items: [assessmentDone ? { ...assessment, status: 'completed' } : assessment] }),
    'POST /practice-sessions': (call) => {
      const key = (call.body as { catalogKey: string }).catalogKey
      created += 1
      return json(practiceSession(`session-${created}`, key), {
        status: 201,
        headers: { ETag: '"1"' },
      })
    },
    'GET /practice-sessions/session-1': () =>
      json(practiceSession('session-1', 'bul'), { headers: { ETag: '"2"' } }),
    ...extra,
  })
}

beforeEach(() => {
  window.localStorage.clear()
  assessmentDone = false
})

describe('시작 평가 (아이패드)', () => {
  it('지정된 평가가 없으면 오늘의 학습으로 보낸다', async () => {
    mockApi({
      'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
      'POST /device-sessions/resume': () => json(session),
      'GET /learners/learner-9/assessments': () =>
        json({ items: [{ ...assessment, status: 'completed' }] }),
    })
    const router = renderApp(PATHS.kidAssessment)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })

  it('8개 단어와 진행 상황, 평가 중 안내를 보여 준다', async () => {
    assessmentApi()
    renderApp(PATHS.kidAssessment)

    expect(await screen.findByRole('heading', { name: '처음 말해 보기' })).toBeInTheDocument()
    expect(screen.getByText('1 / 8 · 약 5분')).toBeInTheDocument()
    const list = screen.getByRole('list', { name: '평가 단어 목록' })
    for (const text of texts) expect(list).toHaveTextContent(text)
    expect(screen.getByText('1번째 단어')).toBeInTheDocument()
    expect(screen.getByText('오늘은 고쳐 주는 말이 안 나와요.')).toBeInTheDocument()
    expect(screen.getByText('시험이 아니에요. 지금 말하는 모습만 봐요.')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '내 입 모양 보기' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  it('한 단어를 말하면 평가 문항으로 세션을 열고 마친 뒤 다음 단어로 간다', async () => {
    const api = assessmentApi({
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession('session-1', 'bul'), status: 'completed' }),
    })
    renderApp(PATHS.kidAssessment)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))
    // 카메라가 준비되면 바로 녹음을 시작한다(대역은 준비 상태로 바뀐다).
    await waitFor(() => expect(screen.getByText('2 / 8 · 약 5분')).toBeInTheDocument())

    expect(api.requests('POST', '/practice-sessions')[0].body).toEqual({
      catalogKey: 'bul',
      assessmentId: 'task-1',
    })
    const complete = api.requests('POST', '/practice-sessions/session-1/complete')[0]
    expect(complete.headers.get('If-Match')).toBe('"2"')
    expect(screen.getByText('2번째 단어')).toBeInTheDocument()
    expect(JSON.parse(window.localStorage.getItem('malbom.kid.assessment.task-1')!)).toEqual([
      'session-1',
    ])
    // 평가 중에는 결과(맞고 틀림)를 보여 주지 않는다.
    expect(screen.queryByText(/잘했어요|틀렸어요/)).not.toBeInTheDocument()
  })

  it('저장해 둔 문항 다음부터 이어서 하고, 8개를 마치면 평가를 끝내고 오늘의 학습으로 간다', async () => {
    const ids = Array.from({ length: 7 }, (_, index) => `done-${index + 1}`)
    window.localStorage.setItem('malbom.kid.assessment.task-1', JSON.stringify(ids))
    const api = assessmentApi({
      'GET /practice-sessions/session-1': () =>
        json(practiceSession('session-1', 'kul'), { headers: { ETag: '"2"' } }),
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession('session-1', 'kul'), status: 'completed' }),
      'POST /assessments/task-1/complete': () => {
        finishAssessment()
        return json({ ...assessment, status: 'completed' })
      },
    })
    const router = renderApp(PATHS.kidAssessment)
    const user = userEvent.setup()

    expect(await screen.findByText('8 / 8 · 약 5분')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '말하기 시작' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    expect(await screen.findByRole('heading', { name: /오늘은 \d가지만 해 보자/ })).toBeVisible()
    expect(router.state.location.pathname).toBe(PATHS.kidHome)
    expect(api.requests('POST', '/practice-sessions')[0].body).toEqual({
      catalogKey: 'kul',
      assessmentId: 'task-1',
    })
    expect(api.requests('POST', '/assessments/task-1/complete')[0].body).toEqual({
      sessionIds: [...ids, 'session-1'],
    })
    expect(window.localStorage.getItem('malbom.kid.assessment.task-1')).toBeNull()
  })

  it('평가를 끝내지 못하면 마친 문항은 그대로 두고 다시 시도할 수 있다', async () => {
    const ids = Array.from({ length: 8 }, (_, index) => `done-${index + 1}`)
    window.localStorage.setItem('malbom.kid.assessment.task-1', JSON.stringify(ids))
    let attempts = 0
    const api = assessmentApi({
      'POST /assessments/task-1/complete': () => {
        attempts += 1
        if (attempts === 1) return problem(503, 'SERVICE_UNAVAILABLE')
        finishAssessment()
        return json({ ...assessment, status: 'completed' })
      },
    })
    const router = renderApp(PATHS.kidAssessment)
    const user = userEvent.setup()

    // 8개를 모두 마친 채 돌아오면 바로 이어서 끝내려 하고, 실패하면 다시 시도할 수 있다.
    await user.click(await screen.findByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    expect(await screen.findByRole('heading', { name: /오늘은 \d가지만 해 보자/ })).toBeVisible()
    expect(router.state.location.pathname).toBe(PATHS.kidHome)
    expect(api.requests('POST', '/assessments/task-1/complete')).toHaveLength(2)
    expect(api.requests('POST', '/practice-sessions')).toHaveLength(0)
  })

  it('지난번에 끝내지 못한 세션이 남아 있으면 중단하고 다시 연다', async () => {
    let created = 0
    const api = assessmentApi({
      'POST /practice-sessions': () => {
        created += 1
        return created === 1
          ? new Response(
              JSON.stringify({
                status: 409,
                code: 'ACTIVE_SESSION_EXISTS',
                detail: '진행 중인 연습이 있습니다.',
                resourceId: 'old-session',
              }),
              { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
            )
          : json(practiceSession('session-1', 'bul'), { status: 201, headers: { ETag: '"1"' } })
      },
      'GET /practice-sessions/old-session': () =>
        json(practiceSession('old-session', 'bul'), { headers: { ETag: '"7"' } }),
      'POST /practice-sessions/old-session/abandon': () =>
        json({ ...practiceSession('old-session', 'bul'), status: 'abandoned' }),
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession('session-1', 'bul'), status: 'completed' }),
    })
    renderApp(PATHS.kidAssessment)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))
    await waitFor(() => expect(screen.getByText('2 / 8 · 약 5분')).toBeInTheDocument())
    expect(
      api.requests('POST', '/practice-sessions/old-session/abandon')[0].headers.get('If-Match'),
    ).toBe('"7"')
    expect(api.requests('POST', '/practice-sessions')).toHaveLength(2)
  })
})
