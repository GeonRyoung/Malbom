import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { PracticeAttempt } from '../api/types.ts'
import { loadRun, newRun, saveRun } from '../pages/kid/assignmentRun.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { session as practiceSession } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

/**
 * 치료사가 여러 문장을 숙제로 준 경우: 시작 한 번으로 문장을 차례로 끝까지 하고,
 * 마지막 문장을 마친 뒤에만 서버에 회차 완료를 보내며, 끝낸 숙제는 홈에서 끝났다고 보여 준다.
 * 서버 규칙은 MalBom-was `POST /assignments/{id}/completions` 기준이다(숙제의 모든 문장을 마쳐야 한 회차, 스티커는 하루 횟수를 채운 회차에서만).
 */

const L = '/learners/learner-9'
const deviceSession = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }

function material(id: string, text: string) {
  return {
    contentId: id,
    contentRevision: 1,
    categoryId: 'category-1',
    kind: 'sentence' as const,
    difficulty: 'beginner' as const,
    practiceText: text,
    pronunciationText: text,
    guideSteps: [{ order: 1, image: null, instruction: '천천히 읽어요.' }],
  }
}

const SENTENCES = [
  material('c-1', '우유 주세요'),
  material('c-2', '바다에 가요'),
  material('c-3', '나무가 커요'),
]

function homework(id: string, materials = SENTENCES, repetitionsPerDay = 1) {
  return {
    id,
    learnerId: 'learner-9',
    kind: 'assignment',
    status: 'assigned',
    revision: 1,
    createdAt: '2026-11-26T00:00:00.000Z',
    catalogKeys: [],
    contentIds: materials.map((item) => item.contentId),
    materials,
    instruction: '천천히 읽어요.',
    unit: 'sentence',
    dueDate: '2099-12-31',
    repetitionsPerDay,
  }
}

function todayOf(assignments: unknown[], extra: Record<string, unknown> = {}) {
  return {
    date: '2026-11-26',
    assignments,
    stickersToday: 0,
    practiceModes: [],
    activities: [
      { mode: 'assignment', completed: false },
      { mode: 'retry', completed: false },
      { mode: 'self', completed: false },
    ],
    ...extra,
  }
}

const attempt: PracticeAttempt = {
  id: 'attempt-1',
  sessionId: 'session-1',
  ordinal: 1,
  practiceDurationMs: 2000,
  selfRating: null,
  analysisStatus: 'succeeded',
  analysisSummary: { feedbackCards: [], soundGraph: null },
  recordedAt: '2026-11-26T01:00:00.000Z',
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

/** n번째 연습 세션의 결과 화면 상태 */
function resultOf(n: number, text: string, contentId: string) {
  return {
    sessionId: `session-${n}`,
    attempt: { ...attempt, sessionId: `session-${n}` },
    word: { contentId, contentRevision: 1, practiceText: text, pronunciationText: text },
  }
}

/** 연결된 아이패드로 여는 가짜 서버. 세션 n은 숙제 assignmentId에 속한 것으로 답한다. */
function server(
  assignments: unknown[],
  sessions: Record<string, string | null>,
  overrides: Parameters<typeof mockApi>[0] = {},
) {
  const handlers: Parameters<typeof mockApi>[0] = {
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json(deviceSession),
    [`GET ${L}/today`]: () => json(todayOf(assignments)),
    [`GET ${L}/sticker-board`]: { activeGoal: 'goal-1', earned: 5, required: 8, remaining: 3 },
    ...overrides,
  }
  for (const [id, assignmentId] of Object.entries(sessions)) {
    handlers[`GET /practice-sessions/${id}`] = () =>
      json({ ...practiceSession, id, assignmentId }, { headers: { ETag: '"1"' } })
    handlers[`POST /practice-sessions/${id}/complete`] = () =>
      json({ ...practiceSession, id, status: 'completed' }, { headers: { ETag: '"2"' } })
  }
  return mockApi(handlers)
}

function pathAndQuery(router: ReturnType<typeof renderApp>) {
  const { pathname, search } = router.state.location
  return pathname + search
}

describe('숙제의 여러 문장을 한 가지 흐름으로', () => {
  it('시작은 한 번이고, 문장마다 다음 문장으로 이어지다가 마지막에만 회차 완료를 보낸다', async () => {
    const api = server([homework('assign-1')], {
      'session-1': 'assign-1',
      'session-2': 'assign-1',
      'session-3': 'assign-1',
    })
    api.calls.length = 0
    const user = userEvent.setup()

    // 홈: 숙제 카드 하나에 시작 버튼 하나, 문장은 진행 표시로만 보인다.
    renderApp(PATHS.kidHome)
    expect(await screen.findByRole('heading', { name: '우유 주세요 외 2개' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '바다에 가요' })).not.toBeInTheDocument()
    expect(screen.getByText('오늘은 2가지만 해 보자', { exact: false })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: /우유 주세요.*시작/ }))
    expect(await screen.findByRole('heading', { name: '우유 주세요' })).toBeInTheDocument()
    expect(screen.getByText('문장 1 / 3')).toBeInTheDocument()
    cleanup()

    // 첫 문장을 마치면 홈으로 나가지 않고 두 번째 문장의 학습 지도로 간다.
    let router = renderApp(PATHS.kidResult, resultOf(1, '우유 주세요', 'c-1'))
    await user.click(await screen.findByRole('button', { name: '다음 문장' }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-2&assignment=assign-1'),
    )
    expect(await screen.findByRole('heading', { name: '바다에 가요' })).toBeInTheDocument()
    expect(screen.getByText('문장 2 / 3')).toBeInTheDocument()
    expect(api.requests('POST', '/assignments/assign-1/completions')).toHaveLength(0)
    cleanup()

    router = renderApp(PATHS.kidResult, resultOf(2, '바다에 가요', 'c-2'))
    await user.click(await screen.findByRole('button', { name: '다음 문장' }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-3&assignment=assign-1'),
    )
    expect(await screen.findByText('문장 3 / 3')).toBeInTheDocument()
    expect(api.requests('POST', '/assignments/assign-1/completions')).toHaveLength(0)
    cleanup()

    // 마지막 문장: 버튼이 "숙제 마치기"로 바뀌고, 이때 한 번만 회차 완료를 보내 스티커를 받는다.
    api.calls.length = 0
    const stickerApi = mockApi({
      'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
      'POST /device-sessions/resume': () => json(deviceSession),
      [`GET ${L}/today`]: () => json(todayOf([homework('assign-1')])),
      [`GET ${L}/sticker-board`]: { activeGoal: 'goal-1', earned: 6, required: 8, remaining: 2 },
      'GET /practice-sessions/session-3': () =>
        json(
          { ...practiceSession, id: 'session-3', assignmentId: 'assign-1' },
          { headers: { ETag: '"1"' } },
        ),
      'POST /practice-sessions/session-3/complete': () =>
        json(
          { ...practiceSession, id: 'session-3', status: 'completed' },
          { headers: { ETag: '"2"' } },
        ),
      'POST /assignments/assign-1/completions': () => json({ stickerDelta: 1 }, { status: 201 }),
    })
    router = renderApp(PATHS.kidResult, resultOf(3, '나무가 커요', 'c-3'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
    const [completion] = stickerApi.requests('POST', '/assignments/assign-1/completions')
    expect(completion.body).toEqual({ sessionId: 'session-3', occurrenceId: 'session-3' })
    expect(stickerApi.requests('POST', '/assignments/assign-1/completions')).toHaveLength(1)
    expect(await screen.findByRole('heading', { name: '스티커를 받았어요!' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '오늘의 학습으로' })).toBeInTheDocument()
  })

  it('끝낸 숙제는 서버가 계속 돌려줘도 홈에서 끝났다고 보여 주고 시작 버튼을 없앤다', async () => {
    const assignment = homework('assign-1')
    saveRun('learner-9', {
      ...newRun(
        assignment,
        SENTENCES.map((item) => ({
          text: item.practiceText,
          contentId: item.contentId,
          material: item,
        })),
      ),
      set: 1,
      finished: true,
      sessions: ['s1', 's2', 's3'],
    })
    server(
      [assignment],
      {},
      {
        [`GET ${L}/today`]: () =>
          json(
            todayOf([assignment], {
              stickersToday: 1,
              activities: [
                { mode: 'assignment', completed: true },
                { mode: 'retry', completed: false },
                { mode: 'self', completed: false },
              ],
            }),
          ),
      },
    )

    renderApp(PATHS.kidHome)

    expect(await screen.findByText('오늘 다 했어요')).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /우유 주세요.*(시작|이어서)/ }),
    ).not.toBeInTheDocument()
    // 남은 것은 내가 고른 것 하나뿐이다.
    expect(screen.getByText('오늘은 1가지만 해 보자', { exact: false })).toBeInTheDocument()
  })

  it('하다 만 숙제는 "이어서 하기"로 다음 문장부터 이어 간다', async () => {
    const assignment = homework('assign-1')
    const steps = SENTENCES.map((item) => ({
      text: item.practiceText,
      contentId: item.contentId,
      material: item,
    }))
    saveRun('learner-9', { ...newRun(assignment, steps), done: 1, sessions: ['session-1'] })
    server([assignment], {})
    const user = userEvent.setup()

    const router = renderApp(PATHS.kidHome)

    expect(await screen.findByText('1/3개 했어요')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: /이어서 하기/ }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-2&assignment=assign-1'),
    )
    expect(await screen.findByText('문장 2 / 3')).toBeInTheDocument()
  })

  it('다른 날의 진행은 쓰지 않고 처음 문장부터 시작한다', async () => {
    const assignment = homework('assign-1')
    const steps = SENTENCES.map((item) => ({
      text: item.practiceText,
      contentId: item.contentId,
      material: item,
    }))
    saveRun('learner-9', {
      ...newRun(assignment, steps, '2000-01-01'),
      done: 2,
      sessions: ['a', 'b'],
    })
    server([assignment], {})

    renderApp(PATHS.kidHome)

    expect(await screen.findByRole('link', { name: /우유 주세요.*시작/ })).toBeInTheDocument()
    expect(screen.queryByText(/개 했어요/)).not.toBeInTheDocument()
    expect(loadRun('learner-9', 'assign-1')?.done).toBe(0)
  })

  it('하루 두 번이면 한 회차를 끝낸 뒤 처음 문장부터 다시 이어서 하고, 마지막 회차에 스티커를 받는다', async () => {
    const two = SENTENCES.slice(0, 2)
    const assignment = homework('assign-1', two, 2)
    const completions: number[] = []
    const api = server(
      [assignment],
      {
        'session-1': 'assign-1',
        'session-2': 'assign-1',
        'session-3': 'assign-1',
        'session-4': 'assign-1',
      },
      {
        'POST /assignments/assign-1/completions': () => {
          completions.push(completions.length + 1)
          return json({ stickerDelta: completions.length === 2 ? 1 : 0 }, { status: 201 })
        },
      },
    )
    const user = userEvent.setup()

    // 홈에서 진행을 만든다.
    renderApp(PATHS.kidHome)
    await screen.findByRole('link', { name: /시작/ })
    cleanup()

    let router = renderApp(PATHS.kidResult, resultOf(1, two[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '다음 문장' }))
    await waitFor(() => expect(pathAndQuery(router)).toContain('content=c-2'))
    cleanup()

    // 1회차의 마지막 문장: 완료를 보내지만 스티커는 아직(0장)이라, 처음 문장으로 이어진다.
    router = renderApp(PATHS.kidResult, resultOf(2, two[1].practiceText, 'c-2'))
    await user.click(await screen.findByRole('button', { name: '다음 문장' }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-1&assignment=assign-1'),
    )
    expect(await screen.findByText(/하루 2번 중 2번째/)).toBeInTheDocument()
    expect(completions).toHaveLength(1)
    cleanup()

    router = renderApp(PATHS.kidResult, resultOf(3, two[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '다음 문장' }))
    await waitFor(() => expect(pathAndQuery(router)).toContain('content=c-2'))
    cleanup()

    // 2회차의 마지막 문장: 스티커를 받는다.
    router = renderApp(PATHS.kidResult, resultOf(4, two[1].practiceText, 'c-2'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
    expect(completions).toHaveLength(2)
    expect(
      api.requests('POST', '/assignments/assign-1/completions').map((call) => call.body),
    ).toEqual([
      { sessionId: 'session-2', occurrenceId: 'session-2' },
      { sessionId: 'session-4', occurrenceId: 'session-4' },
    ])
    expect(loadRun('learner-9', 'assign-1')?.finished).toBe(true)
  })

  /** 가짜 서버: 완료를 보내면 409를 주고, 그 뒤 오늘의 숙제는 스티커를 받았다고(received) 또는 아니라고 답한다. */
  function notDueServer(assignments: unknown[], received: boolean) {
    let rejected = false
    const api = server(
      assignments,
      { 'session-1': 'assign-1', 'session-2': 'assign-1' },
      {
        [`GET ${L}/today`]: () =>
          json(
            todayOf(assignments, {
              stickersToday: rejected && received ? 1 : 0,
              activities: [
                { mode: 'assignment', completed: rejected && received },
                { mode: 'retry', completed: false },
                { mode: 'self', completed: false },
              ],
            }),
          ),
        'POST /assignments/assign-1/completions': () => {
          rejected = true
          return problem(409, 'ASSIGNMENT_NOT_DUE')
        },
      },
    )
    return api
  }

  it('서버가 더 받을 회차가 없다고 하고 오늘 숙제 스티커도 받았다면 끝낸 것으로 보고 홈으로 간다', async () => {
    const one = [SENTENCES[0]]
    notDueServer([homework('assign-1', one)], true)
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findByRole('link', { name: /시작/ })
    cleanup()
    const router = renderApp(PATHS.kidResult, resultOf(1, one[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    expect(await screen.findByText(/이미 다 받았어요/)).toBeInTheDocument()
    expect(loadRun('learner-9', 'assign-1')?.finished).toBe(true)
  })

  it('서버가 회차를 인정하지 않는데 스티커도 받지 않았다면 이미 받았다고 하지 않고 처음 문장부터 다시 하게 한다', async () => {
    const two = [SENTENCES[0], SENTENCES[1]]
    const api = notDueServer([homework('assign-1', two)], false)
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findByRole('link', { name: /시작/ })
    cleanup()
    let router = renderApp(PATHS.kidResult, resultOf(1, two[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '다음 문장' }))
    await waitFor(() => expect(pathAndQuery(router)).toContain('content=c-2'))
    cleanup()

    // 이 기기는 문장을 다 했다고 세지만 서버는 아직 한 회차로 치지 않는다: 이미 받았다고 하지 않고 처음부터 다시
    router = renderApp(PATHS.kidResult, resultOf(2, two[1].practiceText, 'c-2'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-1&assignment=assign-1'),
    )
    expect(loadRun('learner-9', 'assign-1')).toMatchObject({
      done: 0,
      set: 0,
      sessions: [],
      finished: false,
      resynced: true,
    })
    expect(api.requests('POST', '/assignments/assign-1/completions')).toHaveLength(1)
  })

  it('다시 해도 서버가 인정하지 않으면 더 되풀이하지 않고, 이미 받았다는 말 없이 마친다', async () => {
    const one = [SENTENCES[0]]
    notDueServer([homework('assign-1', one)], false)
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findByRole('link', { name: /시작/ })
    cleanup()
    let router = renderApp(PATHS.kidResult, resultOf(1, one[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-1&assignment=assign-1'),
    )
    cleanup()

    router = renderApp(PATHS.kidResult, resultOf(2, one[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    expect(screen.queryByText(/이미 다 받았어요/)).not.toBeInTheDocument()
    expect(await screen.findByText(/오늘도 연습을 마쳤어요/)).toBeInTheDocument()
    expect(loadRun('learner-9', 'assign-1')?.finished).toBe(true)
  })

  it('회차 완료를 보내다 실패하면 알려 주고, 다시 눌러도 같은 문장을 두 번 세지 않는다', async () => {
    const one = [SENTENCES[0]]
    const assignment = homework('assign-1', one)
    let fail = true
    const api = server(
      [assignment],
      { 'session-1': 'assign-1' },
      {
        'POST /assignments/assign-1/completions': () => {
          if (fail) return problem(503, 'UNAVAILABLE')
          return json({ stickerDelta: 1 }, { status: 201 })
        },
      },
    )
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findByRole('link', { name: /시작/ })
    cleanup()
    const router = renderApp(PATHS.kidResult, resultOf(1, one[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('연습을 마치지 못했어요')
    expect(router.state.location.pathname).toBe(PATHS.kidResult)

    fail = false
    await user.click(screen.getByRole('button', { name: '숙제 마치기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
    expect(api.requests('POST', '/assignments/assign-1/completions')).toHaveLength(2)
    expect(loadRun('learner-9', 'assign-1')?.sessions).toEqual(['session-1'])
  })
})

describe('숙제가 여러 개일 때', () => {
  const first = homework('assign-1', [SENTENCES[0]])
  const second = homework('assign-2', [SENTENCES[1]])

  it('첫 숙제를 마치고 스티커를 받으면 "다음 숙제 하기"가 두 번째 숙제로 이어진다', async () => {
    server(
      [first, second],
      { 'session-1': 'assign-1' },
      {
        'POST /assignments/assign-1/completions': () => json({ stickerDelta: 1 }, { status: 201 }),
      },
    )
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findAllByRole('link', { name: /시작/ })
    cleanup()
    const router = renderApp(PATHS.kidResult, resultOf(1, SENTENCES[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))

    await user.click(await screen.findByRole('link', { name: '다음 숙제 하기' }))
    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-2&assignment=assign-2'),
    )
    expect(await screen.findByRole('heading', { name: '바다에 가요' })).toBeInTheDocument()
  })

  it('스티커가 없는 회차(오늘 스티커는 하나)를 마치면 스티커 화면 없이 바로 다음 숙제로 이어진다', async () => {
    server(
      [first, second],
      { 'session-1': 'assign-1' },
      {
        'POST /assignments/assign-1/completions': () => json({ stickerDelta: 0 }, { status: 201 }),
      },
    )
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findAllByRole('link', { name: /시작/ })
    cleanup()
    const router = renderApp(PATHS.kidResult, resultOf(1, SENTENCES[0].practiceText, 'c-1'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))

    await waitFor(() =>
      expect(pathAndQuery(router)).toBe('/kid/practice?content=c-2&assignment=assign-2'),
    )
  })

  it('마지막 숙제까지 마치면 이어갈 곳이 없어서 홈으로 돌아간다', async () => {
    saveRun('learner-9', {
      ...newRun(first, [
        { text: SENTENCES[0].practiceText, contentId: 'c-1', material: SENTENCES[0] },
      ]),
      set: 1,
      finished: true,
      sessions: ['s0'],
    })
    server(
      [first, second],
      { 'session-2': 'assign-2' },
      {
        'POST /assignments/assign-2/completions': () => json({ stickerDelta: 0 }, { status: 201 }),
      },
    )
    const user = userEvent.setup()

    renderApp(PATHS.kidHome)
    await screen.findByRole('link', { name: /바다에 가요.*시작/ })
    cleanup()
    const router = renderApp(PATHS.kidResult, resultOf(2, SENTENCES[1].practiceText, 'c-2'))
    await user.click(await screen.findByRole('button', { name: '숙제 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })
})

describe('내가 고른 것(숙제가 아닌 연습)', () => {
  /** 서버는 자율 연습을 마칠 때 하루 한 번 스티커를 준다. 받았는지는 오늘 받은 스티커 수가 늘었는지로 안다. */
  function selfServer(stickers: number[]) {
    let call = 0
    return server(
      [],
      { 'session-1': null },
      {
        [`GET ${L}/today`]: () =>
          json(todayOf([], { stickersToday: stickers[Math.min(call++, stickers.length - 1)] })),
      },
    )
  }

  it('연습을 마친 뒤 스티커가 늘었으면 스티커 받기 화면을 보여 준다', async () => {
    selfServer([0, 1])
    const user = userEvent.setup()

    const router = renderApp(PATHS.kidResult, resultOf(1, '국물', 'content-1'))
    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
    expect(await screen.findByText('연습 끝!')).toBeInTheDocument()
  })

  it('이미 오늘 스티커를 받았으면(늘지 않으면) 홈으로 돌아간다', async () => {
    selfServer([1, 1])
    const user = userEvent.setup()

    const router = renderApp(PATHS.kidResult, resultOf(1, '국물', 'content-1'))
    await user.click(await screen.findByRole('button', { name: '연습 마치기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })
})
