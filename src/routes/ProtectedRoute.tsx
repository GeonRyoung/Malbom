import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '../auth/useAuth.ts'
import { LoadingState } from '../components/Spinner.tsx'
import { PATHS } from './paths.ts'

/** 로그인하지 않은 사용자를 로그인 화면으로 보냅니다. 돌아올 경로는 state.from에 담습니다. */
export function ProtectedRoute() {
  const { status } = useAuth()
  const location = useLocation()

  // 서버에서 로그인 상태를 확인하는 동안에는 판단을 미룹니다. 바로 보내면 새로고침마다 로그인 화면이 깜박입니다.
  if (status === 'loading') {
    return <LoadingState />
  }

  if (status === 'unauthenticated') {
    return <Navigate to={PATHS.login} replace state={{ from: location }} />
  }

  return <Outlet />
}
