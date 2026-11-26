import { useNavigate } from 'react-router'
import { Button } from '../../components/Button'
import { PATHS } from '../../routes/paths'
import type { PracticeSession } from '../../api/types'
import type { PracticeMaterial, PracticeDraft } from './material'
import { ApiError } from '../../api/client'
import { PracticeStartError } from './PracticeStartError'
import { CameraConnect } from './CameraConnect'
import { MouthCalibration, type CalibrationMode } from './MouthCalibration'
import { RecordingStudio } from './RecordingStudio'
import { PhoneAnalysisCard } from './PhoneAnalysisCard'
import { StopPracticeModal } from './StopPracticeModal'
import { usePhoneTake } from './usePhoneTake'

export function PhoneRecording({
  content,
  draft,
  sessionId,
  resolveSession,
  destinations = PATHS,
  calibration = 'required',
}: {
  content: PracticeMaterial
  draft?: PracticeDraft
  sessionId?: string
  resolveSession: () => Promise<PracticeSession>
  /** 분석을 마친 뒤와 중단한 뒤에 갈 화면의 주소. 기본은 샘플 체험 화면입니다. */
  destinations?: Record<'result' | 'stopped', string>
  /** 보정을 마쳐야 녹음할 수 있는지(기본) 아니면 기다리지 않고 녹음할 수 있는지(아이 화면) */
  calibration?: CalibrationMode
}) {
  const navigate = useNavigate()
  const {
    video,
    phase,
    message,
    stopOpen,
    levels,
    elapsed,
    playback,
    connecting,
    serverError,
    mouth,
    connectCamera,
    record,
    retrySave,
    finishRecording,
    retake,
    requestStop,
    resume,
  } = usePhoneTake({
    resolveSession,
    onSaved: ({ session, attempt, assessment, mouthTrace }) => {
      navigate(destinations.result, {
        replace: true,
        state: { sessionId: session.id, attempt, assessment, word: session.content, mouthTrace },
      })
    },
  })
  // 아이 화면은 보정을 기다리지 않습니다. 보정이 끝나기 전에 녹음하면 입모양 기록에 기준값이 없을 뿐입니다.
  const canStart = calibration === 'optional' || mouth.canRecord
  const word = {
    contentId: content.id,
    contentRevision: content.revision,
    practiceText: content.practiceText,
    pronunciationText: content.pronunciationText,
  }
  const status = {
    idle: '카메라를 연결한 뒤 녹음을 시작해 주세요.',
    loading: '카메라와 마이크 연결을 기다리고 있어요.',
    warming: '녹음을 준비하고 있어요.',
    ready: canStart
      ? '노란 테두리 안에 입을 맞춘 뒤 따라 읽어 주세요.'
      : mouth.status === 'loading'
        ? '입모양 추적을 준비하고 있어요.'
        : '먼저 입을 다문 채 2초 가만히 있어 주세요.',
    recording: '녹음 중 · 12초 후 자동 종료',
    inferring: '이 기기에서 음소를 인식하고 있어요.',
    saving: '음소 결과를 보내고 피드백을 기다리고 있어요.',
    finishing: '연습 결과를 불러오고 있어요.',
    error: message,
    retry: message,
  }[phase]
  const live = phase === 'warming' || phase === 'ready' || phase === 'recording'
  const recording = phase === 'recording'
  const processing = phase === 'inferring' || phase === 'saving' || phase === 'finishing'

  return (
    <>
      {processing ? (
        <PhoneAnalysisCard
          stage={phase === 'inferring' ? 1 : phase === 'saving' ? 2 : 3}
          text={word.practiceText}
          audio={playback?.audio ?? null}
          duration={playback?.duration ?? 0}
          disabled={connecting}
          onStop={requestStop}
        />
      ) : (
        <RecordingStudio
          content={content}
          stopDisabled={connecting}
          live={live}
          recording={recording}
          paused={stopOpen && recording}
          elapsed={elapsed}
          levels={levels}
          status={status}
          guideLocked={recording || processing}
          onStop={requestStop}
          onRetake={retake}
          canRetake={recording && !stopOpen}
          camera={
            <>
              <div className="phone-camera" hidden={!live}>
                <video
                  ref={video}
                  muted
                  playsInline
                  aria-label="내 카메라 영상"
                  onResize={({ currentTarget: el }) => {
                    if (!el.videoHeight || !el.videoWidth) return
                    el.parentElement?.style.setProperty(
                      '--camera-ratio',
                      String(el.videoWidth / el.videoHeight),
                    )
                    el.parentElement?.style.setProperty(
                      '--mouth-width',
                      (35 * Math.min(el.videoHeight, el.videoWidth)) / el.videoWidth + '%',
                    )
                  }}
                />
                <span className="phone-camera__face" aria-hidden="true" />
                <span className="phone-camera__mouth" aria-hidden="true" />
                {phase !== 'recording' && <MouthCalibration tracking={mouth} mode={calibration} />}
              </div>
              {['idle', 'loading', 'error'].includes(phase) && (
                <CameraConnect microphone busy={phase === 'loading'} onConnect={connectCamera} />
              )}
            </>
          }
          actions={
            <div className="studio-rec__record-actions">
              <Button disabled={phase !== 'ready' || !canStart} onClick={record}>
                녹음 시작
              </Button>
              <button
                type="button"
                className="studio-rec__finish"
                disabled={!recording || elapsed < 1.2}
                onClick={finishRecording}
              >
                녹음 끝내기
              </button>
            </div>
          }
        />
      )}
      {phase === 'retry' && (
        <button className="practice-link" onClick={retrySave}>
          결과 저장 다시 시도
        </button>
      )}
      {serverError !== undefined && (
        <PracticeStartError
          error={serverError}
          message={
            serverError instanceof ApiError && serverError.status === 422
              ? '연결된 서버가 이 연습 항목의 결과 저장을 아직 지원하지 않아요.'
              : serverError instanceof ApiError
                ? serverError.message
                : '서버에 연결하지 못했어요.'
          }
        />
      )}
      <StopPracticeModal
        open={stopOpen}
        onContinue={resume}
        sessionId={sessionId}
        word={word}
        draft={draft}
        destination={destinations.stopped}
      />
    </>
  )
}
