import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import type { BlogThemeConfig, ClickEffectMode, PlaylistItem } from '../types'

export type MotionLevel = 'lively' | 'subtle' | 'reduced'

interface KoharuContextValue {
  dark: boolean
  toggleDark: (origin?: { x: number; y: number }) => void
  petals: boolean
  setPetals: (v: boolean) => void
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
  bgmOpen: boolean
  setBgmOpen: (v: boolean) => void
  activeSpaceTheme: BlogThemeConfig | null
  setActiveSpaceTheme: (cfg: BlogThemeConfig | null) => void
  activePlaylist: PlaylistItem[]
  setActivePlaylist: (list: PlaylistItem[]) => void
}

const DEFAULT_PLAYLIST: PlaylistItem[] = [
  {
    id: 'sakura-breeze',
    title: '春樱微风 (Koharu Lo-Fi)',
    artist: 'USST XCPC Garden',
    note: '内置轻音乐合成氛围音，刷题写博必备',
  },
  {
    id: 'starry-night-ac',
    title: '夜樱与星空 (Night Sakura)',
    artist: 'Koharu Ambient',
    note: '深夜补题陪伴旋律',
  },
  {
    id: 'sunset-rooftop',
    title: '天台晚霞 (Golden Hour)',
    artist: 'Shoka Radio',
    note: '赛后复盘放松纯音乐',
  },
]

const KoharuContext = createContext<KoharuContextValue>({
  dark: false,
  toggleDark: () => {},
  petals: true,
  setPetals: () => {},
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
  bgmOpen: false,
  setBgmOpen: () => {},
  activeSpaceTheme: null,
  setActiveSpaceTheme: () => {},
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
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const num = parseInt(m[1], 16)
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

export function KoharuProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState<boolean>(() => readStorage<string>('koharu_dark', '0') === '1')
  const [petals, setPetalsState] = useState<boolean>(() => readStorage<string>('koharu_petals', '1') === '1')
  const [wave, setWaveState] = useState<boolean>(() => readStorage<string>('koharu_wave', '1') === '1')
  const [clickEffect, setClickEffectState] = useState<ClickEffectMode>(() =>
    readStorage<ClickEffectMode>('koharu_click', 'sakura')
  )
  const [motionLevel, setMotionLevelState] = useState<MotionLevel>(() =>
    readStorage<MotionLevel>('koharu_motion', 'lively')
  )
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [bgmOpen, setBgmOpen] = useState(false)
  const [activeSpaceTheme, setActiveSpaceTheme] = useState<BlogThemeConfig | null>(null)
  const [activePlaylist, setActivePlaylist] = useState<PlaylistItem[]>(DEFAULT_PLAYLIST)

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', dark)
    try {
      localStorage.setItem('koharu_dark', dark ? '1' : '0')
    } catch {
      // ignore
    }
  }, [dark])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.motion = motionLevel
    root.classList.toggle('motion-off', motionLevel === 'reduced')
    try {
      localStorage.setItem('koharu_motion', motionLevel)
    } catch {
      // ignore
    }
  }, [motionLevel])

  useEffect(() => {
    document.documentElement.classList.toggle('wave-off', !wave)
    try {
      localStorage.setItem('koharu_wave', wave ? '1' : '0')
    } catch {
      // ignore
    }
  }, [wave])

  // Apply per-user custom accent hue smoothly when viewing a blogger's custom homepage
  useEffect(() => {
    const root = document.documentElement
    const accent = activeSpaceTheme?.accent_color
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
  }, [activeSpaceTheme?.accent_color])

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

  const setPetals = (v: boolean) => {
    setPetalsState(v)
    try {
      localStorage.setItem('koharu_petals', v ? '1' : '0')
    } catch {
      // ignore
    }
  }

  const setWave = (v: boolean) => setWaveState(v)

  const setClickEffect = (v: ClickEffectMode) => {
    setClickEffectState(v)
    try {
      localStorage.setItem('koharu_click', v)
    } catch {
      // ignore
    }
  }

  const setMotionLevel = (v: MotionLevel) => setMotionLevelState(v)

  return (
    <KoharuContext.Provider
      value={{
        dark,
        toggleDark,
        petals,
        setPetals,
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
        bgmOpen,
        setBgmOpen,
        activeSpaceTheme,
        setActiveSpaceTheme,
        activePlaylist,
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
