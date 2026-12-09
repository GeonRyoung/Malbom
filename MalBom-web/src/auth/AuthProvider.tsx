import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getMe, login, logout } from '../api/auth.ts'
import { ApiError, clearCsrfToken, setUnauthorizedHandler } from '../api/client.ts'
import { resumeDeviceSession } from '../api/devices.ts'
import type { User } from '../api/types.ts'
import { AuthContext, type AuthState, type AuthStatus } from './AuthContext.ts'

interface Session {
  status: AuthStatus
  user: User | null
  deviceLearnerId: string | null
  deviceAlias: string | null
}

const LOADING: Session = { status: 'loading', user: null, deviceLearnerId: null, deviceAlias: null }
const SIGNED_OUT: Session = {
  status: 'unauthenticated',
  user: null,
  deviceLearnerId: null,
  deviceAlias: null,
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(LOADING)

  // 새로고침해도 로그인이 유지되도록 서버 세션(쿠키)으로 상태를 복원합니다.
  useEffect(() => {
    const controller = new AbortController()
    async function restore(): Promise<Session> {
      try {
        const user = await getMe(controller.signal)
        return { status: 'authenticated', user, deviceLearnerId: null, deviceAlias: null }
      } catch (error) {
        // 연결된 아이 기기는 사용자 정보를 읽지 못하게 막혀 있어서, 기기 쿠키로 아이 기기 세션을 이어 받습니다.
        if (!(error instanceof ApiError) || error.code !== 'DEVICE_ACCESS_DENIED') throw error
        const device = await resumeDeviceSession(controller.signal)
        return {
          status: 'authenticated',
          user: null,
          deviceLearnerId: device.learnerId,
          deviceAlias: device.alias,
        }
      }
    }
    restore().then(
      (restored) => {
        if (!controller.signal.aborted) setSession(restored)
      },
      (error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        if (!controller.signal.aborted) setSession(SIGNED_OUT)
      },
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
    setSession({ status: 'authenticated', user, deviceLearnerId: null, deviceAlias: null })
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
    setSession((current) => (current.status === 'authenticated' ? { ...current, user } : current))
  }, [])

  const startDeviceSession = useCallback((learnerId: string, alias: string) => {
    setSession({
      status: 'authenticated',
      user: null,
      deviceLearnerId: learnerId,
      deviceAlias: alias,
    })
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      status: session.status,
      user: session.user,
      deviceLearnerId: session.deviceLearnerId,
      deviceAlias: session.deviceAlias,
      isAuthenticated: session.status === 'authenticated',
      signIn,
      signOut,
      clearSession,
      updateUser,
      startDeviceSession,
    }),
    [session, signIn, signOut, clearSession, updateUser, startDeviceSession],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
