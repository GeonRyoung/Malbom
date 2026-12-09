import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { OrgContext } from '../api/types.ts'
import { PATHS, parentGiftPurchasePath, parentGiftRequestPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const L = '/learners/learner-9'

const family: OrgContext = {
  memberships: [],
  familyLearners: [
    {
      learnerId: 'learner-9',
      institutionId: 'institution-1',
      alias: '서아',
      learnerType: 'child',
      status: 'active',
      shareResults: true,
    },
  ],
}

const budget = { currency: 'KRW', maxAmount: 50_000, defaultStickers: 20 }
const board = {
  activeGoal: 'goal-1',
  boardId: 'board-1',
  earned: 12,
  required: 20,
  remaining: 8,
  status: 'active',
}

const gift = (requestId: string, status: string, extra: Record<string, unknown> = {}) => ({
  giftId: `gift-${requestId}`,
  name: '블록 세트',
  category: '블록·퍼즐',
  requestId,
  status,
  childMessage: null,
  stickerTarget: 20,
  price: 39_900,
  merchant: '○○몰',
  currency: 'KRW',
  ...extra,
})

function open(path: string, overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': family,
    'GET /me/notifications': { unreadCount: 0, items: [] },
    [`GET ${L}/gift-budget`]: budget,
    [`GET ${L}/sticker-board`]: board,
    [`GET ${L}/stickers`]: {
      earned: 12,
      items: [{ id: 's1', createdAt: new Date().toISOString() }],
    },
    ...overrides,
  })
  const router = renderApp(path)
  return { api, router, user: userEvent.setup() }
}

describe('부모 선물 예산(43)', () => {
  it('저장된 예산을 보여 주고, 금액과 스티커 기본 개수를 골라 저장한다', async () => {
    const { api, user } = open(PATHS.parentGiftBudget, {
      [`PUT ${L}/gift-budget`]: () =>
        json({ currency: 'KRW', maxAmount: 80_000, defaultStickers: 30 }),
    })

    expect(await screen.findByText('5만 원 이하')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '8만 원' }))
    await user.click(screen.getByRole('radio', { name: '30장' }))
    await user.click(screen.getByRole('button', { name: '저장하기' }))

    expect(await screen.findByText('저장했어요')).toBeInTheDocument()
    expect(api.requests('PUT', `${L}/gift-budget`)[0].body).toEqual({
      currency: 'KRW',
      maxAmount: 80_000,
      defaultStickers: 30,
    })
  })

  it('직접 입력한 금액을 저장한다', async () => {
    const { api, user } = open(PATHS.parentGiftBudget, {
      [`PUT ${L}/gift-budget`]: () =>
        json({ currency: 'KRW', maxAmount: 52_000, defaultStickers: 20 }),
    })

    await user.click(await screen.findByRole('button', { name: '직접 입력' }))
    const field = screen.getByRole('spinbutton', { name: '선물 예산(원)' })
    await user.clear(field)
    await user.type(field, '52000')
    expect(screen.getByText('52,000원 이하')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '저장하기' }))

    await waitFor(() =>
      expect(api.requests('PUT', `${L}/gift-budget`)[0].body).toMatchObject({ maxAmount: 52_000 }),
    )
  })

  it('저장하지 못하면 알려 준다', async () => {
    const { user } = open(PATHS.parentGiftBudget, {
      [`PUT ${L}/gift-budget`]: () => problem(503, 'UNAVAILABLE'),
    })

    await user.click(await screen.findByRole('button', { name: '저장하기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('저장하지 못했어요')
  })
})

describe('부모 선물 승인 요청(41·42)', () => {
  const requests = (status = 'requested') => ({ items: [gift('req-1', status)] })

  it('선물 정보와 예산 대비 남는 금액을 보여 주고, 스티커 장수를 골라 승인한다', async () => {
    const { api, router, user } = open(parentGiftRequestPath('req-1'), {
      [`GET ${L}/gift-requests`]: requests(),
      'POST /gift-requests/req-1/decision': () => json({ requestId: 'req-1', status: 'approved' }),
    })

    expect(await screen.findByText('서아가 선물을 골랐어요')).toBeInTheDocument()
    expect(screen.getByText('블록 세트')).toBeInTheDocument()
    expect(screen.getByText('판매처 ○○몰')).toBeInTheDocument()
    expect(screen.getByText('39,900원')).toBeInTheDocument()
    expect(screen.getByText('예산 안이에요 · 10,100원 남아요')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '20장' })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: '10장' }))
    await user.click(screen.getByRole('button', { name: '승인하기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentGifts))
    expect(api.requests('POST', '/gift-requests/req-1/decision')[0].body).toEqual({
      decision: 'approve',
      stickerTarget: 10,
    })
  })

  it('예산을 넘으면 얼마나 넘는지 알려 준다', async () => {
    open(parentGiftRequestPath('req-1'), {
      [`GET ${L}/gift-requests`]: requests(),
      [`GET ${L}/gift-budget`]: { ...budget, maxAmount: 30_000 },
    })

    expect(await screen.findByText('예산을 9,900원 넘어요')).toBeInTheDocument()
  })

  it('거절하면 아이에게 전할 말을 골라 보낸다', async () => {
    const { api, router, user } = open(parentGiftRequestPath('req-1'), {
      [`GET ${L}/gift-requests`]: requests(),
      'POST /gift-requests/req-1/decision': () => json({ requestId: 'req-1', status: 'declined' }),
    })

    await user.click(await screen.findByRole('button', { name: '거절하기' }))
    expect(
      screen.getByRole('heading', { name: '서아에게 어떤 말을 전할까요?' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '다른 선물이 좋겠어요' }))
    expect(screen.getByText('서아 화면에는 이렇게 보여요')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '보내기' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentGifts))
    expect(api.requests('POST', '/gift-requests/req-1/decision')[0].body).toEqual({
      decision: 'decline',
      childMessage: '다른 선물이 좋겠어요',
    })
  })

  it('직접 쓰기는 글을 써야 보낼 수 있다', async () => {
    const { api, user } = open(parentGiftRequestPath('req-1'), {
      [`GET ${L}/gift-requests`]: requests(),
      'POST /gift-requests/req-1/decision': () => json({ requestId: 'req-1', status: 'declined' }),
    })

    await user.click(await screen.findByRole('button', { name: '거절하기' }))
    await user.click(screen.getByRole('radio', { name: '직접 쓰기' }))
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: '아이에게 전할 말' }), '다음 달에 사자')
    await user.click(screen.getByRole('button', { name: '보내기' }))

    await waitFor(() =>
      expect(api.requests('POST', '/gift-requests/req-1/decision')[0].body).toEqual({
        decision: 'decline',
        childMessage: '다음 달에 사자',
      }),
    )
  })

  it('답을 보내지 못하면 알려 준다', async () => {
    const { user } = open(parentGiftRequestPath('req-1'), {
      [`GET ${L}/gift-requests`]: requests(),
      'POST /gift-requests/req-1/decision': () => problem(503, 'UNAVAILABLE'),
    })

    await user.click(await screen.findByRole('button', { name: '승인하기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('답을 보내지 못했어요')
  })

  it('이미 답한 요청은 선물 이력으로 보낸다', async () => {
    const { router } = open(parentGiftRequestPath('req-1'), {
      [`GET ${L}/gift-requests`]: requests('approved'),
    })

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentGiftHistory))
  })

  it('없는 요청이면 찾지 못했다고 알려 준다', async () => {
    open(parentGiftRequestPath('nope'), { [`GET ${L}/gift-requests`]: requests() })

    expect(await screen.findByText('선물 요청을 찾지 못했어요')).toBeInTheDocument()
  })
})

describe('부모 선물 스티커판(44)', () => {
  it('진행 장수와 남은 장수, 최근 받은 스티커를 보여 주고 승인을 기다리는 요청으로 안내한다', async () => {
    open(PATHS.parentGifts, {
      [`GET ${L}/gift-requests`]: { items: [gift('req-1', 'requested')] },
    })

    expect(await screen.findByText('12 / 20장')).toBeInTheDocument()
    expect(screen.getByText('8장 남았어요')).toBeInTheDocument()
    expect(screen.getByText('오늘')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /서아가 선물을 골랐어요/ })).toHaveAttribute(
      'href',
      parentGiftRequestPath('req-1'),
    )
  })

  it('스티커를 다 모았으면 구매하러 가기를 보여 준다', async () => {
    open(PATHS.parentGifts, {
      [`GET ${L}/gift-requests`]: { items: [gift('req-1', 'approved')] },
      [`GET ${L}/sticker-board`]: { ...board, earned: 20, remaining: 0 },
    })

    expect(await screen.findByRole('link', { name: '선물 구매하러 가기' })).toHaveAttribute(
      'href',
      parentGiftPurchasePath('req-1'),
    )
  })

  it('모으고 있는 선물이 없으면 그렇게 알려 준다', async () => {
    open(PATHS.parentGifts, {
      [`GET ${L}/gift-requests`]: { items: [] },
      [`GET ${L}/sticker-board`]: { activeGoal: null },
    })

    expect(await screen.findByText('아직 모으고 있는 선물이 없어요')).toBeInTheDocument()
  })
})

describe('부모 선물 소식(45)', () => {
  const notice = (id: string, learnerId = 'learner-9') => ({
    notificationId: id,
    learnerId,
    type: 'gift',
    createdAt: new Date().toISOString(),
    readAt: null,
  })
  const readReply = () => json({ readAt: new Date().toISOString() })

  it('선물 스티커판을 열면 이 이용자의 안 읽은 선물 알림을 읽음으로 바꾼다', async () => {
    const { api } = open(PATHS.parentGifts, {
      [`GET ${L}/gift-requests`]: { items: [gift('req-1', 'requested')] },
      'GET /me/notifications': {
        unreadCount: 3,
        items: [notice('n-1'), notice('n-2'), notice('n-3', 'learner-other')],
      },
      'PATCH /me/notifications/n-1': readReply,
      'PATCH /me/notifications/n-2': readReply,
    })

    expect(await screen.findByText('12 / 20장')).toBeInTheDocument()
    await waitFor(() => expect(api.requests('PATCH', '/me/notifications/n-2')).toHaveLength(1))
    expect(api.requests('PATCH', '/me/notifications/n-1')[0].body).toEqual({ read: true })
    // 다른 이용자의 알림은 건드리지 않는다.
    expect(api.calls.some((call) => call.path.endsWith('/n-3'))).toBe(false)
  })

  it('알림을 읽음으로 바꾸지 못해도 선물 스티커판은 그대로 보인다', async () => {
    open(PATHS.parentGifts, {
      [`GET ${L}/gift-requests`]: { items: [gift('req-1', 'requested')] },
      'GET /me/notifications': () => problem(503, 'UNAVAILABLE'),
    })

    expect(await screen.findByText('12 / 20장')).toBeInTheDocument()
  })

  it('구매를 기록하면 서버가 만든 선물 알림을 바로 읽음으로 바꾼다', async () => {
    const { api, router, user } = open(parentGiftPurchasePath('req-1'), {
      [`GET ${L}/gift-requests`]: { items: [gift('req-1', 'approved')] },
      'POST /gift-requests/req-1/purchase-records': () =>
        json(
          { purchaseRecordId: 'p-1', status: 'purchased', purchasedAt: new Date().toISOString() },
          { status: 201 },
        ),
      'GET /me/notifications': { unreadCount: 1, items: [notice('n-9')] },
      'PATCH /me/notifications/n-9': readReply,
    })

    await user.click(await screen.findByRole('button', { name: '구매 완료했어요' }))

    await waitFor(() => expect(api.requests('PATCH', '/me/notifications/n-9')).toHaveLength(1))
    expect(router.state.location.pathname).toBe(PATHS.parentGiftHistory)
  })
})

describe('부모 선물 구매(45)', () => {
  const approved = { items: [gift('req-1', 'approved')] }

  it('구매 완료를 기록하면 선물 이력으로 가고, 아이 화면에 안내가 나간다고 알려 준다', async () => {
    const { api, router, user } = open(parentGiftPurchasePath('req-1'), {
      [`GET ${L}/gift-requests`]: approved,
      'POST /gift-requests/req-1/purchase-records': () =>
        json(
          { purchaseRecordId: 'p-1', status: 'purchased', purchasedAt: new Date().toISOString() },
          { status: 201 },
        ),
    })

    expect(await screen.findByText(/약속한 선물을 사 주세요/)).toBeInTheDocument()
    expect(screen.getByText(/“선물이 도착해요!”가 나와요/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '구매 완료했어요' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentGiftHistory))
    expect(api.requests('POST', '/gift-requests/req-1/purchase-records')[0].body).toEqual({
      confirmation: true,
    })
  })

  it('나중에 살게요를 누르면 스티커판으로 돌아간다', async () => {
    const { router, user } = open(parentGiftPurchasePath('req-1'), {
      [`GET ${L}/gift-requests`]: approved,
    })

    await user.click(await screen.findByRole('link', { name: '나중에 살게요' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentGifts))
  })

  it('기록하지 못하면 알려 준다', async () => {
    const { user } = open(parentGiftPurchasePath('req-1'), {
      [`GET ${L}/gift-requests`]: approved,
      'POST /gift-requests/req-1/purchase-records': () => problem(503, 'UNAVAILABLE'),
    })

    await user.click(await screen.findByRole('button', { name: '구매 완료했어요' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('구매 기록을 남기지 못했어요')
  })
})

describe('부모 선물 이력(46)', () => {
  it('구매 완료·구매 대기·승인 거절을 구분해 보여 준다', async () => {
    open(PATHS.parentGiftHistory, {
      [`GET ${L}/gift-requests`]: {
        items: [
          gift('a', 'purchased', { name: '동화책', category: '책' }),
          gift('b', 'declined', {
            name: '색칠 놀이',
            category: '그림·만들기',
            childMessage: '다음에 고르자',
          }),
          gift('c', 'approved', { name: '장난감 자동차', category: '인형·탈것' }),
        ],
      },
      [`GET ${L}/sticker-board`]: { ...board, earned: 20, remaining: 0 },
    })

    expect(await screen.findByText('구매 완료')).toBeInTheDocument()
    expect(screen.getByText('승인 거절')).toBeInTheDocument()
    expect(screen.getByText('구매 대기')).toBeInTheDocument()
    expect(screen.getByText('“다음에 고르자”라고 전했어요')).toBeInTheDocument()
    expect(screen.getByText('선물 3개 · 예산 5만 원 이하')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /장난감 자동차/ })).toHaveAttribute(
      'href',
      parentGiftPurchasePath('c'),
    )
  })

  it('이력이 없으면 그렇게 알려 준다', async () => {
    open(PATHS.parentGiftHistory, { [`GET ${L}/gift-requests`]: { items: [] } })

    expect(await screen.findByText('아직 선물 이력이 없어요')).toBeInTheDocument()
  })

  it('이력을 불러오지 못하면 다시 시도하게 한다', async () => {
    open(PATHS.parentGiftHistory, { [`GET ${L}/gift-requests`]: () => problem(503, 'UNAVAILABLE') })

    expect(await screen.findByText('선물 이력를 불러오지 못했어요')).toBeInTheDocument()
  })
})
