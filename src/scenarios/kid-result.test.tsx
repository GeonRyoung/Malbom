import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PracticeAttempt } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { session as practiceSession } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const L = '/learners/learner-9'
const deviceSession = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }
const board = {
  activeGoal: 'goal-1',
  boardId: 'board-1',
  earned: 5,
  required: 8,
  remaining: 3,
  status: 'active',
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
})

function openKid(path: string, overrides: Parameters<typeof mockApi>[0] = {}, state?: unknown) {
  const api = mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json(deviceSession),
    [`GET ${L}/today`]: {
      date: '2026-11-26',
      assignments: [{ id: 'assign-1', catalogKeys: ['gungmul'], unit: 'word' }],
      stickersToday: 0,
      practiceModes: [],
    },
    [`GET ${L}/sticker-board`]: board,
    ...overrides,
  })
  const router = renderApp(path, state)
  return { api, router, user: userEvent.setup() }
}

const baseAssessment = {
  vocabularyVersion: 'olkavs-46-v1',
  targetPhoneIds: [1, 32, 46, 7, 32, 43],
  observedPhoneIds: [1, 32, 7, 32, 43],
  segments: [
    { segmentId: 's0', operation: 'match', targetPhoneId: 1, observedPhoneId: 1, confidence: 0.9 },
    {
      segmentId: 's1',
      operation: 'match',
      targetPhoneId: 32,
      observedPhoneId: 32,
      confidence: 0.9,
    },
    {
      segmentId: 's2',
      operation: 'deletion',
      targetPhoneId: 46,
      observedPhoneId: null,
      confidence: null,
    },
    { segmentId: 's3', operation: 'match', targetPhoneId: 7, observedPhoneId: 7, confidence: 0.9 },
    {
      segmentId: 's4',
      operation: 'match',
      targetPhoneId: 32,
      observedPhoneId: 32,
      confidence: 0.9,
    },
    {
      segmentId: 's5',
      operation: 'match',
      targetPhoneId: 43,
      observedPhoneId: 43,
      confidence: 0.9,
    },
  ],
  decision: 'close_to_target',
  decisionReason: 'comparison_available',
  qualityFlags: [],
  evidence: [],
  lipDecision: null,
  soundDecision: null,
}

describe('아이패드 분석 결과 화면', () => {
  const attempt: PracticeAttempt = {
    id: 'attempt-2',
    sessionId: 'session-1',
    ordinal: 2,
    practiceDurationMs: 2000,
    selfRating: null,
    analysisStatus: 'succeeded',
    analysisSummary: {
      feedbackCards: [{ title: '음소 비교', message: '서버 안내' }],
      soundGraph: null,
    },
    recordedAt: '2026-11-26T01:00:00.000Z',
  }
  const word = {
    contentId: 'content-1',
    contentRevision: 1,
    practiceText: '국물',
    pronunciationText: '궁물',
  }

  function open(assessment: unknown, overrides: Parameters<typeof mockApi>[0] = {}) {
    return openKid(
      PATHS.kidResult,
      {
        'GET /practice-sessions/session-1': () =>
          json(practiceSession, { headers: { ETag: '"1"' } }),
        ...overrides,
      },
      { sessionId: 'session-1', attempt, word, assessment },
    )
  }

  it('다르게 들린 소리가 있으면 한 화면에서 그 소리와 입술 안내를 보여 준다', async () => {
    open(baseAssessment)

    expect(await screen.findByText('2번째 해 봤어요')).toBeInTheDocument()
    expect(screen.getByText('목표 [궁물] · 내 소리 [구물]')).toBeInTheDocument()
    expect(screen.getByText('색이 다른 글자는 소리가 달라요')).toBeInTheDocument()
    expect(screen.getByText('다르게 들린 소리')).toBeInTheDocument()
    expect(screen.getByText(/받침 \[ㅇ\]이 안 들렸어요/)).toBeInTheDocument()
    expect(screen.getByText(/따라 할 입술 · 입술을 동그랗게/)).toBeInTheDocument()
    // 입술·소리를 나눠 맞다·다르다고 하지 않는다
    expect(screen.queryByText('1. 입술')).not.toBeInTheDocument()
    expect(screen.queryByText('2. 소리')).not.toBeInTheDocument()
    expect(screen.queryByText('먼저 해 봐요')).not.toBeInTheDocument()
  })

  it('서버가 입술이 맞다고 해도 혀 안내를 미루지 않고, 혀 그림을 골라 볼 수 있다', async () => {
    const { user } = open({
      ...baseAssessment,
      lipDecision: {
        decision: 'close_to_target',
        phones: [{ targetPhoneId: 32, observedPhoneId: 32, decision: 'match' }],
      },
    })

    expect(await screen.findByText('혀는 카메라로 볼 수 없어요')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '입술' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('혀 안쪽을 위로 올려요')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '혀' }))

    expect(screen.getByRole('button', { name: '혀' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('혀 안쪽을 위로 올려요')).toBeInTheDocument()
  })

  it('잘했어요 화면에서 처음 요청한 시범을 뷰어가 준비되면 한 번 재생한다', async () => {
    const { user } = open({
      ...baseAssessment,
      observedPhoneIds: baseAssessment.targetPhoneIds,
      segments: baseAssessment.segments.map((segment) => ({
        ...segment,
        operation: 'match',
        observedPhoneId: segment.targetPhoneId,
      })),
    })
    expect(await screen.findByRole('heading', { name: '잘했어요!' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '시범 보기' }))
    const frame = screen.getByTitle<HTMLIFrameElement>('국물 MakeHuman 입모양 아바타')
    const doc = frame.contentDocument!
    doc.open()
    doc.write(`<textarea id="text"></textarea><button id="play" disabled></button>
      <button id="pause" disabled></button><p id="speech-status"></p><p id="load-error" hidden></p>
      <div id="timeline"><button>국</button><button>물</button></div><button id="play-syllable"></button>
      <button data-view="mouth"></button><button data-view="tongue"></button>`)
    doc.close()
    const play = doc.querySelector<HTMLButtonElement>('#play')!
    const start = vi.fn()
    doc.querySelector<HTMLButtonElement>('#play-syllable')!.onclick = start
    fireEvent.load(frame)
    expect(start).not.toHaveBeenCalled()
    play.disabled = false
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    const side = vi.fn()
    doc.querySelector<HTMLButtonElement>('[data-view="tongue"]')!.onclick = side
    await user.click(screen.getByRole('button', { name: '혀' }))
    expect(screen.getByRole('button', { name: '혀' })).toHaveAttribute('aria-pressed', 'true')
    expect(side).toHaveBeenCalledOnce()
    expect(start).toHaveBeenCalledTimes(2)
    await user.click(screen.getByRole('button', { name: '혀' }))
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('입력 품질 문제가 있으면 다시 녹음하게 하고, 다시 말하기는 같은 연습의 녹음으로 간다', async () => {
    const { router, user } = open({
      ...baseAssessment,
      decisionReason: 'input_quality',
      qualityFlags: ['noise_detected'],
    })

    expect(
      await screen.findByRole('heading', { name: '다시 한 번 말해 볼까요?' }),
    ).toBeInTheDocument()
    expect(screen.getByText('주변 소리가 커요')).toBeInTheDocument()
    expect(screen.getByText('입이 잘 보여요')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '다시 말하기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidRecording))
    expect(router.state.location.state).toEqual({ sessionId: 'session-1' })
  })

  it('품질 문제가 있어도 넘어가면 연습을 마치고 스티커를 받는다', async () => {
    const { router, user } = open(
      { ...baseAssessment, decisionReason: 'input_quality', qualityFlags: ['mouth_occluded'] },
      {
        'POST /practice-sessions/session-1/complete': () =>
          json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
        'GET /practice-sessions/session-1': () =>
          json({ ...practiceSession, assignmentId: 'assign-1' }, { headers: { ETag: '"1"' } }),
        'POST /assignments/assign-1/completions': () => json({ stickerDelta: 1 }, { status: 201 }),
      },
    )

    await user.click(await screen.findByRole('button', { name: '이번엔 넘어가기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
  })

  it('내가 고른 연습을 마치다 한 번 실패해도, 다시 누르면 받은 스티커를 알려 준다', async () => {
    let completed = false
    let failedOnce = false
    let todayReads = 0
    const { router, user } = open(
      { ...baseAssessment, decisionReason: 'input_quality', qualityFlags: ['mouth_occluded'] },
      {
        'GET /practice-sessions/session-1': () =>
          json(
            { ...practiceSession, status: completed ? 'completed' : 'in_progress' },
            { headers: { ETag: '"1"' } },
          ),
        'POST /practice-sessions/session-1/complete': () => {
          if (!failedOnce) {
            failedOnce = true
            return problem(500, 'INTERNAL')
          }
          completed = true
          return json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } })
        },
        [`GET ${L}/today`]: () => {
          todayReads += 1
          // 첫 시도에서 마치기가 실패하고, 서버에는 반영돼 스티커가 들어간 상태로 다시 누른다
          if (todayReads === 1)
            return json({ date: '2026-11-26', assignments: [], stickersToday: 0 })
          return json({ date: '2026-11-26', assignments: [], stickersToday: 1 })
        },
      },
    )

    await user.click(await screen.findByRole('button', { name: '이번엔 넘어가기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('연습을 마치지 못했어요')
    // 서버는 이미 세션을 마친 상태(응답만 못 받은 경우)
    completed = true
    await user.click(screen.getByRole('button', { name: '이번엔 넘어가기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidSticker))
  })

  it('판단이 어려우면 맞다 틀리다를 말하지 않고 선생님이 볼 수 있게 표시한다고 알려 준다', async () => {
    open({ ...baseAssessment, decision: 'difficult_to_assess' })

    expect(await screen.findByText('맞다 틀리다는 말하지 않을게요.')).toBeInTheDocument()
    expect(screen.getByText('선생님이 나중에 볼 수 있게 표시해 둘게요')).toBeInTheDocument()
    expect(screen.getByText(/AI 설명도 없어요/)).toBeInTheDocument()
    expect(screen.getByText('소리와 입 모양')).toBeInTheDocument()
    expect(screen.getAllByText('잘 모르겠어요')).toHaveLength(1)
  })

  it('다음 단어를 누르면 연습을 마치고 오늘의 학습으로 간다', async () => {
    const { router, user } = open(
      { ...baseAssessment, decision: 'difficult_to_assess' },
      {
        'POST /practice-sessions/session-1/complete': () =>
          json({ ...practiceSession, status: 'completed' }, { headers: { ETag: '"2"' } }),
      },
    )

    await user.click(await screen.findByRole('button', { name: '다음 단어' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })
})

describe('아이패드 스티커 받기·스티커북', () => {
  it('스티커를 받았다고 알려 주고 남은 장수를 보여 준다', async () => {
    openKid(PATHS.kidSticker, {}, { sticker: 'given' })

    expect(await screen.findByRole('heading', { name: '스티커를 받았어요!' })).toBeInTheDocument()
    expect(await screen.findByText(/5장! 3장 더 모으면 새 스티커가 열려요/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '스티커북에 붙이기' })).toHaveAttribute(
      'href',
      PATHS.kidStickerBook,
    )
  })

  it('스티커를 받지 않았으면 오늘의 학습으로 돌려보낸다', async () => {
    const { router } = openKid(PATHS.kidSticker)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidHome))
  })

  it('스티커북은 받은 만큼 선물 그림 조각을 드러내고 오늘 받을 수 있는 장수를 보여 준다', async () => {
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: { ...board, earned: 4, required: 8, remaining: 4 },
    })

    expect(await screen.findByText('스티커 4장 모았어!')).toBeInTheDocument()
    expect(screen.getByText('4장 더 모으면 선물 그림이 완성돼요')).toBeInTheDocument()
    expect(screen.getByText('오늘은 1장을 받을 수 있어요')).toBeInTheDocument()
    // 20조각 중 절반(4/8)이 드러나 10조각이 덮여 있다
    expect(document.querySelectorAll('.reveal-cover')).toHaveLength(10)
  })

  it('마지막으로 본 뒤 새로 받은 스티커만큼 덮개가 걷히고, 본 수를 기억한다', async () => {
    window.localStorage.setItem('malbom:kid-book-seen:learner-9', '4')
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: { ...board, earned: 8, required: 20, remaining: 12 },
    })

    expect(await screen.findByText('스티커 8장 모았어!')).toBeInTheDocument()
    // 4장일 때의 모습(덮개 16개)에서 시작해, 새로 받은 4장 만큼의 덮개가 열린다
    expect(document.querySelectorAll('.reveal-cover')).toHaveLength(16)
    await waitFor(() => expect(document.querySelectorAll('.kbook__cover--open')).toHaveLength(4))
    expect(window.localStorage.getItem('malbom:kid-book-seen:learner-9')).toBe('8')
  })

  it('처음 열었을 때는 움직임 없이 지금 모습을 보여 주고 본 수를 기억한다', async () => {
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: { ...board, earned: 8, required: 20, remaining: 12 },
    })

    expect(await screen.findByText('스티커 8장 모았어!')).toBeInTheDocument()
    expect(document.querySelectorAll('.reveal-cover')).toHaveLength(12)
    expect(document.querySelectorAll('.kbook__cover--open')).toHaveLength(0)
    // 본 수는 화면이 그려진 뒤(효과)에 저장되므로 바로 읽지 않고 저장될 때까지 기다린다.
    await waitFor(() =>
      expect(window.localStorage.getItem('malbom:kid-book-seen:learner-9')).toBe('8'),
    )
  })

  it('정한 선물이 없으면 그렇게 알려 준다', async () => {
    openKid(PATHS.kidStickerBook, { [`GET ${L}/sticker-board`]: { activeGoal: null } })

    expect(await screen.findByText(/아직 모으는 선물이 없어요/)).toBeInTheDocument()
  })

  it('스티커를 다 모으면 보상 달성을 보여 주고 스티커북 보기로 넘어간다', async () => {
    const { user } = openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: { ...board, earned: 8, required: 8, remaining: 0 },
    })

    expect(await screen.findByRole('heading', { name: '다 모았어요!' })).toBeInTheDocument()
    expect(screen.getByText('8 / 8')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '스티커북 보기' }))
    expect(await screen.findByText('스티커 8장 모았어!')).toBeInTheDocument()
  })

  it('스티커북을 불러오지 못하면 다시 불러오게 한다', async () => {
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: () => problem(503, 'UNAVAILABLE'),
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('스티커북을 불러오지 못했어요')
  })
})
