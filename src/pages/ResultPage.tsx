import { useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { completePracticeSession, getPracticeSession } from '../api/practice.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { EmptyState } from '../components/EmptyState.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { SoundGraph } from '../components/SoundGraph.tsx'
import { PATHS } from '../routes/paths.ts'
import { formatDateTime } from '../utils/date.ts'
import { readResultState, type RecordingState, type ResultState } from './practice/flow.ts'
import './ResultPage.css'
import { comparisonRows } from '../practice/syllableComparison'

function leaveErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'NETWORK_ERROR') return error.message
  return '연습을 마치지 못했어요. 잠시 후 다시 시도해 주세요.'
}

/** Figma 12 · 결과·피드백. 방금 저장된 시도의 소리 그래프와 피드백 카드를 보여 줍니다. */
export function ResultPage() {
  const location = useLocation()
  // 렌더마다 새 객체가 만들어지지 않도록 라우터 상태가 같으면 같은 값을 씁니다.
  const state = useMemo(() => readResultState(location.state), [location.state])
  if (!state) return <Navigate to={PATHS.practice} replace />
  return <Result state={state} />
}

function Result({ state }: { state: ResultState }) {
  const navigate = useNavigate()
  const { attempt, word } = state
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<string>()
  const summary = attempt.analysisSummary
  const rows = useMemo(() => comparisonRows(state.assessment), [state.assessment])
  const when = formatDateTime(attempt.recordedAt)

  /**
   * 다른 단어를 고르려면 지금 연습을 먼저 마쳐야 합니다. 사용자당 진행 중인 연습은 하나뿐이라,
   * 마치지 않으면 새 연습을 시작할 때 "이미 진행 중인 연습"으로 막힙니다.
   */
  async function chooseAnotherWord() {
    if (leaving) return
    setLeaving(true)
    setError(undefined)
    try {
      // 완료 요청의 If-Match는 가장 최근 세션 상태와 짝이라 보내기 직전에 다시 조회합니다.
      const { etag } = await getPracticeSession(state.sessionId)
      if (!etag) throw new Error('missing ETag')
      await completePracticeSession(state.sessionId, etag, crypto.randomUUID())
    } catch (leaveError) {
      // 이미 끝났거나 만료된 연습은 마친 것과 같으니 그대로 이동합니다.
      if (!(leaveError instanceof ApiError && leaveError.code === 'SESSION_NOT_ACTIVE')) {
        setError(leaveErrorMessage(leaveError))
        setLeaving(false)
        return
      }
    }
    navigate(PATHS.practice)
  }

  const recordAgain: RecordingState = { sessionId: state.sessionId }

  return (
    <section className="result" aria-labelledby="result-title">
      <header className="result__head">
        <h1 id="result-title" className="result__word">
          {word.practiceText}
          {word.pronunciationText && (
            <span className="result__pron"> [{word.pronunciationText}]</span>
          )}
        </h1>
        <p className="result__meta">
          {attempt.ordinal}번째 시도{when && ` · ${when}`}
        </p>
        <div className="result__actions">
          <ButtonLink to={PATHS.compare} state={state} variant="tonal">
            입모양 비교
          </ButtonLink>
          {summary?.soundGraph && (
            <ButtonLink to={PATHS.graph} state={state} variant="tonal">
              소리 그래프 보기
            </ButtonLink>
          )}
          <Button variant="secondary" disabled={leaving} onClick={chooseAnotherWord}>
            {leaving ? '마치는 중…' : '다른 단어 고르기'}
          </Button>
          <ButtonLink to={PATHS.recording} state={recordAgain}>
            다시 녹음
          </ButtonLink>
        </div>
      </header>

      {error && <ErrorState type="banner" title={error} />}

      {rows && (
        <section className="syllable-result" aria-labelledby="syllable-title">
          <h2 id="syllable-title">음절별 발음 비교</h2>
          <p>목표 발음에 맞춰 인식된 소리를 음절별로 묶었어요.</p>
          <table className="syllable-table">
            <thead>
              <tr>
                <th scope="col">정답 음절</th>
                <th scope="col">비교</th>
                <th scope="col">측정 음절</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                return (
                  <tr key={i} className={row.different ? 'syllable-table__changed' : undefined}>
                    <td>{row.target || '—'}</td>
                    <td>
                      {row.changes.length ? (
                        row.changes.map((change, j) => <span key={j}>{change}</span>)
                      ) : (
                        <span>✓ 일치</span>
                      )}
                      {row.review && <small>인식 신뢰도 낮음</small>}
                    </td>
                    <td>{row.observed || '미인식'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
      {!rows && attempt.analysisStatus === 'succeeded' && (
        <p className="result__empty">이 시도에는 음절별 비교 자료가 없어요.</p>
      )}

      <div className="result__body">
        {(!rows || summary?.soundGraph) && (
          <section className="result__panel" aria-labelledby="result-graph-title">
            <div className="result__panel-head">
              <h2 id="result-graph-title">소리 그래프</h2>
              <p>막대가 높을수록 크게 들어왔어요</p>
            </div>
            {summary?.soundGraph ? (
              <SoundGraph {...summary.soundGraph} />
            ) : (
              <p className="result__empty">이 시도에는 소리 그래프가 없어요.</p>
            )}
            <dl className="result__facts">
              <div>
                <dt>녹음 시간</dt>
                <dd>{(attempt.practiceDurationMs / 1000).toFixed(1)}초</dd>
              </div>
              <div>
                <dt>시도</dt>
                <dd>{attempt.ordinal}번째</dd>
              </div>
            </dl>
          </section>
        )}

        <section className="result__feedback" aria-labelledby="result-feedback-title">
          <div className="result__panel-head">
            <h2 id="result-feedback-title">피드백 카드</h2>
            <p>들으려 하지 말고 화면의 글자와 그래프로 확인해요</p>
          </div>
          {summary && summary.feedbackCards.length > 0 ? (
            <ul className="result__cards">
              {summary.feedbackCards.map((card, index) => (
                <li key={index} className="feedback-card">
                  <span className="feedback-card__bar" aria-hidden="true" />
                  <div className="feedback-card__content">
                    <h3>{card.title}</h3>
                    <p>{card.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="피드백이 없어요"
              description="이번 시도는 분석 결과가 없어요. 다시 녹음해 보세요."
            />
          )}
        </section>
      </div>
    </section>
  )
}
