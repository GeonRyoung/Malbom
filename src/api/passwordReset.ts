import { apiRequest, apiRequestVoid } from './client.ts'
import { isAcceptedResponse } from './guards.ts'

/**
 * 비밀번호 재설정 메일을 요청합니다(202).
 * 서버는 없는 계정·미인증 계정·발송 제한이어도 같은 응답을 주므로, 성공해도 메일이 도착한다고 단정하지 않습니다.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await apiRequest('/auth/password-resets', {
    method: 'POST',
    body: { email },
    validate: isAcceptedResponse,
  })
}

/**
 * 메일 링크의 토큰과 새 비밀번호로 재설정을 마칩니다(204).
 * 자동으로 로그인되지 않으며, 서버는 모든 기기의 세션을 폐기합니다.
 */
export async function confirmPasswordReset(token: string, newPassword: string): Promise<void> {
  await apiRequestVoid('/auth/password-resets/confirm', {
    method: 'POST',
    body: { token, newPassword },
  })
}
