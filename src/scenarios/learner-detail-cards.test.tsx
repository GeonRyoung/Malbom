import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { OrgLearner } from '../api/types.ts'
import { therapistAssignmentPath, therapistResultPath, therapistUserPath } from '../routes/paths.ts'
import { json, mockApi, problem } from '../test/api.ts'
import { therapistContext, user as account } from '../test/fixtures.ts'
import { renderApp } from '../test/render.tsx'

const learner: OrgLearner = {
  learnerId: 'learner-1',
  institutionId: 'institution-1',
  alias: '김하늘',
  learnerType: 'child',
  status: 'active',
  learningPlan: { stage: 'stabilization', unit: 'word' },
  shareResults: true,
  revision: 1,
}

const task = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  learnerId: 'learner-1',
  kind: 'assignment',
  status,
  revision: 1,
  createdAt: '2026-11-20T00:00:00.000Z',
  ...extra,
})

function open(overrides: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /users/me': account,
    'GET /me/context': therapistContext,
    'GET /learners/learner-1': learner,
    'GET /learners/learner-1/statistics': () =>
      json({
        from: '2026-01-01',
        to: '2026-01-07',
        timezone: 'Asia/Seoul',
        learners: 1,
        participating: 0,
        notPracticed: 1,
        attempts: 0,
        daily: [],
        assignedOccurrences: 0,
        completedOccurrences: 0,
        completionRate: null,
      }),
    'GET /learners/learner-1/assignments': { items: [] },
    'GET /learners/learner-1/assessments': { items: [] },
    ...overrides,
  })
  const router = renderApp(therapistUserPath('learner-1'))
  return { api, router, user: userEvent.setup() }
}

describe('이용자 상세 탭', () => {
  it('개요·과제·결과·피드백 탭을 보여 주고 과제·결과는 해당 화면으로 이어진다', async () => {
    open()

    const tabs = within(await screen.findByRole('navigation', { name: '이용자 정보' }))
    expect(tabs.getByText('개요')).toHaveAttribute('aria-current', 'page')
    expect(tabs.getByRole('link', { name: '과제' })).toHaveAttribute(
      'href',
      therapistAssignmentPath('learner-1'),
    )
    expect(tabs.getByRole('link', { name: '결과·피드백' })).toHaveAttribute(
      'href',
      therapistResultPath('learner-1'),
    )
  })
})

describe('이용자 상세: 배정한 과제', () => {
  it('배정한 과제의 단어·지시·마감·진행을 보여 주고 해제한 과제는 뺀다', async () => {
    open({
      'GET /learners/learner-1/assignments': {
        items: [
          task('a1', 'assigned', {
            catalogKeys: ['gungmul', 'ap'],
            instruction: '입술을 먼저 모은 뒤 소리 확인',
            dueDate: '2026-11-15',
            repetitionsPerDay: 3,
          }),
          task('a2', 'assigned', {
            contentIds: ['c1', 'c2'],
            completedContentIds: ['c1'],
          }),
          task('a3', 'canceled', { catalogKeys: ['bul'] }),
        ],
      },
    })

    expect(await screen.findByText('국물, 앞')).toBeInTheDocument()
    expect(screen.getByText('입술을 먼저 모은 뒤 소리 확인')).toBeInTheDocument()
    // 마감이 지난 과제는 지났다고 알려 준다(이 테스트의 기준일은 실제 오늘이라 11월 15일은 이미 지났다).
    expect(screen.getByText('마감 지남 11.15 · 하루 3번')).toBeInTheDocument()
    expect(screen.getByText('단어 2개')).toBeInTheDocument()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.queryByText('불')).not.toBeInTheDocument()
    // 마감이 지난 과제는 진행 중인 과제와 나눠 접어 둔다.
    const past = screen.getByText('마감이 지난 과제 1개').closest('details')!
    expect(past).not.toHaveAttribute('open')
    expect(within(past).getByText('국물, 앞')).toBeInTheDocument()
    expect(within(past).queryByText('단어 2개')).not.toBeInTheDocument()
  })

  it('과제가 없으면 그렇게 알려 준다', async () => {
    open()

    expect(await screen.findByText('진행 중인 과제가 없어요.')).toBeInTheDocument()
  })

  it('과제를 불러오지 못하면 안내한다', async () => {
    open({ 'GET /learners/learner-1/assignments': () => problem(503, 'UNAVAILABLE') })

    expect(await screen.findByText('과제를 불러오지 못했어요.')).toBeInTheDocument()
  })
})

describe('이용자 상세: 시작 평가', () => {
  it('지정한 평가가 없으면 평가 지정으로 시작 평가를 지정한다', async () => {
    const { api, user } = open({
      'POST /learners/learner-1/assessments': () =>
        json(task('e1', 'assigned', { kind: 'assessment', assessmentKind: 'initial' }), {
          status: 201,
        }),
    })

    expect(await screen.findByText('아직 지정한 평가가 없어요')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '평가 지정' }))

    await waitFor(() =>
      expect(api.requests('POST', '/learners/learner-1/assessments')[0].body).toEqual({
        kind: 'initial',
      }),
    )
  })

  it('평가를 마친 이용자는 다시 하도록 지정할 수 있다', async () => {
    open({
      'GET /learners/learner-1/assessments': {
        items: [task('e1', 'completed', { kind: 'assessment', assessmentKind: 'initial' })],
      },
    })

    expect(await screen.findByText('시작 평가를 마쳤어요')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '다시 하도록 지정' })).toBeInTheDocument()
  })

  it('지정된 평가는 해제할 수 있다', async () => {
    const { api, user } = open({
      'GET /learners/learner-1/assessments': {
        items: [task('e1', 'assigned', { kind: 'assessment', assessmentKind: 'initial' })],
      },
      'POST /assessments/e1/cancel': () =>
        json(task('e1', 'canceled', { kind: 'assessment', assessmentKind: 'initial' })),
    })

    expect(
      await screen.findByText(/지정됨 · 이용자가 마치면 자동으로 해제돼요/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '지정 해제' }))

    await waitFor(() => expect(api.requests('POST', '/assessments/e1/cancel')).toHaveLength(1))
  })

  it('이미 지정된 평가가 있어 지정하지 못하면(409) 알려 준다', async () => {
    const { user } = open({
      'POST /learners/learner-1/assessments': () => problem(409, 'ASSESSMENT_ALREADY_ASSIGNED'),
    })

    await user.click(await screen.findByRole('button', { name: '평가 지정' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('이미 지정된 평가가 있거나')
  })

  it('마침 평가가 지정돼 있으면 그렇게 알려 주고 해제할 수 있다', async () => {
    open({
      'GET /learners/learner-1/assessments': {
        items: [task('e2', 'assigned', { kind: 'assessment', assessmentKind: 'final' })],
      },
    })

    expect(await screen.findByText(/마침 평가가 지정됨/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '지정 해제' })).toBeInTheDocument()
  })

  it('다른 종류의 평가가 진행 중이면(ASSESSMENT_ACTIVE) 그 이유를 알려 준다', async () => {
    const { user } = open({
      'POST /learners/learner-1/assessments': () => problem(409, 'ASSESSMENT_ACTIVE'),
    })

    await user.click(await screen.findByRole('button', { name: '평가 지정' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '다른 종류의 평가가 이미 지정돼 있어요',
    )
  })

  it('이미 마친 평가를 해제하려 하면(ASSESSMENT_COMPLETE) 그 이유를 알려 준다', async () => {
    const { user } = open({
      'GET /learners/learner-1/assessments': {
        items: [task('e1', 'assigned', { kind: 'assessment', assessmentKind: 'initial' })],
      },
      'POST /assessments/e1/cancel': () => problem(409, 'ASSESSMENT_COMPLETE'),
    })

    await user.click(await screen.findByRole('button', { name: '지정 해제' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('이미 마친 평가라 해제할 수 없어요')
  })

  it('평가 상태를 불러오지 못하면 알려 준다', async () => {
    open({ 'GET /learners/learner-1/assessments': () => problem(503, 'UNAVAILABLE') })

    expect(await screen.findByText('평가 상태를 불러오지 못했어요')).toBeInTheDocument()
  })
})
