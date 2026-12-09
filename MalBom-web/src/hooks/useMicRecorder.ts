import { useCallback, useEffect, useRef, useState } from 'react'

/** 한 번에 녹음하는 최대 시간(Figma 08은 12초 기준) */
export const MAX_RECORDING_MS = 12_000
/** 소리 크기를 재는 간격. 백엔드 `soundGraph.intervalMs`(10~1000) 안의 값입니다. */
export const LEVEL_INTERVAL_MS = 100
/** 백엔드가 받는 최소 연습 시간(`practiceDurationMs` ≥ 1000) */
export const MIN_RECORDING_MS = 1_000
/** 화면에 보여 주는 최근 소리 크기 막대 수 */
const LIVE_BARS = 40

export type RecorderStatus =
  | 'idle'
  /** 마이크 권한을 기다리는 중 */
  | 'requesting'
  | 'recording'
  | 'finished'
  /** 마이크 권한이 거부됨 */
  | 'denied'
  /** 사용할 수 있는 마이크가 없음 */
  | 'no-device'
  /** 이 브라우저는 녹음을 지원하지 않음 */
  | 'unsupported'
  | 'error'

export interface RecordingResult {
  /** 실제로 녹음한 시간(ms). 최대 12초 */
  durationMs: number
  intervalMs: number
  /** 소리 크기 0~100, `intervalMs`마다 한 번 */
  levels: number[]
  /** 녹음한 소리. 백엔드에 음성 업로드 API가 없어 지금은 화면 사이에서 쓰지 않습니다(#3). */
  audio: Blob
}

/** 소리를 데시벨로 바꿔 0~100으로 맞춥니다. -50dB 이하는 0, 0dB는 100입니다. */
function toLevel(samples: Uint8Array): number {
  let sum = 0
  for (const value of samples) {
    const centered = (value - 128) / 128
    sum += centered * centered
  }
  const rms = Math.sqrt(sum / samples.length)
  if (rms === 0) return 0
  const decibels = 20 * Math.log10(rms)
  return Math.min(100, Math.max(0, Math.round(((decibels + 50) / 50) * 100)))
}

/**
 * 마이크 녹음. `enabled`가 true가 되면 권한을 요청하고 바로 녹음을 시작합니다.
 * 12초가 지나거나 `finish()`를 부르면 끝나고, 소리 크기 기록과 녹음 파일을 `result`로 돌려줍니다.
 * 화면을 떠나면 마이크를 끕니다. `retry()`는 권한 거부·오류 뒤에 처음부터 다시 시도합니다.
 */
export function useMicRecorder(enabled: boolean, paused = false) {
  const pausedRef = useRef(paused)
  useEffect(() => {
    pausedRef.current = paused
  }, [paused])
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [liveLevels, setLiveLevels] = useState<number[]>([])
  const [result, setResult] = useState<RecordingResult>()
  const [attempt, setAttempt] = useState(0)
  const finishRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!enabled) return

    // 비동기 작업과 정리 함수가 함께 쓰는 값. 객체 필드로 두어 정리 함수가 최신 값을 봅니다.
    const live: {
      cancelled: boolean
      stopping: boolean
      stream?: MediaStream
      audioContext?: AudioContext
      timer?: number
    } = { cancelled: false, stopping: false }

    function release() {
      window.clearInterval(live.timer)
      live.stream?.getTracks().forEach((track) => track.stop())
      void live.audioContext?.close().catch(() => {})
      finishRef.current = null
    }

    async function run() {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setStatus('unsupported')
        return
      }

      setStatus('requesting')
      setElapsedMs(0)
      setLiveLevels([])
      setResult(undefined)

      let stream: MediaStream
      try {
        stream = live.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch (error) {
        if (live.cancelled) return
        const name = error instanceof DOMException ? error.name : ''
        if (name === 'NotAllowedError' || name === 'SecurityError') setStatus('denied')
        else if (name === 'NotFoundError' || name === 'OverconstrainedError') setStatus('no-device')
        else setStatus('error')
        return
      }
      if (live.cancelled) {
        release()
        return
      }

      try {
        const audioContext = (live.audioContext = new AudioContext())
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 1024
        audioContext.createMediaStreamSource(stream).connect(analyser)
        const samples = new Uint8Array(analyser.fftSize)

        const recorder = new MediaRecorder(stream)
        const chunks: Blob[] = []
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunks.push(event.data)
        }

        const levels: number[] = []
        const clock = { startedAt: performance.now(), pausedAt: null as number | null }

        const finish = () => {
          if (live.stopping) return
          live.stopping = true
          window.clearInterval(live.timer)
          const durationMs = Math.min(
            MAX_RECORDING_MS,
            Math.round(performance.now() - clock.startedAt),
          )
          // 녹음 파일은 stop 뒤에 마지막 조각까지 모인 다음에 만들어집니다.
          const complete = () => {
            const audio = new Blob(chunks, { type: recorder.mimeType })
            release()
            if (live.cancelled) return
            setElapsedMs(durationMs)
            setResult({ durationMs, intervalMs: LEVEL_INTERVAL_MS, levels, audio })
            setStatus('finished')
          }
          recorder.onstop = complete
          // 마이크가 중간에 뽑히면 녹음기가 이미 멈춰 있어 stop()이 오류를 던지므로 바로 마무리합니다.
          if (recorder.state === 'inactive') complete()
          else recorder.stop()
        }
        finishRef.current = finish

        recorder.start()
        setStatus('recording')

        live.timer = window.setInterval(() => {
          const now = performance.now()
          if (pausedRef.current) {
            if (clock.pausedAt === null && recorder.state === 'recording') {
              clock.pausedAt = now
              recorder.pause()
            }
            return
          }
          if (clock.pausedAt !== null && recorder.state === 'paused') {
            clock.startedAt += now - clock.pausedAt
            clock.pausedAt = null
            recorder.resume()
          }
          analyser.getByteTimeDomainData(samples)
          const level = toLevel(samples)
          levels.push(level)
          setLiveLevels(levels.slice(-LIVE_BARS))

          const elapsed = performance.now() - clock.startedAt
          setElapsedMs(Math.min(elapsed, MAX_RECORDING_MS))
          if (elapsed >= MAX_RECORDING_MS) finish()
        }, LEVEL_INTERVAL_MS)
      } catch {
        release()
        if (!live.cancelled) setStatus('error')
      }
    }

    void run()

    return () => {
      live.cancelled = true
      release()
    }
  }, [enabled, attempt])

  const finish = useCallback(() => finishRef.current?.(), [])
  const retry = useCallback(() => setAttempt((count) => count + 1), [])

  return { status, elapsedMs, liveLevels, result, finish, retry }
}
