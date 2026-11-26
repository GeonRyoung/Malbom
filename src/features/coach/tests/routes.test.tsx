// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PATHS } from '../../../routes/paths'
import { mockApi, problem } from '../../../test/api'
import { renderApp } from '../../../test/render'
import { therapistContext, guardianContext, user } from '../../../test/fixtures'
import cards from './cards.json'
const scope = { resultId: 'demo-02', revision: 'v1', syllableRef: 's1' }
const slice = {
  ...scope,
  card: cards.difference,
  utteranceId: 'demo-02',
  charIndex: 1,
}
const evidence = [{ ref: 'ref1', sentence: '합성 문장', source: '합성 출처' }]
it('looks up a free question independently of a shared practice result', async () => {
  const question = '냉장고에 있는 수박은 어떻게 읽어요?'
  const api = mockApi({
    'GET /users/me': user, 'GET /me/context': guardianContext, 'GET /coach/grants': { items: [] },
    'POST /coach/public-reference/search': { status: 'answer', message: '수박은 [수박]으로 읽어요.',
      hits: [{ citation: { document: '한국어기초사전', section: '수박', url: 'https://krdict.korean.go.kr/' } }] },
  })
  renderApp(PATHS.parentResults)
  fireEvent.change(await screen.findByLabelText('궁금한 낱말이나 발음'), { target: { value: question } })
  fireEvent.click(screen.getByRole('button', { name: '발음 찾아보기' }))
  await screen.findByText('수박은 [수박]으로 읽어요.')
  expect(screen.getByRole('link', { name: /한국어기초사전/ }).getAttribute('href')).toMatch(/^https:/)
  expect(api.requests('POST', '/coach/public-reference/search')[0].body).toEqual({ question })
})
it('saves a listening decision for an uncited difference without sharing a card', async () => {
  const path = '/coach/reviews/demo-02/phones/phone1'
  const api = mockApi({
    'GET /users/me': user, 'GET /me/context': therapistContext,
    'GET /coach/reviews': { items: [{ slice, publishedGrant: null, candidates: [], recipients: [],
      phoneCandidates: [{ ref: 'phone1', label: '둘째 음절', decision: 'hold', reason: '소리가 다르게 인식됐어요.',
        interval: { startMs: 100, endMs: 200, kind: 'observed' }, audioUrl: '/api/v1' + path + '/audio' }] }] },
    ['PUT ' + path + '/decision']: new Response(null, { status: 204 }),
  })
  renderApp(PATHS.therapistReview)
  fireEvent.click(await screen.findByRole('button', { name: /demo-02/ }))
  expect(screen.getByLabelText('둘째 음절 녹음 듣기').getAttribute('src')).toBe('/api/v1' + path + '/audio')
  fireEvent.change(screen.getByLabelText('치료사 판단'), {target: {value: 'allowed'}})
  fireEvent.click(screen.getByRole('button', { name: '판단 저장' }))
  await screen.findByText('저장된 판단 · 허용 발음')
  expect(api.requests('PUT', path + '/decision')[0].body).toEqual({ decision: 'allowed' })
  expect(api.requests('POST', '/coach/shares')).toHaveLength(0)
})
it('therapist results uses the session client and posts only explicit scope', async () => {
  const api = mockApi({
    'GET /users/me': user,
    'GET /me/context': therapistContext,
    'GET /coach/reviews': {
      items: [
        {
          slice,
          publishedGrant: null,
          candidates: evidence,
          recipients: [{ ref: 'p1', label: '공유 대상 1' }],
        },
      ],
    },
    'POST /coach/shares': new Response(null, { status: 204 }),
  })
  renderApp(PATHS.therapistResults)
  fireEvent.click(await screen.findByRole('link', { name: '연습 결과 검토·공유' }))
  fireEvent.click(await screen.findByRole('button', { name: /demo-02/ }))
  fireEvent.change(await screen.findByRole('combobox'), {
    target: { value: 'p1' },
  })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: /검토 완료/ }))
  await screen.findByText('공유되었습니다.')
  const [post] = api.requests('POST', '/coach/shares')
  expect(post.body).toEqual({
    ...scope,
    recipientRef: 'p1',
    evidenceRefs: ['ref1'],
  })
  expect(post.headers.get('X-CSRF-Token')).toBeTruthy()
})
it('feedback tab reaches grants; chat denial clears displayed grant', async () => {
  const api = mockApi({
    'GET /users/me': user,
    'GET /me/context': guardianContext,
    'GET /coach/grants': { items: [{ grantRef: 'g1', slice, evidence }] },
    'POST /coach/grants/g1/chat': problem(404, 'NOT_FOUND'),
  })
  renderApp(PATHS.parentFeedback)
  fireEvent.click(await screen.findByRole('link', { name: '공유된 연습 결과 보기' }))
  fireEvent.click(await screen.findByRole('button', { name: '이 음절에 대해 질문하기' }))
  fireEvent.click(screen.getByRole('button', { name: '어떤 차이인가요?' }))
  await screen.findByText('공유된 결과를 볼 수 없습니다.')
  expect(screen.queryByText('합성 출처')).toBeNull()
  expect(api.requests('POST', '/coach/grants/g1/chat')[0].body).toEqual({
    ...scope,
    question: '어떤 차이인가요?',
  })
})
it('ResultPage fetches the exact saved session/attempt and returns to recording', async () => {
  mockApi({
    'GET /users/me': user,
    'GET /practice-sessions/session-a/attempts/attempt-b/coach-card': {
      utteranceId: 'attempt-b',
      card: { ...cards.difference, utterance_id: 'attempt-b' },
    },
  })
  const router = renderApp(PATHS.result, {
    sessionId: 'session-a',
    attempt: {
      id: 'attempt-b',
      sessionId: 'session-a',
      ordinal: 1,
      practiceDurationMs: 1200,
      selfRating: null,
      analysisStatus: 'succeeded',
      analysisSummary: null,
      recordedAt: '2026-01-01T00:00:00Z',
    },
    word: {
      contentId: 'word',
      contentRevision: 1,
      practiceText: '나무',
      pronunciationText: null,
    },
  })
  await screen.findByText('무')
  fireEvent.click(screen.getByRole('button', { name: '다시 녹음' }))
  await waitFor(() => expect(router.state.location.pathname).toBe(PATHS.recording))
  expect(router.state.location.state).toEqual({ sessionId: 'session-a' })
})
