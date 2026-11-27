import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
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
      learningPlan: { stage: 'stabilization', unit: 'word', nextGoal: '구 단계' },
      shareResults: true,
    },
  ],
}

const SEARCH = 'POST /coach/public-reference/search'

// 아이패드를 아직 연결하지 않은 부모 홈에서 질문 상자를 엽니다.
function openHome(overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': family,
    'GET /learners/learner-9/device': { device: null },
    ...overrides,
  })
  renderApp(PATHS.parentHome)
  return { api, user: userEvent.setup() }
}

async function ask(user: ReturnType<typeof userEvent.setup>, question: string) {
  await user.click(await screen.findByText('발음 물어보기'))
  await user.type(screen.getByLabelText('궁금한 낱말이나 발음'), question)
  await user.click(screen.getByRole('button', { name: '발음 찾아보기' }))
}

describe('부모 홈 · 발음 물어보기', () => {
  it('질문을 보내고 답과 출처 링크를 보여 준다', async () => {
    const { api, user } = openHome({
      [SEARCH]: () =>
        json({
          status: 'answer',
          message: '수박은 [수박]으로 읽어요.',
          hits: [
            {
              citation: {
                document: '한국어기초사전',
                section: '수박',
                url: 'https://krdict.korean.go.kr/',
              },
            },
          ],
        }),
    })

    await ask(user, '수박은 어떻게 읽어요?')

    expect(await screen.findByText('수박은 [수박]으로 읽어요.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /한국어기초사전/ })).toHaveAttribute(
      'href',
      'https://krdict.korean.go.kr/',
    )
    expect(api.requests('POST', '/coach/public-reference/search')[0].body).toEqual({
      question: '수박은 어떻게 읽어요?',
    })
  })

  it('찾을 수 없다는 답(abstain)이면 서버의 안내 문구를 그대로 보여 준다', async () => {
    const { user } = openHome({
      [SEARCH]: () => json({ status: 'abstain', message: '관련 자료를 찾지 못했어요.', hits: [] }),
    })

    await ask(user, '아무말')

    expect(await screen.findByText('관련 자료를 찾지 못했어요.')).toBeInTheDocument()
  })

  it('https가 아닌 출처가 오면 믿지 않고 다시 시도하라고 안내한다', async () => {
    const { user } = openHome({
      [SEARCH]: () =>
        json({
          status: 'answer',
          message: '답',
          hits: [{ citation: { document: '자료', url: 'http://example.com/' } }],
        }),
    })

    await ask(user, '수박')

    expect(await screen.findByRole('alert')).toHaveTextContent('발음 자료를 불러오지 못했어요')
  })

  it('서버 오류에도 화면이 깨지지 않고 안내한다', async () => {
    const { user } = openHome({ [SEARCH]: () => problem(503, 'SERVICE_UNAVAILABLE') })

    await ask(user, '수박')

    expect(await screen.findByRole('alert')).toHaveTextContent('발음 자료를 불러오지 못했어요')
  })
})
