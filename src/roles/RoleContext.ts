import { createContext } from 'react'
import type { Role } from './roles.ts'

export interface RoleState {
  /** 지금 이 기기에서 쓰는 역할 */
  role: Role
  /** 역할을 바꿉니다. 사용자(계정)별로 이 기기에 기억합니다. */
  setRole: (role: Role) => void
}

export const RoleContext = createContext<RoleState | null>(null)
