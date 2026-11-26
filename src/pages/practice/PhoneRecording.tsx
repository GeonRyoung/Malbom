import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '../../components/Button'
import { savePhoneAnalysis, TerminalJobError } from '../../api/phoneAnalysis'
import { capturePhoneClip } from '../../practice/capturePhoneClip'
import type { LocalClip, PhoneObservation } from '../../practice/phoneTypes'
import { PATHS } from '../../routes/paths'
import type { PracticeSession } from '../../api/types'
import type { PracticeMaterial, PracticeDraft } from './material'
import { ApiError } from '../../api/client'
import { PracticeStartError } from './PracticeStartError'
import { CameraConnect } from './CameraConnect'
import { cameraMessage } from './cameraMessage'
import { RecordingStudio } from './RecordingStudio'
import { PhoneAnalysisCard } from './PhoneAnalysisCard'
import { StopPracticeModal } from './StopPracticeModal'

type Phase =
  | 'idle'
  | 'loading'
  | 'warming'
  | 'ready'
  | 'recording'
  | 'inferring'
  | 'saving'
  | 'finishing'
  | 'error'
  | 'retry'
interface Submission {
  key: string
  durationMs: number
  observations: PhoneObservation[]
  reviewPcm: Blob
}

function runWorker(
  worker: Worker,
  input: 'load' | LocalClip,
  signal: AbortSignal,
): Promise<PhoneObservation[]> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      signal.removeEventListener('abort', abort)
      if (data.error) reject(new Error(data.error))
      else resolve(data.observations ?? [])
    }
    worker.onerror = (event) => {
      signal.removeEventListener('abort', abort)
      reject(new Error(event.message || '모델을 열지 못했어요.'))
    }
    worker.postMessage(input, input === 'load' ? [] : [input.frames.buffer, input.waveform.buffer])
  })
}

export function PhoneRecording({
  content,
  draft,
  sessionId,
  resolveSession,
  destinations = PATHS,
}: {
  content: PracticeMaterial
  draft?: PracticeDraft
  sessionId?: string
  resolveSession: () => Promise<PracticeSession>
  destinations?: Record<'result' | 'stopped', string>
}) {
  const navigate = useNavigate()
  const video = useRef<HTMLVideoElement>(null)
  const worker = useRef<Worker | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const cycle = useRef<AbortController | null>(null)
  const finish = useRef<AbortController | null>(null)
  const take = useRef<AbortController | null>(null)
  const pending = useRef<Submission | null>(null)
  const busy = useRef(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState('')
  const [stopOpen, setStopOpen] = useState(false)
  const paused = useRef(false)
  const resumeGate = useRef<(() => void) | null>(null)
  const [levels, setLevels] = useState<number[]>([])
  const [elapsed, setElapsed] = useState(0)
  const [playback, setPlayback] = useState<{ audio: Blob; duration: number } | null>(null)
  const word = {
    contentId: content.id,
    contentRevision: content.revision,
    practiceText: content.practiceText,
    pronunciationText: content.pronunciationText,
  }
  const [connecting, setConnecting] = useState(false)
  const [serverError, setServerError] = useState<unknown>()
  async function openSession() {
    setConnecting(true)
    setServerError(undefined)
    try {
      return await resolveSession()
    } catch (error) {
      setServerError(error)
      throw error
    } finally {
      setConnecting(false)
    }
  }
  function release() {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    worker.current?.terminate()
    worker.current = null
  }
  useEffect(
    () => () => {
      cycle.current?.abort()
      take.current?.abort()
      resumeGate.current?.()
      release()
    },
    [],
  )
  async function waitForDecision(signal: AbortSignal) {
    signal.throwIfAborted()
    if (paused.current)
      await new Promise<void>((resolve) => {
        resumeGate.current = resolve
      })
    signal.throwIfAborted()
  }

  async function save(submission: Submission, signal: AbortSignal) {
    await waitForDecision(signal)
    setPhase('saving')
    const session = await openSession()
    signal.throwIfAborted()
    const { attempt, assessment, reviewAudioFailed } = await savePhoneAnalysis(
      session.id,
      submission.key,
      submission.durationMs,
      submission.observations,
      signal,
      () => setPhase('finishing'),
      submission.reviewPcm,
    )
    await waitForDecision(signal)
    navigate(destinations.result, {
      replace: true,
      state: { sessionId: session.id, attempt, assessment, reviewAudioFailed, word: session.content },
    })
  }

  async function connectCamera() {
    if (busy.current) return
    busy.current = true
    const controller = new AbortController()
    const { signal } = controller
    cycle.current = controller
    setPhase('loading')
    setPlayback(null)
    setMessage('')
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('카메라를 지원하는 브라우저에서 열어 주세요.')
      const devices = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1 },
        video: { facingMode: 'user', frameRate: 30 },
      })
      if (signal.aborted) {
        devices.getTracks().forEach((track) => track.stop())
        return
      }
      stream.current = devices
      for (const track of devices.getTracks()) {
        track.addEventListener(
          'ended',
          () => {
            controller.abort()
            take.current?.abort()
            release()
            busy.current = false
            setMessage('기기 연결이 끊겼어요. 다시 연결해 주세요.')
            setPhase('error')
          },
          { once: true, signal },
        )
      }
      const preview = video.current!
      preview.srcObject = devices
      await preview.play()
      signal.throwIfAborted()
      setPhase('warming')
      worker.current = new Worker(
        new URL('../../practice/phoneInference.worker.ts', import.meta.url),
        { type: 'module' },
      )
      await runWorker(worker.current, 'load', signal)
      signal.throwIfAborted()
      setPhase('ready')
    } catch (error) {
      if (signal.aborted) return
      release()
      setMessage(
        error instanceof DOMException
          ? cameraMessage(error)
          : error instanceof Error
            ? error.message
            : '카메라를 연결하지 못했어요.',
      )
      setPhase('error')
    } finally {
      if (cycle.current === controller) busy.current = false
    }
  }

  async function record() {
    const devices = stream.current
    const model = worker.current
    const preview = video.current
    const controller = cycle.current
    if (busy.current || !controller || !devices || !model || !preview || phase !== 'ready') return
    busy.current = true
    const { signal } = controller
    try {
      let clip: Awaited<ReturnType<typeof capturePhoneClip>>
      while (true) {
        signal.throwIfAborted()
        const currentTake = new AbortController()
        take.current = currentTake
        finish.current = new AbortController()
        setElapsed(0)
        setLevels([])
        setPhase('recording')
        try {
          clip = await capturePhoneClip(
            preview,
            devices,
            finish.current.signal,
            AbortSignal.any([signal, currentTake.signal]),
            () => paused.current,
            (ms, level) => {
              setElapsed(ms / 1000)
              setLevels((values) => [...values.slice(-31), level])
            },
          )
          break
        } catch (error) {
          if (!currentTake.signal.aborted || signal.aborted) throw error
        }
      }
      take.current = null
      signal.throwIfAborted()
      setPhase('inferring')
      setPlayback({ audio: clip.audio, duration: clip.durationMs })
      // Local inference only needs the captured clip.
      devices.getTracks().forEach((track) => track.stop())
      const observations = await runWorker(
        model,
        { frames: clip.frames, waveform: clip.waveform, durationMs: clip.durationMs },
        signal,
      )
      signal.throwIfAborted()
      release()
      pending.current = { key: crypto.randomUUID(), durationMs: clip.durationMs, observations, reviewPcm: clip.reviewPcm }
      await save(pending.current, signal)
    } catch (error) {
      if (signal.aborted) return
      release()
      if (error instanceof TerminalJobError) pending.current = null
      setMessage(error instanceof Error ? error.message : '다시 시도해 주세요.')
      setPhase(pending.current ? 'retry' : 'error')
    } finally {
      take.current = null
      if (cycle.current === controller) busy.current = false
    }
  }
  async function retrySave() {
    const submission = pending.current
    const signal = cycle.current?.signal
    if (!submission || !signal || busy.current) return
    busy.current = true
    try {
      await save(submission, signal)
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof TerminalJobError) pending.current = null
      setMessage(error instanceof Error ? error.message : '다시 시도해 주세요.')
      setPhase(pending.current ? 'retry' : 'error')
    } finally {
      busy.current = false
    }
  }
  function requestStop() {
    paused.current = true
    setStopOpen(true)
  }
  function resume() {
    paused.current = false
    setStopOpen(false)
    resumeGate.current?.()
    resumeGate.current = null
  }
  const status = {
    idle: '카메라를 연결한 뒤 녹음을 시작해 주세요.',
    loading: '카메라와 마이크 연결을 기다리고 있어요.',
    warming: '녹음을 준비하고 있어요.',
    ready: '노란 테두리 안에 입을 맞춘 뒤 따라 읽어 주세요.',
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
          onRetake={() => take.current?.abort()}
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
              </div>
              {['idle', 'loading', 'error'].includes(phase) && (
                <CameraConnect microphone busy={phase === 'loading'} onConnect={connectCamera} />
              )}
            </>
          }
          actions={
            <div className="studio-rec__record-actions">
              <Button disabled={phase !== 'ready'} onClick={record}>
                녹음 시작
              </Button>
              <button
                type="button"
                className="studio-rec__finish"
                disabled={!recording || elapsed < 1.2}
                onClick={() => finish.current?.abort()}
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
