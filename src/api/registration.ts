import { apiRequest, apiRequestVoid } from './client.ts'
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

/**
 * 메일 링크의 토큰과 가입할 때 설정한 비밀번호로 이메일 인증을 마칩니다(204).
 * 인증이 끝나도 자동으로 로그인되지는 않습니다.
 */
export async function confirmEmailVerification(token: string, password: string): Promise<void> {
  await apiRequestVoid('/auth/email-verifications/confirm', {
    method: 'POST',
    body: { token, password },
  })
}

/** 인증 메일을 다시 요청합니다(202). 계정이 있는지와 상관없이 같은 응답이라 도착을 보장하지 않습니다. */
export async function requestEmailVerification(email: string): Promise<void> {
  await apiRequest('/auth/email-verifications', {
    method: 'POST',
    body: { email },
    validate: isAcceptedResponse,
  })
}
