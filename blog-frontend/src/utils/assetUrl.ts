export interface CoverPresetRef {
  key: string
  url: string
}

export interface AssetUrlEnv {
  baseUrl?: string
  apiBase?: string
  presets?: readonly CoverPresetRef[]
}

export function normalizeBasePrefix(baseUrl?: string): string {
  return (baseUrl ?? '').replace(/\/+$/, '')
}

export function normalizeApiBase(apiBase?: string, baseUrl?: string): string {
  const trimmedApi = (apiBase ?? '').trim().replace(/\/+$/, '')
  return trimmedApi || normalizeBasePrefix(baseUrl)
}

export function resolveApiUrlWithEnv(path: string, env: AssetUrlEnv = {}): string {
  const apiBase = normalizeApiBase(env.apiBase, env.baseUrl)
  return path.startsWith('/api/') && apiBase && !path.startsWith(`${apiBase}/`) ? apiBase + path : path
}

export function resolvePresetCoverUrlWithEnv(key: string, env: AssetUrlEnv = {}): string {
  if (env.presets && env.presets.length > 0) {
    const found = env.presets.find((c) => c.key === key)
    return found ? found.url : env.presets[0].url
  }
  const basePrefix = normalizeBasePrefix(env.baseUrl)
  const cleanKey = key.trim() || 'sakura-spring'
  return `${basePrefix}/covers/${cleanKey}.jpg`
}

const CROP_FRAGMENT_SUFFIX_RE =
  /#crop=(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/

export function stripCoverCropFragment(rawUrl: string | null | undefined): string {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) return ''
  return trimmed.replace(CROP_FRAGMENT_SUFFIX_RE, '')
}

export function resolveAssetUrlWithEnv(rawUrl: string | null | undefined, env: AssetUrlEnv = {}): string | null {
  const url = stripCoverCropFragment(rawUrl)
  if (!url) return null
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  if (url.startsWith('preset:')) {
    const key = url.slice('preset:'.length)
    return resolvePresetCoverUrlWithEnv(key, env)
  }
  if (url.startsWith('/api/')) return resolveApiUrlWithEnv(url, env)
  const basePrefix = normalizeBasePrefix(env.baseUrl)
  if (url.startsWith('/') && !url.startsWith('//') && basePrefix && !url.startsWith(`${basePrefix}/`)) {
    return `${basePrefix}${url}`
  }
  return url
}

export function isSameOriginAssetUrl(
  rawUrl: string | null | undefined,
  pageOrigin: string,
  env: AssetUrlEnv = {}
): boolean {
  const resolved = resolveAssetUrlWithEnv(rawUrl, env)
  if (!resolved || !pageOrigin) return false
  try {
    const base = new URL(pageOrigin)
    if (base.origin === 'null') return false
    const target = new URL(resolved, base.href)
    return (target.protocol === 'http:' || target.protocol === 'https:') && target.origin === base.origin
  } catch {
    return false
  }
}
