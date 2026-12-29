import { Link } from 'react-router-dom'
import {
  Calendar,
  Clock,
  Eye,
  FilePenLine,
  FileText,
  Flag,
  Heart,
  Lock,
  MessageCircle,
  Pin,
  Sparkles,
  Tag,
  Users,
} from 'lucide-react'
import { COVER_PRESETS, resolveAssetUrl } from '../api'
import type { BlogOverviewResponse, BlogPostSummary, BlogVisibility } from '../types'

function pickPresetUrl(seed: string): string {
  let h = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return COVER_PRESETS[Math.abs(h) % COVER_PRESETS.length].url
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${formatDate(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function visibilityLabel(v: BlogVisibility): { label: string; cls: string } {
  switch (v) {
    case 'team':
      return { label: '仅队内', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30' }
    case 'private':
      return { label: '仅自己可见', cls: 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30' }
    case 'draft':
      return { label: '草稿', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30' }
    default:
      return { label: '公开', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30' }
  }
}

export function PostCard({
  post,
  index,
  showVisibility = false,
}: {
  post: BlogPostSummary
  index: number
  showVisibility?: boolean
}) {
  const leftClip = index % 2 === 0
  const coverSrc = resolveAssetUrl(post.cover_url) || pickPresetUrl(post.slug + post.category)
  const authorKey = post.author.student_id || post.author.username
  const avatarSrc = resolveAssetUrl(post.author.avatar_url)
  const vis = visibilityLabel(post.visibility)
  const href = `/post/${encodeURIComponent(post.slug)}`

  return (
    <article
      className="post-item-card motion-rise group relative flex flex-col overflow-hidden rounded-xl md:min-h-[248px] md:flex-row"
      style={{ '--i': Math.min(index, 5) } as React.CSSProperties}
    >
      {/* Alternating Diagonal Clip-Path Anime Cover */}
      <Link
        to={href}
        tabIndex={-1}
        aria-hidden="true"
        className={`post-item-cover relative block h-48 w-full shrink-0 overflow-hidden md:h-auto md:w-[45%] ${
          leftClip ? 'clip-path-post-img-left md:order-1' : 'clip-path-post-img-right md:order-2'
        }`}
      >
        <img
          src={coverSrc}
          alt=""
          loading="lazy"
          className="post-item-cover-media h-full w-full object-cover"
        />
        {(post.is_pinned || post.is_featured) && (
          <div className={`absolute top-2.5 z-10 flex gap-1.5 ${leftClip ? 'left-2.5' : 'right-2.5'}`}>
            {post.is_pinned && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#e9546b]/90 px-2.5 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                <Pin className="h-3 w-3" /> 置顶
              </span>
            )}
            {post.is_featured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-2.5 py-0.5 text-xs font-semibold text-white backdrop-blur-sm">
                <Sparkles className="h-3 w-3" /> 精华
              </span>
            )}
          </div>
        )}
      </Link>

      {/* Content */}
      <div
        className={`relative flex min-w-0 flex-1 flex-col justify-between gap-2.5 px-5 pt-4 pb-11 md:py-4 ${
          leftClip ? 'md:order-2 md:pr-5 md:pl-2' : 'md:order-1 md:pr-2 md:pl-5'
        }`}
      >
        <div className="space-y-2">
          {/* Meta row */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to={`/u/${encodeURIComponent(authorKey)}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] py-0.5 pr-2.5 pl-1 font-medium text-[hsl(var(--foreground))] transition hover:text-[hsl(var(--primary))]"
              >
                {avatarSrc ? (
                  <img src={avatarSrc} alt="" className="h-5 w-5 rounded-full object-cover" />
                ) : (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                    {(post.author.nickname || post.author.display_name).slice(0, 1)}
                  </span>
                )}
                <span className="max-w-[90px] truncate">
                  {post.author.nickname || post.author.display_name}
                </span>
              </Link>
              <Link
                to={`/categories?name=${encodeURIComponent(post.category)}`}
                className="inline-flex items-center gap-1 transition hover:text-[var(--color-blue)]"
              >
                <Flag className="h-3 w-3 text-[hsl(var(--primary))]" />
                {post.category}
              </Link>
            </div>
            <div className="flex items-center gap-2.5 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3 w-3" />
                {formatDate(post.published_at || post.created_at)}
              </span>
              <span className="hidden items-center gap-1 sm:inline-flex">
                <Clock className="h-3 w-3" />
                {post.reading_minutes}m
              </span>
              <span className="inline-flex items-center gap-1">
                <Eye className="h-3 w-3" />
                {post.view_count}
              </span>
            </div>
          </div>

          {/* Title + Visibility */}
          <div className="flex items-center gap-2">
            <Link to={href} className="min-w-0 flex-1">
              <h2 className="line-clamp-1 font-koharu-round text-2xl font-bold text-[hsl(var(--primary))] transition-colors hover:text-[var(--color-blue)]">
                {post.title}
              </h2>
            </Link>
            {post.is_password_protected && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
                <Lock className="h-3.5 w-3.5" />
                加密
              </span>
            )}
            {(showVisibility || post.visibility !== 'public') && (
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${vis.cls}`}>
                {post.visibility === 'private' && <Lock className="h-3.5 w-3.5" />}
                {post.visibility === 'team' && <Users className="h-3.5 w-3.5" />}
                {post.visibility === 'draft' && <FilePenLine className="h-3.5 w-3.5" />}
                {vis.label}
              </span>
            )}
          </div>

          <p className="line-clamp-3 min-h-[4.5rem] text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            {post.summary || '点击阅读完整内容、代码模板与讨论。'}
          </p>
        </div>

        {/* Tags & Counts */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 pt-1 ${
            leftClip ? 'md:pr-20' : 'md:pl-20'
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {post.tags.slice(0, 4).map((t) => (
              <Link
                key={t}
                to={`/tags?name=${encodeURIComponent(t)}`}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-[hsl(var(--muted-foreground))] transition hover:text-[hsl(var(--primary))]"
              >
                <Tag className="h-3 w-3 text-[hsl(var(--primary))]" />
                {t}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
            <span className="inline-flex items-center gap-1">
              <Heart className="h-3.5 w-3.5 text-[var(--color-pink)]" />
              {post.like_count}
            </span>
            <span className="inline-flex items-center gap-1">
              <MessageCircle className="h-3.5 w-3.5 text-[var(--color-blue)]" />
              {post.comment_count}
            </span>
          </div>
        </div>

        {/* Tucked Shoka Corner `more...` Button */}
        <Link
          to={href}
          className={`btn-shoka absolute bottom-0 px-5 py-2 text-sm font-semibold tracking-wide ${
            leftClip
              ? 'right-0 rounded-tl-2xl rounded-br-xl md:group-hover:translate-x-1'
              : 'right-0 rounded-tl-2xl rounded-br-xl md:right-auto md:left-0 md:rounded-tl-none md:rounded-tr-2xl md:rounded-br-none md:rounded-bl-xl md:group-hover:-translate-x-1'
          }`}
        >
          more...
        </Link>
      </div>
    </article>
  )
}

export function CategoryFlipCards({
  categories,
}: {
  categories: BlogOverviewResponse['categories']
}) {
  if (!categories.length) return null
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
      {categories.slice(0, 4).map((cat, i) => (
        <div
          key={cat.name}
          className="flip-card motion-rise"
          style={{ '--i': i } as React.CSSProperties}
          tabIndex={0}
        >
          <div className="flip-card-inner">
            <div className="flip-card-front flex flex-col items-center justify-center p-5 text-white">
              <img
                src={COVER_PRESETS[i % COVER_PRESETS.length].url}
                alt=""
                className="absolute inset-0 -z-10 h-full w-full object-cover"
              />
              <div className="absolute inset-0 -z-10 bg-black/28" />
              <span className="absolute top-3 right-3 rounded-full bg-black/30 px-2.5 py-0.5 text-xs font-medium backdrop-blur-sm">
                {cat.post_count} 篇
              </span>
              <h3 className="cover-title-shadow font-koharu-round text-2xl font-bold tracking-wider">
                {cat.name}
              </h3>
            </div>

            <div className="flip-card-back relative flex flex-col justify-between px-5 pt-14 pb-4 text-left">
              <Link
                to={`/categories?name=${encodeURIComponent(cat.name)}`}
                className="shoka-ribbon text-sm"
              >
                {cat.name}
              </Link>
              <div className="grid max-h-[5.5rem] grid-cols-2 gap-x-4 gap-y-2 overflow-y-auto">
                {cat.recent_posts.slice(0, 6).map((p) => (
                  <Link
                    key={p.id}
                    to={`/post/${encodeURIComponent(p.slug)}`}
                    className="truncate text-sm font-medium text-[hsl(var(--primary))] hover:text-[var(--color-blue)]"
                  >
                    {p.title}
                  </Link>
                ))}
              </div>
              <div className="flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
                <FileText className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                共 {cat.post_count} 篇文章
              </div>
              <Link
                to={`/categories?name=${encodeURIComponent(cat.name)}`}
                className="btn-shoka absolute right-0 bottom-0 rounded-tl-2xl rounded-br-xl px-4 py-1.5 text-xs font-semibold"
              >
                more...
              </Link>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
