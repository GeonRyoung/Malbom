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

/**
 * 백엔드(MalBom-was)의 `User.role`은 `member | content_admin`뿐이라 역할 정보가 아직 없습니다(#56).
 * 그동안은 이 값을 기본 역할로 쓰고, 시안 10(누가 쓰나요?)·11(누구예요?)이 구현되면 사용자가 고른 값을 저장합니다.
 */
export const DEFAULT_ROLE: Role = 'therapist'

/** 로그인 후 역할별 홈 */
export const ROLE_HOME: Record<Role, string> = {
  therapist: PATHS.therapistHome,
  parent: PATHS.parentHome,
  child: PATHS.kidHome,
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}
