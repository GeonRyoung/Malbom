import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { renderApp } from '../test/render.tsx'

const L = '/learners/learner-9'
const deviceSession = { learnerId: 'learner-9', alias: '서아', csrfToken: 'csrf-device' }

const gifts = {
  items: [
    { giftId: 'g-1', name: '블록 세트', category: '블록·퍼즐', price: 15000 },
    { giftId: 'g-2', name: '색칠 놀이', category: '그림·만들기', price: 9000 },
    { giftId: 'g-3', name: '동화책', category: '책', price: 8000 },
  ],
}

function openKid(path: string, overrides: Parameters<typeof mockApi>[0] = {}, state?: unknown) {
  const api = mockApi({
    'GET /users/me': () => problem(403, 'DEVICE_ACCESS_DENIED'),
    'POST /device-sessions/resume': () => json(deviceSession),
    [`GET ${L}/gift-options`]: gifts,
    ...overrides,
  })
  const router = renderApp(path, state)
  return { api, router, user: userEvent.setup() }
}

const history = (status: string, extra: Record<string, unknown> = {}) => ({
  items: [
    {
      giftId: 'g-1',
      name: '블록 세트',
      category: '블록·퍼즐',
      requestId: 'req-1',
      status,
      childMessage: null,
      stickerTarget: 20,
      ...extra,
    },
  ],
})

afterEach(() => {
  vi.useRealTimers()
})

describe('아이패드 선물 고르기', () => {
  it('선물을 종류별로 보여 주고 첫 선물을 고른 것으로 둔다', async () => {
    openKid(PATHS.kidGifts)

    expect(
      await screen.findByRole('heading', { name: '갖고 싶은 선물을 골라 봐!' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '블록 세트' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: '블록 세트로 할래요!' })).toBeInTheDocument()
    for (const name of ['전체', '블록·퍼즐', '그림·만들기', '책']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
  })

  it('종류를 바꾸면 그 종류의 선물만 보이고 다른 선물을 골라 물어보기로 간다', async () => {
    const { router, user } = openKid(PATHS.kidGifts)

    await user.click(await screen.findByRole('button', { name: '책' }))
    expect(screen.queryByRole('button', { name: '블록 세트' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '동화책로 할래요!' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGiftAsk))
    expect(await screen.findByRole('heading', { name: '동화책' })).toBeInTheDocument()
  })

  it('고를 수 있는 선물이 없으면 그렇게 알려 준다', async () => {
    openKid(PATHS.kidGifts, { [`GET ${L}/gift-options`]: { items: [] } })

    expect(await screen.findByText(/지금 고를 수 있는 선물이 없어요/)).toBeInTheDocument()
  })

  it('선물을 불러오지 못하면 다시 불러오게 한다', async () => {
    openKid(PATHS.kidGifts, { [`GET ${L}/gift-options`]: () => problem(503, 'UNAVAILABLE') })

    expect(await screen.findByRole('alert')).toHaveTextContent('선물을 불러오지 못했어요')
  })
})

describe('아이패드 부모에게 물어보기', () => {
  const state = { gift: { giftId: 'g-1', name: '블록 세트', category: '블록·퍼즐', price: 15000 } }

  it('선물 없이 열면 선물 고르기로 돌려보낸다', async () => {
    const { router } = openKid(PATHS.kidGiftAsk)

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })

  it('물어보면 선물 요청을 보내고 승인 기다리는 화면으로 간다', async () => {
    const { api, router, user } = openKid(
      PATHS.kidGiftAsk,
      {
        [`POST ${L}/gift-requests`]: () =>
          json({ requestId: 'req-1', status: 'requested', boardId: null }, { status: 201 }),
        [`GET ${L}/gift-requests`]: history('requested'),
      },
      state,
    )

    await user.click(await screen.findByRole('button', { name: '엄마·아빠에게 물어볼래요' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGiftStatus))
    const [post] = api.requests('POST', `${L}/gift-requests`)
    expect(post.body).toEqual({ giftId: 'g-1' })
    expect(post.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(
      await screen.findByRole('heading', { name: '엄마·아빠에게 물어봤어요' }),
    ).toBeInTheDocument()
  })

  it('이미 물어본 선물이 있으면(409) 그 소식을 보여 준다', async () => {
    const { router, user } = openKid(
      PATHS.kidGiftAsk,
      {
        [`POST ${L}/gift-requests`]: () => problem(409, 'GIFT_REQUEST_EXISTS'),
        [`GET ${L}/gift-requests`]: history('requested'),
      },
      state,
    )

    await user.click(await screen.findByRole('button', { name: '엄마·아빠에게 물어볼래요' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGiftStatus))
  })

  it('물어보지 못하면 알려 주고 다시 누를 수 있다', async () => {
    const { router, user } = openKid(
      PATHS.kidGiftAsk,
      { [`POST ${L}/gift-requests`]: () => problem(503, 'UNAVAILABLE') },
      state,
    )

    await user.click(await screen.findByRole('button', { name: '엄마·아빠에게 물어볼래요' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('물어보지 못했어요')
    expect(router.state.location.pathname).toBe(PATHS.kidGiftAsk)
  })

  it('다시 고를래요를 누르면 선물 고르기로 돌아간다', async () => {
    const { router, user } = openKid(PATHS.kidGiftAsk, {}, state)

    await user.click(await screen.findByRole('link', { name: '다시 고를래요' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })
})

describe('아이패드 선물 승인 소식', () => {
  it('부모가 아직 답하지 않았으면 기다리는 중이라고 알려 주고 오늘의 학습으로 갈 수 있다', async () => {
    openKid(
      PATHS.kidGiftStatus,
      { [`GET ${L}/gift-requests`]: history('requested') },
      { requestId: 'req-1' },
    )

    expect(
      await screen.findByRole('heading', { name: '엄마·아빠에게 물어봤어요' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('기다리는 중')
    expect(screen.getByRole('link', { name: '오늘의 학습 하러 가기' })).toHaveAttribute(
      'href',
      PATHS.kidHome,
    )
  })

  it('승인되면 스티커판에 올라갔다고 알려 주고 스티커판으로 안내한다', async () => {
    openKid(
      PATHS.kidGiftStatus,
      { [`GET ${L}/gift-requests`]: history('approved') },
      { requestId: 'req-1' },
    )

    expect(
      await screen.findByRole('heading', { name: '엄마·아빠가 좋아요 했어요!' }),
    ).toBeInTheDocument()
    expect(screen.getByText('블록 세트가 스티커판에 올라갔어요')).toBeInTheDocument()
    expect(screen.getByText('스티커 20장을 모으면 완성돼요')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '스티커판 보러 가기' })).toHaveAttribute(
      'href',
      PATHS.kidStickerBook,
    )
  })

  it('부모가 구매를 기록하면 선물이 도착한다고 알려 준다', async () => {
    openKid(
      PATHS.kidGiftStatus,
      { [`GET ${L}/gift-requests`]: history('purchased') },
      { requestId: 'req-1' },
    )

    expect(await screen.findByRole('heading', { name: '선물이 도착해요!' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '오늘의 학습으로' })).toHaveAttribute(
      'href',
      PATHS.kidHome,
    )
  })

  it('거절되면 부모의 짧은 글과 함께 다른 선물 고르기로 안내한다', async () => {
    const { router, user } = openKid(
      PATHS.kidGiftStatus,
      {
        [`GET ${L}/gift-requests`]: history('declined', { childMessage: '다음에 사 줄게' }),
      },
      { requestId: 'req-1' },
    )

    expect(await screen.findByText('“다음에 사 줄게”')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '다른 선물 고르기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })

  it('요청이 하나도 없으면 선물 고르기로 보낸다', async () => {
    const { router } = openKid(PATHS.kidGiftStatus, { [`GET ${L}/gift-requests`]: { items: [] } })

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })

  it('소식을 읽지 못하면 다시 불러오게 한다', async () => {
    openKid(PATHS.kidGiftStatus, { [`GET ${L}/gift-requests`]: () => problem(503, 'UNAVAILABLE') })

    expect(await screen.findByRole('alert')).toHaveTextContent('소식을 불러오지 못했어요')
  })

  it('기다리는 동안 몇 초마다 다시 확인해 승인되면 화면이 바뀐다', async () => {
    let status = 'requested'
    openKid(
      PATHS.kidGiftStatus,
      { [`GET ${L}/gift-requests`]: () => json(history(status)) },
      { requestId: 'req-1' },
    )
    expect(
      await screen.findByRole('heading', { name: '엄마·아빠에게 물어봤어요' }),
    ).toBeInTheDocument()

    status = 'approved'
    expect(
      await screen.findByRole(
        'heading',
        { name: '엄마·아빠가 좋아요 했어요!' },
        { timeout: 12000 },
      ),
    ).toBeInTheDocument()
  }, 20000)
})

describe('스티커북의 선물 링크', () => {
  const today = {
    date: '2026-11-26',
    assignments: [],
    stickersToday: 0,
    practiceModes: [],
  }

  it('선물을 모으는 중에는 선물 바꾸기·고르기로 보내지 않는다(서버가 다른 선물 요청을 막는다)', async () => {
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: {
        activeGoal: 'g1',
        boardId: 'b1',
        earned: 3,
        required: 20,
        remaining: 17,
        status: 'active',
      },
      [`GET ${L}/today`]: today,
    })

    const panel = await screen.findByRole('complementary')
    expect(within(panel).getByRole('link', { name: '오늘의 학습 하러 가기' })).toBeInTheDocument()
    expect(
      within(panel).queryByRole('link', { name: /선물 (바꾸기|고르기)/ }),
    ).not.toBeInTheDocument()
  })

  it('모으는 선물이 없으면 선물 고르기로 간다', async () => {
    const { router, user } = openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: { activeGoal: null },
      [`GET ${L}/today`]: today,
    })

    await user.click(await screen.findByRole('link', { name: '선물 고르기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })
})

describe('스티커북 조각 덮개가 사라지는 움직임(19)', () => {
  const SEEN = 'malbom:kid-book-seen:learner-9'
  const board = {
    activeGoal: 'g1',
    boardId: 'b1',
    earned: 8,
    required: 20,
    remaining: 12,
    status: 'active',
  }
  const today = { date: '2026-11-26', assignments: [], stickersToday: 0, practiceModes: [] }
  const covers = () => [...document.querySelectorAll('.kbook__cover')]
  const opened = () => covers().filter((cover) => cover.classList.contains('kbook__cover--open'))

  beforeEach(() => {
    window.localStorage.clear()
  })

  it('마지막으로 본 뒤 새로 받은 만큼의 덮개가 처음엔 덮여 있다가 하나씩 걷힌다', async () => {
    window.localStorage.setItem(SEEN, '4')
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: board,
      [`GET ${L}/today`]: today,
    })

    // 8/20장이면 덮개 12개가 남는 것이 맞고, 4장을 새로 받았으니 덮개 16개로 시작한다.
    await waitFor(() => expect(covers()).toHaveLength(16))
    expect(opened()).toHaveLength(0)
    // 잠깐 뒤 새로 받은 4장 몫만 걷히기 시작한다. 걷힌 조각은 차례를 두고 하나씩 시작한다.
    await waitFor(() => expect(opened()).toHaveLength(4), { timeout: 3000 })
    const delays = opened().map((cover) => (cover as HTMLElement).style.transitionDelay)
    expect(delays).toEqual(['0ms', '150ms', '300ms', '450ms'])
    // 본 만큼은 이 기기에 기억해 다음에는 같은 조각을 또 걷지 않는다.
    expect(window.localStorage.getItem(SEEN)).toBe('8')
  })

  it('처음 열었거나 새로 받은 스티커가 없으면 덮개를 움직이지 않는다', async () => {
    openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: board,
      [`GET ${L}/today`]: today,
    })

    // 처음 열면(본 기록 없음) 지금 모습 그대로: 덮개 12개, 움직임 없음
    await waitFor(() => expect(covers()).toHaveLength(12))
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(opened()).toHaveLength(0)
    expect(window.localStorage.getItem(SEEN)).toBe('8')
  })
})

describe('홈에서 선물 소식으로 가는 길', () => {
  const board = (activeGoal: string | null) => ({
    activeGoal,
    boardId: 'b1',
    earned: 3,
    required: activeGoal ? 20 : null,
    remaining: activeGoal ? 17 : null,
    status: 'active',
  })
  const today = {
    date: '2026-11-26',
    assignments: [],
    stickersToday: 0,
    practiceModes: [],
    activities: [],
  }
  function home(
    goal: string | null,
    requests: Parameters<typeof mockApi>[0][string],
    extra: Parameters<typeof mockApi>[0] = {},
  ) {
    return openKid(PATHS.kidHome, {
      [`GET ${L}/today`]: today,
      [`GET ${L}/sticker-board`]: board(goal),
      [`GET ${L}/gift-requests`]: requests,
      ...extra,
    })
  }

  it('고른 선물이 없으면 홈에서 바로 선물 고르기로 간다', async () => {
    const { router, user } = home(null, { items: [] })

    const panel = await screen.findByRole('complementary')
    expect(await within(panel).findByText('갖고 싶은 선물이 있나요?')).toBeInTheDocument()
    await user.click(within(panel).getByRole('link', { name: '선물 고르기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })

  it('부모의 답을 기다리는 중이면 홈에서 소식 화면으로 간다(선물을 다시 고르지 않아도 된다)', async () => {
    const { router, user } = home(null, history('requested'))

    const panel = await screen.findByRole('complementary')
    expect(await within(panel).findByText('엄마·아빠에게 물어봤어요')).toBeInTheDocument()
    await user.click(within(panel).getByRole('link', { name: '소식 보기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGiftStatus))
    expect(router.state.location.state).toEqual({ requestId: 'req-1' })
    expect(await screen.findByRole('heading', { name: '엄마·아빠에게 물어봤어요' })).toBeVisible()
  })

  it('승인돼서 모으는 중이면 스티커북으로, 거절됐으면 다른 선물 고르기로 보낸다', async () => {
    const approved = home('g1', history('approved'))
    const panel = await screen.findByRole('complementary')
    expect(await within(panel).findByText('블록 세트 모으는 중')).toBeInTheDocument()
    await approved.user.click(within(panel).getByRole('link', { name: '스티커북 보기' }))
    await waitFor(() => expect(approved.router.state.location.pathname).toBe(PATHS.kidStickerBook))
  })

  it('거절됐으면 홈에서 다른 선물 고르기로 보낸다', async () => {
    const { router, user } = home(null, history('declined', { childMessage: '다음에 사 줄게' }))

    const panel = await screen.findByRole('complementary')
    await user.click(await within(panel).findByRole('link', { name: '다른 선물 고르기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGifts))
  })

  it('구매가 기록되면 선물이 도착한다는 소식을 홈에서 보여 준다', async () => {
    home(null, history('purchased'))

    const panel = await screen.findByRole('complementary')
    expect(await within(panel).findByText('선물이 도착해요!')).toBeInTheDocument()
    // 받침이 없는 이름 뒤에는 "가"가 붙는다.
    expect(within(panel).getByText('블록 세트가 곧 와요')).toBeInTheDocument()
  })

  it('선물 이력을 읽지 못하면 소식 칸은 숨기고 스티커북 링크만 둔다', async () => {
    home(null, () => problem(403, 'FORBIDDEN'))

    const panel = await screen.findByRole('complementary')
    expect(await within(panel).findByRole('link', { name: '스티커북 보기' })).toBeInTheDocument()
    expect(within(panel).queryByRole('link', { name: '선물 고르기' })).not.toBeInTheDocument()
  })

  it('스티커북에서도 승인을 기다리는 중이면 선물 고르기 대신 소식으로 보낸다', async () => {
    const { router, user } = openKid(PATHS.kidStickerBook, {
      [`GET ${L}/sticker-board`]: board(null),
      [`GET ${L}/today`]: today,
      [`GET ${L}/gift-requests`]: history('requested'),
    })

    const panel = await screen.findByRole('complementary')
    expect(within(panel).queryByRole('link', { name: '선물 고르기' })).not.toBeInTheDocument()
    await user.click(await within(panel).findByRole('link', { name: '선물 소식 보기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.kidGiftStatus))
  })
})
