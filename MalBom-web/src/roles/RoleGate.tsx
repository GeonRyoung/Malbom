import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import { Button } from '../components/Button.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { LoadingState } from '../components/Spinner.tsx'
import { PATHS } from '../routes/paths.ts'
import { readPendingInvite } from '../utils/familyInvite.ts'
import type { Role } from './roles.ts'
import { useRole } from './useRole.ts'

/**
 * 역할이 필요한 화면의 문지기. 서버에서 역할을 불러오는 동안은 로딩을 보여 주고, 실패하면 다시 불러오게 합니다.
 * 불러온 뒤 소속이 없는 계정은 기관 코드 가입 화면으로 보냅니다. 역할이 정해지면 children에 역할을 넘깁니다.
 */
export function RoleGate({ children }: { children: (role: Role) => ReactNode }) {
  const { role, status, reload } = useRole()

  if (status === 'idle' || status === 'loading') return <LoadingState />

  if (status === 'error') {
    return (
      <ErrorState
        type="block"
        title="내 정보를 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }

  if (!role) {
    // 초대 메일 링크로 들어와 가입·로그인한 보호자는 기관 코드 대신 초대 수락으로 이어 줍니다.
    return <Navigate to={readPendingInvite() ? PATHS.familyJoin : PATHS.institutionJoin} replace />
  }
  return children(role)
}
