import { apiRequest } from './client.ts'
import { isAcceptedResponse, isCurrentPolicies } from './guards.ts'
import type { CurrentPolicies, RegistrationRequest } from './types.ts'

/** 현재 시행 중인 이용약관·개인정보 처리방침 버전과 문서 주소. 가입 요청에 이 버전을 함께 보냅니다. */
export function getCurrentPolicies(signal?: AbortSignal): Promise<CurrentPolicies> {
  return apiRequest('/policies/current', { signal, validate: isCurrentPolicies })
}

/**
 * 가입을 요청합니다(202). 서버는 같은 주소로 이미 가입했는지와 상관없이 같은 응답을 주므로,
 * 성공해도 "인증 메일을 보냈다"고 단정해서 안내하지 않습니다.
 */
export async function register(request: RegistrationRequest): Promise<void> {
  await apiRequest('/auth/registrations', {
    method: 'POST',
    body: request,
    validate: isAcceptedResponse,
  })
}
