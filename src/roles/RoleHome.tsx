import { Navigate } from 'react-router'
import { ROLE_HOME } from './roles.ts'
import { useRole } from './useRole.ts'

/** 로그인 후 홈(`/`): 역할에 맞는 홈으로 보냅니다. */
export function RoleHome() {
  const { role } = useRole()
  return <Navigate to={ROLE_HOME[role]} replace />
}
