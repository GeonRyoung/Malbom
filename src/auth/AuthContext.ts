import { createContext } from 'react'
import type { User } from '../api/types.ts'

/** loading: 새로고침 직후 서버에서 로그인 상태를 확인하는 중 */
export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'

export interface AuthState {
  status: AuthStatus
  user: User | null
  deviceLearnerId?: string
  isAuthenticated: boolean
  /** 로그인에 실패하면 ApiError를 던집니다. */
  signIn: (email: string, password: string) => Promise<User>
  /** 서버 응답과 상관없이 이 브라우저에서는 로그아웃 처리합니다. */
  signOut: () => Promise<void>
  /** 서버가 이미 세션을 끝낸 경우(예: 계정 삭제)에 로그아웃 요청 없이 이 브라우저의 로그인 상태만 지웁니다. */
  clearSession: () => void
  /** 프로필을 수정한 뒤 서버가 돌려준 최신 사용자 정보로 바꿉니다. */
  updateUser: (user: User) => void
}

export const AuthContext = createContext<AuthState | null>(null)
