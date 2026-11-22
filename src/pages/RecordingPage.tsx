import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { getPracticeSession } from '../api/practice.ts'
import type { PracticeSession } from '../api/types.ts'
import { Button } from '../components/Button.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { LoadingState } from '../components/Spinner.tsx'
import { ProgressRing } from '../components/ProgressRing.tsx'
import {
  MAX_RECORDING_MS,
  MIN_RECORDING_MS,
  useMicRecorder,
  type RecorderStatus,
} from '../hooks/useMicRecorder.ts'
import { PATHS } from '../routes/paths.ts'
import { readRecordingState, type AnalyzingState, type StoppedState } from './practice/flow.ts'
import { StopPracticeModal } from './practice/StopPracticeModal.tsx'
import { PhoneRecording } from './practice/PhoneRecording.tsx'
import './RecordingPage.css'

const BAR_COUNT = 40

/** 마이크를 쓸 수 없을 때 보여 주는 안내 */
const BLOCKED_MESSAGES: Partial<Record<RecorderStatus, { title: string; body: string }>> = {
  denied: {
    title: '마이크 사용이 허용되지 않았어요',
    body: '주소창 왼쪽의 자물쇠(설정) 아이콘에서 마이크를 허용한 뒤 다시 시도해 주세요.',
  },
  'no-device': {
    title: '사용할 수 있는 마이크가 없어요',
    body: '마이크가 연결되어 있는지 확인한 뒤 다시 시도해 주세요.',
  },
  unsupported: {
    title: '이 브라우저는 녹음을 지원하지 않아요',
    body: 'Chrome 최신 버전에서 열어 주세요.',
  },
  error: {
    title: '녹음을 시작하지 못했어요',
    body: '다른 앱이 마이크를 쓰고 있지 않은지 확인한 뒤 다시 시도해 주세요.',
  },
}

function formatSeconds(ms: number): string {
  return `0:${String(Math.floor(ms / 1000)).padStart(2, '0')}`
}

/** 지금 들어오는 소리 크기를 글자로도 알려 줍니다(소리를 들을 수 없어도 마이크가 잘 받는지 알 수 있게). */
function levelHint(level: number | undefined): string {
  if (level === undefined || level < 8) return '소리가 거의 들어오지 않아요'
  if (level < 30) return '소리가 작아요. 조금 더 크게 말해 보세요'
  return '소리가 잘 들어오고 있어요'
}

type SessionLoad =
  | { status: 'loading' }
  | { status: 'ready'; session: PracticeSession }
  | { status: 'error'; message: string }

/** Figma 08 · 녹음 중. 시작하면 바로 마이크 녹음이 시작되고, 12초가 지나거나 끝내기를 누르면 분석 화면으로 갑니다. */
export function RecordingPage() {
  const location = useLocation()
  const state = readRecordingState(location.state)
  if (!state) return <Navigate to={PATHS.practice} replace />
  return <Recording sessionId={state.sessionId} />
}

function Recording({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate()
  const [load, setLoad] = useState<SessionLoad>({ status: 'loading' })
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [stopOpen, setStopOpen] = useState(false)
  const [soundOnly, setSoundOnly] = useState(false)

  // 새로고침해도 이어갈 수 있도록 세션은 서버에서 다시 가져옵니다.
  useEffect(() => {
    const controller = new AbortController()
    getPracticeSession(sessionId, controller.signal)
      .then(({ session }) => setLoad({ status: 'ready', session }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setLoad({
          status: 'error',
          message:
            error instanceof ApiError && error.code !== 'UNKNOWN_ERROR'
              ? error.message
              : '연습 정보를 불러오지 못했어요.',
        })
      })
    return () => controller.abort()
  }, [sessionId, loadAttempt])

  const session = load.status === 'ready' ? load.session : undefined
  const active = session?.status === 'in_progress'
  const recorder = useMicRecorder(active && soundOnly)
  const { result } = recorder

  useEffect(() => {
    if (!result || !session) return
    const next: AnalyzingState = {
      sessionId,
      durationMs: result.durationMs,
      intervalMs: result.intervalMs,
      levels: result.levels,
      idempotencyKey: crypto.randomUUID(),
      word: {
        contentId: session.content.contentId,
        contentRevision: session.content.contentRevision,
        practiceText: session.content.practiceText,
        pronunciationText: session.content.pronunciationText,
      },
    }
    navigate(PATHS.analyzing, { replace: true, state: next })
  }, [result, session, sessionId, navigate])

  if (load.status === 'loading') {
    return (
      <section className="recording">
        <LoadingState message="연습을 준비하는 중…" />
      </section>
    )
  }

  if (load.status === 'error') {
    return (
      <section className="recording">
        <ErrorState
          type="block"
          title="연습 정보를 불러오지 못했어요"
          description={load.message}
          actions={
            <>
              <Button onClick={() => setLoadAttempt((count) => count + 1)}>다시 불러오기</Button>
              <Button variant="secondary" onClick={() => navigate(PATHS.practice)}>
                단어 고르기
              </Button>
            </>
          }
        />
      </section>
    )
  }

  // 이미 끝났거나 만료된 연습이면 녹음할 수 없으니 연습 화면으로 돌려보냅니다.
  if (!active) return <Navigate to={PATHS.practice} replace />
  if (!soundOnly)
    return <PhoneRecording session={load.session} onSoundOnly={() => setSoundOnly(true)} />

  const { content } = load.session
  const word: StoppedState = {
    contentId: content.contentId,
    contentRevision: content.contentRevision,
    practiceText: content.practiceText,
    pronunciationText: content.pronunciationText,
  }
  const blocked = BLOCKED_MESSAGES[recorder.status]
  const recording = recorder.status === 'recording'
  const lastLevel = recorder.liveLevels.at(-1)
  // 최근 소리 크기 막대. 아직 모자란 앞쪽은 빈 칸으로 둬서 소리가 오른쪽에서 왼쪽으로 흐르게 보입니다.
  const bars = [
    ...Array<number>(Math.max(0, BAR_COUNT - recorder.liveLevels.length)).fill(0),
    ...recorder.liveLevels,
  ]

  // 마이크를 쓸 수 없으면 화면 전체를 오류 카드로 바꿉니다. 이미 만든 연습 세션은 "연습 중단"으로 정리할 수 있어야 합니다.
  if (blocked) {
    return (
      <section className="recording">
        <ErrorState
          type="block"
          title={blocked.title}
          description={blocked.body}
          actions={
            <>
              {recorder.status !== 'unsupported' && (
                <Button onClick={recorder.retry}>다시 시도</Button>
              )}
              <Button variant="secondary" onClick={() => setStopOpen(true)}>
                연습 중단
              </Button>
            </>
          }
        />
        <StopPracticeModal
          open={stopOpen}
          onContinue={() => setStopOpen(false)}
          sessionId={sessionId}
          word={word}
        />
      </section>
    )
  }

  return (
    <section className="recording" aria-labelledby="recording-word">
      <div className="recording__card">
        <header className="recording__head">
          <p className="recording__state" role="status">
            {recording && <span className="recording__dot" aria-hidden="true" />}
            {recording
              ? '녹음 중'
              : recorder.status === 'requesting'
                ? '마이크 허용 대기 중'
                : '녹음 준비'}
          </p>
          <Button variant="secondary" onClick={() => setStopOpen(true)}>
            연습 중단
          </Button>
        </header>

        <div className="recording__word">
          <h1 id="recording-word" className="recording__text">
            {content.practiceText}
          </h1>
          {content.pronunciationText && (
            <p className="recording__pron">소리 나는 대로 [{content.pronunciationText}]</p>
          )}
        </div>

        {recorder.status === 'requesting' || recorder.status === 'idle' ? (
          <LoadingState message="브라우저에서 마이크 사용을 허용해 주세요." />
        ) : (
          <>
            <div className="recording__meter">
              <ProgressRing
                value={(recorder.elapsedMs / MAX_RECORDING_MS) * 100}
                label="녹음 진행 시간"
              >
                {formatSeconds(recorder.elapsedMs)}
              </ProgressRing>
              <div className="recording__levels" aria-hidden="true">
                {bars.map((level, index) => (
                  <span
                    key={index}
                    className="recording__bar"
                    style={{ height: `${Math.max(6, level)}%` }}
                  />
                ))}
              </div>
            </div>
            <p className="recording__hint">
              {formatSeconds(recorder.elapsedMs)} / {formatSeconds(MAX_RECORDING_MS)} ·{' '}
              {levelHint(lastLevel)}
            </p>
            <Button
              fullWidth
              disabled={!recording || recorder.elapsedMs < MIN_RECORDING_MS}
              onClick={recorder.finish}
            >
              녹음 끝내기
            </Button>
          </>
        )}
      </div>

      <StopPracticeModal
        open={stopOpen}
        onContinue={() => setStopOpen(false)}
        sessionId={sessionId}
        word={word}
      />
    </section>
  )
}
