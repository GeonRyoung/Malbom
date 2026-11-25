import { PATHS } from '../../routes/paths.ts'
import { RecordingPage } from '../RecordingPage.tsx'

/** 녹음 화면은 샘플 체험과 같은 것을 쓰고, 끝난 뒤 가는 곳만 아이패드 화면으로 바꿉니다. */
const KID_PATHS = {
  practice: PATHS.kidHome,
  recording: PATHS.kidRecording,
  result: PATHS.kidResult,
  stopped: PATHS.kidStopped,
}

export function KidRecordingPage() {
  return <RecordingPage paths={KID_PATHS} />
}
