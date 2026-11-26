import { Navigate } from 'react-router'
import { RoleGate } from './RoleGate.tsx'
import { ROLE_HOME } from './roles.ts'

/** 로그인 후 홈(`/`): 역할에 맞는 홈으로 보냅니다. 소속이 없으면 기관 코드 가입 화면으로 갑니다. */
export function RoleHome() {
  return <RoleGate>{(role) => <Navigate to={ROLE_HOME[role]} replace />}</RoleGate>
}
