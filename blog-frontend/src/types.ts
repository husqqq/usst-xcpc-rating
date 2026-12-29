export type BlogVisibility = 'public' | 'team' | 'private' | 'draft'
export type MomentVisibility = 'public' | 'team' | 'private'
export type BlogSortOption = 'latest' | 'hot' | 'likes' | 'updated'
export type ClickEffectMode = 'sakura' | 'sparkle' | 'ripple' | 'hearts' | 'off'
export type PageBgMode = 'default' | 'wallpaper' | 'dots' | 'sakura-mesh'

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
}

export interface PlaylistItem {
  id: string
  title: string
  artist: string
  cover_url?: string | null
  audio_url?: string | null
  note?: string | null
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

export interface BlogPostRef {
  id: number
  slug: string
  title: string
  category: string
  published_at: string | null
  cover_url?: string | null
  created_at?: string
  author_name?: string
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
  total_categories: number
  total_tags: number
  total_views: number
  total_moments: number
  categories: { name: string; post_count: number; recent_posts: BlogPostRef[] }[]
  tags: { name: string; post_count: number }[]
  series: { name: string; author_key: string; author_name: string; post_count: number }[]
  top_authors: {
    author: BlogAuthorSummary
    author_key: string
    post_count: number
    total_views: number
    total_likes: number
  }[]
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

export interface BlogPostPayload {
  title: string
  summary?: string | null
  content_md: string
  cover_url?: string | null
  category: string
  series_name?: string | null
  tags: string[]
  visibility: BlogVisibility
  slug?: string | null
  related_contest_slug?: string | null
  related_problem_url?: string | null
}
