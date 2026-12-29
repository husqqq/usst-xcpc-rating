import type {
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
  BlogSiteConfig,
  BlogSiteConfigPatch,
  BlogSortOption,
  BlogVisibility,
  MomentVisibility,
  UserSummary,
} from './types'

const TOKEN_KEY = 'usst_rating_token'
const BASE_PREFIX = import.meta.env.BASE_URL.replace(/\/+$/, '')

const RAW_API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').trim().replace(/\/+$/, '')
const API_BASE = RAW_API_BASE || BASE_PREFIX

function apiUrl(path: string) {
  return path.startsWith('/api/') && API_BASE && !path.startsWith(`${API_BASE}/`) ? API_BASE + path : path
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

export function resolveAssetUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  if (url.startsWith('preset:')) {
    const key = url.slice('preset:'.length)
    return resolvePresetCoverUrl(key)
  }
  if (url.startsWith('/api/')) return apiUrl(url)
  if (url.startsWith('/') && BASE_PREFIX && !url.startsWith(`${BASE_PREFIX}/`)) {
    return `${BASE_PREFIX}${url}`
  }
  return url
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
  const found = COVER_PRESETS.find((c) => c.key === key)
  return found ? found.url : COVER_PRESETS[0].url
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken()
  const headers = new Headers(options.headers || {})
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(apiUrl(path), { ...options, headers })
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
      body: JSON.stringify(patch),
    })
  },

  listCategories(includeDisabled = false): Promise<BlogCategoryListResponse> {
    return request(`/api/blogs/categories${includeDisabled ? '?include_disabled=true' : ''}`)
  },

  createCategory(body: BlogCategoryPayload): Promise<BlogCategoryItem> {
    return request('/api/blogs/admin/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },

  updateCategory(id: number, patch: Partial<BlogCategoryPayload>): Promise<BlogCategoryItem> {
    return request(`/api/blogs/admin/categories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  },

  deleteCategory(id: number): Promise<{ deleted: boolean; id: number }> {
    return request(`/api/blogs/admin/categories/${id}`, { method: 'DELETE' })
  },

  // Auth & Account (shared with USST XCPC backend)
  login(username: string, password: string): Promise<{ access_token: string; user: UserSummary }> {
    return request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    })
  },

  getMe(): Promise<UserSummary> {
    return request('/api/auth/me')
  },

  uploadAvatar(file: File): Promise<UserSummary> {
    const form = new FormData()
    form.append('file', file)
    return request('/api/profile/avatar', { method: 'POST', body: form })
  },

  deleteAvatar(): Promise<UserSummary> {
    return request('/api/profile/avatar', { method: 'DELETE' })
  },

  // Blog Garden APIs
  getOverview(): Promise<BlogOverviewResponse> {
    return request('/api/blogs/overview')
  },

  getMyBlogProfile(): Promise<BlogProfile> {
    return request('/api/blogs/profile/me')
  },

  updateMyBlogProfile(patch: Partial<BlogProfile>): Promise<BlogProfile> {
    return request('/api/blogs/profile/me', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  },

  getAuthorSpace(authorKey: string): Promise<BlogAuthorSpaceResponse> {
    return request(`/api/blogs/authors/${encodeURIComponent(authorKey)}`)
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
    return request<{ view_count: number }>(`/api/blogs/${id}/view`, { method: 'POST' })
  },

  createPost(payload: BlogPostPayload): Promise<BlogPostDetail> {
    return request('/api/blogs', { method: 'POST', body: JSON.stringify(payload) })
  },

  updatePost(postId: number, payload: Partial<BlogPostPayload>): Promise<BlogPostDetail> {
    return request(`/api/blogs/${postId}`, { method: 'PATCH', body: JSON.stringify(payload) })
  },

  deletePost(postId: number): Promise<{ deleted: boolean; id: number }> {
    return request(`/api/blogs/${postId}`, { method: 'DELETE' })
  },

  moderatePost(postId: number, patch: { is_pinned?: boolean; is_featured?: boolean }): Promise<BlogPostDetail> {
    return request(`/api/blogs/${postId}/moderate`, { method: 'PATCH', body: JSON.stringify(patch) })
  },

  toggleLike(postId: number): Promise<{ liked: boolean; like_count: number }> {
    return request(`/api/blogs/${postId}/like`, { method: 'POST' })
  },

  toggleBookmark(postId: number): Promise<{ bookmarked: boolean; bookmark_count: number }> {
    return request(`/api/blogs/${postId}/bookmark`, { method: 'POST' })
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
      headers: unlockHeaders(unlockToken),
      body: JSON.stringify({ content, parent_id: parentId ?? null }),
    })
  },

  deleteComment(commentId: number): Promise<{ deleted: boolean; comment_count: number }> {
    return request(`/api/blogs/comments/${commentId}`, { method: 'DELETE' })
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
    return request('/api/blogs/moments', { method: 'POST', body: JSON.stringify(payload) })
  },

  toggleMomentLike(momentId: number): Promise<{ liked: boolean; like_count: number }> {
    return request(`/api/blogs/moments/${momentId}/like`, { method: 'POST' })
  },

  deleteMoment(momentId: number): Promise<{ deleted: boolean; id: number }> {
    return request(`/api/blogs/moments/${momentId}`, { method: 'DELETE' })
  },

  uploadImage(file: File): Promise<{ id: string; url: string; content_type: string; size_bytes: number }> {
    const form = new FormData()
    form.append('file', file)
    return request('/api/blogs/images', { method: 'POST', body: form })
  },

  listMyMedia(page = 1, pageSize = 20): Promise<BlogMediaListResponse> {
    return request(`/api/blogs/images/mine?page=${page}&page_size=${pageSize}`)
  },

  deleteMedia(imageId: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/blogs/images/${encodeURIComponent(imageId)}`, { method: 'DELETE' })
  },

  listNotifications(page = 1, pageSize = 20): Promise<BlogNotificationListResponse> {
    return request(`/api/blogs/notifications?page=${page}&page_size=${pageSize}`)
  },

  markNotificationRead(id: number): Promise<{ id: number; is_read: boolean }> {
    return request(`/api/blogs/notifications/${id}/read`, { method: 'POST' })
  },

  markAllNotificationsRead(): Promise<{ ok: boolean }> {
    return request('/api/blogs/notifications/read-all', { method: 'POST' })
  },

  recordAnalyticsHit(path: string): Promise<{ ok: boolean }> {
    return request('/api/blogs/analytics/hit', {
      method: 'POST',
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({ path }),
    })
  },

  getAnalyticsSummary(): Promise<BlogAnalyticsSummary> {
    return request('/api/blogs/analytics/summary')
  },
}
