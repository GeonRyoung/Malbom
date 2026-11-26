import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { createPracticeSession, getPracticeSession } from '../api/practice.ts'
import type { PracticeSession } from '../api/types.ts'
import { Button } from '../components/Button.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { LoadingState } from '../components/Spinner.tsx'
import { PATHS } from '../routes/paths.ts'
import { readRecordingState } from './practice/flow.ts'
import type { CalibrationMode } from './practice/MouthCalibration.tsx'
import { PhoneRecording } from './practice/PhoneRecording.tsx'
import { materialForDraft, type PracticeDraft, type PracticeMaterial } from './practice/material'
import './RecordingPage.css'

type SessionLoad =
  | { status: 'loading' }
  | { status: 'ready'; session: PracticeSession }
  | { status: 'error'; message: string }

/** 녹음 흐름이 오가는 화면의 주소. 기본은 샘플 체험이고, 아이패드 연습은 /kid 아래의 주소를 넘깁니다. */
export type RecordingRoutes = Record<'practice' | 'recording' | 'result' | 'stopped', string>

/** Figma 08 · 녹음 중. 시작하면 바로 마이크 녹음이 시작되고, 12초가 지나거나 끝내기를 누르면 분석 화면으로 갑니다. */
export function RecordingPage({
  paths = PATHS,
  calibration = 'required',
}: { paths?: RecordingRoutes; calibration?: CalibrationMode } = {}) {
  const location = useLocation()
  const state = readRecordingState(location.state)
  const draft = location.state?.draft
  const content = materialForDraft(draft)
  if (content && typeof location.state?.startKey === 'string')
    return (
      <PrepareRecording
        content={content}
        draft={draft}
        startKey={location.state.startKey}
        paths={paths}
        calibration={calibration}
      />
    )
  if (!state) return <Navigate to={paths.practice} replace />
  return (
    <Recording
      key={state.sessionId}
      sessionId={state.sessionId}
      paths={paths}
      calibration={calibration}
    />
  )
}

function PrepareRecording({
  content,
  draft,
  startKey,
  paths,
  calibration,
}: {
  content: PracticeMaterial
  draft: PracticeDraft
  startKey: string
  paths: RecordingRoutes
  calibration: CalibrationMode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const sessionId = readRecordingState(location.state)?.sessionId
  async function resolveSession() {
    if (sessionId) return (await getPracticeSession(sessionId)).session
    const { session } = await createPracticeSession(draft, startKey)
    navigate(paths.recording, { replace: true, state: { draft, startKey, sessionId: session.id } })
    return session
  }
  return (
    <PhoneRecording
      content={content}
      draft={draft}
      sessionId={sessionId}
      resolveSession={resolveSession}
      destinations={paths}
      calibration={calibration}
    />
  )
}

function Recording({
  sessionId,
  paths,
  calibration,
}: {
  sessionId: string
  paths: RecordingRoutes
  calibration: CalibrationMode
}) {
  const navigate = useNavigate()
  const [load, setLoad] = useState<SessionLoad>({ status: 'loading' })
  const [loadAttempt, setLoadAttempt] = useState(0)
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
              <Button variant="secondary" onClick={() => navigate(paths.practice)}>
                단어 고르기
              </Button>
            </>
          }
        />
      </section>
    )
  }

  // 이미 끝났거나 만료된 연습이면 녹음할 수 없으니 연습 화면으로 돌려보냅니다.
  if (load.session.status !== 'in_progress') return <Navigate to={paths.practice} replace />
  return (
    <PhoneRecording
      content={{
        ...load.session.content,
        id: load.session.content.contentId,
        revision: load.session.content.contentRevision,
      }}
      sessionId={sessionId}
      resolveSession={async () => load.session}
      destinations={paths}
      calibration={calibration}
    />
  )
}
