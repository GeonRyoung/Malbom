/**
 * 초대 메일 링크의 토큰을 이 탭에 잠시 기억합니다. 보호자가 초대를 수락하려고 로그인하거나 가입(메일 인증)하는 동안
 * 화면이 바뀌어도 토큰을 잃지 않게 하려는 것이고, 수락했거나 거절당하면(만료·사용됨) 바로 지웁니다.
 * 브라우저 저장소를 못 쓰는 환경에서는 기억하지 못하고, 그때는 메일의 링크를 다시 열면 됩니다.
 */
const KEY = 'malbom.familyInvite'
const ROLE_KEY = 'malbom.familyLastRole'

export function readPendingInvite(): string | null {
  try {
    return window.sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function savePendingInvite(token: string): void {
  try {
    window.sessionStorage.setItem(KEY, token)
  } catch {
    // 저장하지 못해도 이번 화면에서는 메모리의 토큰으로 계속합니다.
  }
}

export function clearPendingInvite(): void {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    // 지울 것이 없거나 저장소를 못 쓰는 경우입니다.
  }
}

export type FamilyRole = 'parent' | 'child'

/** "누가 쓰나요?"에서 마지막으로 고른 사람. 이 기기에 기억해 다음에 알려 줍니다. */
export function readLastFamilyRole(userId: string): FamilyRole | null {
  try {
    const value = window.localStorage.getItem(`${ROLE_KEY}.${userId}`)
    return value === 'parent' || value === 'child' ? value : null
  } catch {
    return null
  }
}

export function saveLastFamilyRole(userId: string, role: FamilyRole): void {
  try {
    window.localStorage.setItem(`${ROLE_KEY}.${userId}`, role)
  } catch {
    // 기억하지 못해도 선택은 그대로 진행됩니다.
  }
}
