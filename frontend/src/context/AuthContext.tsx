import React, { createContext, useContext, useEffect, useState } from 'react'
import { api, getStoredToken, setStoredToken } from '../api/client'
import type { UserSummary } from '../types'

interface AuthContextValue {
  user: UserSummary | null
  loading: boolean
  login: (username: string, password: string) => Promise<UserSummary>
  logout: () => void
  refreshMe: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserSummary | null>(null)
  const [loading, setLoading] = useState(true)

  const refreshMe = async () => {
    const token = getStoredToken()
    if (!token) {
      setUser(null)
      setLoading(false)
      return
    }
    try {
      const me = await api.getMe()
      setUser(me)
    } catch {
      setStoredToken(null)
      setUser(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refreshMe()
  }, [])

  const login = async (username: string, password: string) => {
    const res = await api.login(username, password)
    setStoredToken(res.access_token)
    setUser(res.user)
    return res.user
  }

  const logout = () => {
    setStoredToken(null)
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshMe }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
