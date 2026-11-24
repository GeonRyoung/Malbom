import { apiRequest } from './client.ts'
import { isOrgContext, isOrgJoin } from './guards.ts'
import type { OrgContext, OrgJoin } from './types.ts'

/**
 * 로그인한 사용자의 기관 소속(치료사)과 연결된 이용자(보호자)를 조회합니다.
 * 화면의 역할(치료사·보호자)을 정하는 근거입니다.
 */
export function getInstitutionContext(signal?: AbortSignal): Promise<OrgContext> {
  return apiRequest('/me/context', { signal, validate: isOrgContext })
}

/**
 * 기관 코드로 치료사로 가입합니다(201). 로그인한 계정에서만 호출할 수 있어서, 회원가입과 이메일 인증을 마친 뒤의 별도 단계입니다.
 *
 * 기관 코드가 틀렸거나 이 계정의 이메일이 기관의 치료사 명단에 없으면 같은 404입니다(서버가 둘을 구분해 알려 주지 않습니다).
 * 같은 요청을 다시 보내도 소속이 중복되지 않아 재시도해도 안전합니다.
 */
export function joinInstitution(institutionCode: string): Promise<OrgJoin> {
  return apiRequest('/institution-memberships', {
    method: 'POST',
    body: { institutionCode, requestedRole: 'therapist' },
    validate: isOrgJoin,
  })
}
