import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { createPracticeAttempt } from '../api/practice.ts'
import type { PracticeAttempt } from '../api/types.ts'
import { Button } from '../components/Button.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { ProgressRing } from '../components/ProgressRing.tsx'
import { StepList, type StepStatus } from '../components/StepList.tsx'
import { analyzeSound } from '../practice/analyzeSound.ts'
import { PATHS } from '../routes/paths.ts'
import {
  readAnalyzingState,
  type AnalyzingState,
  type RecordingState,
  type ResultState,
} from './practice/flow.ts'
import { StopPracticeModal } from './practice/StopPracticeModal.tsx'
import './AnalyzingPage.css'

/** 각 단계를 이만큼은 보여 줍니다. 분석이 눈 깜짝할 사이에 끝나도 무슨 일이 일어났는지 알 수 있게 하려는 값입니다. */
const MIN_STEP_MS = 700

type Phase = 'analyzing' | 'saving'

type RunResult =
  | { kind: 'saved'; attempt: PracticeAttempt }
  /** 목소리가 거의 들어오지 않아 분석하지 못함(저장하지 않음) */
  | { kind: 'silent' }

type View =
  | { kind: 'running'; phase: Phase }
  | { kind: 'silent' }
  | { kind: 'error'; message: string; retryable: boolean }

const STEP_LABELS = ['소리 확인', '피드백 만들기', '기록 저장'] as const

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 소리 크기로 피드백을 만들고(프론트 분석, #3) 서버에 시도로 저장합니다. 같은 키로 다시 부르면 같은 시도가 돌아옵니다. */
async function analyzeAndSave(
  state: AnalyzingState,
  onPhase: (phase: Phase) => void,
): Promise<RunResult> {
  onPhase('analyzing')
  const [outcome] = await Promise.all([
    Promise.resolve(analyzeSound(state.levels, state.intervalMs)),
    sleep(MIN_STEP_MS),
  ])
  if (outcome.status === 'silent') return { kind: 'silent' }

  onPhase('saving')
  const [attempt] = await Promise.all([
    createPracticeAttempt(
      state.sessionId,
      {
        practiceDurationMs: state.durationMs,
        analysisStatus: 'succeeded',
        analysisSummary: outcome.summary,
      },
      state.idempotencyKey,
    ),
    sleep(MIN_STEP_MS),
  ])
  return { kind: 'saved', attempt }
}

function errorView(error: unknown): View {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'SESSION_NOT_ACTIVE':
        return {
          kind: 'error',
          message: '이 연습은 이미 끝났거나 시간이 지나 만료됐어요. 단어를 다시 골라 주세요.',
          retryable: false,
        }
      case 'ATTEMPT_LIMIT_REACHED':
        return {
          kind: 'error',
          message: '한 연습에서는 최대 100번까지 기록할 수 있어요. 새로 연습을 시작해 주세요.',
          retryable: false,
        }
      case 'RATE_LIMITED':
        return {
          kind: 'error',
          message: error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
          retryable: true,
        }
      case 'NETWORK_ERROR':
      case 'SERVICE_UNAVAILABLE':
      case 'INVALID_RESPONSE':
        return { kind: 'error', message: error.message, retryable: true }
    }
  }
  return {
    kind: 'error',
    message: '기록을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
    retryable: true,
  }
}

/** Figma 11 · 분석 중. 소리 분석과 기록 저장이 끝나면 결과·피드백 화면(12)으로 자동으로 이동합니다. */
export function AnalyzingPage() {
  const location = useLocation()
  // 렌더마다 새 객체가 만들어져 아래 효과가 다시 돌지 않도록 라우터 상태가 같으면 같은 값을 씁니다.
  const state = useMemo(() => readAnalyzingState(location.state), [location.state])
  if (!state) return <Navigate to={PATHS.practice} replace />
  return <Analyzing state={state} />
}

function stepStatuses(view: View): StepStatus[] {
  if (view.kind !== 'running') return ['done', 'pending', 'pending']
  return view.phase === 'analyzing' ? ['done', 'active', 'pending'] : ['done', 'done', 'active']
}

function Analyzing({ state }: { state: AnalyzingState }) {
  const navigate = useNavigate()
  const [view, setView] = useState<View>({ kind: 'running', phase: 'analyzing' })
  const [stopOpen, setStopOpen] = useState(false)
  // "다시 시도"를 누를 때마다 늘어나는 번호
  const [runId, setRunId] = useState(0)
  // 개발 모드(StrictMode)에서 효과가 두 번 돌아도 저장 요청은 한 번만 보내도록, 시도 번호별로 진행 중인 작업을 붙들어 둡니다.
  const runRef = useRef<{ id: number; promise: Promise<RunResult> }>(undefined)

  useEffect(() => {
    const live = { active: true }
    if (runRef.current?.id !== runId) {
      runRef.current = {
        id: runId,
        promise: analyzeAndSave(state, (phase) => setView({ kind: 'running', phase })),
      }
    }
    runRef.current.promise.then(
      (result) => {
        if (!live.active) return
        if (result.kind === 'saved') {
          const next: ResultState = {
            sessionId: state.sessionId,
            attempt: result.attempt,
            word: state.word,
          }
          navigate(PATHS.result, { replace: true, state: next })
        } else {
          setView({ kind: 'silent' })
        }
      },
      (error: unknown) => {
        if (live.active) setView(errorView(error))
      },
    )
    return () => {
      live.active = false
    }
  }, [state, navigate, runId])

  function retry() {
    setView({ kind: 'running', phase: 'analyzing' })
    setRunId((id) => id + 1)
  }

  function recordAgain() {
    const next: RecordingState = { sessionId: state.sessionId }
    navigate(PATHS.recording, { replace: true, state: next })
  }

  const modal = (
    <StopPracticeModal
      open={stopOpen}
      onContinue={() => setStopOpen(false)}
      sessionId={state.sessionId}
      word={state.word}
    />
  )
  const cancelButton = (
    <Button variant="secondary" onClick={() => setStopOpen(true)}>
      분석 취소
    </Button>
  )

  // 분석하지 못하면 화면 전체를 오류 카드로 바꿉니다.
  if (view.kind === 'silent') {
    return (
      <section className="analyzing">
        <ErrorState
          type="block"
          title="소리가 거의 녹음되지 않았어요"
          description="마이크에 조금 더 가까이 다가가서 다시 녹음해 주세요. 이번 녹음은 기록에 저장하지 않았어요."
          actions={
            <>
              <Button onClick={recordAgain}>다시 녹음하기</Button>
              {cancelButton}
            </>
          }
        />
        {modal}
      </section>
    )
  }

  if (view.kind === 'error') {
    return (
      <section className="analyzing">
        <ErrorState
          type="block"
          title="기록을 저장하지 못했어요"
          description={view.message}
          actions={
            <>
              {view.retryable && <Button onClick={retry}>다시 시도</Button>}
              {cancelButton}
            </>
          }
        />
        {modal}
      </section>
    )
  }

  const statuses = stepStatuses(view)
  const progress = view.phase === 'analyzing' ? 35 : 75

  return (
    <section className="analyzing" aria-labelledby="analyzing-title">
      <div className="analyzing__card">
        <p className="analyzing__word">‘{state.word.practiceText}’</p>

        <ProgressRing value={progress} label="음성 분석 진행률" />
        <h1 id="analyzing-title" className="analyzing__title">
          소리를 분석하고 있어요
        </h1>
        <p className="analyzing__lead" role="status">
          {view.phase === 'analyzing'
            ? '녹음한 소리의 크기와 길이를 확인하고 있어요.'
            : '연습 기록을 내 계정에 저장하고 있어요.'}
        </p>
        <StepList
          steps={STEP_LABELS.map((label, index) => ({ label, status: statuses[index]! }))}
        />

        <Button variant="secondary" fullWidth onClick={() => setStopOpen(true)}>
          분석 취소
        </Button>
      </div>
      {modal}
    </section>
  )
}
