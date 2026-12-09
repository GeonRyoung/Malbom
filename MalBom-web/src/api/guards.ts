import type {
  AssignmentCreated,
  DevicePairing,
  DeviceSession,
  LinkedDevice,
  PairingApproval,
  PairingStatus,
  ConsentView,
  FamilyAccept,
  FamilyPreview,
  Explanation,
  DeletionRequest,
  MonthlyReport,
  PlanChange,
  ReportExport,
  AssessmentSegment,
  ChannelResult,
  Feedback,
  PhoneAssessment,
  ResultDetail,
  ResultEntry,
  ContentCategoryList,
  ContentDetail,
  ContentList,
  AcceptedResponse,
  CsrfResponse,
  CurrentPolicies,
  DailyPracticeCounts,
  HealthResponse,
  FamilyInvite,
  FamilyLearner,
  LoginResponse,
  OrgContext,
  OrgJoin,
  OrgLearner,
  OrgMembership,
  OrgSubscription,
  UsageView,
  PolicyDocument,
  Preferences,
  PracticeAttempt,
  PracticeCounts,
  PracticeSession,
  PracticeStatistics,
  TaskList,
  TaskView,
  User,
} from './types.ts'

/**
 * 서버 응답 본문의 모양을 확인하는 타입 가드입니다.
 * 연결된 서버가 우리 백엔드가 아닌데 200+JSON으로 답해도 성공으로 취급하지 않도록, 필요한 필드를 모두 검사합니다.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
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

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

const CONTENT_KINDS = ['word', 'sentence']
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced']
const SESSION_STATUSES = ['in_progress', 'completed', 'abandoned', 'expired']

function isGuideStep(value: unknown): boolean {
  if (!isRecord(value) || !isCount(value.order) || !isNonEmptyString(value.instruction))
    return false
  if (value.image === null) return true
  // 화면에서 이미지로 열기 때문에 https 주소만 받아들입니다.
  return (
    isRecord(value.image) &&
    typeof value.image.url === 'string' &&
    value.image.url.startsWith('https://') &&
    isNonEmptyString(value.image.altText)
  )
}

function isContentSummary(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isCount(value.revision) &&
    isNonEmptyString(value.categoryId) &&
    typeof value.kind === 'string' &&
    CONTENT_KINDS.includes(value.kind) &&
    typeof value.difficulty === 'string' &&
    DIFFICULTIES.includes(value.difficulty) &&
    isNonEmptyString(value.practiceText) &&
    (value.pronunciationText === null || isNonEmptyString(value.pronunciationText)) &&
    typeof value.summary === 'string' &&
    isCount(value.estimatedSeconds) &&
    isCount(value.sortOrder)
  )
}

function isPageInfo(value: unknown): boolean {
  return (
    isRecord(value) &&
    isCount(value.page) &&
    isCount(value.pageSize) &&
    isCount(value.totalItems) &&
    isCount(value.totalPages)
  )
}

export function isContentCategoryList(value: unknown): value is ContentCategoryList {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(
      (item) =>
        isRecord(item) &&
        isNonEmptyString(item.id) &&
        isNonEmptyString(item.code) &&
        isNonEmptyString(item.name) &&
        isCount(item.sortOrder),
    )
  )
}

export function isContentList(value: unknown): value is ContentList {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(isContentSummary) &&
    isPageInfo(value.page)
  )
}

export function isContentDetail(value: unknown): value is ContentDetail {
  return (
    isContentSummary(value) &&
    Array.isArray((value as { guideSteps?: unknown }).guideSteps) &&
    (value as { guideSteps: unknown[] }).guideSteps.every(isGuideStep) &&
    typeof (value as { updatedAt?: unknown }).updatedAt === 'string'
  )
}

export function isAssignedMaterial(value: unknown): value is PracticeSession['content'] {
  return (
    isRecord(value) &&
    isNonEmptyString(value.contentId) &&
    isCount(value.contentRevision) &&
    isNonEmptyString(value.practiceText) &&
    typeof value.categoryId === 'string' &&
    typeof value.kind === 'string' &&
    CONTENT_KINDS.includes(value.kind) &&
    typeof value.difficulty === 'string' &&
    DIFFICULTIES.includes(value.difficulty) &&
    (value.pronunciationText === null || typeof value.pronunciationText === 'string') &&
    Array.isArray(value.guideSteps) &&
    value.guideSteps.every(isGuideStep)
  )
}

export function isPracticeSession(value: unknown): value is PracticeSession {
  if (!isRecord(value) || !isRecord(value.content)) return false
  const content = value.content
  return (
    (value.assignmentId == null || isNonEmptyString(value.assignmentId)) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(content.contentId) &&
    isCount(content.contentRevision) &&
    isNonEmptyString(content.practiceText) &&
    Array.isArray(content.guideSteps) &&
    content.guideSteps.every(isGuideStep) &&
    typeof value.status === 'string' &&
    SESSION_STATUSES.includes(value.status) &&
    isCount(value.attemptCount) &&
    isCount(value.totalPracticeDurationMs) &&
    typeof value.createdAt === 'string' &&
    typeof value.expiresAt === 'string' &&
    (value.finishedAt === null || typeof value.finishedAt === 'string') &&
    isCount(value.revision)
  )
}

function isFeedbackCard(value: unknown): boolean {
  return isRecord(value) && isNonEmptyString(value.title) && isNonEmptyString(value.message)
}

function isAnalysisSummary(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.feedbackCards)) return false
  if (!value.feedbackCards.every(isFeedbackCard)) return false
  const graph = value.soundGraph
  return (
    graph === null ||
    (isRecord(graph) &&
      isCount(graph.intervalMs) &&
      Array.isArray(graph.levels) &&
      graph.levels.every(isCount))
  )
}

export function isPracticeAttempt(value: unknown): value is PracticeAttempt {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.sessionId) &&
    isCount(value.ordinal) &&
    isCount(value.practiceDurationMs) &&
    (value.selfRating === null || ['easy', 'normal', 'hard'].includes(String(value.selfRating))) &&
    (value.analysisStatus === 'succeeded' || value.analysisStatus === 'failed') &&
    (value.analysisSummary === null || isAnalysisSummary(value.analysisSummary)) &&
    typeof value.recordedAt === 'string'
  )
}

function isOrgMembership(value: unknown): value is OrgMembership {
  return (
    isRecord(value) &&
    isNonEmptyString(value.institutionId) &&
    typeof value.name === 'string' &&
    isNonEmptyString(value.role) &&
    typeof value.canManage === 'boolean'
  )
}

function isFamilyLearner(value: unknown): value is FamilyLearner {
  return (
    isRecord(value) &&
    isNonEmptyString(value.learnerId) &&
    isNonEmptyString(value.institutionId) &&
    typeof value.alias === 'string' &&
    typeof value.learnerType === 'string' &&
    typeof value.status === 'string'
  )
}

export function isOrgContext(value: unknown): value is OrgContext {
  return (
    isRecord(value) &&
    Array.isArray(value.memberships) &&
    value.memberships.every(isOrgMembership) &&
    Array.isArray(value.familyLearners) &&
    value.familyLearners.every(isFamilyLearner)
  )
}

export function isOrgJoin(value: unknown): value is OrgJoin {
  return (
    isRecord(value) &&
    isNonEmptyString(value.institutionId) &&
    isNonEmptyString(value.role) &&
    typeof value.status === 'string' &&
    typeof value.canManage === 'boolean'
  )
}

export function isOrgLearner(value: unknown): value is OrgLearner {
  return (
    isFamilyLearner(value) &&
    isRecord((value as unknown as Record<string, unknown>).learningPlan) &&
    typeof (value as unknown as Record<string, unknown>).shareResults === 'boolean' &&
    isCount((value as unknown as Record<string, unknown>).revision)
  )
}

export function isOrgLearnerList(value: unknown): value is { items: OrgLearner[] } {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isOrgLearner)
}

export function isUsageView(value: unknown): value is UsageView {
  return (
    isRecord(value) &&
    typeof value.from === 'string' &&
    typeof value.to === 'string' &&
    typeof value.timezone === 'string' &&
    isCount(value.learners) &&
    isCount(value.participating) &&
    isCount(value.notPracticed) &&
    isCount(value.attempts) &&
    Array.isArray(value.daily) &&
    value.daily.every(
      (day) => isRecord(day) && typeof day.date === 'string' && isCount(day.attempts),
    ) &&
    isCount(value.assignedOccurrences) &&
    isCount(value.completedOccurrences) &&
    (value.completionRate === null || typeof value.completionRate === 'number')
  )
}

export function isOrgSubscription(value: unknown): value is OrgSubscription {
  return (
    isRecord(value) &&
    typeof value.plan === 'string' &&
    isCount(value.seatsUsed) &&
    (value.seatsIncluded === null || isCount(value.seatsIncluded))
  )
}

export function isFamilyInvite(value: unknown): value is FamilyInvite {
  return (
    isRecord(value) &&
    isNonEmptyString(value.invitationId) &&
    isNonEmptyString(value.learnerId) &&
    typeof value.status === 'string' &&
    typeof value.expiresAt === 'string' &&
    typeof value.deliveryStatus === 'string'
  )
}

export function isFamilyInviteList(value: unknown): value is { items: FamilyInvite[] } {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isFamilyInvite)
}

export function isAssignmentCreated(value: unknown): value is AssignmentCreated {
  return (
    isRecord(value) &&
    isNonEmptyString(value.assignmentId) &&
    isNonEmptyString(value.learnerId) &&
    typeof value.status === 'string' &&
    isCount(value.revision) &&
    Array.isArray(value.contentIds) &&
    value.contentIds.every(isNonEmptyString) &&
    typeof value.dueDate === 'string' &&
    isCount(value.repetitionsPerDay) &&
    isRecord(value.rewardPolicy) &&
    isCount(value.rewardPolicy.stickersPerCompletion)
  )
}

function isResultEntryShape(value: unknown): value is ResultEntry {
  return (
    isRecord(value) &&
    isNonEmptyString(value.attemptId) &&
    isNonEmptyString(value.sessionId) &&
    typeof value.word === 'string' &&
    isNonEmptyString(value.recordedAt) &&
    typeof value.status === 'string'
  )
}

export function isResultList(value: unknown): value is { items: ResultEntry[] } {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isResultEntryShape)
}

function isChannelResult(value: unknown): value is ChannelResult | null {
  return (
    value === null ||
    value === undefined ||
    (isRecord(value) &&
      Array.isArray(value.phones) &&
      value.phones.every((phone) => isRecord(phone) && typeof phone.decision === 'string'))
  )
}

function isSegment(value: unknown): value is AssessmentSegment {
  return isRecord(value)
}

function isPhoneAssessment(value: unknown): value is PhoneAssessment {
  return (
    isRecord(value) &&
    typeof value.decision === 'string' &&
    isChannelResult(value.lipDecision) &&
    isChannelResult(value.soundDecision) &&
    Array.isArray(value.segments) &&
    value.segments.every(isSegment)
  )
}

export function isResultDetail(value: unknown): value is ResultDetail {
  return (
    isResultEntryShape(value) &&
    ((value as unknown as Record<string, unknown>).assessment === null ||
      isPhoneAssessment((value as unknown as Record<string, unknown>).assessment))
  )
}

export function isFeedback(value: unknown): value is Feedback {
  return (
    isRecord(value) &&
    isNonEmptyString(value.feedbackId) &&
    typeof value.body === 'string' &&
    isCount(value.revision) &&
    typeof value.status === 'string' &&
    (value.publishedAt === null || typeof value.publishedAt === 'string') &&
    (value.replies === undefined ||
      (Array.isArray(value.replies) && value.replies.every(isFeedbackReply)))
  )
}

function isFeedbackReply(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.createdAt) &&
    (value.body === undefined || typeof value.body === 'string')
  )
}

export function isFeedbackList(value: unknown): value is { items: Feedback[] } {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isFeedback)
}

export function isMonthlyReport(value: unknown): value is MonthlyReport {
  return (
    isRecord(value) &&
    isUsageView(value.summary) &&
    Array.isArray(value.nextGoals) &&
    value.nextGoals.every(
      (goal) =>
        isRecord(goal) &&
        isNonEmptyString(goal.learnerId) &&
        typeof goal.alias === 'string' &&
        typeof goal.nextGoal === 'string',
    ) &&
    typeof value.notice === 'string'
  )
}

export function isReportExport(value: unknown): value is ReportExport {
  return isRecord(value) && isNonEmptyString(value.exportId) && typeof value.status === 'string'
}

export function isPlanChange(value: unknown): value is PlanChange {
  return (
    isRecord(value) &&
    typeof value.requestedPlan === 'string' &&
    isCount(value.revision) &&
    typeof value.status === 'string'
  )
}

export function isDeletionRequest(value: unknown): value is DeletionRequest {
  return (
    isRecord(value) && isNonEmptyString(value.deletionRequestId) && typeof value.status === 'string'
  )
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isExplanationSentence(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    typeof value.text === 'string' &&
    isStringArray(value.evidenceIds) &&
    typeof value.verification === 'string' &&
    (value.quotes === undefined ||
      (Array.isArray(value.quotes) &&
        value.quotes.every(
          (quote) =>
            isRecord(quote) &&
            typeof quote.evidenceId === 'string' &&
            typeof quote.text === 'string',
        )))
  )
}

export function isExplanation(value: unknown): value is Explanation {
  return (
    isRecord(value) &&
    isNonEmptyString(value.explanationId) &&
    isNonEmptyString(value.attemptId) &&
    typeof value.status === 'string' &&
    isCount(value.revision) &&
    isCount(value.generationCount) &&
    Array.isArray(value.sentences) &&
    value.sentences.every(isExplanationSentence) &&
    Array.isArray(value.evidence) &&
    value.evidence.every((item) => isRecord(item) && isNonEmptyString(item.chunk_id)) &&
    typeof value.fixedText === 'string' &&
    isStringArray(value.omittedSentenceIds)
  )
}

export function isFamilyPreview(value: unknown): value is FamilyPreview {
  return (
    isRecord(value) &&
    typeof value.institutionName === 'string' &&
    typeof value.alias === 'string' &&
    typeof value.expiresAt === 'string'
  )
}

export function isFamilyAccept(value: unknown): value is FamilyAccept {
  return (
    isRecord(value) &&
    isNonEmptyString(value.familyId) &&
    isNonEmptyString(value.learnerId) &&
    typeof value.consentRequired === 'boolean'
  )
}

export function isConsentView(value: unknown): value is ConsentView {
  return (
    isRecord(value) &&
    typeof value.policyVersion === 'string' &&
    isCount(value.revision) &&
    isRecord(value.choices) &&
    Object.values(value.choices).every((choice) => typeof choice === 'boolean')
  )
}

export function isDevicePairing(value: unknown): value is DevicePairing {
  return (
    isRecord(value) &&
    isNonEmptyString(value.pairingId) &&
    typeof value.code === 'string' &&
    /^\d{6}$/.test(value.code) &&
    typeof value.expiresAt === 'string' &&
    Number.isFinite(Date.parse(value.expiresAt))
  )
}

export function isPairingStatus(value: unknown): value is PairingStatus {
  return isRecord(value) && typeof value.status === 'string'
}

export function isPairingApproval(value: unknown): value is PairingApproval {
  return isRecord(value) && isNonEmptyString(value.pairingId) && typeof value.status === 'string'
}

export function isDeviceSession(value: unknown): value is DeviceSession {
  return (
    isRecord(value) &&
    isNonEmptyString(value.learnerId) &&
    typeof value.alias === 'string' &&
    isNonEmptyString(value.csrfToken)
  )
}

export function isLinkedDevice(value: unknown): value is LinkedDevice {
  if (!isRecord(value)) return false
  const device = value.device
  return (
    device === null ||
    (isRecord(device) &&
      typeof device.name === 'string' &&
      (device.linkedAt === undefined || typeof device.linkedAt === 'string') &&
      (device.lastSeenAt === undefined || typeof device.lastSeenAt === 'string'))
  )
}

export function isTaskView(value: unknown): value is TaskView {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.learnerId) &&
    typeof value.kind === 'string' &&
    typeof value.status === 'string' &&
    typeof value.revision === 'number' &&
    typeof value.createdAt === 'string' &&
    (value.assessmentKind === undefined || typeof value.assessmentKind === 'string') &&
    (value.catalogKeys === undefined || isStringArray(value.catalogKeys)) &&
    (value.contentIds === undefined || isStringArray(value.contentIds)) &&
    (value.completedContentIds === undefined || isStringArray(value.completedContentIds))
  )
}

export function isTaskList(value: unknown): value is TaskList {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isTaskView)
}
