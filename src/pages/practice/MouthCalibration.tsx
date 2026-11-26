import { CALIBRATION_HINT_TEXT } from '../../tracking/calibration'
import type { MouthTracking } from '../../tracking/useMouthTracking'
import './MouthCalibration.css'

/**
 * 녹음 전 "입모양 보정" 안내: 입을 다문 채 2초 가만히 있으면 그때의 입모양을 기준으로 삼습니다.
 * 추적 모델을 못 불러왔으면 아무것도 보여 주지 않고(녹음은 그대로 할 수 있어요), 보정을 마치면 짧은 확인만 남깁니다.
 */
export function MouthCalibration({ tracking }: { tracking: MouthTracking }) {
  const { status, calibration, skipped } = tracking
  if (status === 'off' || status === 'unavailable') return null
  if (skipped) return null
  if (status === 'loading') {
    return (
      <p className="mouth-calibration" role="status">
        입모양 추적을 준비하고 있어요.
      </p>
    )
  }
  if (calibration.status === 'done') {
    return (
      <p className="mouth-calibration mouth-calibration--done" role="status">
        입모양 보정을 마쳤어요.
        <button type="button" onClick={tracking.recalibrate}>
          다시 보정
        </button>
      </p>
    )
  }
  const percent = Math.round(calibration.progress * 100)
  return (
    <div className="mouth-calibration">
      <b>입을 다문 채 2초 가만히 있어 주세요</b>
      <div
        className="mouth-calibration__bar"
        role="progressbar"
        aria-label="입모양 보정"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <i style={{ width: percent + '%' }} />
      </div>
      <span role="status">{CALIBRATION_HINT_TEXT[calibration.hint]}</span>
      <button type="button" onClick={tracking.skipCalibration}>
        보정 건너뛰기
      </button>
    </div>
  )
}
