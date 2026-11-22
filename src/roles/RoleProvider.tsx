import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/useAuth.ts'
import { RoleContext, type RoleState } from './RoleContext.ts'
import { DEFAULT_ROLE, isRole, type Role } from './roles.ts'

function storageKey(userId: string) {
  return `malbom.role.${userId}`
}

/** 브라우저 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 기본 역할로 동작합니다. */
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
 * 로그인한 사용자의 역할을 제공합니다. 역할은 계정과 기기에 묶어 기억합니다(부모 휴대폰과 아이 아이패드가
 * 같은 가족 계정을 쓰므로 기기마다 따로 고릅니다). 백엔드가 역할을 내려주면 이 곳에서 읽어 오도록 바꿉니다(#56).
 */
export function RoleProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  // 저장소 값이 바뀌었음을 알려 다시 읽게 하는 카운터
  const [version, setVersion] = useState(0)

  const role = useMemo(
    () => readStoredRole(userId) ?? DEFAULT_ROLE,
    // version은 setRole 뒤에 저장소를 다시 읽기 위한 값입니다.
    // oxlint-disable-next-line react/exhaustive-deps
    [userId, version],
  )

  const setRole = useCallback(
    (next: Role) => {
      if (userId) writeStoredRole(userId, next)
      setVersion((count) => count + 1)
    },
    [userId],
  )

  const value = useMemo<RoleState>(() => ({ role, setRole }), [role, setRole])

  return <RoleContext value={value}>{children}</RoleContext>
}
