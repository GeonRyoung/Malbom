import { apiRequest, apiRequestBlob, apiRequestVoid } from './client.ts'
import {
  isAssignmentCreated,
  isDeletionRequest,
  isFamilyInvite,
  isFamilyInviteList,
  isOrgContext,
  isOrgJoin,
  isOrgLearner,
  isOrgLearnerList,
  isMonthlyReport,
  isOrgSubscription,
  isPlanChange,
  isReportExport,
  isUsageView,
} from './guards.ts'
import type {
  AssignmentCreated,
  AssignmentRequest,
  DeletionRequest,
  DeletionScope,
  FamilyInvite,
  InviteRequest,
  LearningPlanChange,
  OrgContext,
  OrgJoin,
  OrgLearner,
  MonthlyReport,
  OrgSubscription,
  PlanChange,
  ReportExport,
  ReportExportRequest,
  UsageView,
} from './types.ts'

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

/** 이용자 한 명(내가 담당하거나 내가 기관 관리자인 이용자). */
export function getLearner(learnerId: string, signal?: AbortSignal): Promise<OrgLearner> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}`, {
    signal,
    validate: isOrgLearner,
  })
}

/**
 * 이용자의 학습 단계·단위·결과 공유를 바꿉니다. `revision`은 화면이 가진 이용자의 revision이고,
 * 그사이 다른 곳에서 바뀌었으면 서버가 거절합니다. 바꾼 이용자를 돌려줍니다(새 revision 포함).
 * 서버는 보낸 필드만 합치므로 단위(unit)를 지우는 방법은 없습니다.
 */
export function updateLearningPlan(
  learnerId: string,
  change: LearningPlanChange,
): Promise<OrgLearner> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/learning-plan`, {
    method: 'PATCH',
    body: change,
    validate: isOrgLearner,
  })
}

/** 이용자 한 명의 기간(from~to) 연습 횟수. 기관 통계와 같은 모양입니다. */
export function getLearnerStatistics(
  learnerId: string,
  range: { from: string; to: string },
  signal?: AbortSignal,
): Promise<UsageView> {
  const query = new URLSearchParams(range)
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/statistics?${query}`, {
    signal,
    validate: isUsageView,
  })
}

/**
 * 보호자(또는 성인 이용자)를 초대합니다(201). 이용자가 "초대 중"(invited) 상태로 만들어지고 초대는 2일간 유효합니다.
 * `idempotencyKey`(UUID v4)는 필수이고, 같은 키로 다시 보내면 새로 만들지 않고 같은 결과를 돌려줍니다(24시간).
 */
export function inviteFamily(
  institutionId: string,
  request: InviteRequest,
  idempotencyKey: string,
): Promise<FamilyInvite> {
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/invitations`, {
    method: 'POST',
    body: request,
    headers: { 'Idempotency-Key': idempotencyKey },
    validate: isFamilyInvite,
  })
}

/** 내가 담당하는 이용자의 초대 목록 */
export async function listFamilyInvitations(
  institutionId: string,
  signal?: AbortSignal,
): Promise<FamilyInvite[]> {
  const { items } = await apiRequest(
    `/institutions/${encodeURIComponent(institutionId)}/invitations`,
    { signal, validate: isFamilyInviteList },
  )
  return items
}

/** 응답을 기다리는 초대를 다시 보냅니다(202). 유효 기간이 다시 2일로 늘어납니다. 이미 쓰였거나 취소된 초대면 409입니다. */
export function resendFamilyInvitation(invitationId: string): Promise<FamilyInvite> {
  return apiRequest(`/invitations/${encodeURIComponent(invitationId)}/resend`, {
    method: 'POST',
    validate: isFamilyInvite,
  })
}

/** 응답을 기다리는 초대를 취소합니다(204). 이용자는 "보관됨"이 됩니다. */
export function cancelFamilyInvitation(invitationId: string): Promise<void> {
  return apiRequestVoid(`/invitations/${encodeURIComponent(invitationId)}`, { method: 'DELETE' })
}

/**
 * 이용자에게 가정 연습 과제를 배정합니다(201). 배정하면 이용자 기기의 "오늘의 학습"에 나타나고, 완료 보상은 스티커 1장입니다.
 * `idempotencyKey`(UUID v4)는 필수이고, 같은 키로 다시 보내면 새로 만들지 않고 같은 결과를 돌려줍니다(24시간).
 * 이용 중(active)인 이용자만 받을 수 있고(아니면 409 ASSIGNMENT_TARGET_INVALID), 콘텐츠는 게시된 것만 됩니다(아니면 422 CONTENT_INVALID).
 */
export function createAssignment(
  learnerId: string,
  request: AssignmentRequest,
  idempotencyKey: string,
): Promise<AssignmentCreated> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/assignments`, {
    method: 'POST',
    body: request,
    headers: { 'Idempotency-Key': idempotencyKey },
    validate: isAssignmentCreated,
  })
}

/** 기관의 월별 결과 보고서(`month`는 YYYY-MM). 기관 관리자만 볼 수 있습니다(아니면 403). */
export function getMonthlyReport(
  institutionId: string,
  month: string,
  signal?: AbortSignal,
): Promise<MonthlyReport> {
  const query = new URLSearchParams({ month })
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/reports/monthly?${query}`, {
    signal,
    validate: isMonthlyReport,
  })
}

/**
 * 월별 보고서 내보내기를 요청합니다(202). 만든 뒤 15분 안에 downloadReportExport로 받아야 합니다(지나면 410).
 * `idempotencyKey`(UUID v4)로 같은 요청을 다시 보내도 새로 만들지 않습니다(24시간).
 */
export function createReportExport(
  institutionId: string,
  request: ReportExportRequest,
  idempotencyKey: string,
): Promise<ReportExport> {
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/report-exports`, {
    method: 'POST',
    body: request,
    headers: { 'Idempotency-Key': idempotencyKey },
    validate: isReportExport,
  })
}

/** 만든 보고서(CSV) 파일을 받습니다. */
export function downloadReportExport(exportId: string): Promise<Blob> {
  return apiRequestBlob(`/report-exports/${encodeURIComponent(exportId)}/file`)
}

/**
 * 요금제 변경을 요청합니다. 바로 바뀌는 것이 아니라 요청이 접수되는 것이고, `revision`은 구독 조회에서 받은 값입니다
 * (그사이 바뀌었으면 412 REVISION_MISMATCH).
 */
export function requestPlanChange(
  institutionId: string,
  change: { requestedPlan: string; revision: number },
): Promise<PlanChange> {
  return apiRequest(`/institutions/${encodeURIComponent(institutionId)}/subscription`, {
    method: 'PATCH',
    body: change,
    validate: isPlanChange,
  })
}

/** 이용자를 보관(archived)하거나 다시 사용 중(active)으로 되돌립니다. 기관 관리자만 할 수 있습니다. */
export function setLearnerLifecycle(
  learnerId: string,
  change: { status: 'active' | 'archived'; revision: number },
): Promise<OrgLearner> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/lifecycle`, {
    method: 'PATCH',
    body: change,
    validate: isOrgLearner,
  })
}

/**
 * 이용자의 기록 삭제를 요청합니다(202). 바로 지워지는 것이 아니라 접수되고, 이용자는 "삭제 요청 중"이 되며 이용자 기기 연결이 끊깁니다.
 * 기관 관리자만 할 수 있습니다.
 */
export function requestLearnerDeletion(
  institutionId: string,
  learnerId: string,
  scope: DeletionScope,
): Promise<DeletionRequest> {
  return apiRequest(
    `/institutions/${encodeURIComponent(institutionId)}/learners/${encodeURIComponent(learnerId)}`,
    { method: 'DELETE', body: { scope, confirmation: true }, validate: isDeletionRequest },
  )
}
