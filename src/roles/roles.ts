import { PATHS } from '../routes/paths.ts'

/**
 * 서비스 안에서 화면과 기기를 나누는 역할(시안 사용자 플로우 문서 참고).
 * - therapist: 기관 치료사 (데스크탑)
 * - parent: 보호자 (모바일)
 * - child: 아이 (아이패드)
 */
export type Role = 'therapist' | 'parent' | 'child'

export const ROLES: readonly Role[] = ['therapist', 'parent', 'child']

export const ROLE_LABELS: Record<Role, string> = {
  therapist: '치료사',
  parent: '부모',
  child: '아이',
}

/** 로그인 후 역할별 홈 */
export const ROLE_HOME: Record<Role, string> = {
  therapist: PATHS.therapistHome,
  parent: PATHS.parentHome,
  child: PATHS.kidHome,
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}
