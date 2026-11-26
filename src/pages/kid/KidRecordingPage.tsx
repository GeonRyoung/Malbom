import { PATHS } from '../../routes/paths.ts'
import { RecordingPage } from '../RecordingPage.tsx'

/**
 * 녹음 화면은 샘플 체험과 같은 것을 쓰고, 끝난 뒤 가는 곳만 아이패드 화면으로 바꿉니다.
 * 입모양 보정("입 다문 채 2초")은 아이가 기다리거나 건너뛰기를 눌러야 하지 않도록, 짧은 안내만 보여 주고 녹음은 언제든 시작할 수 있게 합니다.
 */
const KID_PATHS = {
  practice: PATHS.kidHome,
  recording: PATHS.kidRecording,
  result: PATHS.kidResult,
  stopped: PATHS.kidStopped,
}

export function KidRecordingPage() {
  return <RecordingPage paths={KID_PATHS} calibration="optional" />
}
