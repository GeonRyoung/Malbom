import { createContext } from 'react'
import type { OrgContext } from '../api/types.ts'
import type { Role } from './roles.ts'

/** 역할 정보를 서버에서 불러오는 상태. idle은 로그인하지 않아 불러올 것이 없는 상태입니다. */
export type RoleStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface RoleState {
  /**
   * 지금 이 기기에서 쓰는 역할. 서버(`GET /me/context`)의 기관 소속·연결 이용자로 정하고,
   * 기관에도 가족에도 속하지 않은 계정이면 null입니다(기관 코드로 가입하는 화면으로 보냅니다).
   */
  role: Role | null
  status: RoleStatus
  /** 서버에서 받은 기관 소속과 연결 이용자. 불러오기 전이나 실패하면 null입니다. */
  deviceLearnerId: string | null
  context: OrgContext | null
  /** 개발 서버에서 역할을 바꿔 미리 봅니다(개발용 역할 스위처). 운영 빌드에서는 서버가 정한 역할만 씁니다. */
  setRole: (role: Role) => void
  /** 역할 정보를 서버에서 다시 불러옵니다(기관에 가입한 뒤, 불러오기에 실패했을 때). */
  reload: () => void
}

export const RoleContext = createContext<RoleState | null>(null)
