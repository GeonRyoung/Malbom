import { createContext } from 'react'
import type { User } from '../api/types.ts'

/** loading: 새로고침 직후 서버에서 로그인 상태를 확인하는 중 */
export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'

export interface AuthState {
  status: AuthStatus
  /** 로그인한 사용자. 아이 기기(연결 코드로 연결한 아이패드)로 이어 쓰는 중이면 null입니다. */
  user: User | null
  /** 아이 기기로 연결돼 있으면 연결된 이용자의 번호, 아니면 null */
  deviceLearnerId: string | null
  /** 아이 기기로 연결돼 있으면 연결된 이용자의 이름(별칭), 아니면 null */
  deviceAlias: string | null
  isAuthenticated: boolean
  /** 로그인에 실패하면 ApiError를 던집니다. */
  signIn: (email: string, password: string) => Promise<User>
  /** 서버 응답과 상관없이 이 브라우저에서는 로그아웃 처리합니다. */
  signOut: () => Promise<void>
  /** 서버가 이미 세션을 끝낸 경우(예: 계정 삭제)에 로그아웃 요청 없이 이 브라우저의 로그인 상태만 지웁니다. */
  clearSession: () => void
  /** 연결 코드로 아이 기기 연결을 마쳤을 때, 이 브라우저를 그 이용자의 아이 기기로 바꿉니다. */
  startDeviceSession: (learnerId: string, alias: string) => void
  /** 프로필을 수정한 뒤 서버가 돌려준 최신 사용자 정보로 바꿉니다. */
  updateUser: (user: User) => void
}

export const AuthContext = createContext<AuthState | null>(null)
