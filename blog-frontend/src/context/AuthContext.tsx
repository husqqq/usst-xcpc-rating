import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, getStoredToken, setStoredToken } from '../api'
import type { BlogProfile, UserSummary } from '../types'

interface AuthContextValue {
  user: UserSummary | null
  myProfile: BlogProfile | null
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  logout: () => void
  refreshMe: () => Promise<void>
  refreshMyProfile: () => Promise<void>
  setMyProfile: (profile: BlogProfile | null) => void
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  myProfile: null,
  loading: true,
  login: async () => {},
  logout: () => {},
  refreshMe: async () => {},
  refreshMyProfile: async () => {},
  setMyProfile: () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserSummary | null>(null)
  const [myProfile, setMyProfile] = useState<BlogProfile | null>(null)
  const [loading, setLoading] = useState(true)

  const refreshMyProfile = useCallback(async () => {
    if (!getStoredToken()) {
      setMyProfile(null)
      return
    }
    try {
      const p = await api.getMyBlogProfile()
      setMyProfile(p)
    } catch {
      // ignore if profile endpoint not yet ready
    }
  }, [])

  const refreshMe = useCallback(async () => {
    if (!getStoredToken()) {
      setUser(null)
      setMyProfile(null)
      setLoading(false)
      return
    }
    try {
      const me = await api.getMe()
      setUser(me)
      try {
        const p = await api.getMyBlogProfile()
        setMyProfile(p)
      } catch {
        setMyProfile(null)
      }
    } catch {
      setStoredToken(null)
      setUser(null)
      setMyProfile(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshMe()
  }, [refreshMe])

  const login = async (username: string, password: string) => {
    const res = await api.login(username, password)
    setStoredToken(res.access_token)
    setUser(res.user)
    try {
      const p = await api.getMyBlogProfile()
      setMyProfile(p)
    } catch {
      setMyProfile(null)
    }
  }

  const logout = () => {
    setStoredToken(null)
    setUser(null)
    setMyProfile(null)
  }

  return (
    <AuthContext.Provider
      value={{ user, myProfile, loading, login, logout, refreshMe, refreshMyProfile, setMyProfile }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
