import { apiRequest, apiRequestVoid } from './client.ts'
import { isPracticeStatistics } from './guards.ts'
import type { PracticeStatistics } from './types.ts'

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
 * 비밀번호를 바꿉니다(204). 현재 비밀번호가 틀리면 422(`VALIDATION_ERROR`),
 * 새 비밀번호가 현재와 같거나 차단 목록에 있으면 422(`PASSWORD_NOT_ALLOWED`)입니다.
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequestVoid('/users/me/password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  })
}

/**
 * 계정과 개인 학습 데이터를 영구 삭제합니다(204). 서버가 확인 문구 `DELETE`를 요구하므로
 * 화면의 "위 내용을 확인했어요" 동의가 이 값에 해당합니다.
 */
export async function deleteAccount(currentPassword: string): Promise<void> {
  await apiRequestVoid('/users/me/deletion', {
    method: 'POST',
    body: { currentPassword, confirmation: 'DELETE' },
  })
}
