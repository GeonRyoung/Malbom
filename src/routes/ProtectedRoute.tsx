import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '../auth/useAuth.ts'
import { LoadingState } from '../components/Spinner.tsx'
import { useAuthPaths } from './familyEntry'
import { PATHS } from './paths.ts'

interface ProtectedRouteProps {
  /** 약관 재동의가 필요한 사용자도 들어올 수 있는 화면(약관 재동의 화면 자신, 내 정보·계정 삭제). */
  allowPendingConsent?: boolean
}

/**
 * 로그인하지 않은 사용자를 로그인 화면으로 보냅니다. 돌아올 경로는 state.from에 담습니다.
 * 약관이 바뀌어 재동의가 필요한 사용자는 동의하기 전까지 약관 재동의 화면(25)으로 보냅니다.
 */
export function ProtectedRoute({ allowPendingConsent = false }: ProtectedRouteProps) {
  const { status, user } = useAuth()
  const authPaths = useAuthPaths()
  const location = useLocation()

  // 서버에서 로그인 상태를 확인하는 동안에는 판단을 미룹니다. 바로 보내면 새로고침마다 로그인 화면이 깜박입니다.
  if (status === 'loading') {
    return <LoadingState />
  }

  if (status === 'unauthenticated') {
    return <Navigate to={authPaths.login} replace state={{ from: location }} />
  }

  if (user?.policyConsentRequired && !allowPendingConsent) {
    return <Navigate to={PATHS.consent} replace state={{ from: location }} />
  }

  return <Outlet />
}
