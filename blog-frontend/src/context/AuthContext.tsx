import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, getStoredToken, setStoredToken } from '../api'
import type { BlogProfile, UserSummary } from '../types'

interface AuthContextValue {
  user: UserSummary | null
  myProfile: BlogProfile | null
  profileLoading: boolean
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
  profileLoading: true,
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

  const [profileLoading, setProfileLoading] = useState(false)
  const profileRequest = useRef(0)

  const refreshMyProfile = useCallback(async () => {
    const request = ++profileRequest.current
    setProfileLoading(true)
    try {
      const profile = getStoredToken() ? await api.getMyBlogProfile() : null
      if (request === profileRequest.current) setMyProfile(profile)
    } catch {
      if (request === profileRequest.current) setMyProfile(null)
    } finally {
      if (request === profileRequest.current) setProfileLoading(false)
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
      await refreshMyProfile()
    } catch {
      setStoredToken(null)
      setUser(null)
      setMyProfile(null)
    } finally {
      setLoading(false)
    }
  }, [refreshMyProfile])

  useEffect(() => {
    void refreshMe()
  }, [refreshMe])

  const login = async (username: string, password: string) => {
    const res = await api.login(username, password)
    setStoredToken(res.access_token)
    setUser(res.user)
    setMyProfile(null)
    await refreshMyProfile()
  }

  const logout = () => {
    ++profileRequest.current
    setProfileLoading(false)
    setStoredToken(null)
    setUser(null)
    setMyProfile(null)
  }

  return (
    <AuthContext.Provider
      value={{ user, myProfile, profileLoading: loading || profileLoading, loading, login, logout, refreshMe, refreshMyProfile, setMyProfile }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
