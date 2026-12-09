import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { createCalibration, type CalibrationState, type MouthBaseline } from './calibration'
import { createFaceTracker, type FaceTracker } from './faceTracker'
import { mouthMetrics } from './mouthMetrics'
import { toMouthFrame, type MouthFrame, type MouthTrace } from './mouthTrace'

/**
 * - `off`: 카메라가 꺼져 있어요.
 * - `loading`: 추적 모델을 불러오는 중이에요.
 * - `tracking`: 얼굴·입모양을 따라가고 있어요.
 * - `unavailable`: 모델·wasm을 못 불러왔거나 추적이 멈췄어요. 이때도 녹음은 추적 없이 할 수 있습니다.
 */
export type MouthTrackingStatus = 'off' | 'loading' | 'tracking' | 'unavailable'

const MEASURING: CalibrationState = { status: 'measuring', progress: 0, hint: 'no-face' }
/** 추적은 초당 약 20번이면 입모양을 보기에 충분하고 기기 부담도 덜합니다. */
const FRAME_INTERVAL_MS = 50

function sameState(a: CalibrationState, b: CalibrationState) {
  if (a.status !== b.status) return false
  if (a.status === 'done' || b.status === 'done') return true
  return a.hint === b.hint && Math.abs(a.progress - b.progress) < 0.03
}

export interface MouthTracking {
  status: MouthTrackingStatus
  calibration: CalibrationState
  /** 보정을 건너뛰었어요. 이때 추적 결과에는 기준값이 없습니다. */
  skipped: boolean
  /** 녹음을 시작해도 되는지: 보정을 마쳤거나 건너뛰었거나 추적을 쓸 수 없을 때 */
  canRecord: boolean
  /** 입 다문 채 2초 보정을 처음부터 다시 합니다. */
  recalibrate: () => void
  skipCalibration: () => void
  /** 녹음을 시작할 때 부르면 이때부터 입모양을 모읍니다. 다시 부르면 처음부터 모읍니다. */
  beginTrace: () => void
  /** 모은 입모양을 돌려주고 모으기를 멈춥니다. 모으는 중이 아니었으면 `null`. */
  endTrace: () => MouthTrace | null
}

/**
 * `video`에 나오는 카메라 영상에서 얼굴·입모양을 추적하고, 입 다문 채 2초 보정과 녹음 중 입모양 모으기를 맡습니다.
 * 추적은 모두 이 기기 안에서만 하며 영상·좌표를 밖으로 보내지 않습니다. 모델을 못 불러와도 던지지 않고 `unavailable`이 됩니다.
 */
export function useMouthTracking({
  video,
  active,
  createTracker = createFaceTracker,
  loadTimeoutMs = 20_000,
}: {
  video: RefObject<HTMLVideoElement | null>
  /** 카메라 영상이 재생 중일 때만 true */
  active: boolean
  createTracker?: () => Promise<FaceTracker>
  loadTimeoutMs?: number
}): MouthTracking {
  const [status, setStatus] = useState<MouthTrackingStatus>('off')
  const [calibration, setCalibration] = useState<CalibrationState>(MEASURING)
  const [skipped, setSkipped] = useState(false)
  const baseline = useRef<MouthBaseline | null>(null)
  const calibrator = useRef(createCalibration())
  const trace = useRef<{ startedAt: number; frames: MouthFrame[] } | null>(null)
  const factory = useRef(createTracker)
  useEffect(() => {
    factory.current = createTracker
  })

  useEffect(() => {
    if (!active) return
    const lifetime = new AbortController()
    const live: { tracker: FaceTracker | null } = { tracker: null }
    let frame = 0
    let lastRun = 0
    let lastVideoTime = -1
    let lastTimestamp = -1
    let shown: CalibrationState = MEASURING
    calibrator.current.reset()
    baseline.current = null
    // 효과가 켜질 때 한 번 처음 상태로 돌립니다(카메라를 다시 연결한 경우).
    queueMicrotask(() => {
      if (lifetime.signal.aborted) return
      setStatus('loading')
      setSkipped(false)
      setCalibration(MEASURING)
    })

    function fail() {
      lifetime.abort()
      cancelAnimationFrame(frame)
      live.tracker?.close()
      live.tracker = null
      setStatus('unavailable')
    }

    function run(now: number) {
      if (lifetime.signal.aborted || !live.tracker) return
      frame = requestAnimationFrame(run)
      const player = video.current
      if (!player || player.readyState < 2 || now - lastRun < FRAME_INTERVAL_MS) return
      if (player.currentTime === lastVideoTime) return
      const timestamp = Math.floor(now)
      if (timestamp <= lastTimestamp) return
      lastRun = now
      lastVideoTime = player.currentTime
      lastTimestamp = timestamp
      try {
        const metrics = mouthMetrics(
          live.tracker.detect(player, timestamp),
          player.videoWidth,
          player.videoHeight,
        )
        if (!baseline.current) {
          const next = calibrator.current.update(now, metrics)
          if (next.status === 'done') baseline.current = next.baseline
          if (!sameState(shown, next)) {
            shown = next
            setCalibration(next)
          }
        }
        const collecting = trace.current
        if (collecting && metrics)
          collecting.frames.push(
            toMouthFrame(Math.round(now - collecting.startedAt), metrics, baseline.current),
          )
      } catch {
        fail()
      }
    }

    const timer = setTimeout(() => {
      if (!live.tracker) fail()
    }, loadTimeoutMs)
    factory
      .current()
      .then((created) => {
        if (lifetime.signal.aborted) {
          created.close()
          return
        }
        clearTimeout(timer)
        live.tracker = created
        setStatus('tracking')
        frame = requestAnimationFrame(run)
      })
      .catch(() => {
        clearTimeout(timer)
        if (!lifetime.signal.aborted) fail()
      })

    return () => {
      lifetime.abort()
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      live.tracker?.close()
      live.tracker = null
      setStatus('off')
    }
  }, [active, video, loadTimeoutMs])

  const recalibrate = useCallback(() => {
    calibrator.current.reset()
    baseline.current = null
    setSkipped(false)
    setCalibration(MEASURING)
  }, [])
  const skipCalibration = useCallback(() => setSkipped(true), [])
  const beginTrace = useCallback(() => {
    trace.current = { startedAt: performance.now(), frames: [] }
  }, [])
  const endTrace = useCallback((): MouthTrace | null => {
    const collected = trace.current
    trace.current = null
    return collected ? { baseline: baseline.current, frames: collected.frames } : null
  }, [])

  return {
    status,
    calibration,
    skipped,
    canRecord: status === 'unavailable' || skipped || calibration.status === 'done',
    recalibrate,
    skipCalibration,
    beginTrace,
    endTrace,
  }
}
