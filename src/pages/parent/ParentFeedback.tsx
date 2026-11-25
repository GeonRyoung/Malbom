import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client'
import { listLearnerFeedback } from '../../api/results'
import type { Feedback } from '../../api/types'
import { useRole } from '../../roles/useRole'

export function ParentFeedback() {
  const learners = useRole().context?.familyLearners ?? []
  const [selected, setSelected] = useState('')
  const learner = learners.find((item) => item.learnerId === selected) ?? learners[0]
  return (
    <section aria-label="받은 피드백">
      <h1>치료사 피드백</h1>
      {learners.length > 1 && (
        <label>
          아이 선택{' '}
          <select value={learner?.learnerId} onChange={(e) => setSelected(e.target.value)}>
            {learners.map((item) => (
              <option key={item.learnerId} value={item.learnerId}>
                {item.alias}
              </option>
            ))}
          </select>
        </label>
      )}
      {learner ? (
        <Inbox key={learner.learnerId} learnerId={learner.learnerId} alias={learner.alias} />
      ) : (
        <p>가족 초대를 먼저 수락해 주세요.</p>
      )}
    </section>
  )
}

const publishedDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'medium',
  timeStyle: 'short',
})

function Inbox({ learnerId, alias }: { learnerId: string; alias: string }) {
  const [items, setItems] = useState<Feedback[]>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    let busy = false
    async function load() {
      if (busy || document.hidden) return
      busy = true
      try {
        const feedback = await listLearnerFeedback(learnerId, ctrl.signal)
        if (ctrl.signal.aborted) return
        setItems(feedback.filter((item) => item.status === 'published' && item.publishedAt))
        setError('')
      } catch (e) {
        if (ctrl.signal.aborted) return
        setItems(undefined)
        setError(
          e instanceof ApiError && e.status === 404
            ? '피드백을 보려면 담당 치료사의 결과 공유 설정과 보호자 동의가 필요해요.'
            : '피드백을 불러오지 못했어요. 다시 확인해 주세요.',
        )
      } finally {
        busy = false
      }
    }
    void load()
    const interval = window.setInterval(load, 15000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('focus', load)
    return () => {
      ctrl.abort()
      clearInterval(interval)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('focus', load)
    }
  }, [learnerId, refresh])
  return (
    <>
      <p>{alias}에게 온 피드백</p>
      <button type="button" className="btn btn--secondary" onClick={() => setRefresh((v) => v + 1)}>
        새로 확인
      </button>
      {error ? (
        <p role="status">{error}</p>
      ) : !items ? (
        <p>피드백 확인 중…</p>
      ) : items.length === 0 ? (
        <p>아직 받은 피드백이 없어요.</p>
      ) : (
        items.map((item) => (
          <article key={item.feedbackId} className="tile">
            <time dateTime={item.publishedAt!}>
              {publishedDate.format(new Date(item.publishedAt!))}
            </time>
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.body}</p>
          </article>
        ))
      )}
    </>
  )
}
