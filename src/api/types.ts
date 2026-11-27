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

export type SelfRating = 'easy' | 'normal' | 'hard'
export type AnalysisStatus = 'succeeded' | 'failed'

/** 분석 결과의 피드백 카드 한 장(제목 40자, 내용 200자 이내) */
export interface FeedbackCard {
  title: string
  message: string
}

/** 소리 그래프: `intervalMs`마다 잰 소리 크기(0~100) */
export interface SoundGraph {
  intervalMs: number
  levels: number[]
}

/** 시도 한 번의 분석 요약. 성공한 분석에만 있습니다. */
export interface AttemptAnalysisSummary {
  feedbackCards: FeedbackCard[]
  soundGraph: SoundGraph | null
}

/** POST /practice-sessions/{id}/attempts 요청 */
export interface PracticeAttemptRequest {
  /** 1000~300000 */
  practiceDurationMs: number
  selfRating?: SelfRating | null
  analysisStatus: AnalysisStatus
  analysisSummary: AttemptAnalysisSummary | null
}

/** POST /practice-sessions/{id}/attempts 의 응답(저장된 연습 시도) */
export interface PracticeAttempt {
  id: string
  sessionId: string
  /** 세션 안에서 몇 번째 시도인지(1부터) */
  ordinal: number
  practiceDurationMs: number
  selfRating: SelfRating | null
  analysisStatus: AnalysisStatus
  analysisSummary: AttemptAnalysisSummary | null
  recordedAt: string
}

/**
 * 기관·가족 API(#56 기관 시안, WAS 계약 0.4.0 초안)의 응답.
 * 계약이 role·status 같은 필드를 문자열로만 정의해서 값의 범위는 좁히지 않고, 화면이 쓰는 필드만 검사합니다.
 */

/** GET /me/context 의 기관 소속 한 건. 지금은 치료사(role "therapist")만 있습니다. */
export interface OrgMembership {
  institutionId: string
  name: string
  role: string
  canManage: boolean
}

/** 보호자 계정에 연결된 이용자(아동·성인) */
export interface FamilyLearner {
  learnerId: string
  institutionId: string
  alias: string
  learnerType: string
  status: string
  /** 학습 단계·단위 등. 서버가 이용자 요약에 함께 줍니다. */
  learningPlan?: LearningPlan
  /** 치료사가 결과를 보호자에게 공유하는지. 아니면 보호자는 결과·통계·피드백을 볼 수 없습니다(404). */
  shareResults?: boolean
}

/**
 * 이용자의 학습 계획. stage는 establishment(확립) · stabilization(안정화) · transfer(전이) · maintenance(유지),
 * unit은 syllable(음절) · word(단어) · phrase(구) · sentence(문장)입니다. nextGoal은 치료사가 적은 다음 목표입니다.
 */
export interface LearningPlan {
  stage?: string
  unit?: string
  nextGoal?: string
}

/** GET /me/context: 기관 소속(치료사)과 연결된 이용자(보호자) */
export interface OrgContext {
  memberships: OrgMembership[]
  familyLearners: FamilyLearner[]
}

/** POST /institution-memberships 응답(201) */
export interface OrgJoin {
  institutionId: string
  role: string
  status: string
  canManage: boolean
}

/** GET /institutions/{org}/learners 의 이용자 한 건. 치료사가 담당하는 이용자만 내려옵니다. */
export interface OrgLearner extends FamilyLearner {
  /** 학습 단계(stage: establishment · stabilization · transfer · maintenance)와 단위(unit: syllable · word · phrase · sentence) 등 */
  learningPlan: LearningPlan
  shareResults: boolean
  revision: number
}

/** 하루의 연습 횟수. 연습이 있었던 날만 내려옵니다. */
export interface DailyAttempts {
  /** YYYY-MM-DD (Asia/Seoul) */
  date: string
  attempts: number
}

/**
 * GET /institutions/{org}/dashboard(월~일 한 주)와 /statistics(기간)의 집계.
 * 계약에는 입술·소리 정확도도 있지만 시안이 "점수가 아니라 횟수와 완료만" 보여 주므로 쓰지 않습니다.
 */
export interface UsageView {
  from: string
  to: string
  timezone: string
  /** 집계에 든 이용자 수 */
  learners: number
  /** 기간에 연습한 이용자 수 */
  participating: number
  /** 기간에 연습하지 않은 이용자 수 */
  notPracticed: number
  attempts: number
  daily: DailyAttempts[]
  assignedOccurrences: number
  completedOccurrences: number
  /** 배정된 과제가 없으면 null */
  completionRate: number | null
  /** 기간에 시작·마침 평가를 마친 이용자 수. 서버가 아직 주지 않으면 없습니다. */
  initialAssessments?: number
  finalAssessments?: number
  /**
   * 입술·소리·둘 다 맞은 비율(0~1). 채점된 소리가 없으면 null이고, 서버가 아직 주지 않으면 없습니다.
   * 대시보드는 쓰지 않고, 월별 보고서와 이용자 한 명의 결과·피드백 화면이 둘 다 맞은 비율(combinedAccuracy)을 보여 줍니다.
   */
  combinedAccuracy?: number | null
  lipAccuracy?: number | null
  soundAccuracy?: number | null
  /** 이용자 한 명의 통계(GET /learners/{id}/statistics)에만 들어 있는 학습 계획 */
  learningPlan?: LearningPlan
}

/** GET /institutions/{org}/subscription (관리자 전용) */
export interface OrgSubscription {
  plan: string
  seatsUsed: number
  /** 포함된 이용자 수. 한도가 없으면 null */
  seatsIncluded: number | null
  /** 다음 결제 예정 금액. 정해진 요금이 없으면(시범 운영) null */
  estimate?: number | null
  currency?: string
  /** 변경을 요청해 둔 요금제. 없으면 null */
  requestedPlan?: string | null
  /** 요금제 변경을 요청할 때 함께 보내는 번호 */
  revision?: number
}

/** PATCH /institutions/{org}/subscription 의 응답(요금제 변경 요청의 접수 결과) */
export interface PlanChange {
  requestedPlan: string
  revision: number
  status: string
}

/** GET /institutions/{org}/reports/monthly 의 "다음 목표" 한 건(치료사가 정한 목표가 있는 이용자만) */
export interface NextGoal {
  learnerId: string
  alias: string
  nextGoal: string
}

/** GET /institutions/{org}/reports/monthly (기관 관리자 전용). summary는 대시보드와 같은 집계를 그 달 전체로 센 것입니다. */
export interface MonthlyReport {
  summary: UsageView
  nextGoals: NextGoal[]
  /** 서버가 보고서에 붙이는 안내("연습 기록 요약이며 진단 결과가 아닙니다.") */
  notice: string
}

/** POST /institutions/{org}/report-exports 요청 */
export interface ReportExportRequest {
  /** YYYY-MM */
  month: string
  format: 'csv'
  /** true면 이용자 이름을 "이용자 1"처럼 가리고 다음 목표도 넣지 않습니다. */
  anonymize: boolean
  /** 보고서에 넣을 다음 목표의 이용자 번호(이름을 가리지 않았을 때만 들어갑니다). */
  includedGoals: string[]
}

/** POST /institutions/{org}/report-exports 의 응답(내보내기 요청). 만든 뒤 15분 동안 받을 수 있습니다. */
export interface ReportExport {
  exportId: string
  status: string
}

/** 삭제를 요청할 범위: 연습 기록만, 가족(보호자) 연결만, 전부 */
export type DeletionScope = 'practice_records' | 'family_link' | 'all'

/** DELETE /institutions/{org}/learners/{id} 의 응답(삭제 요청 접수) */
export interface DeletionRequest {
  deletionRequestId: string
  status: string
}

/**
 * 보호자 초대 한 건(POST·GET /institutions/{org}/invitations, POST /invitations/{id}/resend).
 * status는 pending(응답 대기) · expired(만료, 서버가 계산) · accepted · canceled, deliveryStatus는 메일 발송 상태로
 * pending · retry · sent · failed 입니다(서버 코드 기준, 계약에는 문자열로만 정의).
 */
export interface FamilyInvite {
  invitationId: string
  learnerId: string
  status: string
  expiresAt: string
  deliveryStatus: string
}

/** POST /institutions/{org}/invitations 요청 */
export interface InviteRequest {
  learnerType: 'child' | 'adult'
  /** 이름 또는 별칭, 1~60자 */
  alias: string
  /** 초대 메일을 받는 이메일. 아동·성인 모두 필수입니다. */
  guardianEmail: string
  startAssessment: boolean
  shareResults: boolean
}

/** PATCH /learners/{id}/learning-plan 요청. revision(이용자의 현재 revision)만 필수이고 나머지는 바꿀 것만 보냅니다. */
export interface LearningPlanChange {
  revision: number
  stage?: 'establishment' | 'stabilization' | 'transfer' | 'maintenance'
  unit?: 'syllable' | 'word' | 'phrase' | 'sentence'
  shareResults?: boolean
}

export type AssignmentUnit = 'syllable' | 'word' | 'phrase' | 'sentence'

/**
 * 과제로 낼 연습 대상 하나. 서버에 게시된 콘텐츠(`contentId`)이거나, 앱에 미리 정해 둔 단어(`catalogKey`)입니다.
 * 서버 콘텐츠가 없어도 앱의 단어로 과제를 낼 수 있도록 계약(MaterialAssignment)이 둘을 함께 받습니다.
 */
export type AssignmentTarget = { contentId: string } | { catalogKey: string }

/** POST /learners/{id}/assignments 요청. 대상은 `contentIds`(게시된 콘텐츠만) 또는 `targets`(콘텐츠·앱 단어 섞어서) 중 하나로 보냅니다. */
export type AssignmentRequest = AssignmentSettings &
  ({ contentIds: string[] } | { targets: AssignmentTarget[] })

interface AssignmentSettings {
  /**
   * 이용자가 확립한 소리 번호(최대 46개). 비워 둬도 됩니다.
   * 확립한 소리의 번호와 자모의 대응이 계약에 없어서 화면에서는 보내지 않습니다.
   */
  targetPhones: number[]
  unit: AssignmentUnit
  /** 마감일 YYYY-MM-DD (Asia/Seoul) */
  dueDate: string
  /** 하루 연습 횟수 1~30 */
  repetitionsPerDay: number
  /** 치료사 지시(이용자에게 보여 줍니다), 최대 500자 */
  instruction: string
  feedbackOrder: 'lip_then_sound'
}

/** POST /learners/{id}/assignments 의 응답(배정한 과제) */
export interface AssignmentCreated {
  assignmentId: string
  learnerId: string
  status: string
  revision: number
  contentIds: string[]
  dueDate: string
  repetitionsPerDay: number
  rewardPolicy: { stickersPerCompletion: number }
}

/** GET /learners/{id}/results 의 연습 한 건 */
export interface ResultEntry {
  attemptId: string
  sessionId: string
  /** 연습한 단어 */
  word: string
  recordedAt: string
  status: string
}

/** 입술·소리 판단에 든 소리 하나. decision이 match면 맞은 것이고, difficult_to_assess는 판단하기 어려웠다는 뜻입니다. */
export interface ChannelPhone {
  targetPhoneId: number | null
  observedPhoneId: number | null
  decision: string
}

export interface ChannelResult {
  decision: string
  phones: ChannelPhone[]
}

/** 목표 소리 하나를 입술·소리를 합쳐 본 판단(서버가 둘 다 맞은 비율을 셀 때 쓰는 값) */
export interface AssessmentSegment {
  /** 구간 번호(s0, s1…). 설명 문장의 id와 같습니다. */
  segmentId?: string
  targetPhoneId?: number | null
  /** match · substitution · deletion · insertion 등 */
  operation?: string
  confidence?: number | null
  /** 서버의 규칙이 이 구간에 붙인 안내와 연습 방법 */
  message?: string | null
  practice?: string | null
  /** 이 구간에 이어진 근거 자료의 chunk_id */
  evidenceIds?: string[]
}

/**
 * 근거 자료 한 건(검색된 자료). 서버가 자료마다 다른 필드를 줄 수 있어서, 화면에 쓰는 것만 이름을 두고 나머지는 열어 둡니다.
 * display_policy는 verbatim · paraphrase_only · internal_only 중 하나입니다.
 */
export interface EvidenceItem {
  chunk_id: string
  source_id?: string
  display_policy?: string
  review_status?: string
  title?: string
  /** 근거 원문(검색된 문장 그대로). 설명 문장은 이 글을 고치지 않고 그대로 인용합니다. */
  text?: string
  /** 원문 출처 링크 */
  url?: string
  /** 자료 이용조건(예: CC BY-SA 2.0 KR) */
  license?: string
  /** 자료 종류(예: dictionary) */
  kind?: string
  [key: string]: unknown
}

export interface PhoneAssessment {
  decision: string
  summary: string
  /** input_quality면 입력(녹음) 품질 때문에 판단하지 못한 것입니다. */
  decisionReason?: string
  /** 입력(녹음) 품질. 판단에 쓸 만한지 알려 줍니다. */
  inputQuality?: string
  /** 분석 버전. 설명을 만들 때 그대로 보냅니다(assessmentRevision). */
  contentRevision?: number
  /** 이 시도에서 찾은 근거 자료 */
  evidence?: EvidenceItem[]
  lipDecision: ChannelResult | null
  soundDecision: ChannelResult | null
  segments: AssessmentSegment[]
}

/** GET /learners/{id}/results/{attempt} */
export interface ResultDetail extends ResultEntry {
  assessment: PhoneAssessment | null
  /** 이 시도에서 보호자에게 이미 보낸 AI 설명. 없으면 null */
  publishedExplanation?: Explanation | null
}

/**
 * 보호자 피드백 한 건. status는 서버가 문자열로만 정의하고, 보호자에게 보낸(공개한) 것은 publishedAt이 채워집니다.
 * 보내기 전의 초안은 publishedAt이 null입니다.
 */
export interface Feedback {
  feedbackId: string
  body: string
  attemptId: string | null
  explanationId: string | null
  revision: number
  status: string
  publishedAt: string | null
  /** 보호자가 남긴 답장(오래된 순이 아닐 수 있어 화면에서 정렬). 목록 응답에만 들어 있습니다. */
  replies?: FeedbackReply[]
}

/**
 * 보호자의 답장 한 건. 계약서(LearnerRecord)에는 id·createdAt만 있지만 서버가 답장 내용(body)을 함께 돌려줍니다(서버 코드 기준).
 */
export interface FeedbackReply {
  id: string
  createdAt: string
  body?: string
}

/** 설명 문장 하나. verification이 grounded_comparison이면 연결된 근거와 비교해 확인된 문장입니다. */
export interface ExplanationSentence {
  /** 구간 번호(segmentId)와 같습니다. */
  id: string
  text: string
  practice: string | null
  evidenceIds: string[]
  verification: string
  /**
   * 문장이 그대로 인용한 근거 원문. 서버가 비교 문장과 인용을 나눠 주면 여기에 담기고,
   * 아직 문장 뒤에 이어 붙여 주면 비어 있습니다(화면이 근거 원문과 맞춰 찾아 나눕니다).
   */
  quotes?: Array<{ evidenceId: string; text: string }>
}

/**
 * 연습 결과의 AI 설명(POST /learners/{id}/results/{attempt}/explanations 등).
 * status는 draft(검토 전) · returned(돌려보냄) · approved(승인) · fixed_fallback(설명 없이 판정 문구만)입니다(서버 코드 기준).
 */
export interface Explanation {
  explanationId: string
  attemptId: string
  status: string
  revision: number
  /** 다시 만든 횟수(최대 2번) */
  generationCount: number
  reviewedAt: string | null
  sentences: ExplanationSentence[]
  evidence: EvidenceItem[]
  /** 설명을 쓰지 않을 때 대신 나가는 판정 문구 */
  fixedText: string
  decision: string | null
  /** 근거가 이어지지 않아 문장에서 빠진 구간 번호 */
  omittedSentenceIds: string[]
  /** comparison(규칙으로 비교) · local_model(내부 모델이 표현을 고름) */
  generator?: string
}

/** POST /family-invitations/preview 의 응답(로그인 없이 볼 수 있는 초대 요약) */
export interface FamilyPreview {
  institutionName: string
  /** 초대받은 이용자의 이름(별칭) */
  alias: string
  expiresAt: string
}

/** POST /family-invitations/accept 의 응답(201) */
export interface FamilyAccept {
  familyId: string
  learnerId: string
  /** 보호자 동의를 아직 받지 않았으면 true(수락 직후에는 항상 true) */
  consentRequired: boolean
}

/**
 * 보호자 동의 항목. 앞의 세 가지는 필수이고, research(연구 참여)는 선택입니다.
 * - practiceStorage: 연습 기록 저장
 * - phoneObservationTransfer: 음성·결과를 서버로 전송(분석·AI 설명)
 * - localMediaProcessing: 영상은 이 기기 안에서만 처리
 */
export type ConsentKind =
  'practiceStorage' | 'phoneObservationTransfer' | 'localMediaProcessing' | 'research'

export type ConsentChoices = Partial<Record<ConsentKind, boolean>>

/** GET·PUT /learners/{id}/consents. 아직 동의한 적이 없으면 revision 0, choices는 빈 객체입니다. */
export interface ConsentView {
  policyVersion: string
  revision: number
  choices: ConsentChoices
  updatedAt: string | null
}

/** POST /device-pairings 의 응답(201): 아이 기기에 보여 줄 연결 코드 */
export interface DevicePairing {
  pairingId: string
  /** 6자리 숫자 */
  code: string
  /** 코드를 쓸 수 있는 시각(만든 뒤 10분) */
  expiresAt: string
}

/** GET /device-pairings/{id}: pending(승인 전) · approved(승인함) · expired(만료) · exchanged(연결 끝) */
export interface PairingStatus {
  status: string
}

/** POST /device-pairings/approve 의 응답 */
export interface PairingApproval {
  pairingId: string
  status: string
}

/** POST /device-pairings/{id}/exchange, POST /device-sessions/resume 의 응답: 연결된 아이 기기의 세션 */
export interface DeviceSession {
  learnerId: string
  /** 이용자 이름(별칭) */
  alias: string
  csrfToken: string
}

/** GET /learners/{id}/device 의 연결된 기기. 마지막 사용 시각은 서버가 주지 않을 수 있습니다. */
export interface LinkedDevice {
  device: { name: string; linkedAt?: string; lastSeenAt?: string } | null
}

/**
 * 이용자에게 지정된 평가·과제 한 건(GET /learners/{id}/assessments, POST …/complete). 계약이 kind·status를
 * 문자열로만 정의해서 값은 좁히지 않습니다. 시작 평가는 `kind`가 평가이고 `contentIds`에 문항 8개가 담깁니다.
 */
export interface TaskView {
  id: string
  learnerId: string
  kind: string
  status: string
  revision: number
  createdAt: string
  /** 시작 평가(initial)인지 마침 평가(final)인지 */
  assessmentKind?: string
  /** 시작 평가 문항 8개의 단어 키(연습 세션을 만들 때 catalogKey로 보냅니다). */
  catalogKeys?: string[]
  /** 과제에 쓰는 단어(콘텐츠) 번호 */
  contentIds?: string[]
  /** 이미 마친 문항의 콘텐츠 번호 */
  completedContentIds?: string[]
  /** 과제의 마감일(YYYY-MM-DD)과 하루에 할 횟수, 치료사가 적은 지시 문구 */
  dueDate?: string
  repetitionsPerDay?: number
  instruction?: string
}

/** GET /learners/{id}/assessments */
export interface TaskList {
  items: TaskView[]
}
