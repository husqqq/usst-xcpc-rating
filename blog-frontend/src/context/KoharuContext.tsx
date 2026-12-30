import { api } from '../api'
import { sanitizeCustomFont } from '../customFont'
import { useAuth } from './AuthContext'
import type { FontFamily, FontScale, AmbientEffect } from '../types'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  BlogPlazaStyle,
  BlogProfile,
  BlogProfilePatch,
  BlogThemeConfig,
  ClickEffectMode,
  EffectiveVisualTheme,
  PlaylistItem,
} from '../types'
import {
  createDefaultSessionBgmState,
  DEFAULT_PLAYLIST,
  DEFAULT_VISUAL_THEME,
  resolveEffectivePlazaStyle,
  resolveEffectiveVisualTheme,
  resolveSessionBgmState,
  updateSessionBgmState,
  type PlazaPreviewEntry,
  type RouteScope,
  type RouteScopeKind,
  type SessionBgmState,
  type SpaceThemeEntry,
} from '../utils/themeScope.ts'

export type MotionLevel = 'lively' | 'subtle' | 'reduced'

interface KoharuContextValue {
  dark: boolean
  toggleDark: (origin?: { x: number; y: number }) => void
  fontFamily: FontFamily
  fontScale: FontScale
  customFont: string
  ambientEffect: AmbientEffect
  dirtyReaderFields: readonly ReaderField[]
  readerVersion: () => number
  profileSaving: boolean
  syncFromProfile: (profile: BlogProfile, options?: ReaderSave) => void
  commitProfilePatch: (
    patch: BlogProfilePatch,
    savedFields: readonly ReaderField[],
    savedVersion: number,
  ) => Promise<BlogProfile | null>
  updateReader: (patch: ReaderPreferences) => void
  wave: boolean
  setWave: (v: boolean) => void
  clickEffect: ClickEffectMode
  setClickEffect: (v: ClickEffectMode) => void
  motionLevel: MotionLevel
  setMotionLevel: (v: MotionLevel) => void
  searchOpen: boolean
  setSearchOpen: (v: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (v: boolean) => void
  mobileDrawerOpen: boolean
  setMobileDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  routeScope: RouteScope
  setRouteScope: (kind: RouteScopeKind, key?: string | null) => void
  spaceThemeEntry: SpaceThemeEntry | null
  setSpaceThemeEntry: (entry: SpaceThemeEntry | null) => void
  clearSpaceThemeEntry: (key?: string, sessionVersion?: number) => void
  plazaPreviewEntry: PlazaPreviewEntry | null
  setPlazaPreviewEntry: (entry: PlazaPreviewEntry | null) => void
  clearPlazaPreviewEntry: (sessionVersion?: number) => void
  effectivePlazaStyle: BlogPlazaStyle | null
  effectiveVisualTheme: EffectiveVisualTheme
  bgmOpen: boolean
  setBgmOpen: (v: boolean) => void
  /** @deprecated Use effectiveVisualTheme / setSpaceThemeEntry instead */
  activeSpaceTheme: EffectiveVisualTheme | null
  /** @deprecated Use setSpaceThemeEntry / setPlazaPreviewEntry instead */
  setActiveSpaceTheme: (cfg: BlogThemeConfig | null) => void
  currentTrackIndex: number
  isPlaying: boolean
  setPlaying: React.Dispatch<React.SetStateAction<boolean>>
  setTrackIndex: React.Dispatch<React.SetStateAction<number>>
  playTrack: (list: PlaylistItem[], index: number) => void
  activePlaylist: PlaylistItem[]
  setActivePlaylist: (list: PlaylistItem[]) => void
}

const KoharuContext = createContext<KoharuContextValue>({
  dark: false,
  toggleDark: () => {},
  fontFamily: 'rounded', fontScale: 'standard', customFont: '', ambientEffect: 'sakura',
  dirtyReaderFields: [],
  readerVersion: () => 0,
  profileSaving: false,
  syncFromProfile: () => {},
  commitProfilePatch: async () => null,
  updateReader: () => {},
  wave: true,
  setWave: () => {},
  clickEffect: 'sakura',
  setClickEffect: () => {},
  motionLevel: 'lively',
  setMotionLevel: () => {},
  searchOpen: false,
  setSearchOpen: () => {},
  settingsOpen: false,
  setSettingsOpen: () => {},
  mobileDrawerOpen: false,
  setMobileDrawerOpen: () => {},
  routeScope: { kind: 'plaza', key: null },
  setRouteScope: () => {},
  spaceThemeEntry: null,
  setSpaceThemeEntry: () => {},
  clearSpaceThemeEntry: () => {},
  plazaPreviewEntry: null,
  setPlazaPreviewEntry: () => {},
  clearPlazaPreviewEntry: () => {},
  effectivePlazaStyle: null,
  effectiveVisualTheme: DEFAULT_VISUAL_THEME,
  bgmOpen: false,
  setBgmOpen: () => {},
  activeSpaceTheme: null,
  setActiveSpaceTheme: () => {},
  currentTrackIndex: 0, isPlaying: false, setPlaying: () => {}, setTrackIndex: () => {}, playTrack: () => {},
  activePlaylist: DEFAULT_PLAYLIST,
  setActivePlaylist: () => {},
})

function readStorage<T extends string = string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T) || fallback
  } catch {
    return fallback
  }
}

function hexToHslTriplet(hex: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const num = parseInt(m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1], 16)
  const r = ((num >> 16) & 255) / 255
  const g = ((num >> 8) & 255) / 255
  const b = (num & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0)
        break
      case g:
        h = (b - r) / d + 2
        break
      case b:
        h = (r - g) / d + 4
        break
    }
    h *= 60
  }
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`
}

type ReaderPreferences = Pick<BlogThemeConfig, 'font_family' | 'font_scale' | 'custom_font' | 'ambient_effect' | 'click_effect' | 'wave_enabled'>

type ReaderField = keyof ReaderPreferences
type ReaderSave = { savedVersion: number; savedFields: readonly ReaderField[] }
type StoredReader = ReaderPreferences & {
  baseline?: ReaderPreferences
  dirtyFields?: ReaderField[]
  syncedServerVersion?: { userId: number; updatedAt: string | null }
}

const motionQuery = '(prefers-reduced-motion: reduce)'
function motionOverride(): MotionLevel | null {
  const value = readStorage<string>('koharu_motion', '')
  return value === 'lively' || value === 'subtle' || value === 'reduced' ? value : null
}

function readReader(key: string): StoredReader {
  try {
    return JSON.parse(readStorage(key, '{}')) || {}
  } catch {
    return {}
  }
}

export function KoharuProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState<boolean>(() => readStorage<string>('koharu_dark', '0') === '1')
  const { user, myProfile, sessionVersion, getSessionVersion, getActiveToken, applyProfileForSession } = useAuth()
  const activeUserIdRef = useRef<number | null>(user?.id ?? null)
  activeUserIdRef.current = user?.id ?? null
  const key = 'koharu_reader_' + (user?.id ?? 'guest')
  const [local, setLocal] = useState(() => ({ key, prefs: readReader(key) }))
  const prefs = local.key === key ? local.prefs : readReader(key)
  const localSeqRef = useRef(0)
  const readerVersion = () => localSeqRef.current
  const fieldVersions = useRef(new Map<keyof ReaderPreferences, number>())
  const latest = useRef(local)
  const persistReader = useCallback((next: StoredReader) => {
    latest.current = { key, prefs: next }
    setLocal(latest.current)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* session only */ }
  }, [key])
  const updateReader = (patch: ReaderPreferences) => {
    const seq = ++localSeqRef.current
    const current = latest.current.key === key ? latest.current.prefs : prefs
    const normalizedPatch: ReaderPreferences = { ...patch }
    if ('custom_font' in normalizedPatch) {
      normalizedPatch.custom_font = sanitizeCustomFont(normalizedPatch.custom_font) || null
    }
    const dirty = new Set(current.dirtyFields)
    for (const field of Object.keys(normalizedPatch) as ReaderField[]) {
      fieldVersions.current.set(field, seq)
      const baseValue = current.baseline?.[field]
      if (baseValue !== undefined && normalizedPatch[field] === baseValue) dirty.delete(field)
      else dirty.add(field)
    }
    const next = { ...current, ...normalizedPatch, dirtyFields: [...dirty] }
    persistReader(next)
  }
  const syncFromProfile = useCallback((profile: BlogProfile, options?: ReaderSave & { sessionVersion?: number }) => {
    if (profile.user_id !== activeUserIdRef.current) return
    if (options?.sessionVersion !== undefined && options.sessionVersion !== getSessionVersion()) return
    const targetKey = 'koharu_reader_' + profile.user_id
    const current = latest.current.key === targetKey ? latest.current.prefs : readReader(targetKey)
    const { font_family, font_scale, custom_font, ambient_effect, click_effect, wave_enabled } = profile.theme_config
    const baseline: ReaderPreferences = {
      font_family, font_scale, custom_font: sanitizeCustomFont(custom_font) || null,
      ambient_effect, click_effect, wave_enabled,
    }
    const next: StoredReader = {
      ...baseline,
      baseline,
      syncedServerVersion: { userId: profile.user_id, updatedAt: profile.updated_at },
    }
    // A response acknowledges only submitted fields unchanged since submission.
    const allFields: ReaderField[] = ['font_family', 'font_scale', 'custom_font', 'ambient_effect', 'click_effect', 'wave_enabled']
    const candidateDirty = new Set<ReaderField>(current.dirtyFields ?? [])
    if (options) {
      for (const field of allFields) {
        if ((fieldVersions.current.get(field) ?? 0) > options.savedVersion) candidateDirty.add(field)
      }
    }
    next.dirtyFields = [...candidateDirty].filter(field => {
      if (options?.savedFields.includes(field) && (fieldVersions.current.get(field) ?? 0) <= options.savedVersion) return false
      const currentValue = field === 'custom_font' ? (sanitizeCustomFont(current.custom_font) || null) : current[field]
      return currentValue !== undefined && currentValue !== baseline[field]
    })
    for (const field of next.dirtyFields) Object.assign(next, { [field]: current[field] })
    latest.current = { key: targetKey, prefs: next }
    setLocal(latest.current)
    try { localStorage.setItem(targetKey, JSON.stringify(next)) } catch { /* session only */ }
  }, [getSessionVersion])
  const sessionQueuesRef = useRef(new Map<number, { chain: Promise<unknown>; pending: number }>())
  const [, setQueueTick] = useState(0)
  const profileSaving = (sessionQueuesRef.current.get(sessionVersion)?.pending ?? 0) > 0
  const commitProfilePatch = useCallback((
    patch: BlogProfilePatch,
    savedFields: readonly ReaderField[],
    savedVersion: number,
  ): Promise<BlogProfile | null> => {
    const startSession = getSessionVersion()
    const startToken = getActiveToken()
    let entry = sessionQueuesRef.current.get(startSession)
    if (!entry) {
      entry = { chain: Promise.resolve(), pending: 0 }
      sessionQueuesRef.current.set(startSession, entry)
    }
    entry.pending += 1
    setQueueTick(t => t + 1)
    const run = async (): Promise<BlogProfile | null> => {
      if (startSession !== getSessionVersion()) return null
      let updated: BlogProfile
      try {
        updated = Object.keys(patch).length
          ? await api.updateMyBlogProfile(patch, startToken, startSession)
          : await api.getMyBlogProfile(startToken, startSession)
      } catch (err) {
        if (startSession !== getSessionVersion()) return null
        throw err
      }
      if (startSession !== getSessionVersion() || activeUserIdRef.current !== updated.user_id) {
        return null
      }
      syncFromProfile(updated, { savedVersion, savedFields, sessionVersion: startSession })
      applyProfileForSession(updated, startSession)
      return updated
    }
    const task = entry.chain.catch(() => undefined).then(run)
    entry.chain = task.catch(() => undefined).finally(() => {
      entry.pending = Math.max(0, entry.pending - 1)
      if (entry.pending === 0) sessionQueuesRef.current.delete(startSession)
      if (startSession === getSessionVersion()) setQueueTick(t => t + 1)
    })
    return task
  }, [getSessionVersion, getActiveToken, syncFromProfile, applyProfileForSession])
  const profile = myProfile?.user_id === user?.id ? myProfile : null
  const saved = profile?.theme_config
  useEffect(() => {
    if (!readStorage<string>('koharu_dark', '')) setDark(saved?.default_mode === 'dark')
  }, [saved?.default_mode, key])
  useEffect(() => {
    if (profile) syncFromProfile(profile)
  }, [profile, syncFromProfile])
  const fontFamily = prefs.font_family ?? saved?.font_family ?? 'rounded'
  const customFont = sanitizeCustomFont(
    prefs.custom_font !== undefined ? prefs.custom_font : saved?.custom_font
  )
  const fontScale = prefs.font_scale ?? saved?.font_scale ?? 'standard'
  const clickEffect = prefs.click_effect ?? saved?.click_effect ?? readStorage<ClickEffectMode>('koharu_click', 'sakura')
  const ambientEffect = prefs.ambient_effect ?? saved?.ambient_effect ??
    ((saved?.petals_enabled ?? (readStorage<string>('koharu_petals', '1') === '1')) ? 'sakura' : 'off')
  const wave = prefs.wave_enabled ?? saved?.wave_enabled ?? (readStorage<string>('koharu_wave', '1') === '1')
  useEffect(() => {
    const sans = '"Noto Sans SC", "PingFang SC", sans-serif'
    const fonts = {
      rounded: '"M PLUS Rounded 1c", ' + sans,
      sans,
      serif: '"Noto Serif SC", "Songti SC", serif',
      kaiti: '"LXGW WenKai", "霞鹜文楷", "Kaiti SC", STKaiti, KaiTi, serif',
      mono: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      custom: customFont.trim() ? JSON.stringify(customFont.trim()) + ', ' + sans : sans,
    }
    const style = document.documentElement.style
    style.setProperty('--koharu-font-sans', fonts[fontFamily] || sans)
    style.fontSize = ({ compact: 15, standard: 16, large: 17.5, xlarge: 19 }[fontScale] || 16) + 'px'
  }, [fontFamily, customFont, fontScale])
  const [motionLevel, setMotionLevelState] = useState<MotionLevel>(() =>
    motionOverride() ?? (window.matchMedia?.(motionQuery).matches ? 'reduced' : 'lively')
  )
  const sessionMotion = useRef<MotionLevel | null>(null)
  useEffect(() => {
    const media = window.matchMedia?.(motionQuery)
    if (!media) return
    const followSystem = () => {
      setMotionLevelState(sessionMotion.current ?? motionOverride() ?? (media.matches ? 'reduced' : 'lively'))
    }
    followSystem()
    if (media.addEventListener) {
      media.addEventListener('change', followSystem)
      return () => media.removeEventListener('change', followSystem)
    }
    media.addListener(followSystem)
    return () => media.removeListener(followSystem)
  }, [])
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [routeScope, setRouteScopeState] = useState<RouteScope>({ kind: 'plaza', key: null })
  const [spaceThemeEntry, setSpaceThemeEntry] = useState<SpaceThemeEntry | null>(null)
  const [plazaPreviewEntry, setPlazaPreviewEntry] = useState<PlazaPreviewEntry | null>(null)

  const sessionVersionRef = useRef(sessionVersion)
  sessionVersionRef.current = sessionVersion

  const [bgmState, setBgmState] = useState<SessionBgmState>(() =>
    createDefaultSessionBgmState(sessionVersion)
  )

  useEffect(() => {
    setBgmState((prev) =>
      prev.sessionVersion === sessionVersion ? prev : createDefaultSessionBgmState(sessionVersion)
    )
    setMobileDrawerOpen(false)
  }, [sessionVersion])

  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 1024px)')
    if (!media) return
    const onMatch = () => {
      if (media.matches) setMobileDrawerOpen(false)
    }
    onMatch()
    if (media.addEventListener) {
      media.addEventListener('change', onMatch)
      return () => media.removeEventListener('change', onMatch)
    }
    media.addListener(onMatch)
    return () => media.removeListener(onMatch)
  }, [])

  const setRouteScope = useCallback((kind: RouteScopeKind, key: string | null = null) => {
    const normalizedKey = key ?? null
    setRouteScopeState((prev) =>
      prev.kind === kind && prev.key === normalizedKey
        ? prev
        : { kind, key: normalizedKey }
    )
  }, [])

  const clearSpaceThemeEntry = useCallback((key?: string, targetSession?: number) => {
    setSpaceThemeEntry((prev) => {
      if (!prev) return null
      if (key !== undefined && prev.key !== key) return prev
      if (targetSession !== undefined && prev.sessionVersion !== targetSession) return prev
      return null
    })
  }, [])

  const clearPlazaPreviewEntry = useCallback((targetSession?: number) => {
    setPlazaPreviewEntry((prev) => {
      if (!prev) return null
      if (targetSession !== undefined && prev.sessionVersion !== targetSession) return prev
      return null
    })
  }, [])

  const effectivePlazaStyle = useMemo(
    () =>
      resolveEffectivePlazaStyle({
        routeScope,
        sessionVersion,
        savedTheme: saved,
        plazaPreviewEntry,
      }),
    [routeScope, sessionVersion, saved, plazaPreviewEntry]
  )

  const effectiveVisualTheme = useMemo(
    () =>
      resolveEffectiveVisualTheme({
        routeScope,
        sessionVersion,
        savedTheme: saved,
        spaceThemeEntry,
        plazaPreviewEntry,
      }),
    [routeScope, sessionVersion, saved, spaceThemeEntry, plazaPreviewEntry]
  )

  const resolvedBgm = resolveSessionBgmState(bgmState, sessionVersion)

  const setBgmOpen = useCallback((open: boolean) => {
    setBgmState((prev) =>
      updateSessionBgmState(prev, sessionVersionRef.current, { type: 'setOpen', open })
    )
  }, [])

  const setPlaying: React.Dispatch<React.SetStateAction<boolean>> = useCallback((value) => {
    setBgmState((prev) =>
      updateSessionBgmState(prev, sessionVersionRef.current, { type: 'setPlaying', playing: value })
    )
  }, [])

  const setTrackIndex: React.Dispatch<React.SetStateAction<number>> = useCallback((value) => {
    setBgmState((prev) =>
      updateSessionBgmState(prev, sessionVersionRef.current, { type: 'setTrackIndex', index: value })
    )
  }, [])

  const setActivePlaylist = useCallback((list: PlaylistItem[]) => {
    setBgmState((prev) =>
      updateSessionBgmState(prev, sessionVersionRef.current, { type: 'setPlaylist', playlist: list })
    )
  }, [])

  const playTrack = useCallback((list: PlaylistItem[], index: number) => {
    setBgmState((prev) =>
      updateSessionBgmState(prev, sessionVersionRef.current, {
        type: 'playTrack',
        playlist: list,
        index,
      })
    )
  }, [])

  const setActiveSpaceTheme = useCallback((_cfg: BlogThemeConfig | null) => {
    // Deprecated no-op shim; callers migrate to setSpaceThemeEntry / setPlazaPreviewEntry.
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', dark)
  }, [dark])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.motion = motionLevel
    root.classList.toggle('motion-off', motionLevel === 'reduced')
  }, [motionLevel])

  useEffect(() => {
    document.documentElement.classList.toggle('wave-off', !wave)
  }, [wave])

  // Apply custom accent hue before paint when viewing a blogger space or custom plaza appearance
  useLayoutEffect(() => {
    const root = document.documentElement
    const accent = effectiveVisualTheme.accent_color
    if (accent) {
      const hsl = hexToHslTriplet(accent)
      if (hsl) {
        root.style.setProperty('--primary', hsl)
        root.style.setProperty('--color-pink', accent)
        root.style.setProperty('--gradient-shoka-button-start', accent)
        return
      }
    }
    root.style.removeProperty('--primary')
    root.style.removeProperty('--color-pink')
    root.style.removeProperty('--gradient-shoka-button-start')
  }, [effectiveVisualTheme.accent_color])

  // Cmd/Ctrl + K search shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const toggleDark = useCallback(
    (origin?: { x: number; y: number }) => {
      const next = !dark
      try { localStorage.setItem('koharu_dark', next ? '1' : '0') } catch { /* session only */ }
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> }
      }
      if (!doc.startViewTransition || motionLevel === 'reduced') {
        setDark(next)
        return
      }
      const x = origin?.x ?? window.innerWidth - 40
      const y = origin?.y ?? 32
      const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
      document.documentElement.classList.add('theme-transition')
      const transition = doc.startViewTransition(() => {
        document.documentElement.classList.toggle('dark', next)
        setDark(next)
      })
      void transition.ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 520,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        )
      })
      void transition.finished.finally(() => {
        document.documentElement.classList.remove('theme-transition')
      })
    },
    [dark, motionLevel]
  )

  const setWave = (wave_enabled: boolean) => updateReader({ wave_enabled })
  const setClickEffect = (click_effect: ClickEffectMode) => updateReader({ click_effect })

  const setMotionLevel = (v: MotionLevel) => {
    setMotionLevelState(v)
    try {
      localStorage.setItem('koharu_motion', v)
      sessionMotion.current = null
    } catch {
      sessionMotion.current = v
    }
  }

  return (
    <KoharuContext.Provider
      value={{
        dark,
        toggleDark,
        fontFamily, customFont, fontScale, ambientEffect, updateReader, readerVersion, profileSaving, syncFromProfile, commitProfilePatch,
        dirtyReaderFields: prefs.dirtyFields ?? [],
        wave,
        setWave,
        clickEffect,
        setClickEffect,
        motionLevel,
        setMotionLevel,
        searchOpen,
        setSearchOpen,
        settingsOpen,
        setSettingsOpen,
        mobileDrawerOpen,
        setMobileDrawerOpen,
        routeScope,
        setRouteScope,
        spaceThemeEntry,
        setSpaceThemeEntry,
        clearSpaceThemeEntry,
        plazaPreviewEntry,
        setPlazaPreviewEntry,
        clearPlazaPreviewEntry,
        effectivePlazaStyle,
        effectiveVisualTheme,
        bgmOpen: resolvedBgm.bgmOpen,
        setBgmOpen,
        activeSpaceTheme: effectiveVisualTheme,
        setActiveSpaceTheme,
        currentTrackIndex: resolvedBgm.currentTrackIndex,
        isPlaying: resolvedBgm.isPlaying,
        setPlaying,
        setTrackIndex,
        playTrack,
        activePlaylist: resolvedBgm.activePlaylist,
        setActivePlaylist,
      }}
    >
      {children}
    </KoharuContext.Provider>
  )
}

export function useKoharu() {
  return useContext(KoharuContext)
}

export { DEFAULT_PLAYLIST }
