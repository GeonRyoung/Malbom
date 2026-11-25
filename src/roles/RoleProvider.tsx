import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, apiRequest, clearCsrfToken } from '../api/client.ts'
import { getInstitutionContext } from '../api/institution.ts'
import type { OrgContext } from '../api/types.ts'
import { useAuth } from '../auth/useAuth.ts'
import { RoleContext, type RoleState, type RoleStatus } from './RoleContext.ts'
import { isRole, type Role } from './roles.ts'

function storageKey(userId: string) {
  return `malbom.role.${userId}`
}

/** 브라우저 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 기억한 역할 없이 동작합니다. */
function readStoredRole(userId: string | null): Role | null {
  if (!userId) return null
  try {
    const value = window.localStorage.getItem(storageKey(userId))
    return isRole(value) ? value : null
  } catch {
    return null
  }
}

function writeStoredRole(userId: string, role: Role) {
  try {
    window.localStorage.setItem(storageKey(userId), role)
  } catch {
    // 저장하지 못해도 이번 화면에서는 바뀐 역할로 동작합니다.
  }
}

/**
 * 서버가 알려 준 소속으로 이 계정이 가질 수 있는 역할 목록.
 * 기관 소속이 있으면 치료사, 연결된 이용자가 있으면 보호자(부모 휴대폰 · 아이 아이패드)입니다.
 */
function availableRoles(context: OrgContext): Role[] {
  const roles: Role[] = []
  if (context.memberships.length > 0) roles.push('therapist')
  if (context.familyLearners.length > 0) roles.push('parent', 'child')
  return roles
}

type Load =
  { userId: string; status: 'ready'; context: OrgContext } | { userId: string; status: 'device'; learnerId: string } | { userId: string; status: 'error' }

/**
 * 로그인한 사용자의 역할을 제공합니다. 역할은 서버의 `GET /me/context`로 정합니다(#56, #38).
 * - 기관 소속(치료사)만 있으면 치료사, 연결된 이용자(보호자)만 있으면 부모
 * - 둘 다 있으면 이 기기에 기억한 역할을 쓰고, 기억한 것이 없으면 치료사
 * - 아무 소속도 없으면 null(기관 코드로 가입하는 화면으로 보냅니다)
 * 개발 서버에서는 개발용 역할 스위처로 서버와 상관없이 역할을 바꿔 미리 볼 수 있습니다.
 */
export function RoleProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [load, setLoad] = useState<Load | null>(null)
  const [attempt, setAttempt] = useState(0)
  // 저장소 값이 바뀌었음을 알려 다시 읽게 하는 카운터
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    async function loadRole(userId: string) {
      try {
        const context = await getInstitutionContext(controller.signal)
        if (!controller.signal.aborted) setLoad({ userId, status: 'ready', context })
      } catch (error) {
        // Bound devices cannot read /me/context. The WAS resume response confirms the actor.
        if (controller.signal.aborted || !(error instanceof ApiError) || error.code !== 'DEVICE_ACCESS_DENIED') throw error
        const device = await apiRequest('/device-sessions/resume', {
          method: 'POST',
          signal: controller.signal,
          validate: (value): value is { learnerId: string; alias: string; csrfToken: string } =>
            !!value && typeof value === 'object' &&
            'learnerId' in value && typeof value.learnerId === 'string' && !!value.learnerId &&
            'alias' in value && typeof value.alias === 'string' &&
            'csrfToken' in value && typeof value.csrfToken === 'string' && !!value.csrfToken,
        })
        clearCsrfToken() // Resume can rotate the access cookie.
        if (!controller.signal.aborted) setLoad({ userId, status: 'device', learnerId: device.learnerId })
      }
    }
    loadRole(userId)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setLoad({ userId, status: 'error' })
      })
    return () => controller.abort()
  }, [userId, attempt])

  // 다른 계정의 불러오기 결과는 쓰지 않습니다.
  const current = load && load.userId === userId ? load : null
  const status: RoleStatus = !userId ? 'idle' : (current?.status === 'device' ? 'ready' : current?.status ?? 'loading')
  const context = current?.status === 'ready' ? current.context : null

  const role = useMemo<Role | null>(() => {
    if (current?.status === 'device') return 'child'
    const stored = readStoredRole(userId)
    // 개발 서버에서는 기억한 역할(역할 스위처)을 서버 소속과 상관없이 따릅니다.
    if (import.meta.env.DEV && stored) return stored
    if (!context) return null
    const roles = availableRoles(context)
    return stored && roles.includes(stored) ? stored : (roles[0] ?? null)
    // version은 setRole 뒤에 저장소를 다시 읽기 위한 값입니다.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [userId, context, current, version])

  const setRole = useCallback(
    (next: Role) => {
      if (userId) writeStoredRole(userId, next)
      setVersion((count) => count + 1)
    },
    [userId],
  )

  const reload = useCallback(() => {
    setLoad(null)
    setAttempt((count) => count + 1)
  }, [])

  const deviceLearnerId = current?.status === 'device' ? current.learnerId : null
  const value = useMemo<RoleState>(
    () => ({ role, status, context, deviceLearnerId, setRole, reload }),
    [role, status, context, deviceLearnerId, setRole, reload],
  )

  return <RoleContext value={value}>{children}</RoleContext>
}
