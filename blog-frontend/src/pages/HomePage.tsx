import { useCallback } from 'react'
import { usePage, useRequest, ErrorCard, useOverviewRequest } from '../components/Pagination'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  PenSquare,
  Search,
  Sparkles,
  Users,
} from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { CategoryFlipCards, PostCard } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { usePageMeta } from '../hooks/usePageMeta'
import type { BlogSortOption } from '../types'
import {
  resolvePlazaDirectoryAuthorCount,
  shouldShowPlazaAuthorsSection,
} from '../utils/blogLinks'

const SORTS: { id: BlogSortOption; label: string }[] = [
  { id: 'latest', label: '最新发布' },
  { id: 'hot', label: '综合最热' },
  { id: 'likes', label: '最多点赞' },
  { id: 'updated', label: '最近更新' },
]

export function HomePage() {
  const { user } = useAuth()
  const { setSearchOpen } = useKoharu()
  const { siteConfig } = useSiteConfig()
  const [searchParams, setSearchParams] = useSearchParams()

  usePageMeta({
    title: siteConfig.site_title,
    description: siteConfig.site_subtitle,
  })

  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const sort = SORTS.find(option => option.id === searchParams.get('sort'))?.id ?? 'latest'
  const featured = searchParams.get('featured') === '1'
  const { page } = usePage()
  const { data: listData, loading, error } = useRequest(useCallback(
    () => api.listPosts({ sort, featured: featured || undefined, page, page_size: 10 }),
    [sort, featured, page]
  ))

  const patchParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(patch).forEach(([k, v]) => {
      if (!v) next.delete(k)
      else next.set(k, v)
    })
    if (!('page' in patch)) next.delete('page')
    setSearchParams(next)
  }

  const cover = (
    <HeroCover scope="plaza">
      <p className="motion-rise shadow-text text-xs font-semibold tracking-[0.28em] text-white/90 uppercase">
        USST XCPC
      </p>
      <h1
        className="motion-rise cover-title-shadow font-koharu-round mt-3 max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl md:text-5xl"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        {siteConfig.site_title || 'USST XCPC 博客园'}
      </h1>
      <p
        className="motion-rise shadow-text mt-4 text-sm tracking-[0.18em] text-white/92 sm:text-base"
        style={{ '--i': 2 } as React.CSSProperties}
      >
        = {siteConfig.site_subtitle || '记录每一道 AC 与每一次成长'} =
      </p>
      <div
        className="motion-rise mt-6 flex flex-wrap items-center justify-center gap-3"
        style={{ '--i': 3 } as React.CSSProperties}
      >
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="inline-flex items-center gap-2 rounded-full border border-white/35 bg-white/18 px-5 py-2 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-white/28"
        >
          <Search className="h-3.5 w-3.5" />
          搜索文章 / 题解 / 博主 (⌘K)
        </button>
        {user ? (
          <Link
            to="/write"
            className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold shadow-md"
          >
            <PenSquare className="h-3.5 w-3.5" />
            开始写作
          </Link>
        ) : (
          <Link
            to="/login"
            className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold shadow-md"
          >
            登录开通我的个人主页
          </Link>
        )}
      </div>
    </HeroCover>
  )

  const sider = (
    <HomeSider
      variant="plaza"
      statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
      stats={{
        articles: overview?.total_posts ?? 0,
        categories: overview?.total_categories ?? 0,
        tags: overview?.total_tags ?? 0,
      }}
    />
  )

  return (
    <TwoColumnLayout cover={cover} sider={sider}>
      {/* Featured 3D Flip Category Cards */}
      {page === 1 && !featured && overview && overview.categories.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-koharu-round flex items-center gap-2 text-lg font-bold">
              <span className="h-5 w-1.5 rounded-full bg-[hsl(var(--primary))]" />
              精选分类
            </h2>
            <Link
              to="/categories"
              className="text-xs font-medium text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]"
            >
              全部分类 →
            </Link>
          </div>
          <CategoryFlipCards categories={overview.categories} />
        </section>
      )}

      {/* Active Bloggers Strip */}
      {page === 1 && shouldShowPlazaAuthorsSection(overview) && overview && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-koharu-round flex items-center gap-2 text-lg font-bold">
              <span className="h-5 w-1.5 rounded-full bg-[hsl(var(--primary))]" />
              广场活跃博主
            </h2>
            <Link
              to="/bloggers"
              className="inline-flex items-center gap-1 text-xs font-medium text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]"
            >
              <Users className="h-3.5 w-3.5" />
              全部博主 ({resolvePlazaDirectoryAuthorCount(overview)}) →
            </Link>
          </div>
          {overview.top_authors.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {overview.top_authors.slice(0, 4).map((item) => {
                const av = resolveAssetUrl(item.author.avatar_url)
                const name = item.author.nickname || item.author.display_name
                return (
                  <Link
                    key={item.author.id}
                    to={`/u/${encodeURIComponent(item.author_key)}`}
                    className="koharu-surface group flex items-center gap-3 rounded-xl p-3 transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
                  >
                    {av ? (
                      <img src={av} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-[hsl(var(--primary)/0.25)]" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-sm font-bold text-white">
                        {name.slice(0, 1)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold group-hover:text-[hsl(var(--primary))]">
                        {name}
                      </p>
                      <p className="truncate text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                        {item.post_count} 篇 · {item.total_likes} 赞
                      </p>
                    </div>
                  </Link>
                )
              })}
            </div>
          ) : (
            <div className="koharu-surface flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-xs text-[hsl(var(--muted-foreground))]">
              <span>当前广场暂无公开发布的文章，前往博主目录看看各位成员的个人主页吧</span>
              <Link to="/bloggers" className="font-semibold text-[hsl(var(--primary))] hover:underline">
                浏览全部博主 →
              </Link>
            </div>
          )}
        </section>
      )}

      {/* Article List Header & Sort Pills */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="h-5 w-1.5 rounded-full bg-[hsl(var(--primary))]" />
            <h2 className="font-koharu-round text-lg font-bold">
              {featured ? '精华推荐' : '最新文章'}
            </h2>
            {listData && (
              <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
                {listData.total}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => patchParams({ featured: featured ? null : '1' })}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-semibold transition ${
                featured
                  ? 'btn-shoka shadow-xs'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              精华
            </button>
            <div className="flex flex-wrap items-center rounded-full bg-[hsl(var(--muted))] p-0.5">
              {SORTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => patchParams({ sort: s.id === 'latest' ? null : s.id })}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition sm:px-3 ${
                    sort === s.id
                      ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                      : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
                  }`}
                >
                  {s.id === 'hot' && <Flame className="h-3 w-3" />}
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <ErrorCard error={overviewError} />
        {error ? <ErrorCard error={error} /> : loading ? (
          <div className="space-y-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="koharu-surface h-52 animate-pulse rounded-xl opacity-70" />
            ))}
          </div>
        ) : listData && listData.items.length > 0 ? (
          <div className="space-y-5">
            {listData.items.map((post, idx) => (
              <PostCard key={post.id} post={post} index={idx} pinScope="plaza" />
            ))}
          </div>
        ) : (
          <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
            暂无文章，快去写作室发表第一篇吧 ✨
          </div>
        )}

        {listData && listData.total_pages > 1 && (
          <div className="flex items-center justify-center gap-3 pt-4">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => patchParams({ page: String(page - 1) })}
              className="koharu-surface inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-45"
            >
              <ChevronLeft className="h-4 w-4" /> 上一页
            </button>
            <span className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
              {page} / {listData.total_pages}
            </span>
            <button
              type="button"
              disabled={page >= listData.total_pages}
              onClick={() => patchParams({ page: String(page + 1) })}
              className="koharu-surface inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-45"
            >
              下一页 <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </section>
    </TwoColumnLayout>
  )
}
