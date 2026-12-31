import type {
  ApiTokenCreate,
  ApiTokenCreated,
  ApiTokenList,
  ApiTokenRevealed,
  BlogAdminCommentListResponse,
  BlogAnalyticsSummary,
  BlogAuthorListResponse,
  BlogAuthorSpaceResponse,
  BlogCategoryItem,
  BlogCategoryListResponse,
  BlogCategoryPayload,
  BlogComment,
  BlogListResponse,
  BlogMediaListResponse,
  BlogMoment,
  BlogMomentListResponse,
  BlogNotificationListResponse,
  BlogOverviewResponse,
  BlogPostDetail,
  BlogPostPayload,
  BlogPostSummary,
  BlogProfile,
  BlogProfilePatch,
  BlogSiteConfig,
  BlogSiteConfigPatch,
  BlogSortOption,
  BlogVisibility,
  MomentVisibility,
  UserSummary,
} from './types'
import {
  isSameOriginAssetUrl as isSameOriginAssetUrlWithEnv,
  normalizeApiBase,
  normalizeBasePrefix,
  resolveApiUrlWithEnv,
  resolveAssetUrlWithEnv,
  resolvePresetCoverUrlWithEnv,
  type AssetUrlEnv,
} from './utils/assetUrl.ts'

export const TOKEN_KEY = 'usst_rating_token'
const BASE_PREFIX = normalizeBasePrefix(import.meta.env.BASE_URL)

const RAW_API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').trim().replace(/\/+$/, '')
const API_BASE = normalizeApiBase(RAW_API_BASE, BASE_PREFIX)

export function getAssetUrlEnv(): AssetUrlEnv {
  return {
    baseUrl: import.meta.env.BASE_URL,
    apiBase: RAW_API_BASE,
    presets: COVER_PRESETS,
  }
}

function apiUrl(path: string) {
  return resolveApiUrlWithEnv(path, getAssetUrlEnv())
}

export function rssUrl(authorKey?: string): string {
  if (authorKey) {
    return `${API_BASE}/api/blogs/authors/${encodeURIComponent(authorKey)}/rss.xml`
  }
  return `${API_BASE}/api/blogs/rss.xml`
}

export function sitemapUrl(): string {
  return `${API_BASE}/api/blogs/sitemap.xml`
}

export const PORTAL_URL = (import.meta.env.VITE_PORTAL_URL as string | undefined)?.trim() || ''
const rawRatingUrl = import.meta.env.VITE_RATING_URL as string | undefined
export const RATING_URL = rawRatingUrl !== undefined
  ? rawRatingUrl.trim()
  : import.meta.env.DEV ? 'http://127.0.0.1:5173/' : ''

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // ignore
  }
}

export function clearAllPostUnlockTokens(): void {
  try {
    const keys: string[] = []
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i)
      if (k && k.startsWith('koharu_unlock_')) keys.push(k)
    }
    for (const k of keys) sessionStorage.removeItem(k)
  } catch {
    // ignore
  }
}

export function resolveAssetUrl(url: string | null | undefined): string | null {
  return resolveAssetUrlWithEnv(url, getAssetUrlEnv())
}

export function isSameOriginAssetUrl(url: string | null | undefined, pageOrigin?: string): boolean {
  const origin = pageOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  return isSameOriginAssetUrlWithEnv(url, origin, getAssetUrlEnv())
}

export const COVER_PRESETS = [
  {
    key: 'sakura-spring',
    name: '春樱晴空',
    url: `${BASE_PREFIX}/covers/sakura-spring.jpg`,
    tag: '樱花 · 日系晴空',
  },
  {
    key: 'starry-night',
    name: '夜樱星河',
    url: `${BASE_PREFIX}/covers/starry-night.jpg`,
    tag: '夜樱 · 星空湖畔',
  },
  {
    key: 'sunset-campus',
    name: '暮色天台',
    url: `${BASE_PREFIX}/covers/sunset-campus.jpg`,
    tag: '黄昏 · 橘粉晚霞',
  },
  {
    key: 'misty-sky',
    name: '夏海云轨',
    url: `${BASE_PREFIX}/covers/misty-sky.jpg`,
    tag: '海蓝 · 积雨云',
  },
] as const

export function resolvePresetCoverUrl(key: string): string {
  return resolvePresetCoverUrlWithEnv(key, getAssetUrlEnv())
}

export interface ApiSessionState {
  token: string | null
  observedToken: string | null
  version: number
  ready: boolean
}

let sessionManaged = false
let boundSession: ApiSessionState = { token: null, observedToken: null, version: 0, ready: false }
let sessionDriftHandler: (() => void) | null = null

export function bindApiSession(
  token: string | null,
  observedToken: string | null,
  version: number,
  ready: boolean
): void {
  boundSession = { token, observedToken, version, ready }
}

export function registerSessionDriftHandler(handler: () => void): () => void {
  sessionDriftHandler = handler
  sessionManaged = true
  return () => {
    if (sessionDriftHandler === handler) {
      sessionDriftHandler = null
      sessionManaged = false
    }
  }
}

export function getBoundSession(): Readonly<ApiSessionState> {
  return boundSession
}

interface RequestOptions extends RequestInit {
  explicitToken?: string | null
  sessionVersion?: number
  bypassSessionGuard?: boolean
  requiresAuthSession?: boolean
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    explicitToken,
    sessionVersion,
    bypassSessionGuard = false,
    requiresAuthSession = false,
    ...fetchOptions
  } = options
  const method = (fetchOptions.method || 'GET').toUpperCase()
  const isMutation = method !== 'GET' && method !== 'HEAD'

  let token: string | null
  if (bypassSessionGuard) {
    token = explicitToken !== undefined ? explicitToken : getStoredToken()
  } else if (sessionManaged) {
    const storageToken = getStoredToken()
    const expectedToken = explicitToken !== undefined ? explicitToken : boundSession.token
    if (isMutation || requiresAuthSession) {
      if (storageToken !== boundSession.observedToken) {
        sessionDriftHandler?.()
      }
      if (sessionVersion !== undefined && sessionVersion !== boundSession.version) {
        throw Object.assign(
          new Error('当前登录状态已变更，操作已取消，请确认账号后重试'),
          { status: 409, code: 'SESSION_MISMATCH' }
        )
      }
      if (!boundSession.ready) {
        throw Object.assign(
          new Error('登录状态正在同步或校验失败，请稍后重试'),
          { status: 409, code: 'SESSION_SYNCING' }
        )
      }
      if (storageToken !== expectedToken) {
        sessionDriftHandler?.()
        throw Object.assign(
          new Error('当前登录账号已在其他标签页变更，操作已取消，请确认当前账号后重试'),
          { status: 409, code: 'SESSION_MISMATCH' }
        )
      }
      if (requiresAuthSession && !expectedToken) {
        throw Object.assign(
          new Error('请先登录后再执行此操作'),
          { status: 401, code: 'AUTH_REQUIRED' }
        )
      }
      token = expectedToken
    } else if (storageToken !== boundSession.observedToken) {
      sessionDriftHandler?.()
      token = boundSession.ready ? boundSession.token : null
    } else {
      token = boundSession.ready ? expectedToken : null
    }
  } else {
    token = explicitToken !== undefined ? explicitToken : getStoredToken()
  }

  const headers = new Headers(fetchOptions.headers || {})
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (fetchOptions.body && !(fetchOptions.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(apiUrl(path), { ...fetchOptions, headers })
  if (!res.ok) {
    let message = `HTTP ${res.status}`
    try {
      const err = await res.json()
      if (typeof err.detail === 'string') message = err.detail
      else if (Array.isArray(err.detail) && err.detail.length > 0) {
        message = err.detail.map((i: { msg?: string }) => i.msg || JSON.stringify(i)).join('; ')
      }
    } catch {
      // ignore
    }
    throw Object.assign(new Error(message), { status: res.status })
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export interface ListPostsParams {
  q?: string
  category?: string
  tag?: string
  series?: string
  author?: string
  visibility?: BlogVisibility
  mine?: boolean
  bookmarked?: boolean
  featured?: boolean
  include_private?: boolean
  sort?: BlogSortOption
  page?: number
  page_size?: number
}

function unlockHeaders(unlockToken?: string | null): HeadersInit | undefined {
  return unlockToken ? { 'X-Post-Unlock-Token': unlockToken } : undefined
}

export const api = {
  randomPosts(slug: string) {
    return request<{ items: BlogPostSummary[] }>(`/api/blogs/random?exclude_slug=${encodeURIComponent(slug)}&limit=3`)
  },
  activity(author?: string) {
    const query = author ? '?author=' + encodeURIComponent(author) : ''
    return request<{ days: { date: string; count: number }[]; total: number }>('/api/blogs/activity' + query)
  },

  // Site Config & Categories
  getSiteConfig(): Promise<BlogSiteConfig> {
    return request('/api/blogs/site-config')
  },

  updateSiteConfig(patch: BlogSiteConfigPatch): Promise<BlogSiteConfig> {
    return request('/api/blogs/admin/site-config', {
      method: 'PATCH',
      requiresAuthSession: true,
      body: JSON.stringify(patch),
    })
  },

  listCategories(includeDisabled = false): Promise<BlogCategoryListResponse> {
    return request(`/api/blogs/categories${includeDisabled ? '?include_disabled=true' : ''}`)
  },

  createCategory(body: BlogCategoryPayload): Promise<BlogCategoryItem> {
    return request('/api/blogs/admin/categories', {
      method: 'POST',
      requiresAuthSession: true,
      body: JSON.stringify(body),
    })
  },

  updateCategory(
    id: number,
    patch: Partial<BlogCategoryPayload> & { expected_updated_at?: string | null }
  ): Promise<BlogCategoryItem> {
    return request(`/api/blogs/admin/categories/${id}`, {
      method: 'PATCH',
      requiresAuthSession: true,
      body: JSON.stringify(patch),
    })
  },

  deleteCategory(id: number, expectedUpdatedAt?: string | null): Promise<{ deleted: boolean; id: number }> {
    const query = expectedUpdatedAt
      ? `?expected_updated_at=${encodeURIComponent(expectedUpdatedAt)}`
      : ''
    return request(`/api/blogs/admin/categories/${id}${query}`, {
      method: 'DELETE',
      requiresAuthSession: true,
    })
  },

  // Auth & Account (shared with USST XCPC backend)
  login(username: string, password: string): Promise<{ access_token: string; user: UserSummary }> {
    return request('/api/auth/login', {
      method: 'POST',
      explicitToken: null,
      bypassSessionGuard: true,
      body: JSON.stringify({ username, password }),
    })
  },

  getMe(explicitToken?: string | null): Promise<UserSummary> {
    return request('/api/auth/me', {
      explicitToken: explicitToken !== undefined ? explicitToken : getStoredToken(),
      bypassSessionGuard: true,
    })
  },

  uploadAvatar(file: File, explicitToken?: string | null, sessionVersion?: number): Promise<UserSummary> {
    const form = new FormData()
    form.append('file', file)
    return request('/api/profile/avatar', {
      method: 'POST',
      body: form,
      explicitToken,
      sessionVersion,
      requiresAuthSession: true,
    })
  },

  deleteAvatar(explicitToken?: string | null, sessionVersion?: number): Promise<UserSummary> {
    return request('/api/profile/avatar', {
      method: 'DELETE',
      explicitToken,
      sessionVersion,
      requiresAuthSession: true,
    })
  },

  // Blog Garden APIs
  listApiTokens(): Promise<ApiTokenList> {
    return request('/api/blogs/api-tokens', { requiresAuthSession: true, cache: 'no-store' })
  },

  createApiToken(payload: ApiTokenCreate): Promise<ApiTokenCreated> {
    return request('/api/blogs/api-tokens', {
      method: 'POST', requiresAuthSession: true, body: JSON.stringify(payload),
    })
  },

  revokeApiToken(id: number): Promise<{ revoked: boolean; deleted?: boolean; id: number }> {
    return request(`/api/blogs/api-tokens/${id}`, { method: 'DELETE', requiresAuthSession: true })
  },

  revokeAllApiTokens(): Promise<{ revoked: number; deleted?: number }> {
    return request('/api/blogs/api-tokens/revoke-all', { method: 'POST', requiresAuthSession: true })
  },

  revealApiToken(id: number, password: string): Promise<ApiTokenRevealed> {
    return request(`/api/blogs/api-tokens/${id}/reveal`, {
      method: 'POST',
      requiresAuthSession: true,
      cache: 'no-store',
      body: JSON.stringify({ password }),
    })
  },

  getOverview(): Promise<BlogOverviewResponse> {
    return request('/api/blogs/overview')
  },

  getMyBlogProfile(explicitToken?: string | null, sessionVersion?: number, bypassSessionGuard = false): Promise<BlogProfile> {
    return request('/api/blogs/profile/me', {
      explicitToken,
      sessionVersion,
      bypassSessionGuard,
      requiresAuthSession: !bypassSessionGuard,
    })
  },

  updateMyBlogProfile(patch: BlogProfilePatch, explicitToken?: string | null, sessionVersion?: number): Promise<BlogProfile> {
    return request('/api/blogs/profile/me', {
      method: 'PATCH',
      explicitToken,
      sessionVersion,
      requiresAuthSession: true,
      body: JSON.stringify(patch),
    })
  },

  getAuthorSpace(
    authorKey: string,
    explicitToken?: string | null,
    sessionVersion?: number,
    requiresAuthSession = false
  ): Promise<BlogAuthorSpaceResponse> {
    return request(`/api/blogs/authors/${encodeURIComponent(authorKey)}`, {
      explicitToken,
      sessionVersion,
      requiresAuthSession,
    })
  },

  listAuthors(page = 1, page_size = 24, q?: string): Promise<BlogAuthorListResponse> {
    const qs = new URLSearchParams({
      page: String(page),
      page_size: String(page_size),
    })
    if (q && q.trim()) {
      qs.set('q', q.trim())
    }
    return request(`/api/blogs/authors?${qs.toString()}`)
  },

  listPosts(params: ListPostsParams = {}): Promise<BlogListResponse> {
    const qs = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== false) {
        qs.set(k, String(v))
      }
    })
    const query = qs.toString()
    return request(`/api/blogs${query ? `?${query}` : ''}`)
  },

  unlockPost(slugOrId: string | number, password: string): Promise<{ unlocked: boolean; unlock_token: string }> {
    return request(`/api/blogs/${encodeURIComponent(String(slugOrId))}/unlock`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    })
  },

  getPost(slugOrId: string | number, trackView = true, unlockToken?: string | null): Promise<BlogPostDetail> {
    return request(
      `/api/blogs/${encodeURIComponent(String(slugOrId))}${trackView ? '' : '?track_view=false'}`,
      { headers: unlockHeaders(unlockToken) }
    )
  },

  trackPostView(id: number) {
    const token = sessionManaged
      ? (boundSession.ready && getStoredToken() === boundSession.token ? boundSession.token : null)
      : getStoredToken()
    return request<{ view_count: number }>(`/api/blogs/${id}/view`, {
      method: 'POST',
      explicitToken: token,
      bypassSessionGuard: true,
    })
  },

  createPost(payload: BlogPostPayload): Promise<BlogPostDetail> {
    return request('/api/blogs', {
      method: 'POST',
      requiresAuthSession: true,
      body: JSON.stringify(payload),
    })
  },

  updatePost(postId: number, payload: Partial<BlogPostPayload>): Promise<BlogPostDetail> {
    return request(`/api/blogs/${postId}`, {
      method: 'PATCH',
      requiresAuthSession: true,
      body: JSON.stringify(payload),
    })
  },

  deletePost(postId: number, expectedUpdatedAt?: string | null): Promise<{ deleted: boolean; id: number }> {
    const query = expectedUpdatedAt
      ? `?expected_updated_at=${encodeURIComponent(expectedUpdatedAt)}`
      : ''
    return request(`/api/blogs/${postId}${query}`, { method: 'DELETE', requiresAuthSession: true })
  },

  moderatePost(
    postId: number,
    patch: {
      is_pinned?: boolean
      is_featured?: boolean
      plaza_hidden?: boolean
      expected_updated_at?: string | null
    },
    unlockToken?: string | null
  ): Promise<BlogPostDetail> {
    return request(`/api/blogs/${postId}/moderate`, {
      method: 'PATCH',
      requiresAuthSession: true,
      headers: unlockHeaders(unlockToken),
      body: JSON.stringify(patch),
    })
  },

  toggleLike(postId: number): Promise<{ liked: boolean; like_count: number }> {
    return request(`/api/blogs/${postId}/like`, { method: 'POST', requiresAuthSession: true })
  },

  toggleBookmark(postId: number): Promise<{ bookmarked: boolean; bookmark_count: number }> {
    return request(`/api/blogs/${postId}/bookmark`, { method: 'POST', requiresAuthSession: true })
  },

  listComments(postId: number, unlockToken?: string | null): Promise<{ items: BlogComment[]; total: number; locked?: boolean }> {
    return request(`/api/blogs/${postId}/comments`, {
      headers: unlockHeaders(unlockToken),
    })
  },

  createComment(
    postId: number,
    content: string,
    parentId?: number | null,
    unlockToken?: string | null
  ): Promise<BlogComment> {
    return request(`/api/blogs/${postId}/comments`, {
      method: 'POST',
      requiresAuthSession: true,
      headers: unlockHeaders(unlockToken),
      body: JSON.stringify({ content, parent_id: parentId ?? null }),
    })
  },

  deleteComment(commentId: number): Promise<{ deleted: boolean; comment_count: number }> {
    return request(`/api/blogs/comments/${commentId}`, { method: 'DELETE', requiresAuthSession: true })
  },

  listAdminComments(page = 1, pageSize = 20): Promise<BlogAdminCommentListResponse> {
    return request(`/api/blogs/admin/comments?page=${page}&page_size=${pageSize}`)
  },

  listMoments(params: {
    author?: string
    tag?: string
    visibility?: MomentVisibility
    mine?: boolean
    include_private?: boolean
    page?: number
    page_size?: number
  } = {}): Promise<BlogMomentListResponse> {
    const qs = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== false) qs.set(k, String(v))
    })
    const query = qs.toString()
    return request(`/api/blogs/moments${query ? `?${query}` : ''}`)
  },

  createMoment(payload: {
    content: string
    images?: string[]
    tags?: string[]
    mood?: string | null
    visibility: MomentVisibility
  }): Promise<BlogMoment> {
    return request('/api/blogs/moments', {
      method: 'POST',
      requiresAuthSession: true,
      body: JSON.stringify(payload),
    })
  },

  toggleMomentLike(momentId: number): Promise<{ liked: boolean; like_count: number }> {
    return request(`/api/blogs/moments/${momentId}/like`, { method: 'POST', requiresAuthSession: true })
  },

  deleteMoment(momentId: number): Promise<{ deleted: boolean; id: number }> {
    return request(`/api/blogs/moments/${momentId}`, { method: 'DELETE', requiresAuthSession: true })
  },

  uploadImage(
    file: File,
    tokenOrSignal?: string | null | AbortSignal,
    sessionVersion?: number
  ): Promise<{ id: string; url: string; content_type: string; size_bytes: number; deduplicated?: boolean }> {
    const form = new FormData()
    form.append('file', file)
    return request('/api/blogs/images', {
      method: 'POST',
      explicitToken: typeof tokenOrSignal === 'object' && tokenOrSignal !== null ? undefined : tokenOrSignal,
      signal: typeof tokenOrSignal === 'object' ? tokenOrSignal : undefined,
      sessionVersion,
      requiresAuthSession: true,
      body: form,
    })
  },

  listMyMedia(page = 1, pageSize = 20): Promise<BlogMediaListResponse> {
    return request(`/api/blogs/images/mine?page=${page}&page_size=${pageSize}`)
  },

  deleteMedia(imageId: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/blogs/images/${encodeURIComponent(imageId)}`, {
      method: 'DELETE',
      requiresAuthSession: true,
    })
  },

  listNotifications(page = 1, pageSize = 20): Promise<BlogNotificationListResponse> {
    return request(`/api/blogs/notifications?page=${page}&page_size=${pageSize}`)
  },

  markNotificationRead(id: number): Promise<{ id: number; is_read: boolean }> {
    return request(`/api/blogs/notifications/${id}/read`, { method: 'POST', requiresAuthSession: true })
  },

  markAllNotificationsRead(): Promise<{ ok: boolean }> {
    return request('/api/blogs/notifications/read-all', { method: 'POST', requiresAuthSession: true })
  },

  recordAnalyticsHit(path: string): Promise<{ ok: boolean }> {
    return request('/api/blogs/analytics/hit', {
      method: 'POST',
      explicitToken: null,
      bypassSessionGuard: true,
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({ path }),
    })
  },

  getAnalyticsSummary(): Promise<BlogAnalyticsSummary> {
    return request('/api/blogs/analytics/summary')
  },
}
