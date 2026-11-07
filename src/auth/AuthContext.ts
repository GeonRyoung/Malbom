import { createContext } from 'react'
import type { User } from '../api/types.ts'

/** loading: 새로고침 직후 서버에서 로그인 상태를 확인하는 중 */
export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'

export interface AuthState {
  status: AuthStatus
  user: User | null
  isAuthenticated: boolean
  /** 로그인에 실패하면 ApiError를 던집니다. */
  signIn: (email: string, password: string) => Promise<User>
  /** 서버 응답과 상관없이 이 브라우저에서는 로그아웃 처리합니다. */
  signOut: () => Promise<void>
  /** 개발 모드에서만 존재하는 임시 로그인. 서버 없이 보호 화면을 볼 때 씁니다. */
  devSignIn?: () => void
}

export const AuthContext = createContext<AuthState | null>(null)
