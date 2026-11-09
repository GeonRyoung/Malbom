import type {
  AcceptedResponse,
  CsrfResponse,
  CurrentPolicies,
  DailyPracticeCounts,
  HealthResponse,
  LoginResponse,
  PolicyDocument,
  Preferences,
  PracticeCounts,
  PracticeStatistics,
  User,
} from './types.ts'

/**
 * 서버 응답 본문의 모양을 확인하는 타입 가드입니다.
 * 연결된 서버가 우리 백엔드가 아닌데 200+JSON으로 답해도 성공으로 취급하지 않도록, 필요한 필드를 모두 검사합니다.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPreferences(value: unknown): value is Preferences {
  return (
    isRecord(value) &&
    typeof value.largeText === 'boolean' &&
    typeof value.highContrast === 'boolean' &&
    typeof value.reducedMotion === 'boolean'
  )
}

export function isUser(value: unknown): value is User {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.email === 'string' &&
    typeof value.displayName === 'string' &&
    (value.role === 'member' || value.role === 'content_admin') &&
    value.emailVerified === true &&
    isPreferences(value.preferences) &&
    typeof value.policyConsentRequired === 'boolean' &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    typeof value.revision === 'number'
  )
}

export function isHealthResponse(value: unknown): value is HealthResponse {
  return isRecord(value)
}

export function isCsrfResponse(value: unknown): value is CsrfResponse {
  return (
    isRecord(value) &&
    typeof value.csrfToken === 'string' &&
    typeof value.authenticated === 'boolean' &&
    (value.userId === null || typeof value.userId === 'string') &&
    typeof value.expiresAt === 'string'
  )
}

export function isLoginResponse(value: unknown): value is LoginResponse {
  return (
    isRecord(value) &&
    isUser(value.user) &&
    typeof value.csrfToken === 'string' &&
    typeof value.sessionExpiresAt === 'string' &&
    typeof value.absoluteExpiresAt === 'string'
  )
}

function isPolicyDocument(value: unknown): value is PolicyDocument {
  return (
    isRecord(value) &&
    typeof value.version === 'string' &&
    value.version.length > 0 &&
    // 화면에서 링크로 열기 때문에 https 주소만 받아들입니다(javascript: 같은 주소 차단).
    typeof value.documentUrl === 'string' &&
    value.documentUrl.startsWith('https://') &&
    typeof value.effectiveAt === 'string'
  )
}

export function isCurrentPolicies(value: unknown): value is CurrentPolicies {
  return isRecord(value) && isPolicyDocument(value.terms) && isPolicyDocument(value.privacy)
}

export function isAcceptedResponse(value: unknown): value is AcceptedResponse {
  return isRecord(value) && value.status === 'accepted' && typeof value.message === 'string'
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPracticeCounts(value: unknown): value is PracticeCounts {
  return (
    isRecord(value) &&
    isCount(value.sessionsStarted) &&
    isCount(value.sessionsCompleted) &&
    isCount(value.attemptsRecorded) &&
    isCount(value.distinctContentsPracticed) &&
    isCount(value.totalPracticeDurationMs)
  )
}

function isDailyPracticeCounts(value: unknown): value is DailyPracticeCounts {
  return isPracticeCounts(value) && typeof (value as { date?: unknown }).date === 'string'
}

export function isPracticeStatistics(value: unknown): value is PracticeStatistics {
  return (
    isRecord(value) &&
    value.timezone === 'Asia/Seoul' &&
    typeof value.from === 'string' &&
    typeof value.to === 'string' &&
    isPracticeCounts(value.totals) &&
    Array.isArray(value.daily) &&
    value.daily.every(isDailyPracticeCounts)
  )
}
