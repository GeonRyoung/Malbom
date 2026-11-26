import type { MouthBaseline } from './calibration'
import type { MouthMetrics } from './mouthMetrics'

/** 녹음 중 한 시점의 입모양. 기준값(입 다문 상태)에 견준 값이라 사람·카메라 거리가 달라도 비교할 수 있습니다. */
export interface MouthFrame {
  /** 녹음을 시작한 뒤 지난 시간(ms) */
  t: number
  /** 기준보다 입술 안쪽 간격이 얼마나 벌어졌는지(얼굴 높이 대비) */
  openness: number
  /** 기준 입꼬리 너비의 몇 배인지. 1보다 작으면 입술을 모은 것입니다. */
  width: number
  /** 기준보다 턱이 얼마나 내려갔는지(얼굴 높이 대비) */
  jaw: number
}

/**
 * 한 번 녹음하는 동안의 입모양 추적 결과. 이 기기 안에서만 쓰고 서버로 보내지 않습니다(#26).
 * 아이패드 결과 화면의 입술 비교("내 입술 / 따라 할 입술", #67)가 받아 쓰는 구조입니다.
 * `baseline`이 없으면 보정을 건너뛰어 절대값(기준 없는 지표)을 담았다는 뜻입니다.
 */
export interface MouthTrace {
  baseline: MouthBaseline | null
  frames: MouthFrame[]
}

/** 기준값에 견준 프레임을 만듭니다. 기준이 없으면 지표 그대로 담습니다. */
export function toMouthFrame(
  t: number,
  metrics: MouthMetrics,
  baseline: MouthBaseline | null,
): MouthFrame {
  if (!baseline) return { t, openness: metrics.openness, width: metrics.width, jaw: metrics.jaw }
  return {
    t,
    openness: metrics.openness - baseline.openness,
    width: baseline.width > 0 ? metrics.width / baseline.width : 1,
    jaw: metrics.jaw - baseline.jaw,
  }
}
