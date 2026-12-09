import { Navigate, useLocation } from 'react-router'
import { useAuth } from '../auth/useAuth.ts'
import { materialForDraft } from '../pages/practice/material.ts'
import { readRecordingState, readStoppedState } from '../pages/practice/flow.ts'
import { PATHS } from './paths.ts'

// 이전 빌드에서 열어 둔 아이패드 탭도 같은 진행 중 세션으로 돌아갑니다.
export function RetiredSampleRedirect() {
  const { deviceLearnerId } = useAuth()
  const { pathname, state } = useLocation()
  if (deviceLearnerId) {
    const path = pathname.replace(/\/+$/, '')
    if (path === '/sample/practice/recording' || path === '/sample/practice') {
      const recording = readRecordingState(state)
      if (recording) return <Navigate to={PATHS.kidRecording} state={recording} replace />
      if (typeof state?.startKey === 'string' && materialForDraft(state.draft)) {
        return (
          <Navigate
            to={PATHS.kidRecording}
            state={{ draft: state.draft, startKey: state.startKey }}
            replace
          />
        )
      }
    }
    if (path === '/sample/practice/stopped' && readStoppedState(state)) {
      return <Navigate to={PATHS.kidStopped} state={state} replace />
    }
    return <Navigate to={PATHS.kidHome} replace />
  }
  return <Navigate to={PATHS.home} replace />
}
