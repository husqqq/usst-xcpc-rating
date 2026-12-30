import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  api,
  bindApiSession,
  clearAllPostUnlockTokens,
  getStoredToken,
  registerSessionDriftHandler,
  setStoredToken,
  TOKEN_KEY,
} from '../api'
import type { BlogProfile, MySpaceStats, MySpaceStatsStatus, UserSummary } from '../types'

interface AuthContextValue {
  user: UserSummary | null
  myProfile: BlogProfile | null
  profileLoading: boolean
  mySpaceStats: MySpaceStats | null
  mySpaceStatsStatus: MySpaceStatsStatus
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  updateUser: (user: UserSummary) => void
  logout: () => void
  refreshMe: () => Promise<void>
  refreshMyProfile: () => Promise<void>
  refreshMySpaceStats: (
    explicitKey?: string,
    explicitToken?: string | null,
    expectedSession?: number
  ) => Promise<void>
  setMyProfile: (profile: BlogProfile | null) => void
  sessionVersion: number
  avatarUploading: boolean
  uploadAvatar: (file: File) => Promise<UserSummary | null>
  getSessionVersion: () => number
  getActiveToken: () => string | null
  verifyActiveSession: () => boolean
  applyProfileForSession: (profile: BlogProfile, sessionVersion: number) => boolean
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  myProfile: null,
  profileLoading: true,
  mySpaceStats: null,
  mySpaceStatsStatus: 'idle',
  loading: true,
  login: async () => {},
  updateUser: () => {},
  logout: () => {},
  refreshMe: async () => {},
  refreshMyProfile: async () => {},
  refreshMySpaceStats: async () => {},
  setMyProfile: () => {},
  sessionVersion: 0,
  avatarUploading: false,
  uploadAvatar: async () => null,
  getSessionVersion: () => 0,
  getActiveToken: () => null,
  verifyActiveSession: () => true,
  applyProfileForSession: () => false,
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserSummary | null>(null)
  const [myProfile, setMyProfile] = useState<BlogProfile | null>(null)
  const [loading, setLoading] = useState(true)

  const [profileLoading, setProfileLoading] = useState(false)
  const [mySpaceStats, setMySpaceStats] = useState<MySpaceStats | null>(null)
  const [mySpaceStatsStatus, setMySpaceStatsStatus] = useState<MySpaceStatsStatus>('idle')
  const [sessionVersion, setSessionVersion] = useState(0)
  const sessionVersionRef = useRef(0)
  const authAttemptRef = useRef(0)
  const loginAttemptRef = useRef(0)
  const activeUserIdRef = useRef<number | null>(null)
  const activeUserKeyRef = useRef<string | null>(null)
  const activeTokenRef = useRef<string | null>(null)
  const observedTokenRef = useRef<string | null>(getStoredToken())
  const sessionReadyRef = useRef(false)
  const profileRequest = useRef(0)
  const spaceStatsRequestRef = useRef(0)
  const avatarUploadingSessionsRef = useRef(new Set<number>())
  const [, setAvatarTick] = useState(0)
  const avatarUploading = avatarUploadingSessionsRef.current.has(sessionVersion)

  const syncBoundSession = useCallback(
    (token: string | null, observedToken: string | null, version: number, ready: boolean) => {
      activeTokenRef.current = token
      observedTokenRef.current = observedToken
      sessionReadyRef.current = ready
      bindApiSession(token, observedToken, version, ready)
    },
    []
  )

  const bumpSessionVersion = useCallback(() => {
    const next = ++sessionVersionRef.current
    setSessionVersion(next)
    return next
  }, [])

  const getSessionVersion = useCallback(() => sessionVersionRef.current, [])
  const getActiveToken = useCallback(() => activeTokenRef.current, [])

  const verifyActiveSession = useCallback(() => {
    return sessionReadyRef.current && getStoredToken() === activeTokenRef.current
  }, [])

  const uploadAvatar = useCallback(async (file: File): Promise<UserSummary | null> => {
    const startSession = sessionVersionRef.current
    const startToken = activeTokenRef.current
    if (avatarUploadingSessionsRef.current.has(startSession)) return null
    avatarUploadingSessionsRef.current.add(startSession)
    setAvatarTick(t => t + 1)
    try {
      let updated: UserSummary
      try {
        updated = await api.uploadAvatar(file, startToken, startSession)
      } catch (err) {
        if (startSession !== sessionVersionRef.current) return null
        throw err
      }
      if (
        startSession !== sessionVersionRef.current ||
        activeUserIdRef.current !== updated.id ||
        getStoredToken() !== startToken
      ) {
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
    const capturedToken = activeTokenRef.current
    setProfileLoading(true)
    try {
      const profile = capturedToken && getStoredToken() === capturedToken
        ? await api.getMyBlogProfile(capturedToken, session, true)
        : null
      if (
        request === profileRequest.current &&
        session === sessionVersionRef.current &&
        getStoredToken() === capturedToken
      ) {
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

  const refreshMySpaceStats = useCallback(
    async (explicitKey?: string, explicitToken?: string | null, expectedSession?: number) => {
      const reqSeq = ++spaceStatsRequestRef.current
      const session = expectedSession ?? sessionVersionRef.current
      const capturedToken = explicitToken !== undefined ? explicitToken : activeTokenRef.current
      const targetKey = explicitKey ?? activeUserKeyRef.current
      if (!targetKey || !capturedToken || getStoredToken() !== capturedToken) {
        if (reqSeq === spaceStatsRequestRef.current && session === sessionVersionRef.current) {
          setMySpaceStats(null)
          setMySpaceStatsStatus('idle')
        }
        return
      }
      if (session !== sessionVersionRef.current) return
      setMySpaceStatsStatus('loading')
      try {
        const res = await api.getAuthorSpace(targetKey, capturedToken, session, true)
        if (
          reqSeq !== spaceStatsRequestRef.current ||
          session !== sessionVersionRef.current ||
          getStoredToken() !== capturedToken
        ) {
          return
        }
        if (res.author.id !== activeUserIdRef.current || res.own_counts === null) {
          setMySpaceStats(null)
          setMySpaceStatsStatus('error')
          return
        }
        setMySpaceStats({
          articles: res.post_count,
          categories: res.categories.length,
          tags: res.tags.length,
        })
        setMySpaceStatsStatus('ready')
      } catch {
        if (
          reqSeq !== spaceStatsRequestRef.current ||
          session !== sessionVersionRef.current ||
          getStoredToken() !== capturedToken
        ) {
          return
        }
        setMySpaceStats(null)
        setMySpaceStatsStatus('error')
      }
    },
    []
  )

  const invalidateActiveSession = useCallback(
    (nextObservedToken: string | null, clearLoading = false) => {
      ++loginAttemptRef.current
      ++profileRequest.current
      ++spaceStatsRequestRef.current
      const nextVersion = bumpSessionVersion()
      clearAllPostUnlockTokens()
      activeUserIdRef.current = null
      activeUserKeyRef.current = null
      setUser(null)
      setMyProfile(null)
      setProfileLoading(false)
      setMySpaceStats(null)
      setMySpaceStatsStatus('idle')
      if (!nextObservedToken) {
        syncBoundSession(null, null, nextVersion, true)
        if (clearLoading) setLoading(false)
      } else {
        syncBoundSession(null, nextObservedToken, nextVersion, false)
        setLoading(true)
      }
      return nextVersion
    },
    [bumpSessionVersion, syncBoundSession]
  )

  const refreshMe = useCallback(async () => {
    const attempt = ++authAttemptRef.current
    const capturedToken = getStoredToken()
    const hadActiveSession = activeUserIdRef.current !== null || activeTokenRef.current !== null
    // Centralize token-transition invalidation across EVERY refresh entry point (direct refreshMe or storage event):
    // if storage already switched away from the active authenticated token, synchronously clear previous identity,
    // bump sessionVersion, and wipe unlock tokens BEFORE recording observedToken or awaiting /auth/me.
    if (hadActiveSession && capturedToken !== activeTokenRef.current) {
      invalidateActiveSession(capturedToken, !capturedToken)
      if (!capturedToken) return
    } else {
      observedTokenRef.current = capturedToken
      bindApiSession(activeTokenRef.current, capturedToken, sessionVersionRef.current, sessionReadyRef.current)
      if (!capturedToken) {
        ++profileRequest.current
        ++spaceStatsRequestRef.current
        activeUserIdRef.current = null
        activeUserKeyRef.current = null
        syncBoundSession(null, null, sessionVersionRef.current, true)
        setProfileLoading(false)
        setMySpaceStats(null)
        setMySpaceStatsStatus('idle')
        setUser(null)
        setMyProfile(null)
        setLoading(false)
        return
      }
    }
    try {
      const me = await api.getMe(capturedToken)
      // Reject stale responses if another auth transition happened or storage changed since request started.
      if (attempt !== authAttemptRef.current || getStoredToken() !== capturedToken) return
      let version = sessionVersionRef.current
      if (activeUserIdRef.current !== me.id || activeTokenRef.current !== capturedToken) {
        const hadOtherUser = activeUserIdRef.current !== null && activeUserIdRef.current !== me.id
        if (hadOtherUser) clearAllPostUnlockTokens()
        version = bumpSessionVersion()
        activeUserIdRef.current = me.id
      }
      const userKey = me.student_id || me.username
      activeUserKeyRef.current = userKey
      syncBoundSession(capturedToken, capturedToken, version, true)
      setUser(me)
      void refreshMySpaceStats(userKey, capturedToken, version)
      await refreshMyProfile()
    } catch (err) {
      if (attempt !== authAttemptRef.current || getStoredToken() !== capturedToken) return
      if ((err as { status?: number })?.status !== 401) {
        // Keep observedToken recorded so subsequent GETs do not trigger an unbounded refresh loop,
        // while keeping sessionReady=false so authenticated mutations remain rejected.
        if (activeTokenRef.current !== capturedToken) {
          syncBoundSession(null, capturedToken, sessionVersionRef.current, false)
        }
        return
      }
      const nextVersion = bumpSessionVersion()
      clearAllPostUnlockTokens()
      ++profileRequest.current
      ++spaceStatsRequestRef.current
      activeUserIdRef.current = null
      activeUserKeyRef.current = null
      syncBoundSession(null, null, nextVersion, true)
      setProfileLoading(false)
      setMySpaceStats(null)
      setMySpaceStatsStatus('idle')
      if (getStoredToken() === capturedToken) {
        setStoredToken(null)
      }
      setUser(null)
      setMyProfile(null)
    } finally {
      if (attempt === authAttemptRef.current) setLoading(false)
    }
  }, [refreshMyProfile, refreshMySpaceStats, bumpSessionVersion, syncBoundSession, invalidateActiveSession])

  const handleStorageTransition = useCallback(() => {
    const nextToken = getStoredToken()
    // Deduplicate: if this exact token was already observed (settled, in-flight, or failed transiently),
    // do not re-trigger refreshMe on every unrelated GET.
    if (nextToken === observedTokenRef.current) {
      return
    }
    // Always invalidate any in-flight refresh or login on a real token transition.
    ++authAttemptRef.current
    invalidateActiveSession(nextToken, !nextToken)
    if (!nextToken) return
    void refreshMe()
  }, [invalidateActiveSession, refreshMe])

  useEffect(() => {
    const unregister = registerSessionDriftHandler(handleStorageTransition)
    return unregister
  }, [handleStorageTransition])

  useEffect(() => {
    bindApiSession(activeTokenRef.current, observedTokenRef.current, sessionVersionRef.current, sessionReadyRef.current)
    void refreshMe()
  }, [refreshMe])

  // Synchronize sign-in / sign-out / account switches initiated in other tabs.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TOKEN_KEY || e.key === null) {
        handleStorageTransition()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [handleStorageTransition])

  const login = async (username: string, password: string) => {
    const loginAttempt = ++loginAttemptRef.current
    const res = await api.login(username, password)
    if (loginAttempt !== loginAttemptRef.current) return
    ++authAttemptRef.current
    ++spaceStatsRequestRef.current
    const nextVersion = bumpSessionVersion()
    clearAllPostUnlockTokens()
    activeUserIdRef.current = res.user.id
    const userKey = res.user.student_id || res.user.username
    activeUserKeyRef.current = userKey
    setStoredToken(res.access_token)
    syncBoundSession(res.access_token, res.access_token, nextVersion, true)
    setLoading(false)
    setUser(res.user)
    setMyProfile(null)
    setMySpaceStats(null)
    setMySpaceStatsStatus('loading')
    void refreshMySpaceStats(userKey, res.access_token, nextVersion)
    await refreshMyProfile()
  }

  const updateUser = (next: UserSummary) => {
    if (activeUserIdRef.current === next.id) {
      activeUserKeyRef.current = next.student_id || next.username
    }
    setUser(prev => prev?.id === next.id ? next : prev)
  }

  const logout = () => {
    ++loginAttemptRef.current
    ++authAttemptRef.current
    ++spaceStatsRequestRef.current
    const nextVersion = bumpSessionVersion()
    clearAllPostUnlockTokens()
    activeUserIdRef.current = null
    activeUserKeyRef.current = null
    setStoredToken(null)
    syncBoundSession(null, null, nextVersion, true)
    setLoading(false)
    ++profileRequest.current
    setProfileLoading(false)
    setMySpaceStats(null)
    setMySpaceStatsStatus('idle')
    setUser(null)
    setMyProfile(null)
  }

  return (
    <AuthContext.Provider
      value={{
        user, myProfile, profileLoading: loading || profileLoading,
        mySpaceStats, mySpaceStatsStatus, loading,
        login, updateUser, logout, refreshMe, refreshMyProfile, refreshMySpaceStats, setMyProfile,
        sessionVersion, avatarUploading, uploadAvatar, getSessionVersion, getActiveToken,
        verifyActiveSession, applyProfileForSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
