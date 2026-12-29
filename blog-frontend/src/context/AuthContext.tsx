import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, getStoredToken, setStoredToken } from '../api'
import type { BlogProfile, UserSummary } from '../types'

interface AuthContextValue {
  user: UserSummary | null
  myProfile: BlogProfile | null
  profileLoading: boolean
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  updateUser: (user: UserSummary) => void
  logout: () => void
  refreshMe: () => Promise<void>
  refreshMyProfile: () => Promise<void>
  setMyProfile: (profile: BlogProfile | null) => void
  sessionVersion: number
  avatarUploading: boolean
  uploadAvatar: (file: File) => Promise<UserSummary | null>
  getSessionVersion: () => number
  applyProfileForSession: (profile: BlogProfile, sessionVersion: number) => boolean
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  myProfile: null,
  profileLoading: true,
  loading: true,
  login: async () => {},
  updateUser: () => {},
  logout: () => {},
  refreshMe: async () => {},
  refreshMyProfile: async () => {},
  setMyProfile: () => {},
  sessionVersion: 0,
  avatarUploading: false,
  uploadAvatar: async () => null,
  getSessionVersion: () => 0,
  applyProfileForSession: () => false,
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserSummary | null>(null)
  const [myProfile, setMyProfile] = useState<BlogProfile | null>(null)
  const [loading, setLoading] = useState(true)

  const [profileLoading, setProfileLoading] = useState(false)
  const [sessionVersion, setSessionVersion] = useState(0)
  const sessionVersionRef = useRef(0)
  const authAttemptRef = useRef(0)
  const loginAttemptRef = useRef(0)
  const activeUserIdRef = useRef<number | null>(null)
  const profileRequest = useRef(0)
  const avatarUploadingSessionsRef = useRef(new Set<number>())
  const [, setAvatarTick] = useState(0)
  const avatarUploading = avatarUploadingSessionsRef.current.has(sessionVersion)

  const bumpSessionVersion = useCallback(() => {
    const next = ++sessionVersionRef.current
    setSessionVersion(next)
    return next
  }, [])

  const getSessionVersion = useCallback(() => sessionVersionRef.current, [])

  const uploadAvatar = useCallback(async (file: File): Promise<UserSummary | null> => {
    const startSession = sessionVersionRef.current
    if (avatarUploadingSessionsRef.current.has(startSession)) return null
    avatarUploadingSessionsRef.current.add(startSession)
    setAvatarTick(t => t + 1)
    try {
      let updated: UserSummary
      try {
        updated = await api.uploadAvatar(file)
      } catch (err) {
        if (startSession !== sessionVersionRef.current) return null
        throw err
      }
      if (startSession !== sessionVersionRef.current || activeUserIdRef.current !== updated.id) {
        return null
      }
      setUser(prev => prev?.id === updated.id ? updated : prev)
      return updated
    } finally {
      avatarUploadingSessionsRef.current.delete(startSession)
      if (startSession === sessionVersionRef.current) setAvatarTick(t => t + 1)
    }
  }, [])

  const applyProfileForSession = useCallback((profile: BlogProfile, expectedSession: number) => {
    if (expectedSession !== sessionVersionRef.current || activeUserIdRef.current !== profile.user_id) {
      return false
    }
    ++profileRequest.current
    setMyProfile(profile)
    setProfileLoading(false)
    return true
  }, [])

  const refreshMyProfile = useCallback(async () => {
    const request = ++profileRequest.current
    const session = sessionVersionRef.current
    setProfileLoading(true)
    try {
      const profile = getStoredToken() ? await api.getMyBlogProfile() : null
      if (request === profileRequest.current && session === sessionVersionRef.current) {
        setMyProfile(profile)
      }
    } catch {
      // Preserve an already loaded profile through transient failures.
    } finally {
      if (request === profileRequest.current && session === sessionVersionRef.current) {
        setProfileLoading(false)
      }
    }
  }, [])

  const refreshMe = useCallback(async () => {
    const attempt = ++authAttemptRef.current
    if (!getStoredToken()) {
      if (activeUserIdRef.current !== null) bumpSessionVersion()
      ++profileRequest.current
      activeUserIdRef.current = null
      setProfileLoading(false)
      setUser(null)
      setMyProfile(null)
      setLoading(false)
      return
    }
    try {
      const me = await api.getMe()
      if (attempt !== authAttemptRef.current) return
      if (activeUserIdRef.current !== me.id) {
        bumpSessionVersion()
        activeUserIdRef.current = me.id
      }
      setUser(me)
      await refreshMyProfile()
    } catch (err) {
      if (attempt !== authAttemptRef.current || (err as { status?: number })?.status !== 401) return
      bumpSessionVersion()
      ++profileRequest.current
      activeUserIdRef.current = null
      setProfileLoading(false)
      setStoredToken(null)
      setUser(null)
      setMyProfile(null)
    } finally {
      if (attempt === authAttemptRef.current) setLoading(false)
    }
  }, [refreshMyProfile, bumpSessionVersion])

  useEffect(() => {
    void refreshMe()
  }, [refreshMe])

  const login = async (username: string, password: string) => {
    const loginAttempt = ++loginAttemptRef.current
    const res = await api.login(username, password)
    if (loginAttempt !== loginAttemptRef.current) return
    ++authAttemptRef.current
    bumpSessionVersion()
    activeUserIdRef.current = res.user.id
    setLoading(false)
    setStoredToken(res.access_token)
    setUser(res.user)
    setMyProfile(null)
    await refreshMyProfile()
  }

  const updateUser = (next: UserSummary) => {
    setUser(prev => prev?.id === next.id ? next : prev)
  }

  const logout = () => {
    ++loginAttemptRef.current
    ++authAttemptRef.current
    bumpSessionVersion()
    activeUserIdRef.current = null
    setLoading(false)
    ++profileRequest.current
    setProfileLoading(false)
    setStoredToken(null)
    setUser(null)
    setMyProfile(null)
  }

  return (
    <AuthContext.Provider
      value={{
        user, myProfile, profileLoading: loading || profileLoading, loading,
        login, updateUser, logout, refreshMe, refreshMyProfile, setMyProfile,
        sessionVersion, avatarUploading, uploadAvatar, getSessionVersion, applyProfileForSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
