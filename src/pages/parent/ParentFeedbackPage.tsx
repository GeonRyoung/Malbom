import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { PATHS } from '../../routes/paths'
import { ApiError } from '../../api/client.ts'
import { listLearnerFeedback, replyToFeedback } from '../../api/results.ts'
import type { Feedback } from '../../api/types.ts'
import sendIcon from '../../assets/icons/send-white.svg'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { ParentSegment } from './ParentSegment.tsx'
import { toSeoulDate } from '../../utils/date.ts'
import {
  isNewFeedback,
  published,
  readSeen,
  writeSeen,
  type PublishedFeedback,
} from '../../utils/feedbackSeen.ts'
import { formatMonthDayWeekday, formatMonthDayWeekdayTime } from '../../utils/week.ts'
import './ParentFeedback.css'

const REPLY_MAX = 1000

function formatDay(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : formatMonthDayWeekday(toSeoulDate(date))
}

function replyProblem(error: unknown): string {
  if (error instanceof ApiError && error.code === 'NOT_FOUND') {
    return '피드백을 찾지 못했어요. 새로 고친 뒤 다시 시도해 주세요.'
  }
  return '답장을 보내지 못했어요. 잠시 후 다시 시도해 주세요.'
}

/**
 * Figma 23 · 모바일 · 치료사 피드백: 받은 피드백을 최신순으로 보여 주고, 가장 최근 피드백에 답장을 씁니다.
 * 위쪽 "치료사 피드백 / 연습 결과" 구분은 연습 결과(24)로 가는 링크입니다.
 */
export function ParentFeedbackPage() {
  const { context } = useRole()
  const [selected, select] = useState('')
  const learners = context?.familyLearners ?? []
  const learner = learners.find((item) => item.learnerId === selected) ?? learners[0]

  if (!context) return <LoadingState />

  return (
    <div className="pfb">
      <h1 className="visually-hidden">치료사 피드백</h1>
      <ParentSegment />
      {learners.length > 1 && (
        <label>
          아이 선택{' '}
          <select value={learner?.learnerId} onChange={(e) => select(e.target.value)}>
            {learners.map((item) => (
              <option key={item.learnerId} value={item.learnerId}>
                {item.alias}
              </option>
            ))}
          </select>
        </label>
      )}
      {learner ? (
        <Inbox key={learner.learnerId} learnerId={learner.learnerId} />
      ) : (
        <EmptyState
          title="아직 연결된 가족이 없어요"
          description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
        />
      )}
      {learner && (
        <Link className="pfb__shared" to={PATHS.parentResults + '#shared-practice'}>
          공유된 연습 결과 보기
        </Link>
      )}
    </div>
  )
}

function Inbox({ learnerId }: { learnerId: string }) {
  const { load, reload } = useLoad((signal) => listLearnerFeedback(learnerId, signal), [learnerId])
  /** 답장을 보낸 뒤 다시 불러온 목록. 있으면 처음 불러온 목록 대신 씁니다(화면이 깜빡이지 않게). */
  const [refreshed, setRefreshed] = useState<Feedback[] | null>(null)
  /** 처음 열었을 때 기억돼 있던 "마지막으로 본 시각". 이 화면을 보는 동안은 바꾸지 않습니다. */
  const [seenAt] = useState(() => readSeen(learnerId))

  const items = published(refreshed ?? (load.status === 'ready' ? load.data : []))
  const latest = items[0]

  useEffect(() => {
    if (latest) writeSeen(learnerId, latest.publishedAt)
  }, [learnerId, latest])

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    return (
      <ErrorState
        type="block"
        title="피드백을 불러오지 못했어요"
        description="잠시 후 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 시도</Button>}
      />
    )
  }
  if (!latest) {
    return (
      <EmptyState
        title="아직 받은 피드백이 없어요"
        description="치료사가 피드백을 보내면 여기에 나타나요."
      />
    )
  }

  return (
    <>
      <ul className="pfb__list">
        {items.map((item) => (
          <FeedbackMessage
            key={item.feedbackId}
            item={item}
            isNew={isNewFeedback(item, latest, seenAt)}
          />
        ))}
      </ul>
      <ReplyBar
        feedbackId={latest.feedbackId}
        onSent={async () => setRefreshed(await listLearnerFeedback(learnerId))}
      />
    </>
  )
}

function FeedbackMessage({ item, isNew }: { item: PublishedFeedback; isNew: boolean }) {
  const replies = (item.replies ?? [])
    .filter((reply) => reply.body)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
  return (
    <li className={isNew ? 'pfb__msg pfb__msg--new' : 'pfb__msg'}>
      <div className="pfb__head">
        <span className="pfb__avatar" aria-hidden="true">
          치
        </span>
        <p className="pfb__from">치료사 · {formatDay(item.publishedAt)}</p>
        {isNew && <span className="pfb__pill">새 피드백</span>}
      </div>
      <p className="pfb__body">{item.body}</p>
      {replies.length > 0 && (
        <ul className="pfb__replies" aria-label="내가 보낸 답장">
          {replies.map((reply) => (
            <li key={reply.id} className="pfb__reply">
              <span className="pfb__reply-time">
                내 답장 · {formatMonthDayWeekdayTime(reply.createdAt)}
              </span>
              {reply.body}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function ReplyBar({ feedbackId, onSent }: { feedbackId: string; onSent: () => Promise<void> }) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  /** 같은 내용을 다시 보낼 때(네트워크 오류 뒤 재시도) 답장이 두 번 남지 않도록 같은 키를 씁니다. */
  const pending = useRef<{ key: string; feedbackId: string; body: string } | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const body = text.trim()
    if (!body || sending) return
    if (pending.current?.feedbackId !== feedbackId || pending.current.body !== body) {
      pending.current = { key: crypto.randomUUID(), feedbackId, body }
    }
    setSending(true)
    setError('')
    try {
      await replyToFeedback(feedbackId, body, pending.current.key)
    } catch (caught) {
      setError(replyProblem(caught))
      setSending(false)
      return
    }
    pending.current = null
    setText('')
    try {
      await onSent()
    } catch {
      // 답장은 이미 보냈으므로, 목록만 못 새로 고친 것입니다.
      setError('답장을 보냈어요. 목록은 새로 고치면 보여요.')
    }
    setSending(false)
  }

  return (
    <form className="pfb__reply-bar" onSubmit={submit}>
      {error && (
        <p className="pfb__reply-error" role="alert">
          {error}
        </p>
      )}
      <div className="pfb__compose">
        <input
          className="pfb__input"
          type="text"
          value={text}
          maxLength={REPLY_MAX}
          placeholder="치료사에게 답장 쓰기"
          aria-label="치료사에게 답장 쓰기"
          onChange={(event) => setText(event.target.value)}
        />
        <button
          type="submit"
          className="pfb__send"
          aria-label="답장 보내기"
          disabled={sending || !text.trim()}
        >
          <img src={sendIcon} alt="" width={18} height={18} />
        </button>
      </div>
    </form>
  )
}
