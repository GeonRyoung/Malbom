import { useId, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { getLearner, getLearnerStatistics, updateLearningPlan } from '../../api/institution.ts'
import {
  createFeedback,
  getLearnerResult,
  listLearnerFeedback,
  listLearnerResults,
  publishFeedback,
} from '../../api/results.ts'
import type { Feedback, OrgLearner } from '../../api/types.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { StatTile } from '../../components/StatTile.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS, therapistUserPath } from '../../routes/paths.ts'
import { toSeoulDate } from '../../utils/date.ts'
import { learnerStageLabel } from '../../utils/learner.ts'
import {
  formatRate,
  groupByWord,
  rate,
  statusOf,
  type ResultStatus,
  type WordResult,
} from '../../utils/results.ts'
import { addDays, formatMonthDayWeekday, mondayOf, todayInSeoul } from '../../utils/week.ts'
import './ResultsPage.css'

/** 단어별 표에 쓰는 최근 연습 결과의 수. 결과는 한 건씩 받아 와야 해서 많이 받지 않습니다. */
const MAX_RESULTS = 20
const MAX_FEEDBACK = 2000
/** 최근 보낸 피드백으로 보여 주는 개수 */
const RECENT_FEEDBACK = 3

const STATUS_LABELS: Record<ResultStatus, { label: string; tone: 'ok' | 'weak' | 'neutral' }> = {
  close: { label: '목표에 가까워요', tone: 'ok' },
  practice: { label: '연습을 권장해요', tone: 'weak' },
  unclear: { label: '판단하기 어려워요', tone: 'neutral' },
}

function sendMessage(error: unknown): string {
  const generic = '보내지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'NETWORK_ERROR' || error.code === 'SERVICE_UNAVAILABLE') return error.message
  if (error.code === 'CONSENT_REQUIRED') {
    return '전송하려면 이용자의 결과 공유가 켜져 있고 보호자가 필수 동의를 완료해야 해요. 설정을 확인한 뒤 다시 보내 주세요.'
  }
  if (error.code === 'REVIEW_REQUIRED') return error.message
  if (error.code === 'RATE_LIMITED') return error.message
  if (error.code === 'REVISION_MISMATCH') {
    return '다른 곳에서 먼저 바뀌었어요. 목록을 확인한 뒤 다시 보내 주세요.'
  }
  return generic
}

/** 보낸(공개한) 피드백만, 최근에 보낸 것부터 */
function sentFeedback(items: Feedback[]): Feedback[] {
  return items
    .filter((item) => item.publishedAt !== null)
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
}

function WordTable({ words }: { words: WordResult[] }) {
  return (
    <table className="results__table">
      <thead>
        <tr>
          <th scope="col">단어</th>
          <th scope="col">연습</th>
          <th scope="col">입술 맞음</th>
          <th scope="col">소리 맞음</th>
          <th scope="col">모두 맞은 비율</th>
          <th scope="col">상태</th>
        </tr>
      </thead>
      <tbody>
        {words.map((word) => {
          const status = STATUS_LABELS[statusOf(word)]
          const both = rate(word.both)
          return (
            <tr key={word.word}>
              <th scope="row">{word.word}</th>
              <td>{word.attempts}번</td>
              <td>{formatRate(rate(word.lip))}</td>
              <td>{formatRate(rate(word.sound))}</td>
              <td className={both === null ? undefined : 'results__both'}>{formatRate(both)}</td>
              <td>
                <span className={`results__badge results__badge--${status.tone}`}>
                  {status.label}
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/**
 * 보호자 피드백 쓰기. 위쪽 "보호자에게 보내기"와 피드백 칸의 버튼이 같은 상태를 씁니다.
 * 같은 글을 다시 보낼 때는 같은 중복 방지 키를 쓰고, 초안을 만든 뒤 보내기에 실패하면 다시 눌렀을 때 그 초안을 보냅니다.
 */
function useFeedbackForm(learner: OrgLearner, onSent: () => void) {
  const { learnerId } = learner
  const [sharing, setSharing] = useState(learner.shareResults)
  const inFlight = useRef(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()
  const pending = useRef<{ body: string; key: string; draft?: Feedback }>(undefined)

  const body = text.trim()
  const canSend = !sending && body.length > 0
  const sendLabel = sending ? '보내는 중…' : sharing ? '보호자에게 보내기' : '결과 공유 켜고 보내기'

  async function send() {
    if (!canSend || inFlight.current) return
    inFlight.current = true
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() }
    const current = pending.current
    setSending(true)
    setMessage(undefined)
    try {
      if (!sharing) {
        const latest = await getLearner(learnerId)
        if (!latest.shareResults) {
          await updateLearningPlan(learnerId, { revision: latest.revision, shareResults: true })
        }
        setSharing(true)
      }
      current.draft ??= await createFeedback(learnerId, body, current.key)
      await publishFeedback(current.draft.feedbackId, current.draft.revision)
      pending.current = undefined
      setText('')
      setMessage({ kind: 'ok', text: '보호자에게 보냈어요.' })
      onSent()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CONSENT_REQUIRED') {
        try {
          const latest = await getLearner(learnerId)
          setSharing(latest.shareResults)
        } catch {
          // Keep the original publishing error and the draft available for retry.
        }
      }
      setMessage({ kind: 'error', text: sendMessage(error) })
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  function restore(draft: Feedback) {
    pending.current = { body: draft.body, key: crypto.randomUUID(), draft }
    setText(draft.body)
    setMessage(undefined)
  }
  return { text, setText, sending, message, canSend, sharing, sendLabel, send, restore }
}

type FeedbackForm = ReturnType<typeof useFeedbackForm>

interface FeedbackPanelProps {
  learner: OrgLearner
  feedback: ReturnType<typeof useLoad<Feedback[]>>['load']
  form: FeedbackForm
}

/** 보호자 피드백 쓰기와 최근 보낸 피드백 */
function FeedbackPanel({ learner, feedback, form }: FeedbackPanelProps) {
  const textId = useId()
  const { text, setText, sending, message, canSend, send } = form

  const recent =
    feedback.status === 'ready' ? sentFeedback(feedback.data).slice(0, RECENT_FEEDBACK) : []

  return (
    <section className="results__card results__feedback" aria-labelledby="results-feedback">
      <h2 id="results-feedback" className="results__card-title">
        보호자 피드백
      </h2>
      {feedback.status === 'ready' && feedback.data.some((item) => !item.publishedAt) && (
        <details>
          <summary>보내지 않은 초안</summary>
          {feedback.data
            .filter((item) => !item.publishedAt)
            .map((item) => (
              <p key={item.feedbackId}>
                <button
                  type="button"
                  className="results__link"
                  disabled={sending || (!!text && text !== item.body)}
                  onClick={() => form.restore(item)}
                >
                  불러오기 · {item.body}
                </button>
              </p>
            ))}
        </details>
      )}
      <form
        className="results__form"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <label className="results__hint" htmlFor={textId}>
          {learner.alias} 보호자에게 보낼 글
        </label>
        <textarea
          id={textId}
          className="results__textarea"
          disabled={sending}
          rows={5}
          maxLength={MAX_FEEDBACK}
          aria-describedby={`${textId}-count`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="예: 입술을 앞으로 모으는 게 좋아졌어요. 집에서는 거울 앞에서 입술 모양만 같이 봐 주세요."
        />
        <p id={`${textId}-count`} className="results__count">
          {text.length} / {MAX_FEEDBACK}
        </p>
        {message && (
          <p
            className={
              message.kind === 'ok' ? 'results__note' : 'results__note results__note--error'
            }
            role={message.kind === 'ok' ? 'status' : 'alert'}
          >
            {message.text}
          </p>
        )}
        {!form.sharing && (
          <p id={textId + '-sharing'} className="results__hint">
            보내면 {learner.alias} 보호자 앱에 연습 결과 공유가 켜지고 이 글이 전달돼요.
          </p>
        )}
        <Button
          type="submit"
          fullWidth
          disabled={!canSend}
          aria-describedby={form.sharing ? undefined : textId + '-sharing'}
        >
          {form.sendLabel}
        </Button>
      </form>

      <div className="results__recent">
        <h3 className="results__label">최근 보낸 피드백</h3>
        {feedback.status === 'loading' && <LoadingState />}
        {feedback.status === 'error' && (
          <p className="results__hint">보낸 피드백을 불러오지 못했어요.</p>
        )}
        {feedback.status === 'ready' &&
          (recent.length === 0 ? (
            <p className="results__hint">아직 보낸 피드백이 없어요.</p>
          ) : (
            <ul className="results__sent">
              {recent.map((item) => (
                <li key={item.feedbackId} className="results__sent-item">
                  <span className="results__sent-date">
                    {formatMonthDayWeekday(toSeoulDate(new Date(item.publishedAt ?? '')))}
                  </span>
                  <span className="results__sent-body">{item.body}</span>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </section>
  )
}

function Results({ learner }: { learner: OrgLearner }) {
  const today = todayInSeoul()
  const monday = mondayOf(today)
  const month = today.slice(0, 7)

  const { load, reload } = useLoad(
    async (signal) => {
      const [stats, entries] = await Promise.all([
        getLearnerStatistics(learner.learnerId, { from: monday, to: addDays(monday, 6) }, signal),
        listLearnerResults(learner.learnerId, signal),
      ])
      const recent = [...entries]
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
        .slice(0, MAX_RESULTS)
      // 한 건을 못 받아도 나머지로 표를 보여 줍니다.
      const settled = await Promise.allSettled(
        recent.map((entry) => getLearnerResult(learner.learnerId, entry.attemptId, signal)),
      )
      const details = settled.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : []))
      return { stats, words: groupByWord(details) }
    },
    [learner.learnerId, monday],
  )
  const { load: feedback, reload: reloadFeedback } = useLoad(
    (signal) => listLearnerFeedback(learner.learnerId, signal),
    [learner.learnerId],
  )
  const form = useFeedbackForm(learner, reloadFeedback)

  const monthFeedback =
    feedback.status === 'ready'
      ? sentFeedback(feedback.data).filter(
          (item) => toSeoulDate(new Date(item.publishedAt ?? '')).slice(0, 7) === month,
        )
      : []
  const lastSent = monthFeedback[0]?.publishedAt

  return (
    <div className="results">
      <header className="results__top">
        <div>
          <h1 className="results__title">결과·피드백</h1>
          <p className="results__sub">
            {learner.alias} · {learnerStageLabel(learner)} 단계 · 결과를 보고 보호자에게 피드백을
            보내요 (참고용 · 의료적 진단이 아니에요)
          </p>
        </div>
        <div className="results__actions">
          <ButtonLink variant="secondary" to={PATHS.therapistResults}>
            이용자 바꾸기
          </ButtonLink>
          <Button disabled={!form.canSend} onClick={() => void form.send()}>
            {form.sendLabel}
          </Button>
        </div>
      </header>

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <ErrorState
          type="block"
          title="결과를 불러오지 못했어요"
          description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reload}>다시 불러오기</Button>}
        />
      )}
      {load.status === 'ready' && (
        <section className="results__tiles" aria-label="이번 주 요약">
          <StatTile
            label="이번 주 연습한 날"
            value={`${load.data.stats.daily.length}일`}
            caption={`이번 주 연습 ${load.data.stats.attempts}회`}
          />
          <StatTile
            label="입술·소리 모두 맞은 비율"
            value={formatRate(load.data.stats.combinedAccuracy ?? null)}
            caption="이번 주 기준"
            tone="brand"
          />
          <StatTile
            label="이번 주 과제 수행"
            value={formatRate(load.data.stats.completionRate)}
            caption={
              load.data.stats.completionRate === null
                ? '이번 주에 배정된 과제가 없어요'
                : `${load.data.stats.completedOccurrences} / ${load.data.stats.assignedOccurrences}번`
            }
          />
          <StatTile
            label="이번 달 보호자 피드백"
            value={feedback.status === 'ready' ? `${monthFeedback.length}건` : '—'}
            caption={
              lastSent
                ? `마지막 ${formatMonthDayWeekday(toSeoulDate(new Date(lastSent)))}`
                : undefined
            }
          />
        </section>
      )}

      <div className="results__grid">
        <section className="results__card" aria-labelledby="results-words">
          <div className="results__card-head">
            <h2 id="results-words" className="results__card-title">
              단어별 결과
            </h2>
            <span className="results__hint">
              입술·소리 모두 맞은 비율 · 최근 연습 {MAX_RESULTS}건
            </span>
          </div>
          {load.status === 'loading' && <LoadingState />}
          {load.status === 'ready' &&
            (load.data.words.length === 0 ? (
              <EmptyState
                title="아직 연습 결과가 없어요"
                description="이용자가 연습하면 단어별 결과가 이곳에 모여요."
              />
            ) : (
              <WordTable words={load.data.words} />
            ))}
          <div className="results__foot">
            <p className="results__hint">
              점수가 아니라 비율이에요. 혀 위치는 직접 재지 못하고 입 모양과 소리로 짐작해서
              안내해요.
            </p>
            <Link to={therapistUserPath(learner.learnerId)} className="results__link">
              이용자 상세로
            </Link>
          </div>
        </section>

        <FeedbackPanel learner={learner} feedback={feedback} form={form} />
      </div>
    </div>
  )
}

/**
 * Figma 55 · 결과·피드백(#61). 이번 주 요약 네 가지, 단어별 결과 표, 보호자 피드백 쓰기와 최근 보낸 피드백입니다.
 * 시안과 달라진 점(백엔드 계약 기준):
 * - 음소별 표는 서버에 소리별 집계가 없어서 최근 연습 결과를 단어별로 모은 표로 바꿨습니다(예시 단어 열은 단어가 곧 기준이라 뺌).
 * - 요약의 "시작 평가 대비 비율", "가장 자주 나온 교정 포인트"는 API에 없어 "이번 주 기준 비율", "이번 주 과제 수행"으로 바꿨습니다.
 * - "AI 설명 검토하기"는 AI 설명 검토 화면(#70)이 생기면 이어 붙입니다.
 */
export function ResultsPage() {
  const { learnerId = '' } = useParams()
  const { load, reload } = useLoad((signal) => getLearner(learnerId, signal), [learnerId])

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    if (load.error instanceof ApiError && load.error.status === 404) {
      return (
        <EmptyState
          title="찾을 수 없는 이용자예요"
          description="내가 담당하는 이용자만 볼 수 있어요. 목록에서 다시 골라 주세요."
          actions={<ButtonLink to={PATHS.therapistResults}>이용자 고르기</ButtonLink>}
        />
      )
    }
    return (
      <ErrorState
        type="block"
        title="이용자 정보를 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }
  if (load.data.status !== 'active') {
    return (
      <EmptyState
        title="아직 볼 결과가 없어요"
        description="이용 중인 이용자의 결과만 볼 수 있어요. 초대한 보호자가 가입하면 이곳에 나타나요."
        actions={<ButtonLink to={therapistUserPath(load.data.learnerId)}>이용자 상세로</ButtonLink>}
      />
    )
  }
  return <Results key={load.data.learnerId} learner={load.data} />
}
