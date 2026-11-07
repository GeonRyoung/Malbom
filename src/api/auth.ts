import { apiRequest, apiRequestVoid, clearCsrfToken, setCsrfToken } from './client.ts'
import { isLoginResponse, isUser } from './guards.ts'
import type { User } from './types.ts'

/** 로그인 세션을 만들고 사용자 정보를 돌려줍니다. 새 세션의 CSRF 토큰도 함께 보관합니다. */
export async function login(email: string, password: string): Promise<User> {
  const data = await apiRequest('/auth/login', {
    method: 'POST',
    body: { email, password },
    validate: isLoginResponse,
  })
  setCsrfToken(data.csrfToken)
  return data.user
}

/** 세션을 끝냅니다. 서버 응답과 상관없이 보관 중인 CSRF 토큰은 버립니다. */
export async function logout(): Promise<void> {
  try {
    await apiRequestVoid('/auth/logout', { method: 'POST' })
  } finally {
    clearCsrfToken()
  }
}

/** 현재 세션의 사용자. 로그인하지 않았으면 401(AUTHENTICATION_REQUIRED) ApiError를 던집니다. */
export function getMe(signal?: AbortSignal): Promise<User> {
  return apiRequest('/users/me', { signal, validate: isUser })
}
