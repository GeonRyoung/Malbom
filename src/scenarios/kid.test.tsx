import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PracticeAttempt } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { session as practiceSession } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const L = '/learners/learner-9'
const deviceSession = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }

const assignment = {
  id: 'assign-1',
  learnerId: 'learner-9',
  kind: 'assignment',
  status: 'assigned',
  revision: 1,
  createdAt: '2026-11-26T00:00:00.000Z',
  catalogKeys: ['gungmul', 'ap'],
  instruction: '입술을 동그랗게 모아요.',
  unit: 'word',
  dueDate: '2099-12-31',
  repetitionsPerDay: 1,
}

const board = {
  activeGoal: 'goal-1',
  boardId: 'board-1',
  earned: 5,
  required: 8,
  remaining: 3,
  status: 'active',
}

const contentSeven = {
  id: 'content-7',
  categoryId: 'category-1',
  kind: 'word',
  difficulty: 'beginner',
  practiceText: '우유',
  pronunciationText: '우유',
  revision: 3,
  guideSteps: [],
  summary: '입술을 모아요.',
  estimatedSeconds: 30,
  sortOrder: 1,
  updatedAt: '2026-11-01T00:00:00.000Z',
}

beforeEach(() => {
  window.sessionStorage.clear()
})

/** 연결된 아이패드(기기 세션)로 아이 화면을 연다. */
function openKid(path: string, overrides: Parameters<typeof mockApi>[0] = {}, state?: unknown) {
  const api = mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json(deviceSession),
    [`GET ${L}/today`]: {
      date: '2026-11-26',
      assignments: [assignment],
      stickersToday: 0,
      practiceModes: [],
    },
    [`GET ${L}/sticker-board`]: board,
    ...overrides,
  })
  const router = renderApp(path, state)
  return { api, router, user: userEvent.setup() }
}

describe('아이패드 오늘의 학습', () => {
  it('선생님 숙제와 내가 고른 것, 오늘의 스티커판을 보여 준다', async () => {
    openKid(PATHS.kidHome)

    // 첫 화면은 코드를 내려받느라 느릴 수 있어서 숙제가 보일 때까지 넉넉히 기다린다.
    expect(
      await screen.findByRole('heading', { name: '국물, 앞' }, { timeout: 4000 }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '서아야, 안녕! 오늘은 2가지만 해 보자' }),
    ).toBeInTheDocument()
    expect(screen.getByText('입술을 동그랗게 모아요.')).toBeInTheDocument()
    expect(screen.getByText('선생님 숙제')).toBeInTheDocument()
    expect(screen.getByText('내가 고른 것')).toBeInTheDocument()
    expect(await screen.findByText(/스티커 5장!/)).toHaveTextContent('3장 더 모으면')
    expect(screen.getByRole('progressbar', { name: '스티커 모으기' })).toHaveAttribute(
      'aria-valuenow',
      '5',
    )
  })

  it('오늘 받은 스티커가 있으면 스티커판이 0장이어도(목표를 정하기 전에 받음) 오늘 받은 장수를 알려 준다', async () => {
    openKid(PATHS.kidHome, {
      [`GET ${L}/today`]: {
        date: '2026-11-26',
        assignments: [assignment],
        stickersToday: 1,
        activities: [{ mode: 'self', completed: true }],
      },
      [`GET ${L}/sticker-board`]: { ...board, earned: 0, remaining: 8 },
    })

    expect(await screen.findByText('오늘 받은 스티커 1장')).toBeInTheDocument()
    expect(await screen.findByText(/스티커 0장!/)).toBeInTheDocument()
  })

  it('오늘 받은 스티커가 없으면 오늘 받은 장수 줄은 보이지 않는다', async () => {
    openKid(PATHS.kidHome)

    expect(await screen.findByText(/스티커 5장!/)).toBeInTheDocument()
    expect(screen.queryByText(/오늘 받은 스티커/)).not.toBeInTheDocument()
  })

  it('서버 콘텐츠로 배정한 숙제는 콘텐츠의 글자를 보여 준다', async () => {
    openKid(PATHS.kidHome, {
      [`GET ${L}/today`]: {
        date: '2026-11-26',
        assignments: [
          { ...assignment, catalogKeys: [], contentIds: ['content-7'], instruction: null },
        ],
        stickersToday: 0,
        practiceModes: [],
      },
      'GET /contents/content-7': contentSeven,
    })

    expect(await screen.findByRole('heading', { name: '우유' })).toBeInTheDocument()
    expect(screen.getByText('선생님이 준 숙제예요')).toBeInTheDocument()
  })

  it('오늘의 과제의 첫 문장을 서버 스냅샷으로 열고 해당 과제 세션을 만든다', async () => {
    const material = { ...contentSeven, contentId: 'snapshot-1', contentRevision: 3 }
    const { user, api, router } = openKid(PATHS.kidHome, {
      [`GET ${L}/today`]: {
        date: '2026-11-26',
        assignments: [
          {
            ...assignment,
            catalogKeys: [],
            contentIds: ['snapshot-1', 'snapshot-2'],
            materials: [material, { ...material, contentId: 'snapshot-2', practiceText: '바다' }],
          },
        ],
      },
      'POST /practice-sessions': () =>
        json(practiceSession, { status: 201, headers: { ETag: '"1"' } }),
    })
    // 문장이 여러 개여도 시작은 하나이고, 첫 문장부터 차례로 합니다.
    expect(screen.queryByRole('link', { name: '바다' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('link', { name: '우유, 바다 시작' }))
    expect(await screen.findByRole('heading', { name: '우유' })).toBeVisible()
    expect(screen.getByText('단어 1 / 2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '말하기 시작' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidRecording))
    expect(api.requests('GET', '/contents/snapshot-1')).toHaveLength(0)
    expect(api.requests('POST', '/practice-sessions')[0].body).toEqual({
      contentId: 'snapshot-1',
      contentRevision: 3,
      assignmentId: assignment.id,
    })
  })

  it('숙제가 없으면 내가 고른 것만 보여 준다', async () => {
    openKid(PATHS.kidHome, {
      [`GET ${L}/today`]: {
        date: '2026-11-26',
        assignments: [],
        stickersToday: 0,
        practiceModes: [],
      },
    })

    expect(
      await screen.findByRole('heading', { name: '서아야, 안녕! 오늘은 1가지만 해 보자' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('선생님 숙제')).not.toBeInTheDocument()
  })

  it('숙제를 불러오지 못하면 알려 주고 다시 불러올 수 있다', async () => {
    let fail = true
    const { user } = openKid(PATHS.kidHome, {
      [`GET ${L}/today`]: () =>
        fail
          ? problem(503, 'UNAVAILABLE')
          : json({
              date: '2026-11-26',
              assignments: [assignment],
              stickersToday: 0,
              practiceModes: [],
            }),
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('선생님 숙제를 불러오지 못했어요')
    fail = false
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }))
    expect(await screen.findByRole('heading', { name: '국물, 앞' })).toBeInTheDocument()
  })

  it('스티커판 목표가 없으면 모을 수 있다고만 안내한다', async () => {
    openKid(PATHS.kidHome, { [`GET ${L}/sticker-board`]: { activeGoal: null } })

    expect(await screen.findByText('연습을 마치면 스티커를 모을 수 있어요.')).toBeInTheDocument()
  })

  it('연습을 마치고 돌아오면 마쳤다고 알려 준다', async () => {
    openKid(PATHS.kidHome, {}, { finished: true })

    expect(await screen.findByText(/오늘도 연습을 마쳤어요/)).toBeInTheDocument()
  })

  it('숙제의 시작을 누르면 그 단어의 학습 지도로 간다', async () => {
    const { router, user } = openKid(PATHS.kidHome)

    await user.click(await screen.findByRole('link', { name: '국물, 앞 시작' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGuide))
    expect(router.state.location.search).toBe('?key=gungmul&assignment=assign-1')
    expect(await screen.findByRole('heading', { name: '국물' })).toBeInTheDocument()
    expect(screen.getByText('선생님 숙제')).toBeInTheDocument()
    expect(screen.getByText('선생님: “입술을 동그랗게 모아요.”')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /입 모양 따라 하기/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /소리 내기/ })).toBeInTheDocument()
  })

  it('내가 고른 것의 시작을 누르면 단어를 고르고, 고른 단어의 학습 지도로 간다', async () => {
    const { router, user } = openKid(PATHS.kidHome)

    await user.click(await screen.findByRole('link', { name: '내가 고른 단어 시작' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidChoose))
    expect(
      await screen.findByRole('heading', { name: '어떤 단어를 해 볼까요?' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: '우유' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGuide))
    expect(router.state.location.search).toBe('?key=uyu')
    expect(await screen.findByText('내가 고른 것')).toBeInTheDocument()
  })

  it('학습 지도의 "말하기 시작"을 누르면 녹음으로 가고, 어떤 숙제였는지 기억해 둔다', async () => {
    const { router, user } = openKid(`${PATHS.kidGuide}?key=gungmul&assignment=assign-1`)

    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidRecording))
    // 서버가 연습을 숙제에 묶도록 연습 세션을 만들 때 숙제 번호가 함께 가야 한다.
    expect(router.state.location.state).toMatchObject({
      draft: { catalogKey: 'gungmul', assignmentId: 'assign-1' },
    })
  })

  it('내가 고른 단어로 시작하면 숙제 번호 없이 간다', async () => {
    const { router, user } = openKid(`${PATHS.kidGuide}?key=uyu`)

    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidRecording))
    expect(router.state.location.state).toMatchObject({ draft: { catalogKey: 'uyu' } })
    expect((router.state.location.state as { draft: object }).draft).not.toHaveProperty(
      'assignmentId',
    )
  })

  it('콘텐츠로 배정한 숙제는 연습 세션을 만들 때 숙제 번호를 보내고 녹음으로 간다', async () => {
    const { api, router, user } = openKid(
      `${PATHS.kidGuide}?content=content-7&assignment=assign-2`,
      {
        'GET /contents/content-7': contentSeven,
        'POST /practice-sessions': () =>
          json({ ...practiceSession, id: 'session-7' }, { status: 201, headers: { ETag: '"1"' } }),
      },
    )

    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidRecording))
    const [created] = api.requests('POST', '/practice-sessions')
    expect(created.body).toEqual({
      contentId: 'content-7',
      contentRevision: 3,
      assignmentId: 'assign-2',
    })
    expect(created.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(router.state.location.state).toEqual({ sessionId: 'session-7' })
  })

  it('기존 세션을 열면 아이 녹음 화면에서 원래 단어로 이어간다', async () => {
    const { api, router, user } = openKid(
      PATHS.kidGuide + '?content=content-7&assignment=new-assignment',
      {
        'GET /contents/content-7': contentSeven,
        'POST /practice-sessions': () =>
          json({ code: 'ACTIVE_SESSION_EXISTS', resourceId: practiceSession.id }, { status: 409 }),
        'GET /practice-sessions/session-1': () =>
          json(
            { ...practiceSession, assignmentId: 'original-assignment' },
            { headers: { ETag: '"1"' } },
          ),
      },
    )
    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))
    const resume = await screen.findByRole('link', { name: '진행 중인 연습 열기' })
    expect(resume).toHaveAttribute('href', PATHS.kidRecording)
    await user.click(resume)
    expect(
      await screen.findByRole('heading', { level: 1, name: practiceSession.content.practiceText }),
    ).toBeInTheDocument()
    expect(router.state.location.state).toEqual({ sessionId: practiceSession.id })
    expect(api.requests('POST', '/practice-sessions')).toHaveLength(1)
  })

  it('이전 아이패드 녹음 탭도 원래 세션을 유지해 새 경로로 이동한다', async () => {
    const { router } = openKid(
      '/sample/practice/recording',
      {
        'GET /practice-sessions/session-1': () =>
          json(practiceSession, { headers: { ETag: '"1"' } }),
      },
      { sessionId: practiceSession.id },
    )
    await screen.findByRole('heading', { level: 1, name: practiceSession.content.practiceText })
    expect(router.state.location.pathname).toBe(PATHS.kidRecording)
    expect(router.state.location.state).toEqual({ sessionId: practiceSession.id })
  })

  it('이미 진행 중인 연습이 있어 시작하지 못하면 알려 주고 다시 누를 수 있다', async () => {
    const { user } = openKid(`${PATHS.kidGuide}?content=content-7&assignment=assign-2`, {
      'GET /contents/content-7': contentSeven,
      'POST /practice-sessions': () => problem(409, 'ACTIVE_SESSION_EXISTS'),
    })

    await user.click(await screen.findByRole('button', { name: '말하기 시작' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('아직 끝내지 못한 연습이 있어요')
    expect(screen.getByRole('button', { name: '말하기 시작' })).toBeEnabled()
  })

  it('단어를 불러오지 못하면 알려 주고 다시 불러올 수 있다', async () => {
    let fail = true
    const { user } = openKid(`${PATHS.kidGuide}?content=content-7`, {
      'GET /contents/content-7': () => (fail ? problem(503, 'UNAVAILABLE') : json(contentSeven)),
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('단어를 불러오지 못했어요')
    fail = false
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }))
    expect(await screen.findByRole('heading', { name: '우유' })).toBeInTheDocument()
  })

  it('고기 연습에서 측면을 누르면 선택한 음절의 CHIMERA 단면을 보여 준다', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.stubGlobal(
      'Worker',
      class {
        onmessage?: (event: { data: unknown }) => void
        postMessage({ stills }: { stills: boolean }) {
          this.onmessage?.({
            data: {
              lesson: {
                fps: 1,
                frames: stills ? [{}, {}] : [],
                phones: [
                  { position: 'nucleus', ipa: 'o', pron: 'ㅗ', t0: 0, t1: 1 },
                  { position: 'nucleus', ipa: 'i', pron: 'ㅣ', t0: 1, t1: 2 },
                ],
              },
            },
          })
        }
        terminate() {}
      },
    )
    const { user } = openKid(`${PATHS.kidGuide}?key=gogi`)

    const group = await screen.findByRole('group', { name: '입 모양 보는 방향' })
    const front = within(group).getByRole('button', { name: '정면' })
    const side = within(group).getByRole('button', { name: '측면' })
    expect(front).toHaveAttribute('aria-pressed', 'true')
    expect(side).toHaveAttribute('aria-pressed', 'false')

    await user.click(side)
    expect(await screen.findByRole('img', { name: /^고 CHIMERA 측면/ })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '2번째 음절 기' }))
    expect(screen.getByRole('img', { name: /^기 CHIMERA 측면/ })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '전체' }))
    expect(screen.getByRole('img', { name: /^고기 CHIMERA 측면/ })).toBeVisible()

    await user.click(front)
    expect(front).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('img', { name: /CHIMERA 측면/ })).toBeNull()
  })

  it('"설명 다시 보기"를 누르면 단어마다 있는 한 줄 설명을 말풍선으로 보여 주고 닫을 수 있다', async () => {
    const { user } = openKid(`${PATHS.kidGuide}?key=gungmul`)

    const button = await screen.findByRole('button', { name: '설명 다시 보기' })
    // 처음에는 설명 말풍선이 없고, 단어 설명은 위쪽 분홍 띠에도 나오지 않는다.
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(button).toHaveAttribute('aria-expanded', 'false')

    await user.click(button)
    const bubble = screen.getByRole('note')
    expect(bubble).toHaveTextContent('혀 뒤를 올린 채 콧소리로')
    expect(button).toHaveAttribute('aria-expanded', 'true')

    await user.click(within(bubble).getByRole('button', { name: '설명 닫기' }))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('Esc를 누르면 설명 말풍선이 닫힌다', async () => {
    const { user } = openKid(`${PATHS.kidGuide}?key=ttal`)

    await user.click(await screen.findByRole('button', { name: '설명 다시 보기' }))
    expect(screen.getByRole('note')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('치료사 지시 문구는 위쪽 띠에 그대로 보이고, 단어 설명은 말풍선에만 나온다', async () => {
    const { user } = openKid(
      `${PATHS.kidGuide}?key=gungmul&assignment=assign-1`,
      {},
      {
        instruction: '입술을 동그랗게 모아요.',
      },
    )

    expect(await screen.findByText('선생님: “입술을 동그랗게 모아요.”')).toBeInTheDocument()
    expect(screen.queryByText(/혀 뒤를 올린 채/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '설명 다시 보기' }))
    expect(screen.getByRole('note')).toHaveTextContent('혀 뒤를 올린 채 콧소리로')
  })

  it('알 수 없는 단어면 오늘의 학습으로 돌려보낸다', async () => {
    const { router } = openKid(`${PATHS.kidGuide}?key=nothing`)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })
})

describe('아이패드 연습 마치기', () => {
  const attempt: PracticeAttempt = {
    id: 'attempt-1',
    sessionId: 'session-1',
    ordinal: 1,
    practiceDurationMs: 2000,
    selfRating: null,
    analysisStatus: 'succeeded',
    analysisSummary: {
      feedbackCards: [{ title: '입술을 모아 봐요', message: '입술을 앞으로 동그랗게 모아요.' }],
      soundGraph: null,
    },
    recordedAt: '2026-11-26T01:00:00.000Z',
  }
  const resultState = {
    sessionId: 'session-1',
    attempt,
    word: {
      contentId: 'content-1',
      contentRevision: 1,
      practiceText: '국물',
      pronunciationText: '궁물',
    },
  }

  /** 단어가 하나뿐인 숙제: 이 연습을 마치면 숙제 한 회차가 끝난다. */
  const oneWordToday = {
    date: '2026-11-26',
    assignments: [{ ...assignment, catalogKeys: ['gungmul'] }],
    stickersToday: 0,
    activities: [],
  }

  function result(overrides: Parameters<typeof mockApi>[0] = {}) {
    return openKid(
      PATHS.kidResult,
      {
        [`GET ${L}/today`]: oneWordToday,
        'GET /practice-sessions/session-1': () =>
          json(practiceSession, { headers: { ETag: '"1"' } }),
        ...overrides,
      },
      resultState,
    )
  }

  it('몇 번째 시도인지와 서버가 준 안내 카드를 쉬운 말로 보여 준다', async () => {
    result()

    expect(await screen.findByText('1번째 시도')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '국물' })).toBeInTheDocument()
    expect(screen.getByText('입술을 모아 봐요')).toBeInTheDocument()
    expect(screen.getByText('입술을 앞으로 동그랗게 모아요.')).toBeInTheDocument()
  })

  it('연습을 마치면 세션을 끝내고 숙제 회차로 올린 뒤 스티커 받기 화면으로 간다', async () => {
    const { api, router, user } = result({
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
      'GET /practice-sessions/session-1': () =>
        json({ ...practiceSession, assignmentId: 'assign-1' }, { headers: { ETag: '"1"' } }),
      'POST /assignments/assign-1/completions': () => json({ stickerDelta: 1 }, { status: 201 }),
    })

    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
    const [complete] = api.requests('POST', '/practice-sessions/session-1/complete')
    expect(complete.headers.get('If-Match')).toBe('"1"')
    expect(complete.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(api.requests('POST', '/assignments/assign-1/completions')[0].body).toEqual({
      sessionId: 'session-1',
      occurrenceId: 'session-1',
    })
    expect(await screen.findByRole('heading', { name: '스티커를 받았어요!' })).toBeInTheDocument()
  })

  it('오늘 받을 스티커를 이미 다 받았으면 그렇게 알려 준다', async () => {
    const { router, user } = result({
      // 서버가 "숙제 스티커를 받았다"고 알려 줄 때만 이미 받은 것으로 본다
      [`GET ${L}/today`]: {
        ...oneWordToday,
        stickersToday: 1,
        activities: [{ mode: 'assignment', completed: true }],
      },
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
      'GET /practice-sessions/session-1': () =>
        json({ ...practiceSession, assignmentId: 'assign-1' }, { headers: { ETag: '"1"' } }),
      'POST /assignments/assign-1/completions': () => problem(409, 'ASSIGNMENT_NOT_DUE'),
    })

    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    expect(await screen.findByText(/이미 다 받았어요/)).toBeInTheDocument()
  })

  it('숙제 회차로 올리는 중 알 수 없는 오류가 나면 알려 주고 다시 누르게 한다', async () => {
    const { router, user } = result({
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
      'GET /practice-sessions/session-1': () =>
        json({ ...practiceSession, assignmentId: 'assign-1' }, { headers: { ETag: '"1"' } }),
      'POST /assignments/assign-1/completions': () => problem(503, 'UNAVAILABLE'),
    })

    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))

    // 서버가 잠깐 응답하지 못해도 스티커를 놓치지 않도록, 연습은 마친 채로 두고 다시 누르게 합니다.
    expect(await screen.findByRole('alert')).toHaveTextContent('연습을 마치지 못했어요')
    expect(router.state.location.pathname).toBe(PATHS.kidResult)
  })

  it('이전 탭에 숙제가 남아 있어도 자율 연습을 마치면 숙제 회차를 올리지 않는다', async () => {
    window.sessionStorage.setItem('malbom:kid-practice', 'old-assignment')
    const { api, router, user } = result({
      'POST /practice-sessions/session-1/complete': () =>
        json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
    })

    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    expect(api.calls.some((call) => call.path.includes('/completions'))).toBe(false)
  })

  it('연습을 마치지 못하면 알려 주고 다시 누를 수 있다', async () => {
    let fail = true
    const { router, user } = result({
      'POST /practice-sessions/session-1/complete': () =>
        fail
          ? problem(503, 'UNAVAILABLE')
          : json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
    })

    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('연습을 마치지 못했어요')
    expect(router.state.location.pathname).toBe(PATHS.kidResult)

    fail = false
    await user.click(screen.getByRole('button', { name: '연습 마치기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })

  it('한 번 더 말해 보기를 누르면 같은 연습의 녹음으로 간다', async () => {
    const { router, user } = result()

    await user.click(await screen.findByRole('button', { name: '한 번 더 말해 보기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidRecording))
  })

  it('결과 없이 열면 오늘의 학습으로 돌려보낸다', async () => {
    const { router } = openKid(PATHS.kidResult)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })

  it('연습을 쉬었을 때의 화면에서 오늘의 학습으로 돌아간다', async () => {
    const { router, user } = openKid(PATHS.kidStopped)

    const stopped = await screen.findByRole('heading', { name: '쉬었다 해도 괜찮아요' })
    expect(
      within(stopped.closest('section')!).getByText(/언제든 다시 할 수 있어요/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '오늘의 연습으로' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })
})

describe('아이패드 학습 지도의 단어 바꾸기', () => {
  it('치료사 숙제를 하는 화면에는 단어 바꾸기가 없다', async () => {
    openKid(`${PATHS.kidGuide}?key=gungmul&assignment=assign-1`)

    expect(await screen.findByRole('heading', { name: '국물' })).toBeVisible()
    expect(screen.queryByRole('link', { name: '단어 바꾸기' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '나중에 하기' })).toBeInTheDocument()
  })

  it('내가 고른 단어를 하는 화면에는 단어 바꾸기가 있다', async () => {
    openKid(`${PATHS.kidGuide}?key=gungmul`)

    expect(await screen.findByRole('heading', { name: '국물' })).toBeVisible()
    expect(screen.getByRole('link', { name: '단어 바꾸기' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '나중에 하기' })).not.toBeInTheDocument()
  })
})
