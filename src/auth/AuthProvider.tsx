import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getMe, login, logout } from '../api/auth.ts'
import { setUnauthorizedHandler } from '../api/client.ts'
import type { User } from '../api/types.ts'
import { AuthContext, type AuthState, type AuthStatus } from './AuthContext.ts'

interface Session {
  status: AuthStatus
  user: User | null
}

const LOADING: Session = { status: 'loading', user: null }
const SIGNED_OUT: Session = { status: 'unauthenticated', user: null }

// 서버 없이 보호 화면을 볼 때 쓰는 개발용 사용자입니다. 개발 모드 빌드에만 포함됩니다.
const DEV_USER: User = {
  id: '00000000-0000-4000-8000-000000000000',
  email: 'dev@example.com',
  displayName: '개발용',
  role: 'member',
  emailVerified: true,
  preferences: { largeText: false, highContrast: false, reducedMotion: false },
  policyConsentRequired: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  revision: 1,
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(LOADING)

  // 새로고침해도 로그인이 유지되도록 서버 세션(쿠키)으로 상태를 복원합니다.
  useEffect(() => {
    const controller = new AbortController()
    getMe(controller.signal)
      .then((user) => setSession({ status: 'authenticated', user }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setSession(SIGNED_OUT)
      })
    return () => controller.abort()
  }, [])

  // 연습 중 세션이 만료되면(401) 로그아웃 상태로 돌리고, 보호 라우트가 로그인 화면으로 보냅니다.
  useEffect(() => {
    setUnauthorizedHandler(() => setSession(SIGNED_OUT))
    return () => setUnauthorizedHandler(null)
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const user = await login(email, password)
    setSession({ status: 'authenticated', user })
    return user
  }, [])

  const signOut = useCallback(async () => {
    try {
      await logout()
    } finally {
      setSession(SIGNED_OUT)
    }
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      status: session.status,
      user: session.user,
      isAuthenticated: session.status === 'authenticated',
      signIn,
      signOut,
      devSignIn: import.meta.env.DEV
        ? () => setSession({ status: 'authenticated', user: DEV_USER })
        : undefined,
    }),
    [session, signIn, signOut],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
