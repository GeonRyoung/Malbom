import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { activityDone, completeAssignment, getKidToday } from '../../api/kid.ts'
import {
  completePracticeSession,
  createPracticeSession,
  getPracticeSession,
} from '../../api/practice.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { PATHS } from '../../routes/paths.ts'
import { PracticeStartError } from '../practice/PracticeStartError.tsx'
import { materialForDraft } from '../practice/material.ts'
import { readResultState, readStoppedState, type ResultState } from '../practice/flow.ts'
import {
  assignmentSteps,
  currentTarget,
  ensureRun,
  finishSet,
  hasMoreAfter,
  loadRun,
  nextAssignmentTarget,
  recordSession,
  resyncSet,
  saveRun,
  setComplete,
  type AssignmentRun,
} from './assignmentRun.ts'
import { kidResultView } from './kidResult.ts'
import { ResultView, RetakeView, UnclearView, type ResultActions } from './KidResultViews.tsx'
import './Kid.css'

/** 숙제 연습을 마친 결과: 스티커를 받았는지, 이미 오늘 받을 만큼 받았는지, 알 수 없는지 */
export type StickerOutcome = 'given' | 'already' | 'unknown'

/** 이어서 갈 화면(다음 문장의 학습 지도, 다음 숙제 등) */
export interface NextTarget {
  to: string
  state?: unknown
}

/** 연습 하나를 마친 뒤 아이가 갈 곳: 이어서 하거나(go), 숙제를 마친다(end) */
type AfterPractice =
  ({ kind: 'go' } & NextTarget) | { kind: 'end'; sticker: StickerOutcome; next: NextTarget | null }

/**
 * 치료사 숙제 한 건을 한 가지 흐름으로 이어 가는 데 필요한 진행을 가져옵니다. 이 기기에 저장돼 있으면 그것을,
 * 없으면(다른 탭·저장소 삭제) 오늘의 숙제에서 다시 만듭니다. 숙제를 찾지 못하면 null입니다.
 */
async function runFor(learnerId: string, assignmentId: string): Promise<AssignmentRun | null> {
  const saved = loadRun(learnerId, assignmentId)
  if (saved) return saved
  try {
    const today = await getKidToday(learnerId)
    const assignment = today.assignments.find((item) => item.id === assignmentId)
    if (!assignment) return null
    const steps = await assignmentSteps(assignment)
    return steps.length > 0 ? ensureRun(learnerId, assignment, steps) : null
  } catch {
    return null
  }
}

/**
 * 숙제 연습 하나를 마쳤을 때: 마친 칸을 기록하고, 이번 회차에 남은 문장이 있으면 다음 문장으로 이어 줍니다.
 * 회차를 모두 마쳤으면 그때 서버에 회차 완료를 보냅니다(서버는 숙제의 모든 문장을 마쳐야 한 회차로 칩니다).
 * 하루 횟수가 더 남았으면 처음 문장부터 이어 하고, 오늘 할 것을 다 마쳤으면 다음 숙제로 이어 줍니다.
 * 같은 세션을 두 번 눌러도 두 번 세지 않아서, 중간에 실패하면 그대로 다시 눌러도 됩니다.
 */
async function continueAssignment(
  learnerId: string,
  assignmentId: string,
  sessionId: string,
): Promise<AfterPractice> {
  let run = await runFor(learnerId, assignmentId)
  if (!run) {
    return { kind: 'end', sticker: await creditAssignment(sessionId, assignmentId), next: null }
  }
  run = recordSession(run, sessionId)
  saveRun(learnerId, run)
  if (!setComplete(run)) {
    const target = currentTarget(run)
    if (target) return { kind: 'go', ...target }
  }

  let outcome: StickerOutcome = 'unknown'
  let finishedToday = false
  try {
    const { stickerDelta } = await completeAssignment(assignmentId, sessionId, sessionId)
    finishedToday = stickerDelta > 0
    outcome = finishedToday ? 'given' : 'unknown'
  } catch (error) {
    // 서버가 더 받을 회차가 없다고 하면 숙제는 끝난 것입니다. 다만 ASSIGNMENT_NOT_DUE는 "오늘 몫을 이미 채웠다"와
    // "아직 숙제의 모든 문장을 한 번씩 마치지 않았다"가 같은 오류라서, 스티커를 받았는지 서버에 물어 보고 가립니다.
    const used =
      error instanceof ApiError &&
      (error.code === 'ASSIGNMENT_NOT_DUE' || error.code === 'OCCURRENCE_USED')
    if (!used) throw error
    if (await receivedAssignmentSticker(learnerId)) {
      outcome = 'already'
    } else if (!run.resynced) {
      // 받지 않았는데 서버가 회차를 인정하지 않으면 이 기기의 진행이 서버와 어긋난 것이니, 처음 문장부터 한 번 다시 합니다.
      run = resyncSet(run)
      saveRun(learnerId, run)
      const target = currentTarget(run)
      if (target) return { kind: 'go', ...target }
    }
    finishedToday = true
  }
  run = finishSet(run, finishedToday)
  saveRun(learnerId, run)
  if (!run.finished) {
    const target = currentTarget(run)
    if (target) return { kind: 'go', ...target }
  }
  return {
    kind: 'end',
    sticker: outcome,
    next: await nextAssignmentTarget(learnerId, assignmentId),
  }
}

/** 오늘 선생님 숙제의 스티커를 이미 받았는지. 서버에 물어 보지 못하면 받은 것으로 봅니다(예전 동작). */
async function receivedAssignmentSticker(learnerId: string): Promise<boolean> {
  try {
    return activityDone(await getKidToday(learnerId), 'assignment')
  } catch {
    return true
  }
}

/**
 * 진행을 알 수 없을 때(오늘의 숙제에서 찾지 못함)의 대비: 이 연습 하나만 숙제의 한 회차로 올려 스티커를 받습니다.
 * 올리지 못해도(이미 받았거나 오늘 받을 만큼 받음 등) 연습은 마친 것이므로 오류로 보지 않고 결과만 돌려줍니다.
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
  const { deviceLearnerId } = useAuth()
  // 이 연습이 숙제의 몇 번째 칸인지 알아서 "다음 문장"인지 "숙제 마치기"인지 버튼에 알려 줍니다.
  const [assignmentId, setAssignmentId] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    getPracticeSession(sessionId, controller.signal).then(
      ({ session }) => setAssignmentId(session.assignmentId ?? null),
      () => undefined,
    )
    return () => controller.abort()
  }, [sessionId])
  const run = assignmentId && deviceLearnerId ? loadRun(deviceLearnerId, assignmentId) : null
  const nextLabel =
    run && !run.finished
      ? hasMoreAfter(run, sessionId)
        ? run.steps.every((step) => step.material?.kind === 'sentence')
          ? '다음 문장'
          : '다음 단어'
        : '숙제 마치기'
      : undefined
  const running = useRef(false)
  const completeKey = useRef<string | null>(null)
  const stickersBeforeRef = useRef<number | undefined>(undefined)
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
      // 숙제가 아닌 연습(내가 고른 것)은 서버가 마칠 때 하루 한 번 스티커를 줍니다. 받았는지는 오늘 받은 스티커 수로 압니다.
      // 마치기 요청이 서버에는 반영됐는데 응답을 못 받아 다시 누르면 세션이 이미 끝나 있습니다. 그래서 처음 잰 수를 기억해 두고 비교합니다.
      if (
        !session.assignmentId &&
        deviceLearnerId &&
        session.status === 'in_progress' &&
        stickersBeforeRef.current === undefined
      ) {
        stickersBeforeRef.current = (await getKidToday(deviceLearnerId).catch(() => null))
          ?.stickersToday
      }
      const stickersBefore = session.assignmentId ? undefined : stickersBeforeRef.current
      if (session.status === 'in_progress') {
        if (!etag) throw new Error('missing etag')
        completeKey.current ??= crypto.randomUUID()
        await completePracticeSession(sessionId, etag, completeKey.current)
      } else if (session.status !== 'completed') {
        throw new Error('session not available')
      }

      if (session.assignmentId && deviceLearnerId) {
        const after = await continueAssignment(deviceLearnerId, session.assignmentId, sessionId)
        if (after.kind === 'go') {
          navigate(after.to, { replace: true, state: after.state })
        } else if (after.sticker === 'given') {
          navigate(PATHS.kidSticker, {
            replace: true,
            state: { sticker: 'given', kind: 'assignment', next: after.next },
          })
        } else if (after.next) {
          navigate(after.next.to, { replace: true, state: after.next.state })
        } else {
          navigate(PATHS.kidHome, {
            replace: true,
            state: { finished: true, sticker: after.sticker },
          })
        }
        return
      }

      const stickersAfter =
        stickersBefore !== undefined && deviceLearnerId
          ? (await getKidToday(deviceLearnerId).catch(() => null))?.stickersToday
          : undefined
      const gained =
        stickersBefore !== undefined &&
        stickersAfter !== undefined &&
        stickersAfter > stickersBefore
      if (gained) {
        navigate(PATHS.kidSticker, {
          replace: true,
          state: { sticker: 'given', kind: 'self', next: null },
        })
      } else {
        navigate(PATHS.kidHome, { replace: true, state: { finished: true, sticker: 'unknown' } })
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
    nextLabel,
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
          {busy ? '마치는 중…' : (nextLabel ?? '연습 마치기')}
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
