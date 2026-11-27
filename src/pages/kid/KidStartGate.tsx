import { Navigate, Outlet } from 'react-router'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { PATHS } from '../../routes/paths.ts'
import { nextAfterWho, readNoticeSeen } from './kidStart.ts'
import { useKidStart } from './useKidStart.ts'
import './Kid.css'

/**
 * 시작 평가(13)와 영상·음성 안내(12)를 거치지 않고 아이 화면으로 들어오는 길을 막습니다.
 * "누구예요?"를 거치지 않고 주소나 로고로 바로 들어와도(예: 앱을 다시 열었을 때, 평가 도중 로고를 눌렀을 때)
 * 지정된 시작 평가가 남아 있거나 처음이라 안내를 아직 안 봤다면 그 화면으로 보냅니다.
 * 누구예요?·안내·시작 평가 화면은 이 문지기 밖에 두어, 평가를 마치고 돌아올 때마다 새로 확인합니다.
 */
export function KidStartGate() {
  const { learnerId, load, reload } = useKidStart()

  if (load.status === 'loading') return <LoadingState message="준비하고 있어요…" />
  if (load.status === 'error') {
    return (
      <div className="kid-page kid-page--center">
        <ErrorState
          type="block"
          title="준비하지 못했어요"
          description="인터넷 연결을 확인하고 다시 시도해 주세요."
          actions={
            <button type="button" className="kid-btn kid-btn--primary" onClick={reload}>
              다시 시도
            </button>
          }
        />
      </div>
    )
  }

  const target = nextAfterWho(load.data, learnerId ? readNoticeSeen(learnerId) : false)
  if (target !== PATHS.kidHome) return <Navigate to={target} replace />
  return <Outlet />
}
