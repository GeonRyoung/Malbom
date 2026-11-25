import { useLocation } from 'react-router'
import { PATHS } from './paths'

export const FAMILY_AUTH = {
  login: '/family/login',
  signup: '/family/signup',
  verifyEmail: '/family/verify-email',
  forgotPassword: '/family/forgot-password',
  resetPassword: '/family/reset-password',
} as const

export function useFamilyEntry() {
  const { pathname } = useLocation()
  return pathname === PATHS.familyInvitation || pathname.startsWith('/family/') ||
    pathname === PATHS.parentHome || pathname.startsWith('/parent/') ||
    window.location.origin === import.meta.env.VITE_FAMILY_ORIGIN
}

export function useAuthPaths() {
  return useFamilyEntry() ? FAMILY_AUTH : PATHS
}
