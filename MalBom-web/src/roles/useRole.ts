import { useContext } from 'react'
import { RoleContext } from './RoleContext.ts'

export function useRole() {
  const context = useContext(RoleContext)
  if (!context) {
    throw new Error('useRole은 RoleProvider 안에서만 사용할 수 있습니다.')
  }
  return context
}
