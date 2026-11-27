import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TaskView } from '../api/types.ts'
import { decideKidStart, nextAfterWho } from '../pages/kid/kidStart.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { renderApp } from '../test/render.tsx'

const session = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }

function task(status: string, id = 'task-1'): TaskView {
  return {
    id,
    learnerId: 'learner-9',
    kind: 'assessment',
    status,
    revision: 1,
    createdAt: '2026-11-20T00:00:00.000Z',
    assessmentKind: 'initial',
  }
}

/** 시작 평가 문항 8개의 단어 키를 붙인다(평가 화면이 열리려면 필요). */
function withWords(item: TaskView): TaskView {
  return { ...item, catalogKeys: ['bul', 'pul', 'ppul', 'dal', 'tal', 'ttal', 'gul', 'kul'] }
}

/** 연결된 아이 기기로 이어 쓰는 상태에서 평가 목록만 정해 준다. */
function deviceApi(
  items: TaskView[],
  extra: Record<string, Parameters<typeof mockApi>[0][string]> = {},
) {
  return mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json(session),
    'GET /learners/learner-9/assessments': () => json({ items }),
    ...extra,
  })
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('아이 시작 상태 판정', () => {
  it('지정된 평가가 있고 마친 평가가 없으면 처음, 마친 평가가 있으면 재평가', () => {
    expect(decideKidStart([task('assigned')]).state).toBe('first')
    expect(decideKidStart([task('assigned', 'b'), task('completed', 'a')]).state).toBe('reassess')
  })

  it('지정된 평가가 없으면 마친 평가가 있을 때 두 번째부터, 없으면 처음', () => {
    expect(decideKidStart([task('completed')]).state).toBe('returning')
    expect(decideKidStart([task('canceled')]).state).toBe('first')
    expect(decideKidStart([]).state).toBe('first')
  })

  it('처음이면 안내를 한 번 보고, 그 뒤에는 평가나 오늘의 학습으로 간다', () => {
    const first = decideKidStart([task('assigned')])
    expect(nextAfterWho(first, false)).toBe(PATHS.kidNotice)
    expect(nextAfterWho(first, true)).toBe(PATHS.kidAssessment)
    expect(nextAfterWho(decideKidStart([task('completed')]), false)).toBe(PATHS.kidHome)
    expect(
      nextAfterWho(decideKidStart([task('assigned', 'b'), task('completed', 'a')]), false),
    ).toBe(PATHS.kidAssessment)
  })
})

describe('누구예요? (아이패드)', () => {
  it('연결된 아이 기기를 열면 로그인 직후 첫 화면으로 온다', async () => {
    const api = deviceApi([task('completed')])
    const router = renderApp(PATHS.home)

    expect(await screen.findByRole('heading', { name: '누구예요?' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidWho)
    expect(api.requests('GET', '/learners/learner-9/assessments')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: '서아예요' })).toBeInTheDocument()
    expect(screen.getByText(/지난번에 고른 사람: 아이/)).toBeInTheDocument()
  })

  it('두 번째부터는 서아예요를 누르면 오늘의 학습으로 간다', async () => {
    deviceApi([task('completed')])
    const router = renderApp(PATHS.kidWho)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '연습하러 가기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })

  it('처음이면 영상·음성 안내로, 안내를 본 뒤에는 시작 평가로 간다', async () => {
    deviceApi([task('assigned')])
    const router = renderApp(PATHS.kidWho)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '연습하러 가기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidNotice))
  })

  it('치료사가 평가를 다시 지정했으면 안내 없이 시작 평가로 간다', async () => {
    deviceApi([task('assigned', 'task-2'), task('completed', 'task-1')])
    const router = renderApp(PATHS.kidWho)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '연습하러 가기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidAssessment))
  })

  it('어른이에요를 누르면 휴대폰 안내만 보여 주고 마지막에 고른 사람을 기억한다', async () => {
    deviceApi([task('completed')])
    const router = renderApp(PATHS.kidWho)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '휴대폰 안내' }))
    expect(await screen.findByRole('heading', { name: '휴대폰에서 봐요' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidWho)
    expect(window.localStorage.getItem('malbom.kid.who.learner-9')).toBe('adult')
  })

  it('평가 목록을 불러오지 못하면 다시 시도할 수 있다', async () => {
    let calls = 0
    deviceApi([], {
      'GET /learners/learner-9/assessments': () => {
        calls += 1
        return calls === 1
          ? problem(503, 'SERVICE_UNAVAILABLE')
          : json({ items: [task('completed')] })
      },
    })
    renderApp(PATHS.kidWho)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '다시 시도' }))
    expect(await screen.findByRole('heading', { name: '누구예요?' })).toBeInTheDocument()
  })
})

describe('영상·음성 안내 (아이패드)', () => {
  it('알겠어요를 누르면 안내를 본 것으로 기억하고 시작 평가로 간다', async () => {
    deviceApi([task('assigned')], {
      'GET /learners/learner-9/consents': () =>
        json({ policyVersion: 'v1', revision: 1, choices: { research: false }, updatedAt: null }),
    })
    const router = renderApp(PATHS.kidNotice)
    const user = userEvent.setup()

    expect(
      await screen.findByRole('heading', { name: '영상과 소리는 이렇게 쓰여요' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('사용 안 함')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '알겠어요, 시작하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidAssessment))
    expect(window.localStorage.getItem('malbom.kid.notice.learner-9')).toBe('1')
  })

  it('평가가 지정되지 않았으면 오늘의 학습으로 간다', async () => {
    deviceApi([], {
      'GET /learners/learner-9/consents': () => problem(403, 'FORBIDDEN'),
    })
    const router = renderApp(PATHS.kidNotice)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '알겠어요, 시작하기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
    // 동의 값을 읽지 못하면 연구 참여는 부모님이 정한 대로 표시한다.
    expect(screen.queryByText('참여 중')).not.toBeInTheDocument()
  })

  it('나중에를 누르면 기억하지 않고 누구예요?로 돌아간다', async () => {
    deviceApi([task('assigned')], {
      'GET /learners/learner-9/consents': () => problem(403, 'FORBIDDEN'),
    })
    const router = renderApp(PATHS.kidNotice)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '나중에' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidWho))
    expect(window.localStorage.getItem('malbom.kid.notice.learner-9')).toBeNull()
  })
})

describe('시작 평가 문지기 (아이패드)', () => {
  it('재평가가 지정돼 있으면 누구예요?를 거치지 않고 주소로 들어와도 시작 평가로 보낸다', async () => {
    deviceApi([withWords(task('assigned', 'task-2')), task('completed', 'task-1')])
    const router = renderApp(PATHS.kidHome)

    expect(await screen.findByRole('heading', { name: '처음 말해 보기' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidAssessment)
  })

  it('연습 화면(단어 고르기)으로 바로 들어와도 같은 확인을 거친다', async () => {
    deviceApi([task('assigned', 'task-2'), task('completed', 'task-1')])
    const router = renderApp(PATHS.kidChoose)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidAssessment))
  })

  it('처음인데 안내를 아직 안 봤으면 영상·음성 안내로 보낸다', async () => {
    deviceApi([])
    const router = renderApp(PATHS.kidHome)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidNotice))
  })

  it('안내를 본 뒤 평가가 지정되지 않았으면 오늘의 학습을 연다', async () => {
    window.localStorage.setItem('malbom.kid.notice.learner-9', '1')
    deviceApi([], {
      'GET /learners/learner-9/today': { date: '2026-11-28', assignments: [] },
      'GET /learners/learner-9/sticker-board': { activeGoal: null },
    })
    const router = renderApp(PATHS.kidHome)

    expect(
      await screen.findByRole('heading', { name: /오늘은 1가지만 해 보자/ }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidHome)
  })

  it('평가를 마친 두 번째부터는 막지 않고 바로 연다', async () => {
    deviceApi([task('completed')], {
      'GET /learners/learner-9/today': { date: '2026-11-28', assignments: [] },
      'GET /learners/learner-9/sticker-board': { activeGoal: null },
    })
    const router = renderApp(PATHS.kidHome)

    expect(
      await screen.findByRole('heading', { name: /오늘은 1가지만 해 보자/ }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidHome)
  })

  it('평가 도중 로고를 눌러도 평가로 되돌아온다', async () => {
    deviceApi([withWords(task('assigned', 'task-2')), task('completed', 'task-1')])
    const router = renderApp(PATHS.kidAssessment)
    const user = userEvent.setup()

    expect(await screen.findByRole('heading', { name: '처음 말해 보기' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: /말봄/ }))
    expect(await screen.findByRole('heading', { name: '처음 말해 보기' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(PATHS.kidAssessment)
  })

  it('평가 목록을 불러오지 못하면 화면을 열지 않고 다시 시도하게 한다', async () => {
    let calls = 0
    deviceApi([], {
      'GET /learners/learner-9/assessments': () => {
        calls += 1
        return calls === 1
          ? problem(503, 'SERVICE_UNAVAILABLE')
          : json({ items: [task('assigned', 'task-2'), task('completed', 'task-1')] })
      },
    })
    const router = renderApp(PATHS.kidHome)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidAssessment))
  })
})
