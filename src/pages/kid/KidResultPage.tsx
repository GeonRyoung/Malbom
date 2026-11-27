import { useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { completeAssignment } from '../../api/kid.ts'
import {
  completePracticeSession,
  createPracticeSession,
  getPracticeSession,
} from '../../api/practice.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { PATHS } from '../../routes/paths.ts'
import { PracticeStartError } from '../practice/PracticeStartError.tsx'
import { materialForDraft } from '../practice/material.ts'
import { readResultState, readStoppedState, type ResultState } from '../practice/flow.ts'
import { kidResultView } from './kidResult.ts'
import { ResultView, RetakeView, UnclearView, type ResultActions } from './KidResultViews.tsx'
import './Kid.css'

/** 숙제 연습을 마친 결과: 스티커를 받았는지, 이미 오늘 받을 만큼 받았는지, 알 수 없는지 */
export type StickerOutcome = 'given' | 'already' | 'unknown'

/**
 * 치료사 숙제로 한 연습이면 숙제의 한 회차로 올려 스티커를 받습니다. 올리지 못해도(이미 받았거나 오늘 받을 만큼 받음 등)
 * 연습은 마친 것이므로 오류로 보지 않고 결과만 돌려줍니다.
 */
async function creditAssignment(
  sessionId: string,
  assignmentId?: string | null,
): Promise<StickerOutcome> {
  if (!assignmentId) return 'unknown'
  try {
    const { stickerDelta } = await completeAssignment(assignmentId, sessionId, sessionId)
    return stickerDelta > 0 ? 'given' : 'unknown'
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === 'ASSIGNMENT_NOT_DUE' || error.code === 'OCCURRENCE_USED')
    ) {
      return 'already'
    }
    return 'unknown'
  }
}

/**
 * 녹음·분석을 마친 뒤의 아이 화면. 분석 결과에 따라 결과(16·17 통합)·다시 녹음해요(26)·판단이 어려워요(27)로
 * 나뉘고, 분석 자료가 없으면 서버가 준 안내 카드를 쉬운 말로 보여 줍니다.
 * 연습을 마치면 연습 세션을 끝내고, 치료사 숙제였다면 그 숙제의 한 회차로 올려 스티커를 받습니다(받았으면 18).
 */
export function KidResultPage() {
  const { state } = useLocation()
  const result = readResultState(state)
  if (!result) return <Navigate to={PATHS.kidHome} replace />
  return <Result key={`${result.sessionId}:${result.attempt.id}`} result={result} />
}

function Result({ result: { sessionId, attempt, word, assessment } }: { result: ResultState }) {
  const navigate = useNavigate()
  const running = useRef(false)
  const completeKey = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const cards = attempt.analysisSummary?.feedbackCards ?? []
  const view = useMemo(() => kidResultView(assessment, word.practiceText), [assessment, word])

  async function finish() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(false)
    try {
      const { session, etag } = await getPracticeSession(sessionId)
      if (session.status === 'in_progress') {
        if (!etag) throw new Error('missing etag')
        completeKey.current ??= crypto.randomUUID()
        await completePracticeSession(sessionId, etag, completeKey.current)
      } else if (session.status !== 'completed') {
        throw new Error('session not available')
      }
      const outcome = await creditAssignment(sessionId, session.assignmentId)
      if (outcome === 'given') {
        navigate(PATHS.kidSticker, { replace: true, state: { sticker: outcome } })
      } else {
        navigate(PATHS.kidHome, { replace: true, state: { finished: true, sticker: outcome } })
      }
    } catch {
      setError(true)
      setBusy(false)
      running.current = false
    }
  }

  const actions: ResultActions = {
    busy,
    error,
    onRetry: () => navigate(PATHS.kidRecording, { replace: true, state: { sessionId } }),
    onNext: () => void finish(),
  }
  if (view.kind === 'retake') return <RetakeView checks={view.checks} actions={actions} />
  if (view.kind === 'unclear') {
    return (
      <UnclearView word={word.practiceText} noExplanation={view.noExplanation} actions={actions} />
    )
  }
  if (view.kind === 'result' || view.kind === 'great') {
    return <ResultView view={view} word={word} ordinal={attempt.ordinal} actions={actions} />
  }

  return (
    <section className="kresult" aria-labelledby="kresult-title">
      <Mascot mood="think" size={130} label="" />
      <p className="kpill kpill--pink">{attempt.ordinal}번째 시도</p>
      <h1 id="kresult-title" className="kresult__title">
        {word.practiceText}
      </h1>
      {cards.length > 0 ? (
        <ul className="kresult__cards">
          {cards.map((card) => (
            <li key={card.title} className="kresult__card">
              <h2 className="kresult__card-title">{card.title}</h2>
              <p className="kresult__card-text">{card.message}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="khome__sub">잘 말했어요! 입 모양을 천천히 보면서 한 번 더 해 봐요.</p>
      )}
      <p className="khome__sub">한 번 더 말해도, 여기서 마쳐도 괜찮아요.</p>
      {error && (
        <p className="khome__alert" role="alert">
          연습을 마치지 못했어요. 다시 눌러 주세요.
        </p>
      )}
      <div className="kguide__buttons kresult__buttons">
        <button
          type="button"
          className="kbtn kbtn--secondary"
          disabled={busy}
          onClick={() => navigate(PATHS.kidRecording, { replace: true, state: { sessionId } })}
        >
          한 번 더 말해 보기
        </button>
        <button
          type="button"
          className="kbtn kbtn--primary"
          disabled={busy}
          onClick={() => void finish()}
        >
          {busy ? '마치는 중…' : '연습 마치기'}
        </button>
      </div>
    </section>
  )
}

/** 연습을 중간에 쉬었을 때(녹음·분석 중단) 보는 화면 */
export function KidStoppedPage() {
  const { state } = useLocation()
  const navigate = useNavigate()
  const word = readStoppedState(state)
  const key = useRef<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<unknown>()
  async function restart() {
    if (!word || starting) return
    key.current ??= crypto.randomUUID()
    if (materialForDraft(state?.draft)) {
      navigate(PATHS.kidRecording, {
        replace: true,
        state: { draft: state.draft, startKey: key.current },
      })
      return
    }
    setStarting(true)
    setError(undefined)
    try {
      const { session } = await createPracticeSession(
        {
          contentId: word.contentId,
          contentRevision: word.contentRevision,
          ...(typeof state?.assignmentId === 'string' && { assignmentId: state.assignmentId }),
        },
        key.current,
      )
      navigate(PATHS.kidRecording, { replace: true, state: { sessionId: session.id } })
    } catch (caught) {
      setStarting(false)
      setError(caught)
    }
  }

  return (
    <section className="kresult" aria-labelledby="kstopped-title">
      <Mascot mood="happy" size={130} label="" />
      <h1 id="kstopped-title" className="kresult__title">
        쉬었다 해도 괜찮아요
      </h1>
      <p className="khome__sub">
        {word ? word.practiceText : '준비되면 언제든 다시 할 수 있어요.'}
      </p>
      {error !== undefined && (
        <PracticeStartError
          error={error}
          message="연습을 다시 시작하지 못했어요. 다시 눌러 주세요."
        />
      )}
      {word && (
        <button type="button" className="kbtn kbtn--primary" onClick={restart} disabled={starting}>
          {starting ? '준비하는 중…' : '같은 내용 다시 시작'}
        </button>
      )}
      <Link
        to={PATHS.kidHome}
        replace
        className={word ? 'kbtn kbtn--secondary' : 'kbtn kbtn--primary'}
      >
        오늘의 연습으로
      </Link>
    </section>
  )
}
