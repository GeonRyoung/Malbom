import { createContext } from 'react'

export interface AuthState {
  isAuthenticated: boolean
  signIn: () => void
  signOut: () => void
}

export const AuthContext = createContext<AuthState | null>(null)
