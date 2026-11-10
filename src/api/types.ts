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

/** GET /content-categories 의 카테고리 한 건 */
export interface ContentCategory {
  id: string
  code: string
  name: string
  sortOrder: number
}

export type ContentKind = 'word' | 'sentence'
export type ContentDifficulty = 'beginner' | 'intermediate' | 'advanced'

/** GET /contents 의 연습 콘텐츠(단어·문장) 한 건 */
export interface ContentSummary {
  id: string
  /** 콘텐츠가 바뀔 때마다 늘어나는 번호. 연습 세션을 만들 때 함께 보냅니다. */
  revision: number
  categoryId: string
  kind: ContentKind
  difficulty: ContentDifficulty
  practiceText: string
  /** 소리 나는 대로 적은 발음 표기(예: 궁물). 없을 수 있습니다. */
  pronunciationText: string | null
  summary: string
  estimatedSeconds: number
  sortOrder: number
}

export interface GuideStepImage {
  /** https 주소만 내려옵니다. */
  url: string
  altText: string
}

/** 입모양 가이드의 한 단계 */
export interface GuideStep {
  order: number
  instruction: string
  image: GuideStepImage | null
}

/** GET /contents/{id} */
export interface ContentDetail extends ContentSummary {
  guideSteps: GuideStep[]
  updatedAt: string
}

export interface PageInfo {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
}

/** GET /contents */
export interface ContentList {
  items: ContentSummary[]
  page: PageInfo
}

/** GET /content-categories */
export interface ContentCategoryList {
  items: ContentCategory[]
}

export type PracticeSessionStatus = 'in_progress' | 'completed' | 'abandoned' | 'expired'

/** 연습 세션에 담긴 콘텐츠 정보(세션을 만든 시점의 내용) */
export interface PracticeSessionContent {
  contentId: string
  contentRevision: number
  categoryId: string
  kind: ContentKind
  difficulty: ContentDifficulty
  practiceText: string
  pronunciationText: string | null
  guideSteps: GuideStep[]
}

/** POST /practice-sessions 의 응답(연습 세션) */
export interface PracticeSession {
  id: string
  content: PracticeSessionContent
  status: PracticeSessionStatus
  attemptCount: number
  totalPracticeDurationMs: number
  createdAt: string
  expiresAt: string
  finishedAt: string | null
  /** 세션 변경 번호. 완료·중단 요청의 If-Match(ETag)와 짝입니다. */
  revision: number
}
