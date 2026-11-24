import { Navigate, Outlet } from 'react-router'
import { RoleGate } from './RoleGate.tsx'
import { ROLE_HOME, type Role } from './roles.ts'

/**
 * 해당 역할만 들어올 수 있는 화면 묶음입니다. 다른 역할이 주소로 들어오면 자기 역할의 홈으로 보냅니다.
 * 로그인 여부는 바깥의 ProtectedRoute가 먼저 확인하고, 역할은 서버에서 불러온 뒤 RoleGate가 정합니다.
 */
export function RoleRoute({ role }: { role: Role }) {
  return (
    <RoleGate>
      {(current) => (current === role ? <Outlet /> : <Navigate to={ROLE_HOME[current]} replace />)}
    </RoleGate>
  )
}
