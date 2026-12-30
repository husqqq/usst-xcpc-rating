import type {
  AmbientEffect,
  BlogPlazaStyle,
  BlogThemeConfig,
  BlogThemePatch,
  ClickEffectMode,
  FontFamily,
  FontScale,
  ModuleKey,
  PageBgMode,
} from '../types.ts'

export const MODULE_KEYS: readonly ModuleKey[] = [
  'moments',
  'music',
  'bangumi',
  'about',
  'archives',
  'social',
  'stats',
]

export const PLAZA_STYLE_KEYS = [
  'enabled',
  'hero_cover_url',
  'bg_mode',
  'bg_image_url',
  'bg_blur',
  'bg_opacity',
  'accent_color',
] as const

export interface NormalizedThemeConfig {
  visible_modules: Record<ModuleKey, boolean>
  announcement: string | null
  ambient_effect: AmbientEffect
  font_family: FontFamily
  custom_font: string | null
  font_scale: FontScale
  bg_mode: PageBgMode
  bg_image_url: string | null
  bg_blur: number
  bg_opacity: number
  accent_color: string
  default_mode: 'light' | 'dark'
  click_effect: ClickEffectMode
  petals_enabled: boolean
  wave_enabled: boolean
  plaza_style: BlogPlazaStyle
}

export const DEFAULT_VISIBLE_MODULES: Record<ModuleKey, boolean> = {
  moments: true,
  music: true,
  bangumi: true,
  about: true,
  archives: true,
  social: true,
  stats: true,
}

export const DEFAULT_PLAZA_STYLE: BlogPlazaStyle = {
  enabled: false,
  hero_cover_url: null,
  bg_mode: 'default',
  bg_image_url: null,
  bg_blur: 6,
  bg_opacity: 0.16,
  accent_color: null,
}

export const DEFAULT_THEME: NormalizedThemeConfig = {
  visible_modules: { ...DEFAULT_VISIBLE_MODULES },
  announcement: null,
  ambient_effect: 'sakura',
  font_family: 'rounded',
  custom_font: null,
  font_scale: 'standard',
  bg_mode: 'default',
  bg_image_url: null,
  bg_blur: 6,
  bg_opacity: 0.16,
  accent_color: '#e9546b',
  default_mode: 'light',
  click_effect: 'sakura',
  petals_enabled: true,
  wave_enabled: true,
  plaza_style: { ...DEFAULT_PLAZA_STYLE },
}

const VALID_BG_MODES = new Set<PageBgMode>(['default', 'wallpaper', 'dots', 'sakura-mesh'])
const VALID_AMBIENT = new Set<AmbientEffect>(['sakura', 'snow', 'firefly', 'off'])
const VALID_FONTS = new Set<FontFamily>(['rounded', 'sans', 'serif', 'kaiti', 'mono', 'custom'])
const VALID_SCALES = new Set<FontScale>(['compact', 'standard', 'large', 'xlarge'])
const VALID_CLICKS = new Set<ClickEffectMode>(['sakura', 'sparkle', 'ripple', 'hearts', 'off'])

function clampBlur(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(24, Math.max(0, Math.round(v))) : fallback
}

function clampOpacity(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback
}

function nullableStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

export function normalizePlazaStyle(raw?: Partial<BlogPlazaStyle> | null): BlogPlazaStyle {
  return {
    enabled: raw?.enabled === true,
    hero_cover_url: nullableStr(raw?.hero_cover_url),
    bg_mode: raw?.bg_mode && VALID_BG_MODES.has(raw.bg_mode) ? raw.bg_mode : DEFAULT_PLAZA_STYLE.bg_mode,
    bg_image_url: nullableStr(raw?.bg_image_url),
    bg_blur: clampBlur(raw?.bg_blur, DEFAULT_PLAZA_STYLE.bg_blur),
    bg_opacity: clampOpacity(raw?.bg_opacity, DEFAULT_PLAZA_STYLE.bg_opacity),
    accent_color: nullableStr(raw?.accent_color),
  }
}

export function normalizeThemeConfig(raw?: BlogThemeConfig | BlogThemePatch | null): NormalizedThemeConfig {
  const visible: Record<ModuleKey, boolean> = { ...DEFAULT_VISIBLE_MODULES }
  for (const key of MODULE_KEYS) {
    visible[key] = raw?.visible_modules?.[key] !== false
  }
  const announcement =
    typeof raw?.announcement === 'string' && raw.announcement.length > 0 ? raw.announcement : null
  const customFont =
    typeof raw?.custom_font === 'string' && raw.custom_font.trim() ? raw.custom_font.trim() : null
  const ambient =
    raw?.ambient_effect && VALID_AMBIENT.has(raw.ambient_effect)
      ? raw.ambient_effect
      : raw?.petals_enabled === false
        ? 'off'
        : DEFAULT_THEME.ambient_effect

  return {
    visible_modules: visible,
    announcement,
    ambient_effect: ambient,
    font_family: raw?.font_family && VALID_FONTS.has(raw.font_family) ? raw.font_family : DEFAULT_THEME.font_family,
    custom_font: customFont,
    font_scale: raw?.font_scale && VALID_SCALES.has(raw.font_scale) ? raw.font_scale : DEFAULT_THEME.font_scale,
    bg_mode: raw?.bg_mode && VALID_BG_MODES.has(raw.bg_mode) ? raw.bg_mode : DEFAULT_THEME.bg_mode,
    bg_image_url: nullableStr(raw?.bg_image_url),
    bg_blur: clampBlur(raw?.bg_blur, DEFAULT_THEME.bg_blur),
    bg_opacity: clampOpacity(raw?.bg_opacity, DEFAULT_THEME.bg_opacity),
    accent_color: nullableStr(raw?.accent_color) ?? DEFAULT_THEME.accent_color,
    default_mode: raw?.default_mode === 'dark' ? 'dark' : 'light',
    click_effect: raw?.click_effect && VALID_CLICKS.has(raw.click_effect) ? raw.click_effect : DEFAULT_THEME.click_effect,
    petals_enabled: typeof raw?.petals_enabled === 'boolean' ? raw.petals_enabled : ambient !== 'off',
    wave_enabled: typeof raw?.wave_enabled === 'boolean' ? raw.wave_enabled : DEFAULT_THEME.wave_enabled,
    plaza_style: normalizePlazaStyle(raw?.plaza_style),
  }
}

const SCALAR_THEME_KEYS = [
  'bg_mode',
  'bg_image_url',
  'bg_blur',
  'bg_opacity',
  'accent_color',
  'default_mode',
  'wave_enabled',
  'announcement',
  'ambient_effect',
  'font_family',
  'custom_font',
  'font_scale',
  'click_effect',
  'petals_enabled',
] as const

export function themeChanges(
  before: BlogThemeConfig | BlogThemePatch | null | undefined,
  after: BlogThemeConfig | BlogThemePatch | null | undefined
): BlogThemePatch {
  const b = normalizeThemeConfig(before)
  const a = normalizeThemeConfig(after)
  const changes: BlogThemePatch = {}

  for (const key of SCALAR_THEME_KEYS) {
    if (b[key] !== a[key]) {
      Object.assign(changes, { [key]: a[key] })
    }
  }

  for (const key of MODULE_KEYS) {
    if (b.visible_modules[key] !== a.visible_modules[key]) {
      changes.visible_modules ??= {}
      changes.visible_modules[key] = a.visible_modules[key]
    }
  }

  for (const key of PLAZA_STYLE_KEYS) {
    if (b.plaza_style[key] !== a.plaza_style[key]) {
      changes.plaza_style ??= {}
      Object.assign(changes.plaza_style, { [key]: a.plaza_style[key] })
    }
  }

  return changes
}

export function mergeThemeChanges(
  serverTheme: BlogThemeConfig | null | undefined,
  edits: BlogThemePatch | null | undefined
): NormalizedThemeConfig {
  const base = normalizeThemeConfig(serverTheme)
  if (!edits) return base

  const mergedScalar: Record<string, unknown> = { ...base }
  for (const key of SCALAR_THEME_KEYS) {
    if (Object.prototype.hasOwnProperty.call(edits, key) && edits[key] !== undefined) {
      mergedScalar[key] = edits[key]
    }
  }

  const mergedVisible: Partial<Record<ModuleKey, boolean>> = { ...base.visible_modules }
  if (edits.visible_modules) {
    for (const key of MODULE_KEYS) {
      if (
        Object.prototype.hasOwnProperty.call(edits.visible_modules, key) &&
        edits.visible_modules[key] !== undefined
      ) {
        mergedVisible[key] = edits.visible_modules[key]
      }
    }
  }

  const mergedPlaza: Partial<BlogPlazaStyle> = { ...base.plaza_style }
  if (edits.plaza_style) {
    for (const key of PLAZA_STYLE_KEYS) {
      if (
        Object.prototype.hasOwnProperty.call(edits.plaza_style, key) &&
        edits.plaza_style[key] !== undefined
      ) {
        Object.assign(mergedPlaza, { [key]: edits.plaza_style[key] })
      }
    }
  }

  return normalizeThemeConfig({
    ...(mergedScalar as BlogThemeConfig),
    visible_modules: mergedVisible,
    plaza_style: normalizePlazaStyle(mergedPlaza),
  })
}
