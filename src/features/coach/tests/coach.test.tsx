// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import cards from './cards.json'
import { ChildCards } from '../FixedCards'
import { TherapistReview } from '../TherapistReview'
import { ApprovedParentChat, type Reply, type Ask } from '../ApprovedParentChat'
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const scope = { resultId: 'r1', revision: 'v1', syllableRef: 's1' },
  slice = {
    ...scope,
    card: cards.difference,
    utteranceId: 'demo-02',
    charIndex: 1,
  }
const evidence = [
  {
    ref: 'ev1@1:s1',
    sentence: '합성 설명 문장',
    source: '팀 작성 합성 예시 1판',
  },
]
const grant = { grantRef: 'g1', slice, evidence },
  review = {
    slice,
    candidates: evidence,
    publishedGrant: null,
    recipients: [{ ref: 'p1', label: '가상 보호자' }],
  }
const ok: Reply = {
  status: 'approved',
  ...scope,
  sentenceRef: evidence[0].ref,
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const open = () => click('이 음절에 대해 질문하기'),
  q = '어떤 차이인가요?'
it.each(Object.entries(cards))(
  'child: %s uses a fixed card and independent retry',
  (name, card) => {
    const retry = vi.fn()
    render(
      <ChildCards
        card={{ ...card, message: '무단 문장' }}
        utteranceId={card.utterance_id}
        onRecordAgain={retry}
      />,
    )
    expect(screen.queryByText('무단 문장')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    if (name === 'difference')
      expect(screen.getByRole('listitem').textContent).toContain('2번째 글자 · 무')
    else {
      expect(screen.queryByRole('list')).toBeNull()
      screen.getByText(name === 'match' ? /표시된 곳이 없어요/ : /확인하기 어려워요/)
    }
    click('다시 녹음')
    expect(retry).toHaveBeenCalledTimes(1)
  },
)
it.each([
  { utterance_id: 'other' },
  { code: 'UNKNOWN' },
  { syllables: [...cards.difference.syllables, ...cards.difference.syllables] },
])('malformed scope/code/rows withhold judgment', (bad) => {
  render(
    <ChildCards
      card={{ ...cards.difference, ...bad }}
      utteranceId={slice.utteranceId}
      onRecordAgain={() => {}}
    />,
  )
  screen.getByText(/확인하기 어려워요/)
  expect(screen.queryByRole('list')).toBeNull()
})
it('review shares only selected recipient and approved versioned refs', async () => {
  const share = vi.fn().mockResolvedValue(undefined)
  render(<TherapistReview review={review} onShare={share} />)
  click(/검토 완료/)
  expect(share).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'p1' } })
  fireEvent.click(screen.getByRole('checkbox'))
  click(/검토 완료/)
  await screen.findByText('공유되었습니다.')
  expect(share).toHaveBeenCalledExactlyOnceWith({
    ...scope,
    recipientRef: 'p1',
    evidenceRefs: [evidence[0].ref],
  })
  click(/검토 완료/)
  expect(share).toHaveBeenCalledTimes(1)
})
it('review only shares fixed card when evidence is not selected', async () => {
  const share = vi.fn().mockRejectedValue(Error())
  render(<TherapistReview review={review} onShare={share} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'p1' } })
  click(/검토 완료/)
  await screen.findByText(/새로 조회/)
  click(/검토 완료/)
  expect(share).toHaveBeenCalledExactlyOnceWith({
    ...scope,
    recipientRef: 'p1',
    evidenceRefs: [],
  })
})
it('parent opts in; both turns refer to the same result/revision/syllable', async () => {
  const ask = vi.fn().mockResolvedValue(ok)
  render(<ApprovedParentChat grant={grant} ask={ask} />)
  open()
  expect(ask).not.toHaveBeenCalled()
  for (const question of [q, '어떻게 도울 수 있나요?']) {
    click(question)
    await within(screen.getByRole('list', { name: '대화 기록' })).findByText(question)
    expect(ask).toHaveBeenLastCalledWith({ ...scope, question }, expect.any(AbortSignal))
  }
  expect(
    within(screen.getByRole('list', { name: '대화 기록' })).getAllByText(evidence[0].source),
  ).toHaveLength(2)
})
it.each([
  null,
  { ...grant, evidence: [] },
  { ...grant, slice: { ...slice, charIndex: 0 } },
  { ...grant, slice: { ...slice, card: cards.match, utteranceId: 'demo-01' } },
  {
    ...grant,
    slice: { ...slice, card: cards.uncertain, utteranceId: 'demo-03' },
  },
])('no approved difference or evidence: no questions', (g) => {
  const ask = vi.fn()
  render(<ApprovedParentChat grant={g} ask={ask} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.queryByText(evidence[0].sentence)).toBeNull()
  expect(ask).not.toHaveBeenCalled()
})
it.each([
  { ...ok, revision: 'old' },
  { ...ok, resultId: 'other' },
  { ...ok, syllableRef: 'other' },
  { ...ok, sentenceRef: 'unknown' },
  { status: 'card_only' },
])('invalid or unavailable answer retains card', async (reply) => {
  render(
    <ApprovedParentChat
      grant={grant}
      ask={vi.fn().mockResolvedValue({ ...reply, answer: '무단 생성 문장' })}
    />,
  )
  open()
  click(q)
  await screen.findByText(/추가 설명을 표시할 수 없/)
  screen.getByText('무')
  expect(screen.queryByText('무단 생성 문장')).toBeNull()
  expect(within(screen.getByRole('list', { name: '대화 기록' })).queryByRole('listitem')).toBeNull()
})
it('denied response removes entire grant', async () => {
  render(<ApprovedParentChat grant={grant} ask={vi.fn().mockResolvedValue({ status: 'denied' })} />)
  open()
  click(q)
  await screen.findByText(/공유된 결과를 볼 수 없/)
  expect(screen.queryByText('무')).toBeNull()
  expect(screen.queryByText(evidence[0].source)).toBeNull()
})
it('revocation while generating aborts and discards late replies', async () => {
  let resolve!: (r: Reply) => void
  const ask = vi.fn<Ask>(
    () =>
      new Promise((r) => {
        resolve = r
      }),
  )
  const view = render(<ApprovedParentChat grant={grant} ask={ask} />)
  open()
  click(q)
  view.rerender(<ApprovedParentChat grant={null} ask={ask} />)
  expect(ask.mock.calls[0][1].aborted).toBe(true)
  await act(async () => resolve(ok))
  screen.getByText(/공유된 결과를 볼 수 없/)
  expect(screen.queryByRole('list')).toBeNull()
})
it('hung model times out locally and leaves the fixed card usable', () => {
  vi.useFakeTimers()
  const ask = vi.fn<Ask>(() => new Promise(() => {}))
  render(<ApprovedParentChat grant={grant} ask={ask} />)
  open()
  click(q)
  act(() => vi.advanceTimersByTime(15000))
  expect(ask.mock.calls[0][1].aborted).toBe(true)
  screen.getByText(/추가 설명을 표시할 수 없/)
  screen.getByText('무')
  click(q)
  expect(ask).toHaveBeenCalledTimes(2)
})
