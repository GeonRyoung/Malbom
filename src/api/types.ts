/** 백엔드(MalBom-was) API 계약의 응답 타입. 필드명은 계약대로 camelCase입니다. */

export interface Preferences {
  largeText: boolean
  highContrast: boolean
  reducedMotion: boolean
}

export interface User {
  id: string
  email: string
  displayName: string
  role: 'member' | 'content_admin'
  emailVerified: true
  preferences: Preferences
  policyConsentRequired: boolean
  createdAt: string
  updatedAt: string
  revision: number
}

/** GET /auth/csrf */
export interface CsrfResponse {
  csrfToken: string
  authenticated: boolean
  userId: string | null
  expiresAt: string
}

/** POST /auth/login */
export interface LoginResponse {
  user: User
  csrfToken: string
  sessionExpiresAt: string
  absoluteExpiresAt: string
}

/** application/problem+json 오류 응답의 입력 오류 항목 */
export interface FieldError {
  location: string
  field: string
  reason: string
}
