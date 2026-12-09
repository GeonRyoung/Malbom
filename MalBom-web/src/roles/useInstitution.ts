import type { OrgMembership } from '../api/types.ts'
import { useRole } from './useRole.ts'

/**
 * 치료사가 지금 보고 있는 기관. 서버가 알려 준 기관 소속(me/context) 중 첫 번째입니다.
 * 한 계정이 여러 기관에 속하는 경우는 계약에 있으나 시안에 기관 선택 화면이 없어서 아직 다루지 않습니다.
 */
export function useInstitution(): OrgMembership | null {
  const { context } = useRole()
  return context?.memberships[0] ?? null
}
