import { useEffect, useRef, useState } from 'react'
import { savePhoneAnalysis, TerminalJobError } from '../../api/phoneAnalysis'
import type { PracticeAttempt, PracticeSession } from '../../api/types'
import { soundProblem } from '../../practice/analyzeSound'
import { capturePhoneClip } from '../../practice/capturePhoneClip'
import type { LocalClip, PhoneObservation, QualityFlag } from '../../practice/phoneTypes'
import type { MouthTrace } from '../../tracking/mouthTrace'
import { useMouthTracking } from '../../tracking/useMouthTracking'
import { cameraMessage } from './cameraMessage'

export type PhoneTakePhase =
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
  /** 이 기기가 소리 크기로 찾은 입력 품질 문제 */
  qualityFlags: QualityFlag[]
  mouthTrace: MouthTrace | null
}

/** 녹음 한 번이 서버에 저장된 결과 */
export interface PhoneTakeSaved {
  session: PracticeSession
  attempt: PracticeAttempt
  assessment: unknown
  /** 녹음하는 동안의 입모양 추적 결과. 추적을 쓸 수 없었으면 `null`이며, 이 기기 안에서만 씁니다. */
  mouthTrace: MouthTrace | null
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

/**
 * 카메라·마이크를 연결하고 한 번 녹음해 이 기기에서 음소를 인식한 뒤 서버에 분석을 맡기는 한 번의 흐름(연결 → 준비 → 녹음 → 인식 → 저장).
 * 아이 단어 연습(PhoneRecording)과 아이 시작 평가(13)가 함께 씁니다. 저장이 끝나면 `onSaved`를 부르고, 이후 화면 이동은 부르는 쪽이 정합니다.
 * `resolveSession`은 저장 직전에 연습 세션을 열어(또는 이미 연 세션을 돌려줘) 줍니다.
 */
export function usePhoneTake({
  resolveSession,
  onSaved,
}: {
  resolveSession: () => Promise<PracticeSession>
  onSaved: (saved: PhoneTakeSaved) => void | Promise<void>
}) {
  const video = useRef<HTMLVideoElement>(null)
  const worker = useRef<Worker | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const cycle = useRef<AbortController | null>(null)
  const finish = useRef<AbortController | null>(null)
  const take = useRef<AbortController | null>(null)
  const pending = useRef<Submission | null>(null)
  const busy = useRef(false)
  const [phase, setPhase] = useState<PhoneTakePhase>('idle')
  const [message, setMessage] = useState('')
  const [stopOpen, setStopOpen] = useState(false)
  const paused = useRef(false)
  const resumeGate = useRef<(() => void) | null>(null)
  const [levels, setLevels] = useState<number[]>([])
  const [elapsed, setElapsed] = useState(0)
  const [playback, setPlayback] = useState<{ audio: Blob; duration: number } | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [serverError, setServerError] = useState<unknown>()
  const mouth = useMouthTracking({
    video,
    active: phase === 'warming' || phase === 'ready' || phase === 'recording',
  })
  // 가장 최근 콜백을 쓰도록 ref에 둡니다(저장은 비동기로 이어지기 때문).
  const onSavedRef = useRef(onSaved)
  useEffect(() => {
    onSavedRef.current = onSaved
  })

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
    const { attempt, assessment } = await savePhoneAnalysis(
      session.id,
      submission.key,
      submission.durationMs,
      submission.observations,
      signal,
      () => setPhase('finishing'),
      submission.qualityFlags,
    )
    await waitForDecision(signal)
    await onSavedRef.current({ session, attempt, assessment, mouthTrace: submission.mouthTrace })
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
        mouth.beginTrace()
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
      const mouthTrace = mouth.endTrace()
      signal.throwIfAborted()
      // 목소리가 거의 안 들어온 녹음은 잡음만 음소로 읽으므로 인식·저장하지 않고 다시 녹음하게 합니다.
      const problem = soundProblem(clip.levels, clip.levelIntervalMs)
      if (problem === 'silent') {
        pending.current = null
        throw new Error('목소리가 잘 안 들렸어요. 마이크 가까이에서 다시 말해 주세요.')
      }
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
      pending.current = {
        key: crypto.randomUUID(),
        durationMs: clip.durationMs,
        observations,
        qualityFlags: problem === 'loud' ? ['audio_clipped'] : [],
        mouthTrace,
      }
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

  return {
    video,
    phase,
    message,
    stopOpen,
    levels,
    elapsed,
    playback,
    connecting,
    serverError,
    /** 입모양 추적과 "입 다문 채 2초" 보정 상태 */
    mouth,
    connectCamera,
    record,
    retrySave,
    /** 녹음을 지금 끝내고 인식·저장으로 넘어갑니다. */
    finishRecording: () => finish.current?.abort(),
    /** 이번 녹음을 버리고 처음부터 다시 녹음합니다. */
    retake: () => take.current?.abort(),
    requestStop,
    resume,
  }
}
