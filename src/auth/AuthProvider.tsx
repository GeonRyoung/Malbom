import { useMemo, useState, type ReactNode } from 'react'
import { AuthContext } from './AuthContext.ts'

/**
 * 보호 라우트가 사용할 임시 로그인 상태입니다.
 * 토큰 저장, 만료 처리, 서버 연동은 #6(API 클라이언트와 인증 상태 관리)에서 교체합니다.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false)

  const value = useMemo(
    () => ({
      isAuthenticated,
      signIn: () => setIsAuthenticated(true),
      signOut: () => setIsAuthenticated(false),
    }),
    [isAuthenticated],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
