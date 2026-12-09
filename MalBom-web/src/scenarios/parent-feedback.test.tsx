import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { OrgContext } from '../api/types.ts'
import { PATHS } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const family: OrgContext = {
  memberships: [],
  familyLearners: [
    {
      learnerId: 'learner-9',
      institutionId: 'institution-1',
      alias: '서아',
      learnerType: 'child',
      status: 'active',
    },
  ],
}

function feedback(id: string, body: string, publishedAt: string | null, replies: object[] = []) {
  return {
    feedbackId: id,
    body,
    attemptId: null,
    explanationId: null,
    revision: 1,
    status: publishedAt ? 'published' : 'draft',
    publishedAt,
    replies,
  }
}

// 서버는 보낸 시각이 최신인 것부터 돌려줍니다.
const items = [
  feedback('fb-3', 'ㅜ를 낼 때 입술을 앞으로 모으는 게 좋아졌어요.', '2026-11-27T05:00:00.000Z'),
  feedback('fb-2', '다음 주부터 안정화 단계의 단어로 넘어가요.', '2026-11-20T05:00:00.000Z'),
  feedback('fb-1', '확립 단계를 마쳤어요.', '2026-11-13T05:00:00.000Z', [
    {
      id: 'reply-1',
      createdAt: '2026-11-14T03:30:00.000Z',
      body: '네, 집에서 같이 해 볼게요.',
    },
  ]),
]

beforeEach(() => {
  window.localStorage.clear()
})

function open(overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': family,
    'GET /learners/learner-9/feedback': { items },
    ...overrides,
  })
  const router = renderApp(PATHS.parentFeedback)
  return { api, router, user: userEvent.setup() }
}

describe('부모 치료사 피드백', () => {
  it('받은 피드백을 최신순으로 보여 주고 가장 최근 것에만 "새 피드백"을 단다', async () => {
    open()

    const list = await screen.findAllByRole('listitem')
    const messages = list.filter((item) => item.className.includes('pfb__msg'))
    expect(messages).toHaveLength(3)
    expect(within(messages[0]).getByText('치료사 · 11.27 (금)')).toBeInTheDocument()
    expect(within(messages[0]).getByText('새 피드백')).toBeInTheDocument()
    expect(within(messages[1]).getByText('치료사 · 11.20 (금)')).toBeInTheDocument()
    expect(screen.getAllByText('새 피드백')).toHaveLength(1)
    expect(screen.getByText('확립 단계를 마쳤어요.')).toBeInTheDocument()
  })

  it('이미 본 피드백에는 "새 피드백"을 달지 않고, 그 뒤에 온 것만 단다', async () => {
    window.localStorage.setItem('malbom:feedback-seen:learner-9', '2026-11-20T05:00:00.000Z')
    open()

    await screen.findByText('확립 단계를 마쳤어요.')
    expect(screen.getAllByText('새 피드백')).toHaveLength(1)
    const newest = screen.getByText('치료사 · 11.27 (금)').closest('li')!
    expect(within(newest).getByText('새 피드백')).toBeInTheDocument()
    // 다 본 뒤에는 가장 최근 시각을 기억해 다음에는 새 것이 없다.
    await waitFor(() =>
      expect(window.localStorage.getItem('malbom:feedback-seen:learner-9')).toBe(
        '2026-11-27T05:00:00.000Z',
      ),
    )
  })

  it('보호자가 남긴 답장을 피드백 아래에 보여 준다', async () => {
    open()

    expect(await screen.findByText('네, 집에서 같이 해 볼게요.')).toBeInTheDocument()
    expect(screen.getByText('내 답장 · 11.14 (토) 12:30')).toBeInTheDocument()
  })

  it('초안은 보여 주지 않는다', async () => {
    open({
      'GET /learners/learner-9/feedback': {
        items: [feedback('fb-draft', '아직 보내지 않은 초안', null), ...items],
      },
    })

    await screen.findByText('확립 단계를 마쳤어요.')
    expect(screen.queryByText('아직 보내지 않은 초안')).not.toBeInTheDocument()
  })

  it('받은 피드백이 없으면 안내를 보여 주고 답장 칸은 없다', async () => {
    open({ 'GET /learners/learner-9/feedback': { items: [] } })

    expect(await screen.findByText('아직 받은 피드백이 없어요')).toBeInTheDocument()
    expect(screen.queryByLabelText('치료사에게 답장 쓰기')).not.toBeInTheDocument()
  })

  it('불러오지 못하면 다시 시도할 수 있다', async () => {
    let fail = true
    const { user } = open({
      'GET /learners/learner-9/feedback': () => (fail ? problem(500, 'INTERNAL') : { items }),
    })

    expect(await screen.findByText('피드백을 불러오지 못했어요')).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('확립 단계를 마쳤어요.')).toBeInTheDocument()
  })

  it('가장 최근 피드백에 답장을 보내고 목록을 새로 불러온다', async () => {
    let sent = false
    const { api, user } = open({
      'GET /learners/learner-9/feedback': () => ({
        items: sent
          ? [
              {
                ...items[0],
                replies: [
                  { id: 'reply-9', createdAt: '2026-11-28T01:00:00.000Z', body: '고맙습니다!' },
                ],
              },
              ...items.slice(1),
            ]
          : items,
      }),
      'POST /feedback/fb-3/replies': () => {
        sent = true
        return json({ id: 'reply-9', createdAt: '2026-11-28T01:00:00.000Z' }, { status: 201 })
      },
    })

    const input = await screen.findByLabelText('치료사에게 답장 쓰기')
    const send = screen.getByRole('button', { name: '답장 보내기' })
    expect(send).toBeDisabled()
    await user.type(input, '  고맙습니다!  ')
    await user.click(send)

    expect(await screen.findByText('고맙습니다!')).toBeInTheDocument()
    const [call] = api.requests('POST', '/feedback/fb-3/replies')
    expect(call.body).toEqual({ body: '고맙습니다!' })
    expect(call.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(input).toHaveValue('')
  })

  it('답장을 보내지 못하면 내용을 남기고, 다시 보낼 때는 같은 키를 쓴다', async () => {
    let fail = true
    const { api, user } = open({
      'POST /feedback/fb-3/replies': () =>
        fail
          ? problem(503, 'UNAVAILABLE')
          : json({ id: 'reply-9', createdAt: '2026-11-28T01:00:00.000Z' }, { status: 201 }),
    })

    const input = await screen.findByLabelText('치료사에게 답장 쓰기')
    await user.type(input, '네, 알겠어요')
    await user.click(screen.getByRole('button', { name: '답장 보내기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('답장을 보내지 못했어요')
    expect(input).toHaveValue('네, 알겠어요')

    fail = false
    await user.click(screen.getByRole('button', { name: '답장 보내기' }))
    await waitFor(() => expect(input).toHaveValue(''))
    const [first, second] = api.requests('POST', '/feedback/fb-3/replies')
    expect(second.headers.get('Idempotency-Key')).toBe(first.headers.get('Idempotency-Key'))
  })

  it('"연습 결과"로 옮겨 갈 수 있다', async () => {
    const { router, user } = open({ 'GET /learners/learner-9/results': { items: [] } })

    await user.click(await screen.findByRole('link', { name: '연습 결과' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.parentResults))
  })
})
