import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getMe, login, logout } from '../api/auth.ts'
import { ApiError, clearCsrfToken, setUnauthorizedHandler } from '../api/client.ts'
import { resumeDevice } from '../api/familyConnection.ts'
import type { User } from '../api/types.ts'
import { AuthContext, type AuthState, type AuthStatus } from './AuthContext.ts'

interface Session {
  status: AuthStatus
  user: User | null
  deviceLearnerId?: string
}

const LOADING: Session = { status: 'loading', user: null }
const SIGNED_OUT: Session = { status: 'unauthenticated', user: null }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(LOADING)

  // 새로고침해도 로그인이 유지되도록 서버 세션(쿠키)으로 상태를 복원합니다.
  useEffect(() => {
    const controller = new AbortController()
    async function restore(): Promise<Session> {
      try {
        const user = await getMe(controller.signal)
        return { status: 'authenticated', user }
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'DEVICE_ACCESS_DENIED') throw error
        const device = await resumeDevice(controller.signal)
        return { status: 'authenticated', user: null, deviceLearnerId: device.learnerId }
      }
    }
    restore().then(
      (restored) => { if (!controller.signal.aborted) setSession(restored) },
      () => { if (!controller.signal.aborted) setSession(SIGNED_OUT) },
    )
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

  const clearSession = useCallback(() => {
    clearCsrfToken()
    setSession(SIGNED_OUT)
  }, [])

  const updateUser = useCallback((user: User) => {
    setSession((current) =>
      current.status === 'authenticated' ? { status: 'authenticated', user } : current,
    )
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      status: session.status,
      user: session.user,
      deviceLearnerId: session.deviceLearnerId,
      isAuthenticated: session.status === 'authenticated',
      signIn,
      signOut,
      clearSession,
      updateUser,
    }),
    [session, signIn, signOut, clearSession, updateUser],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
