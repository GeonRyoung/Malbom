import type { MouthMetrics } from './mouthMetrics'

/** 입을 다문 채 가만히 있을 때 잰 기준값. 이후 입모양 지표는 이 값과 견줘 봅니다. */
export interface MouthBaseline {
  openness: number
  width: number
  jaw: number
}

export type CalibrationHint =
  /** 얼굴이 보이지 않아요 */
  | 'no-face'
  /** 얼굴이 너무 작아요(멀어요) */
  | 'too-far'
  /** 얼굴이 너무 커서 잘려요(가까워요) */
  | 'too-close'
  /** 입이 열려 있어요 */
  | 'mouth-open'
  /** 움직였어요 */
  | 'moving'
  /** 잘 하고 있어요 */
  | 'holding'

export type CalibrationState =
  | { status: 'measuring'; progress: number; hint: CalibrationHint }
  | { status: 'done'; baseline: MouthBaseline }

export interface CalibrationOptions {
  /** 입을 다문 채 가만히 있어야 하는 시간(ms). 사용자 흐름 3: 2초 */
  holdMs?: number
  /** 이 값 이하면 입을 다문 것으로 봅니다(입술 안쪽 간격 ÷ 얼굴 높이). */
  closedMax?: number
  /** 기준 시간 동안 턱 위치가 이만큼 넘게 움직이면 처음부터 다시 잽니다. */
  steadyTolerance?: number
  /** 얼굴이 화면에서 차지해야 하는 높이 범위(화면 높이 대비). */
  faceSizeRange?: readonly [number, number]
}

const DEFAULTS = {
  holdMs: 2000,
  closedMax: 0.02,
  steadyTolerance: 0.03,
  faceSizeRange: [0.25, 0.95] as const,
}

/**
 * "입 다문 채 2초" 보정을 한 프레임씩 이어서 계산합니다. 시간은 호출하는 쪽이 넘겨 주므로(`now`, ms) 테스트하기 쉽습니다.
 * 얼굴이 사라지거나 입이 열리거나 많이 움직이면 시간을 처음부터 다시 셉니다.
 */
export function createCalibration(options: CalibrationOptions = {}) {
  const { holdMs, closedMax, steadyTolerance, faceSizeRange } = { ...DEFAULTS, ...options }
  let started: number | null = null
  let samples: MouthBaseline[] = []
  let jawMin = 0
  let jawMax = 0
  let result: MouthBaseline | null = null

  function restart() {
    started = null
    samples = []
  }
  function measuring(progress: number, hint: CalibrationHint): CalibrationState {
    return { status: 'measuring', progress, hint }
  }

  return {
    /** 프레임마다 부릅니다. 얼굴이 잡히지 않았으면 `metrics`에 `null`을 넘깁니다. */
    update(now: number, metrics: MouthMetrics | null): CalibrationState {
      if (result) return { status: 'done', baseline: result }
      if (!metrics) {
        restart()
        return measuring(0, 'no-face')
      }
      if (metrics.faceSize < faceSizeRange[0]) {
        restart()
        return measuring(0, 'too-far')
      }
      if (metrics.faceSize > faceSizeRange[1]) {
        restart()
        return measuring(0, 'too-close')
      }
      if (metrics.openness > closedMax) {
        restart()
        return measuring(0, 'mouth-open')
      }
      if (started === null) {
        started = now
        jawMin = jawMax = metrics.jaw
      } else {
        jawMin = Math.min(jawMin, metrics.jaw)
        jawMax = Math.max(jawMax, metrics.jaw)
        if (jawMax - jawMin > steadyTolerance) {
          restart()
          return measuring(0, 'moving')
        }
      }
      samples.push({ openness: metrics.openness, width: metrics.width, jaw: metrics.jaw })
      const elapsed = now - (started ?? now)
      if (elapsed >= holdMs) {
        const mean = (pick: (sample: MouthBaseline) => number) =>
          samples.reduce((sum, sample) => sum + pick(sample), 0) / samples.length
        result = {
          openness: mean((sample) => sample.openness),
          width: mean((sample) => sample.width),
          jaw: mean((sample) => sample.jaw),
        }
        return { status: 'done', baseline: result }
      }
      return measuring(elapsed / holdMs, 'holding')
    },
    reset() {
      restart()
      result = null
    },
  }
}

export const CALIBRATION_HINT_TEXT: Record<CalibrationHint, string> = {
  'no-face': '얼굴이 보이지 않아요. 카메라를 바라봐 주세요.',
  'too-far': '조금 더 가까이 와 주세요.',
  'too-close': '조금만 뒤로 가 주세요.',
  'mouth-open': '입을 다물어 주세요.',
  moving: '얼굴을 가만히 해 주세요.',
  holding: '그대로 가만히 있어요.',
}
