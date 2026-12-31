export type ApiTokenScope = 'blog:read' | 'blog:write' | 'media:write'

export interface ApiTokenCreate {
  name: string
  scopes?: ApiTokenScope[]
  expires_at?: string | null
}

export interface ApiTokenItem {
  id: number
  name: string
  token_prefix: string
  scopes: ApiTokenScope[]
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
  status: 'active' | 'expired' | 'revoked' | 'invalidated'
  can_reveal?: boolean
}

export interface ApiTokenCreated {
  token: string
  item: ApiTokenItem
}

export interface ApiTokenRevealed {
  id: number
  token: string
}

export interface ApiTokenList {
  items: ApiTokenItem[]
}

export type BlogVisibility = 'public' | 'team' | 'private' | 'draft'
export type MomentVisibility = 'public' | 'team' | 'private'
export type BlogSortOption = 'latest' | 'hot' | 'likes' | 'updated' | 'archive'
export type ClickEffectMode = 'sakura' | 'sparkle' | 'ripple' | 'hearts' | 'off'
export type PageBgMode = 'default' | 'wallpaper' | 'dots' | 'sakura-mesh'
export type BroadcastLevel = 'info' | 'tip' | 'warning'
export type FestivalMode = 'none' | 'christmas' | 'spring' | 'sakura-fest'

export interface UserSummary {
  id: number
  username: string
  student_id: string | null
  display_name: string
  grade: string | null
  role: 'admin' | 'member'
  is_active: boolean
  avatar_url: string | null
}

export interface BlogAuthorSummary {
  id: number
  username: string
  student_id: string | null
  display_name: string
  nickname: string
  grade: string | null
  role: 'admin' | 'member'
  is_active: boolean
  avatar_url: string | null
  bio: string
}

export interface BlogSocialLinks {
  github?: string | null
  bilibili?: string | null
  netease?: string | null
  codeforces?: string | null
  atcoder?: string | null
  email?: string | null
  website?: string | null
}

export type AmbientEffect = 'sakura' | 'snow' | 'firefly' | 'off'
export type FontFamily = 'rounded' | 'sans' | 'serif' | 'kaiti' | 'mono' | 'custom'
export type FontScale = 'compact' | 'standard' | 'large' | 'xlarge'
export type ModuleKey = 'moments' | 'music' | 'bangumi' | 'about' | 'archives' | 'social' | 'stats'

export interface BlogPlazaStyle {
  enabled: boolean
  hero_cover_url: string | null
  bg_mode: PageBgMode
  bg_image_url: string | null
  bg_blur: number
  bg_opacity: number
  accent_color: string | null
}

export interface EffectiveVisualTheme {
  bg_mode: PageBgMode
  bg_image_url: string | null
  bg_blur: number
  bg_opacity: number
  accent_color: string | null
}

export interface BlogThemeConfig {
  visible_modules?: Partial<Record<ModuleKey, boolean>>
  announcement?: string | null
  ambient_effect?: AmbientEffect
  font_family?: FontFamily
  custom_font?: string | null
  font_scale?: FontScale
  bg_mode?: PageBgMode
  bg_image_url?: string | null
  bg_blur?: number
  bg_opacity?: number
  accent_color?: string
  default_mode?: 'light' | 'dark'
  click_effect?: ClickEffectMode
  petals_enabled?: boolean
  wave_enabled?: boolean
  plaza_style?: BlogPlazaStyle
}

export type BlogThemePatch = Omit<BlogThemeConfig, 'plaza_style'> & {
  plaza_style?: Partial<BlogPlazaStyle>
}

export interface PlaylistItem {
  id: string
  title: string
  artist: string
  cover_url?: string | null
  audio_url?: string | null
  note?: string | null
  lyrics?: string
}

export interface BangumiItem {
  id: string
  title: string
  cover_url?: string | null
  status: 'watching' | 'watched' | 'wish'
  score: number
  progress: string
  comment: string
  tags: string[]
  bangumi_url?: string | null
}

export interface BlogProfile {
  user_id: number
  author_key: string
  nickname: string | null
  site_title: string | null
  site_subtitle: string | null
  bio: string
  about_md: string
  hero_cover_url: string | null
  social_links: BlogSocialLinks
  theme_config: BlogThemeConfig
  playlist: PlaylistItem[]
  bangumi: BangumiItem[]
  updated_at: string | null
}

export type BlogProfilePatch = Partial<
  Omit<BlogProfile, 'user_id' | 'author_key' | 'updated_at' | 'theme_config'>
> & {
  theme_config?: BlogThemePatch
  expected_updated_at?: string | null
  expect_uninitialized?: boolean
}

export interface BlogPostRef {
  id: number
  slug: string
  title: string
  category: string
  published_at: string | null
  cover_url?: string | null
  created_at?: string
  author_name?: string
  author_key?: string
}

export interface BlogPostSummary {
  id: number
  slug: string
  title: string
  summary: string
  cover_url: string | null
  category: string
  series_name: string | null
  tags: string[]
  visibility: BlogVisibility
  is_pinned: boolean
  is_featured: boolean
  author_pinned: boolean
  show_in_plaza: boolean
  plaza_hidden: boolean
  is_password_protected?: boolean
  comments_enabled?: boolean
  related_contest_slug: string | null
  related_problem_url: string | null
  word_count: number
  reading_minutes: number
  view_count: number
  like_count: number
  comment_count: number
  bookmark_count: number
  published_at: string | null
  created_at: string
  updated_at: string
  author: BlogAuthorSummary
}

export interface BlogPostDetail extends BlogPostSummary {
  content_md: string
  is_unlocked?: boolean
  summary_is_auto?: boolean | null
  summary_confirmed?: boolean | null
  viewer_has_liked: boolean
  viewer_has_bookmarked: boolean
  can_edit: boolean
  can_delete: boolean
  can_moderate: boolean
  prev_post: BlogPostRef | null
  next_post: BlogPostRef | null
  series_posts: BlogPostRef[]
  related_posts: BlogPostRef[]
}

export interface BlogListResponse {
  items: BlogPostSummary[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export interface BlogOverviewResponse {
  total_posts: number
  total_authors: number
  directory_authors?: number
  total_categories: number
  total_tags: number
  total_views: number
  total_moments: number
  categories: { name: string; post_count: number; recent_posts: BlogPostRef[] }[]
  tags: { name: string; post_count: number }[]
  series: { name: string; author_key: string; author_name: string; post_count: number }[]
  top_authors: BlogAuthorRank[]
}

export interface BlogAuthorRank {
  author: BlogAuthorSummary
  author_key: string
  post_count: number
  total_views: number
  total_likes: number
}

export interface BlogAuthorListResponse {
  items: BlogAuthorRank[]
  total: number
  page: number
  page_size: number
}

export interface BlogAuthorSpaceResponse {
  author: BlogAuthorSummary
  author_key: string
  profile: BlogProfile
  post_count: number
  moment_count: number
  total_views: number
  total_likes: number
  total_comments: number
  categories: { name: string; post_count: number }[]
  tags: { name: string; post_count: number }[]
  series: { name: string; post_count: number }[]
  own_counts: {
    public: number
    team: number
    private: number
    draft: number
    total: number
  } | null
}

export interface BlogMoment {
  id: number
  content: string
  images: string[]
  tags: string[]
  mood: string | null
  visibility: MomentVisibility
  like_count: number
  viewer_has_liked: boolean
  can_delete: boolean
  created_at: string
  updated_at: string
  author: BlogAuthorSummary
}

export interface BlogMomentListResponse {
  items: BlogMoment[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

export interface BlogComment {
  id: number
  post_id: number
  parent_id: number | null
  content: string
  created_at: string
  updated_at: string
  author: BlogAuthorSummary
  can_delete: boolean
}

export interface MySpaceStats {
  articles: number
  categories: number
  tags: number
}

export type MySpaceStatsStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface BlogPostPayload {
  title: string
  summary?: string
  content_md: string
  cover_url?: string | null
  category: string
  series_name?: string | null
  tags: string[]
  visibility: BlogVisibility
  author_pinned?: boolean
  show_in_plaza?: boolean
  slug?: string | null
  comments_enabled?: boolean
  password?: string | null
  clear_password?: boolean
  expected_updated_at?: string | null
  related_contest_slug?: string | null
  related_problem_url?: string | null
}

export interface BlogSiteConfig {
  id: number
  site_title: string
  site_subtitle: string
  hero_cover_url: string | null
  footer_copyright: string
  footer_note: string
  broadcast_enabled: boolean
  broadcast_title: string
  broadcast_content: string
  broadcast_level: BroadcastLevel
  broadcast_version: number
  broadcast_expires_at: string | null
  broadcast_active: boolean
  comments_enabled: boolean
  festival_mode: FestivalMode
  analytics_enabled: boolean
  updated_at: string | null
}

export type BlogSiteConfigPatch = Partial<
  Omit<BlogSiteConfig, 'id' | 'broadcast_active' | 'updated_at'>
> & {
  expected_updated_at?: string | null
}

export interface BlogCategoryItem {
  id: number
  name: string
  slug: string
  description: string
  color: string
  sort_order: number
  is_enabled: boolean
  created_at: string
  updated_at: string
}

export interface BlogCategoryListResponse {
  items: BlogCategoryItem[]
  include_disabled: boolean
}

export interface BlogCategoryPayload {
  name: string
  slug: string
  description?: string
  color?: string
  sort_order?: number
  is_enabled?: boolean
}

export interface BlogNotificationItem {
  id: number
  kind: string
  post_id: number
  post_slug: string
  post_title: string
  comment_id: number | null
  excerpt: string
  is_read: boolean
  created_at: string
  actor: BlogAuthorSummary
}

export interface BlogNotificationListResponse {
  items: BlogNotificationItem[]
  unread_count: number
  total: number
  page: number
  page_size: number
}

export interface BlogMediaItem {
  id: string
  url: string
  filename: string
  content_type: string
  size_bytes: number
  created_at: string
  ref_count: number
}

export interface BlogMediaListResponse {
  items: BlogMediaItem[]
  total: number
  page: number
  page_size: number
  total_bytes: number
  quota_bytes: number
}

export interface BlogAdminCommentItem {
  id: number
  post_id: number
  post_slug: string
  post_title: string
  post_visibility: BlogVisibility
  parent_id: number | null
  content: string
  created_at: string
  updated_at: string
  author: BlogAuthorSummary
}

export interface BlogAdminCommentListResponse {
  items: BlogAdminCommentItem[]
  total: number
  page: number
  page_size: number
}

export interface BlogAnalyticsSummary {
  enabled: boolean
  total_hits_14d: number
  today_hits: number
  daily: { date: string; hits: number }[]
  top_paths: { path: string; hits: number }[]
}
