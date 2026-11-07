import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '../auth/useAuth.ts'
import { PATHS } from './paths.ts'

/** 로그인하지 않은 사용자를 로그인 화면으로 보냅니다. 돌아올 경로는 state.from에 담습니다. */
export function ProtectedRoute() {
  const { isAuthenticated } = useAuth()
  const location = useLocation()

  if (!isAuthenticated) {
    return <Navigate to={PATHS.login} replace state={{ from: location }} />
  }

  return <Outlet />
}
