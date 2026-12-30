import type {
  BlogPlazaStyle,
  BlogThemeConfig,
  EffectiveVisualTheme,
} from '../types.ts'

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
