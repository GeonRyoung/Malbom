import { apiRequest, apiRequestVoid, apiRequestWithEtag } from './client.ts'
import { isPracticeStatistics, isUser } from './guards.ts'
import type { PracticeStatistics, User } from './types.ts'

/**
 * 기간(from~to, 양 끝 포함, Asia/Seoul 날짜 YYYY-MM-DD)의 연습량 합계와 일별 수치를 가져옵니다.
 * 기간이 올바르지 않으면 422(`DATE_RANGE_INVALID`)입니다.
 */
export function getPracticeStatistics(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<PracticeStatistics> {
  const query = new URLSearchParams({ from, to })
  return apiRequest(`/users/me/practice-statistics?${query}`, {
    signal,
    validate: isPracticeStatistics,
  })
}

/**
 * 비밀번호를 바꿉니다(204). 현재 비밀번호가 틀리면 403(`CURRENT_PASSWORD_INVALID`),
 * 새 비밀번호가 현재와 같거나 차단 목록에 있으면 422(`PASSWORD_NOT_ALLOWED`)입니다.
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequestVoid('/users/me/password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  })
}

/**
 * 계정과 개인 학습 데이터를 영구 삭제합니다(204). 현재 비밀번호가 틀리면 403(`CURRENT_PASSWORD_INVALID`)입니다. 서버가 확인 문구 `DELETE`를 요구하므로
 * 화면의 "위 내용을 확인했어요" 동의가 이 값에 해당합니다.
 */
export async function deleteAccount(currentPassword: string): Promise<void> {
  await apiRequestVoid('/users/me/deletion', {
    method: 'POST',
    body: { currentPassword, confirmation: 'DELETE' },
  })
}

/** 프로필과 그 시점의 ETag. 프로필을 수정할 때 ETag를 If-Match로 보냅니다. */
export interface ProfileSnapshot {
  user: User
  etag: string | null
}

/** 수정 전에 최신 프로필과 ETag를 가져옵니다. */
export async function getProfile(signal?: AbortSignal): Promise<ProfileSnapshot> {
  const { data, etag } = await apiRequestWithEtag('/users/me', { signal, validate: isUser })
  return { user: data, etag }
}

/**
 * 표시 이름을 바꿉니다. If-Match가 없으면 428(`PRECONDITION_REQUIRED`),
 * 그 사이 다른 곳에서 프로필이 바뀌었으면 412(`REVISION_MISMATCH`)입니다.
 * 수정된 프로필과 새 ETag를 돌려줍니다.
 */
export async function updateDisplayName(
  displayName: string,
  etag: string,
): Promise<ProfileSnapshot> {
  const { data, etag: nextEtag } = await apiRequestWithEtag('/users/me', {
    method: 'PATCH',
    body: { displayName },
    headers: { 'If-Match': etag },
    validate: isUser,
  })
  return { user: data, etag: nextEtag }
}

/**
 * 현재 약관·개인정보 처리방침에 다시 동의합니다(204). 보낸 버전이 그사이 바뀌었으면
 * 409(`POLICY_VERSION_MISMATCH`)이니 최신 약관을 다시 받아 동의를 받아야 합니다.
 */
export async function acceptPolicies(termsVersion: string, privacyVersion: string): Promise<void> {
  await apiRequestVoid('/users/me/policy-consents', {
    method: 'POST',
    body: { termsVersion, privacyVersion, termsAccepted: true, privacyAccepted: true },
  })
}
