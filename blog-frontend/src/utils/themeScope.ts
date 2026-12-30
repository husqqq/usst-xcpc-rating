import type {
  BlogPlazaStyle,
  BlogThemeConfig,
  EffectiveVisualTheme,
  PlaylistItem,
} from '../types.ts'

export const DEFAULT_PLAYLIST: PlaylistItem[] = [
  {
    id: 'sakura-breeze',
    title: '春樱微风 (Lo-Fi)',
    artist: 'USST XCPC Garden',
    note: '内置轻音乐合成氛围音，刷题写博必备',
  },
  {
    id: 'starry-night-ac',
    title: '夜樱与星空 (Night Sakura)',
    artist: 'USST Ambient',
    note: '深夜补题陪伴旋律',
  },
  {
    id: 'sunset-rooftop',
    title: '天台晚霞 (Golden Hour)',
    artist: 'Shoka Radio',
    note: '赛后复盘放松纯音乐',
  },
]

export type RouteScopeKind = 'plaza' | 'space' | 'post' | 'settings'

export interface RouteScope {
  kind: RouteScopeKind
  key: string | null
}

export interface SpaceThemeEntry {
  key: string
  sessionVersion: number
  theme: BlogThemeConfig
}

export interface PlazaPreviewEntry {
  sessionVersion: number
  tab: 'plaza'
  style: BlogPlazaStyle
}

export type HeroScope = 'plaza' | 'space' | 'post'

export const DEFAULT_VISUAL_THEME: EffectiveVisualTheme = {
  bg_mode: 'default',
  bg_image_url: null,
  bg_blur: 6,
  bg_opacity: 0.16,
  accent_color: null,
}

function themeToVisualTheme(
  source:
    | {
        bg_mode?: BlogThemeConfig['bg_mode']
        bg_image_url?: string | null
        bg_blur?: number
        bg_opacity?: number
        accent_color?: string | null
      }
    | null
    | undefined
): EffectiveVisualTheme {
  if (!source) return { ...DEFAULT_VISUAL_THEME }
  return {
    bg_mode: source.bg_mode || 'default',
    bg_image_url: source.bg_image_url ?? null,
    bg_blur: source.bg_blur ?? 6,
    bg_opacity: source.bg_opacity ?? 0.16,
    accent_color: source.accent_color ?? null,
  }
}

export interface ResolvePlazaStyleInput {
  routeScope: RouteScope
  sessionVersion: number
  savedTheme?: BlogThemeConfig | null
  plazaPreviewEntry?: PlazaPreviewEntry | null
}

export function resolveEffectivePlazaStyle({
  routeScope,
  sessionVersion,
  savedTheme,
  plazaPreviewEntry,
}: ResolvePlazaStyleInput): BlogPlazaStyle | null {
  if (
    routeScope.kind === 'settings' &&
    plazaPreviewEntry &&
    plazaPreviewEntry.sessionVersion === sessionVersion &&
    plazaPreviewEntry.tab === 'plaza'
  ) {
    return plazaPreviewEntry.style.enabled ? plazaPreviewEntry.style : null
  }
  const savedPlaza = savedTheme?.plaza_style
  return savedPlaza?.enabled ? savedPlaza : null
}

export interface ResolveVisualThemeInput {
  routeScope: RouteScope
  sessionVersion: number
  savedTheme?: BlogThemeConfig | null
  spaceThemeEntry?: SpaceThemeEntry | null
  plazaPreviewEntry?: PlazaPreviewEntry | null
}

export function resolveEffectiveVisualTheme({
  routeScope,
  sessionVersion,
  savedTheme,
  spaceThemeEntry,
  plazaPreviewEntry,
}: ResolveVisualThemeInput): EffectiveVisualTheme {
  if (routeScope.kind === 'space' || routeScope.kind === 'post') {
    if (
      spaceThemeEntry &&
      spaceThemeEntry.sessionVersion === sessionVersion &&
      routeScope.key !== null &&
      spaceThemeEntry.key === routeScope.key
    ) {
      return themeToVisualTheme(spaceThemeEntry.theme)
    }
    return { ...DEFAULT_VISUAL_THEME }
  }

  if (routeScope.kind === 'settings') {
    if (
      plazaPreviewEntry &&
      plazaPreviewEntry.sessionVersion === sessionVersion &&
      plazaPreviewEntry.tab === 'plaza'
    ) {
      return plazaPreviewEntry.style.enabled
        ? themeToVisualTheme(plazaPreviewEntry.style)
        : { ...DEFAULT_VISUAL_THEME }
    }
    if (
      spaceThemeEntry &&
      spaceThemeEntry.sessionVersion === sessionVersion &&
      spaceThemeEntry.key === 'settings:theme'
    ) {
      return themeToVisualTheme(spaceThemeEntry.theme)
    }
    const savedPlaza = savedTheme?.plaza_style
    return savedPlaza?.enabled ? themeToVisualTheme(savedPlaza) : { ...DEFAULT_VISUAL_THEME }
  }

  const effectivePlaza = resolveEffectivePlazaStyle({
    routeScope,
    sessionVersion,
    savedTheme,
    plazaPreviewEntry,
  })
  return effectivePlaza ? themeToVisualTheme(effectivePlaza) : { ...DEFAULT_VISUAL_THEME }
}

export interface ResolveHeroCoverInput {
  scope: HeroScope
  coverUrl?: string | null
  fallbackCoverUrl?: string | null
  siteHeroCoverUrl?: string | null
  effectivePlazaStyle?: BlogPlazaStyle | null
  presetKey?: string
  dark?: boolean
}

export function resolveHeroCoverUrl({
  scope,
  coverUrl,
  fallbackCoverUrl,
  siteHeroCoverUrl,
  effectivePlazaStyle,
  presetKey,
  dark = false,
}: ResolveHeroCoverInput): string {
  const defaultKey = presetKey?.trim() || (dark ? 'starry-night' : 'sakura-spring')
  const fallbackPreset = defaultKey.startsWith('preset:') ? defaultKey : `preset:${defaultKey}`

  if (scope === 'plaza') {
    if (effectivePlazaStyle?.enabled && effectivePlazaStyle.hero_cover_url?.trim()) {
      return effectivePlazaStyle.hero_cover_url.trim()
    }
    if (siteHeroCoverUrl?.trim()) {
      return siteHeroCoverUrl.trim()
    }
    return fallbackPreset
  }

  if (scope === 'space') {
    return coverUrl?.trim() || fallbackPreset
  }

  return coverUrl?.trim() || fallbackCoverUrl?.trim() || fallbackPreset
}

export interface SessionBgmState {
  sessionVersion: number
  playlist: PlaylistItem[]
  trackIndex: number
  isPlaying: boolean
  bgmOpen: boolean
}

export interface ResolvedBgmView {
  activePlaylist: PlaylistItem[]
  currentTrackIndex: number
  isPlaying: boolean
  bgmOpen: boolean
}

export type BgmAction =
  | { type: 'setOpen'; open: boolean }
  | { type: 'setPlaying'; playing: boolean | ((prev: boolean) => boolean) }
  | { type: 'setTrackIndex'; index: number | ((prev: number) => number) }
  | { type: 'setPlaylist'; playlist: PlaylistItem[] }
  | { type: 'playTrack'; playlist: PlaylistItem[]; index: number }
  | { type: 'reset' }

export function createDefaultSessionBgmState(sessionVersion: number): SessionBgmState {
  return {
    sessionVersion,
    playlist: DEFAULT_PLAYLIST,
    trackIndex: 0,
    isPlaying: false,
    bgmOpen: false,
  }
}

export function resolveSessionBgmState(
  state: SessionBgmState,
  currentSessionVersion: number
): ResolvedBgmView {
  if (state.sessionVersion !== currentSessionVersion) {
    return {
      activePlaylist: DEFAULT_PLAYLIST,
      currentTrackIndex: 0,
      isPlaying: false,
      bgmOpen: false,
    }
  }
  return {
    activePlaylist: state.playlist,
    currentTrackIndex: state.trackIndex,
    isPlaying: state.isPlaying,
    bgmOpen: state.bgmOpen,
  }
}

export function updateSessionBgmState(
  prev: SessionBgmState,
  currentSessionVersion: number,
  action: BgmAction
): SessionBgmState {
  const base =
    prev.sessionVersion === currentSessionVersion
      ? prev
      : createDefaultSessionBgmState(currentSessionVersion)

  switch (action.type) {
    case 'reset':
      return createDefaultSessionBgmState(currentSessionVersion)
    case 'setOpen':
      return { ...base, bgmOpen: action.open }
    case 'setPlaying': {
      const nextPlaying =
        typeof action.playing === 'function' ? action.playing(base.isPlaying) : action.playing
      return { ...base, isPlaying: base.playlist.length ? nextPlaying : false }
    }
    case 'setTrackIndex': {
      const rawIndex =
        typeof action.index === 'function' ? action.index(base.trackIndex) : action.index
      const len = base.playlist.length
      const nextIndex = len ? ((rawIndex % len) + len) % len : 0
      return { ...base, trackIndex: nextIndex }
    }
    case 'setPlaylist': {
      const list = action.playlist
      const nextIndex = list.length ? base.trackIndex % list.length : 0
      const nextPlaying = list.length ? base.isPlaying : false
      return {
        ...base,
        playlist: list,
        trackIndex: nextIndex,
        isPlaying: nextPlaying,
      }
    }
    case 'playTrack': {
      const list = action.playlist
      const len = list.length
      const nextIndex = len ? ((Math.max(0, action.index) % len) + len) % len : 0
      return {
        ...base,
        playlist: list,
        trackIndex: nextIndex,
        isPlaying: len > 0,
        bgmOpen: true,
      }
    }
  }
}
