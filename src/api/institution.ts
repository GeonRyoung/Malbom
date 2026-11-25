import { apiRequest } from './client.ts'
import {
  isOrgContext,
  isOrgJoin,
  isOrgLearnerList,
  isOrgSubscription,
  isUsageView,
} from './guards.ts'
import type { OrgContext, OrgJoin, OrgLearner, OrgSubscription, UsageView } from './types.ts'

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

/**
 * 기관의 한 주(월~일) 현황. `weekOf`(YYYY-MM-DD)가 속한 주이고, 없으면 이번 주입니다.
 * 관리자는 기관 전체 이용자, 그 밖의 치료사는 자기 이용자만 집계됩니다.
 */
export function getInstitutionDashboard(
  institutionId: string,
  weekOf?: string,
  signal?: AbortSignal,
): Promise<UsageView> {
  const query = weekOf ? `?${new URLSearchParams({ weekOf })}` : ''
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/dashboard${query}`, {
    signal,
    validate: isUsageView,
  })
}

/** 기관 전체의 기간(from~to, 최대 366일) 통계. 기관 관리자만 볼 수 있습니다(아니면 403). */
export function getInstitutionStatistics(
  institutionId: string,
  range: { from: string; to: string },
  signal?: AbortSignal,
): Promise<UsageView> {
  const query = new URLSearchParams(range)
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/statistics?${query}`, {
    signal,
    validate: isUsageView,
  })
}

/**
 * 내가 담당하는 이용자 목록. `q`는 이름(별칭)에 들어 있는 글자입니다.
 * 관리자여도 기관 전체가 아니라 자기가 담당하는 이용자만 내려옵니다.
 */
export async function listInstitutionLearners(
  institutionId: string,
  query: { q?: string } = {},
  signal?: AbortSignal,
): Promise<OrgLearner[]> {
  const params = new URLSearchParams()
  if (query.q) params.set('q', query.q)
  const suffix = params.size ? `?${params}` : ''
  const { items } = await apiRequest(
    `/institutions/${encodeURIComponent(institutionId)}/learners${suffix}`,
    { signal, validate: isOrgLearnerList },
  )
  return items
}

/** 기관의 요금제와 이용자 수. 기관 관리자만 볼 수 있습니다(아니면 403). */
export function getInstitutionSubscription(
  institutionId: string,
  signal?: AbortSignal,
): Promise<OrgSubscription> {
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/subscription`, {
    signal,
    validate: isOrgSubscription,
  })
}
