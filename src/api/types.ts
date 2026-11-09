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

/**
 * GET /health
 * 응답 필드는 백엔드 계약에서 확인되지 않아 JSON 객체라는 것만 가정합니다. 준비되지 않은 상태는 오류 응답(ApiError)으로 옵니다.
 */
export type HealthResponse = Record<string, unknown>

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

/** GET /policies/current 의 문서 한 건 */
export interface PolicyDocument {
  version: string
  /** https 주소만 내려옵니다(링크로 보여 줍니다). */
  documentUrl: string
  effectiveAt: string
}

/** GET /policies/current */
export interface CurrentPolicies {
  terms: PolicyDocument
  privacy: PolicyDocument
}

/** POST /auth/registrations 요청의 약관·개인정보 동의 */
export interface ConsentInput {
  termsVersion: string
  privacyVersion: string
  termsAccepted: true
  privacyAccepted: true
}

/** POST /auth/registrations 요청 */
export interface RegistrationRequest {
  email: string
  password: string
  displayName: string
  consent: ConsentInput
}

/** POST /auth/registrations 응답(202) */
export interface AcceptedResponse {
  status: 'accepted'
  message: string
}

/** 연습량 합계(기간 전체 또는 하루) */
export interface PracticeCounts {
  sessionsStarted: number
  sessionsCompleted: number
  attemptsRecorded: number
  distinctContentsPracticed: number
  totalPracticeDurationMs: number
}

/** GET /users/me/practice-statistics 의 하루 한 건 */
export interface DailyPracticeCounts extends PracticeCounts {
  /** YYYY-MM-DD (Asia/Seoul 기준) */
  date: string
}

/** GET /users/me/practice-statistics */
export interface PracticeStatistics {
  timezone: 'Asia/Seoul'
  from: string
  to: string
  totals: PracticeCounts
  daily: DailyPracticeCounts[]
}
