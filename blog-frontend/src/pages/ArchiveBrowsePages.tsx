import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePage, useRequest, Pagination, ErrorCard, useOverviewRequest } from '../components/Pagination'
import { WritingHeatmap } from '../components/WritingHeatmap'
import { Link, useSearchParams } from 'react-router-dom'
import { Eye, FolderOpen, Heart, Search, Tag, Users, X } from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { PostCard } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { usePageMeta } from '../hooks/usePageMeta'
import { formatShanghaiDate, groupPostsByShanghaiYear } from '../utils/dateFormat'

export function ArchivesPage() {
  const { user, loading: authLoading } = useAuth()
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawScope = searchParams.get('scope')
  const scopeWaitingAuth = authLoading && rawScope === 'mine'

  useEffect(() => {
    if (!authLoading && !user && rawScope === 'mine') {
      const next = new URLSearchParams(searchParams)
      next.delete('scope')
      next.delete('page')
      setSearchParams(next, { replace: true })
    }
  }, [authLoading, user, rawScope, searchParams, setSearchParams])

  const effectiveScope: 'plaza' | 'mine' =
    !authLoading && user && rawScope === 'mine' ? 'mine' : 'plaza'
  const myKey = user ? user.student_id || user.username : ''

  usePageMeta({
    title: effectiveScope === 'mine' ? '我的文章归档' : '全站文章归档',
    description:
      effectiveScope === 'mine'
        ? '按年份与时间线浏览我的文章归档'
        : '按年份与时间线浏览 USST XCPC 博客园全部文章',
  })

  const { page } = usePage()
  const listRequest = useCallback(
    () =>
      api.listPosts(
        effectiveScope === 'mine'
          ? { author: myKey, sort: 'archive', page, page_size: 50 }
          : { sort: 'archive', page, page_size: 50 }
      ),
    [effectiveScope, myKey, page]
  )
  const { data, loading, error } = useRequest(listRequest, !scopeWaitingAuth)
  const posts = data?.items ?? []

  const grouped = useMemo(() => groupPostsByShanghaiYear(posts), [posts])

  const switchScope = (nextScope: 'plaza' | 'mine') => {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    if (nextScope === 'mine') next.set('scope', 'mine')
    else next.delete('scope')
    setSearchParams(next)
  }

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="misty-sky" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            {effectiveScope === 'mine' ? '我的文章归档' : '全站文章归档'}
          </h1>
          <p
            className="motion-rise shadow-text mt-3 text-sm text-white/90"
            style={{ '--i': 1 } as React.CSSProperties}
          >
            = 历史共 {data?.total ?? 0} 篇时光记录 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          variant="plaza"
          statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <ErrorCard error={overviewError} />

      {user && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => switchScope('plaza')}
            className={`rounded-full px-4 py-1.5 font-semibold transition ${
              effectiveScope === 'plaza'
                ? 'btn-shoka shadow-xs'
                : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
            }`}
          >
            全站归档
          </button>
          <button
            type="button"
            onClick={() => switchScope('mine')}
            className={`rounded-full px-4 py-1.5 font-semibold transition ${
              effectiveScope === 'mine'
                ? 'btn-shoka shadow-xs'
                : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
            }`}
          >
            我的归档
          </button>
        </div>
      )}

      {!scopeWaitingAuth && (
        <WritingHeatmap
          author={effectiveScope === 'mine' ? myKey : undefined}
          title={
            effectiveScope === 'mine'
              ? '我的写作足迹 · 近 365 天'
              : '全站写作足迹 · 近 365 天'
          }
        />
      )}

      <div className="koharu-surface space-y-8 rounded-2xl p-4 sm:p-9">
        {scopeWaitingAuth || loading ? (
          <div className="space-y-3 py-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-[hsl(var(--muted)/0.65)]" />
            ))}
          </div>
        ) : grouped.length > 0 ? (
          grouped.map(([year, items]) => (
            <div key={year} className="space-y-3">
              <h2 className="font-koharu-round flex items-center gap-2 text-2xl font-extrabold text-[hsl(var(--primary))]">
                {year}
                <span className="text-xs font-normal text-[hsl(var(--muted-foreground))]">
                  {(data?.total_pages ?? 1) > 1
                    ? `(本页 ${items.length} 篇)`
                    : `(${items.length} 篇)`}
                </span>
              </h2>
              <div className="space-y-2 border-l-2 border-[hsl(var(--primary)/0.25)] pl-5">
                {items.map((p) => (
                  <Link
                    key={p.id}
                    to={`/post/${encodeURIComponent(p.slug)}`}
                    className="group relative flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 transition hover:bg-[hsl(var(--primary)/0.08)]"
                  >
                    <span className="absolute top-1/2 -left-[27px] h-3 w-3 -translate-y-1/2 rounded-full border-2 border-[hsl(var(--card))] bg-[hsl(var(--primary))]" />
                    <span className="min-w-0 break-words font-semibold group-hover:text-[hsl(var(--primary))]">
                      {p.title}
                    </span>
                    <span className="flex items-center gap-3 text-xs text-[hsl(var(--muted-foreground))]">
                      <span>{p.author.nickname || p.author.display_name}</span>
                      <span className="font-mono">
                        {formatShanghaiDate(p.published_at || p.created_at)}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ))
        ) : (
          <p className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">暂无文章</p>
        )}
      </div>
      <ErrorCard error={error} />
      {!scopeWaitingAuth && <Pagination data={data} />}
    </TwoColumnLayout>
  )
}

export function CategoriesPage() {
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const { categories: siteCategories } = useSiteConfig()
  const [searchParams, setSearchParams] = useSearchParams()
  const active = searchParams.get('name') || ''
  const { page } = usePage()
  const { data, loading, error } = useRequest(
    useCallback(() => api.listPosts({ category: active || undefined, page, page_size: 30 }), [
      page,
      active,
    ])
  )
  const posts = data?.items ?? []

  const mergedCategories = useMemo(() => {
    const metaByName = new Map(siteCategories.map((c) => [c.name, c]))
    const seen = new Set<string>()
    const list = (overview?.categories ?? []).map((c) => {
      seen.add(c.name)
      const meta = metaByName.get(c.name)
      return {
        name: c.name,
        post_count: c.post_count,
        color: meta?.color || '',
        description: meta?.description || '',
      }
    })
    for (const sc of siteCategories) {
      if (sc.is_enabled && !seen.has(sc.name)) {
        list.push({
          name: sc.name,
          post_count: 0,
          color: sc.color || '',
          description: sc.description || '',
        })
      }
    }
    return list
  }, [overview?.categories, siteCategories])

  const activeCategory = useMemo(
    () => mergedCategories.find((c) => c.name === active) ?? null,
    [mergedCategories, active]
  )

  usePageMeta({
    title: active ? `分类 · ${active}` : '全部分类',
    description: activeCategory?.description || '按分类浏览 USST XCPC 博客园技术文章',
  })

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="sakura-spring" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            {active ? `分类 · ${active}` : '全部分类'}
          </h1>
          {activeCategory?.description && (
            <p
              className="motion-rise shadow-text mt-3 text-sm text-white/90"
              style={{ '--i': 1 } as React.CSSProperties}
            >
              {activeCategory.description}
            </p>
          )}
        </HeroCover>
      }
      sider={
        <HomeSider
          variant="plaza"
          statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <ErrorCard error={overviewError} />
      <div className="koharu-surface space-y-3 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              !active ? 'btn-shoka' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" /> 全部
          </button>
          {mergedCategories.map((c) => (
            <button
              key={c.name}
              type="button"
              title={c.description || undefined}
              onClick={() => setSearchParams({ name: c.name })}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                active === c.name
                  ? 'btn-shoka'
                  : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
              }`}
            >
              {c.color && (
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/50"
                  style={{ backgroundColor: c.color }}
                />
              )}
              <span className="truncate">{c.name}</span>
              <span className="shrink-0 opacity-75">({c.post_count})</span>
            </button>
          ))}
        </div>
        {activeCategory?.description && (
          <div className="flex items-center gap-2 rounded-xl bg-[hsl(var(--background))] px-4 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
            {activeCategory.color && (
              <span
                className="h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: activeCategory.color }}
              />
            )}
            <span>{activeCategory.description}</span>
          </div>
        )}
      </div>

      <div className="space-y-5">
        {loading && <p>加载中…</p>}
        {posts.map((p, idx) => (
          <PostCard key={p.id} post={p} index={idx} pinScope="plaza" />
        ))}
      </div>
      <ErrorCard error={error} />
      <Pagination data={data} />
    </TwoColumnLayout>
  )
}

export function TagsPage() {
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const [searchParams, setSearchParams] = useSearchParams()
  const active = searchParams.get('name') || ''
  usePageMeta({
    title: active ? `标签 · #${active}` : '标签云',
    description: '按标签浏览 USST XCPC 博客园技术文章',
  })
  const { page } = usePage()
  const { data, loading, error } = useRequest(
    useCallback(() => api.listPosts({ tag: active || undefined, page, page_size: 30 }), [
      page,
      active,
    ])
  )
  const posts = data?.items ?? []

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="starry-night" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            {active ? `标签 · #${active}` : '标签云'}
          </h1>
        </HeroCover>
      }
      sider={
        <HomeSider
          variant="plaza"
          statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <ErrorCard error={overviewError} />
      <div className="koharu-surface flex flex-wrap items-center gap-2 rounded-2xl p-4 sm:gap-2.5 sm:p-6">
        {overview?.tags.map((t) => (
          <button
            key={t.name}
            type="button"
            onClick={() => setSearchParams(active === t.name ? {} : { name: t.name })}
            className={`inline-flex max-w-full items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold transition hover:scale-105 ${
              active === t.name
                ? 'btn-shoka shadow-sm'
                : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
            }`}
          >
            <Tag className="h-3 w-3 shrink-0" />
            <span className="truncate">{t.name}</span>
            <span className="shrink-0">({t.post_count})</span>
          </button>
        ))}
      </div>

      <div className="space-y-5">
        {loading && <p>加载中…</p>}
        {posts.map((p, idx) => (
          <PostCard key={p.id} post={p} index={idx} pinScope="plaza" />
        ))}
      </div>
      <ErrorCard error={error} />
      <Pagination data={data} />
    </TwoColumnLayout>
  )
}

export function BloggersPage() {
  usePageMeta({
    title: '集训队博主目录',
    description: '浏览 USST XCPC 集训队博主个人主页、文章与互动统计',
  })
  const { page } = usePage()
  const [searchParams, setSearchParams] = useSearchParams()
  const q = searchParams.get('q') || ''
  const [inputQ, setInputQ] = useState(q)

  useEffect(() => {
    setInputQ(q)
  }, [q])

  const { data, loading, error, refresh } = useRequest(
    useCallback(() => api.listAuthors(page, 24, q), [page, q])
  )
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()

  const applySearch = (nextQuery: string) => {
    const trimmed = nextQuery.trim()
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    if (trimmed) next.set('q', trimmed)
    else next.delete('q')
    setSearchParams(next)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    applySearch(inputQ)
  }

  const handleClear = () => {
    setInputQ('')
    applySearch('')
  }

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="sunset-campus" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            集训队博主目录
          </h1>
          <p
            className="motion-rise shadow-text mt-3 text-sm text-white/90"
            style={{ '--i': 1 } as React.CSSProperties}
          >
            = 每位队员都拥有独立的个人主页、歌单与追番墙 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          variant="plaza"
          statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <ErrorCard error={overviewError} />
      <form
        onSubmit={handleSubmit}
        className="koharu-surface flex flex-wrap items-center gap-2 rounded-2xl p-3 sm:p-3.5"
      >
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <input
            type="search"
            value={inputQ}
            onChange={(e) => setInputQ(e.target.value)}
            placeholder="搜索博主昵称、学号、年级或简介…"
            aria-label="搜索博主"
            className="w-full rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background))] py-2 pr-9 pl-10 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
          />
          {(inputQ || q) && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="清空搜索"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <button type="submit" className="btn-shoka rounded-full px-5 py-2 text-xs font-semibold">
          搜索
        </button>
      </form>
      {loading && <p role="status">正在加载博主…</p>}
      <ErrorCard error={error} />
      {error && (
        <button type="button" className="btn-shoka rounded-full px-4 py-2" onClick={refresh}>
          重试
        </button>
      )}
      {data && (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {q ? `搜索「${q}」共找到 ${data.total} 位博主` : `共 ${data.total} 位博主`}
        </p>
      )}
      {!loading && data && data.items.length === 0 && (
        <div className="koharu-surface rounded-2xl py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
          没有找到匹配的博主
        </div>
      )}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        {data?.items.map((item, idx) => {
          const av = resolveAssetUrl(item.author.avatar_url)
          const name = item.author.nickname || item.author.display_name
          return (
            <Link
              key={item.author.id}
              to={`/u/${encodeURIComponent(item.author_key)}`}
              className="koharu-surface motion-rise group flex items-center gap-4 rounded-2xl p-4 transition hover:-translate-y-1 hover:border-[hsl(var(--primary)/0.45)] sm:p-5"
              style={{ '--i': Math.min(idx, 5) } as React.CSSProperties}
            >
              {av ? (
                <img
                  src={av}
                  alt=""
                  className="h-16 w-16 shrink-0 rounded-full object-cover ring-2 ring-[hsl(var(--primary)/0.35)]"
                />
              ) : (
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xl font-bold text-white">
                  {name.slice(0, 1)}
                </span>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate font-koharu-round text-lg font-bold group-hover:text-[hsl(var(--primary))]">
                    {name}
                  </h3>
                  {item.author.grade && (
                    <span className="shrink-0 rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
                      {item.author.grade}
                    </span>
                  )}
                </div>
                <p className="line-clamp-1 text-xs text-[hsl(var(--muted-foreground))]">
                  {item.author.bio || `${item.author_key} · USST XCPC 集训队博主`}
                </p>
                <div className="flex items-center gap-3 pt-1 text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-[hsl(var(--primary))]" /> {item.post_count} 篇
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" /> {item.total_views}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Heart className="h-3.5 w-3.5 text-[var(--color-pink)]" /> {item.total_likes}
                  </span>
                </div>
              </div>
            </Link>
          )
        })}
      </div>
      {data && (
        <Pagination data={{ page: data.page, total_pages: Math.ceil(data.total / data.page_size) }} />
      )}
    </TwoColumnLayout>
  )
}

export const AuthorsPage = BloggersPage
