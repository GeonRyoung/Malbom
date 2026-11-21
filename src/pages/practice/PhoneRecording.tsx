import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '../../components/Button'
import { savePhoneAnalysis, TerminalJobError } from '../../api/phoneAnalysis'
import { capturePhoneClip } from '../../practice/capturePhoneClip'
import type { LocalClip, PhoneObservation } from '../../practice/phoneTypes'
import { PATHS } from '../../routes/paths'
import type { PracticeSession } from '../../api/types'
import { StopPracticeModal } from './StopPracticeModal'

type Phase = 'idle' | 'loading' | 'ready' | 'recording' | 'inferring' | 'saving' | 'error' | 'retry'
interface Submission {
  key: string
  durationMs: number
  observations: PhoneObservation[]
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
  session,
  onSoundOnly,
}: {
  session: PracticeSession
  onSoundOnly: () => void
}) {
  const navigate = useNavigate()
  const video = useRef<HTMLVideoElement>(null)
  const worker = useRef<Worker | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const cycle = useRef<AbortController | null>(null)
  const finish = useRef<AbortController | null>(null)
  const pending = useRef<Submission | null>(null)
  const busy = useRef(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState('')
  const [stopOpen, setStopOpen] = useState(false)
  const [canFinish, setCanFinish] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const word = session.content

  function release() {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    worker.current?.terminate()
    worker.current = null
  }
  useEffect(
    () => () => {
      cycle.current?.abort()
      release()
    },
    [],
  )
  useEffect(() => {
    if (phase !== 'recording') return
    const start = performance.now()
    const clock = window.setInterval(
      () => setElapsed(Math.min(12, Math.floor((performance.now() - start) / 1000))),
      200,
    )
    return () => window.clearInterval(clock)
  }, [phase])

  async function save(submission: Submission, signal: AbortSignal) {
    setPhase('saving')
    const attempt = await savePhoneAnalysis(
      session.id,
      submission.key,
      submission.durationMs,
      submission.observations,
      signal,
    )
    signal.throwIfAborted()
    navigate(PATHS.result, { replace: true, state: { sessionId: session.id, attempt, word } })
  }

  async function act() {
    if (busy.current) return
    busy.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = cycle.current ?? new AbortController()
    cycle.current = controller
    const signal = controller.signal
    try {
      setMessage('')
      if (pending.current) {
        await save(pending.current, signal)
      } else if (phase === 'ready' && worker.current && video.current && stream.current) {
        setElapsed(0)
        setPhase('recording')
        setCanFinish(false)
        timer = setTimeout(() => setCanFinish(true), 1200)
        finish.current = new AbortController()
        const clip = await capturePhoneClip(
          video.current,
          stream.current,
          finish.current.signal,
          signal,
        )
        signal.throwIfAborted()
        const durationMs = clip.durationMs
        setPhase('inferring')
        const observations = await runWorker(worker.current, clip, signal)
        signal.throwIfAborted()
        release()
        pending.current = { key: crypto.randomUUID(), durationMs, observations }
        await save(pending.current, signal)
      } else {
        setPhase('loading')
        worker.current = new Worker(
          new URL('../../practice/phoneInference.worker.ts', import.meta.url),
          { type: 'module' },
        )
        await runWorker(worker.current, 'load', signal)
        signal.throwIfAborted()
        const devices = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1 },
          video: { facingMode: 'user', frameRate: 30 },
        })
        if (signal.aborted) {
          devices.getTracks().forEach((track) => track.stop())
          return
        }
        stream.current = devices
        video.current!.srcObject = devices
        await video.current!.play()
        signal.throwIfAborted()
        const preview = video.current!
        preview.parentElement?.style.setProperty(
          '--mouth-width',
          (35 * Math.min(preview.videoWidth, preview.videoHeight)) / preview.videoWidth + '%',
        )
        setPhase('ready')
      }
    } catch (error) {
      if (signal.aborted) return
      release()
      if (error instanceof TerminalJobError) pending.current = null
      setMessage(error instanceof Error ? error.message : '다시 시도해 주세요.')
      setPhase(pending.current ? 'retry' : 'error')
    } finally {
      clearTimeout(timer)
      if (cycle.current === controller) busy.current = false
    }
  }
  function requestStop() {
    cycle.current?.abort()
    cycle.current = null
    busy.current = false
    release()
    setPhase(pending.current ? 'retry' : 'idle')
    setMessage(pending.current ? '저장된 분석 결과를 다시 확인할 수 있어요.' : '')
    setStopOpen(true)
  }
  const status = {
    idle: '영상과 음성은 이 기기에서 처리해요.',
    loading: '기기에서 사용할 모델과 카메라를 준비하고 있어요.',
    ready: '노란 테두리 안에 입을 맞춘 뒤 따라 읽어 주세요.',
    recording: '녹음 중 · 12초 후 자동 종료',
    inferring: '이 기기에서 음소를 인식하고 있어요.',
    saving: '음소 결과를 보내고 피드백을 기다리고 있어요.',
    error: message,
    retry: message,
  }[phase]
  return (
    <section className="recording">
      <div className="recording__card">
        <header className="recording__head">
          <h1 className="recording__text">{word.practiceText}</h1>
          <Button variant="secondary" onClick={requestStop}>
            연습 중단
          </Button>
        </header>
        <div className="phone-camera" hidden={phase !== 'ready' && phase !== 'recording'}>
          <video ref={video} muted playsInline />
          <span className="phone-camera__face" aria-hidden="true" />
          <span className="phone-camera__mouth" aria-hidden="true" />
          {phase === 'recording' && (
            <span className="phone-camera__timer">● 녹음 중　{elapsed} / 12초</span>
          )}
        </div>
        <p role={phase === 'error' || phase === 'retry' ? 'alert' : 'status'}>{status}</p>
        {phase === 'recording' ? (
          <Button disabled={!canFinish} onClick={() => finish.current?.abort()}>
            녹음 끝내기
          </Button>
        ) : (
          ['idle', 'ready', 'error', 'retry'].includes(phase) && (
            <Button onClick={act}>
              {phase === 'retry'
                ? '결과 다시 확인'
                : phase === 'ready'
                  ? '따라 읽기 시작'
                  : '카메라와 모델 준비'}
            </Button>
          )
        )}
        {phase === 'idle' && (
          <Button variant="secondary" onClick={onSoundOnly}>
            기존 음량 연습
          </Button>
        )}
      </div>
      <StopPracticeModal
        open={stopOpen}
        onContinue={() => setStopOpen(false)}
        sessionId={session.id}
        word={word}
      />
    </section>
  )
}
