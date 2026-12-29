import { WritingHeatmap } from '../components/WritingHeatmap'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Eye, FolderOpen, Heart, Tag, Users } from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { formatDate, PostCard } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import type { BlogOverviewResponse, BlogPostSummary } from '../types'

function useOverview() {
  const [overview, setOverview] = useState<BlogOverviewResponse | null>(null)
  useEffect(() => {
    api.getOverview().then(setOverview).catch(() => {})
  }, [])
  return overview
}

export function ArchivesPage() {
  const overview = useOverview()
  const [posts, setPosts] = useState<BlogPostSummary[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api
      .listPosts({ page_size: 50 })
      .then((res) => setPosts(res.items))
      .finally(() => setLoading(false))
  }, [])

  const grouped = useMemo(() => {
    const map = new Map<string, BlogPostSummary[]>()
    for (const p of posts) {
      const year = String(new Date(p.published_at || p.created_at).getFullYear())
      const list = map.get(year) ?? []
      list.push(p)
      map.set(year, list)
    }
    return [...map.entries()]
  }, [posts])

  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="misty-sky" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            文章归档
          </h1>
          <p className="motion-rise shadow-text mt-3 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
            = 共收录 {overview?.total_posts ?? posts.length} 篇时光记录 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <WritingHeatmap />
      <div className="koharu-surface space-y-8 rounded-2xl p-6 sm:p-9">
        {loading ? (
          <p className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">加载归档中...</p>
        ) : grouped.length > 0 ? (
          grouped.map(([year, items]) => (
            <div key={year} className="space-y-3">
              <h2 className="font-koharu-round flex items-center gap-2 text-2xl font-extrabold text-[hsl(var(--primary))]">
                {year}
                <span className="text-xs font-normal text-[hsl(var(--muted-foreground))]">
                  ({items.length} 篇)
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
                    <span className="font-semibold group-hover:text-[hsl(var(--primary))]">{p.title}</span>
                    <span className="flex items-center gap-3 text-xs text-[hsl(var(--muted-foreground))]">
                      <span>{p.author.nickname || p.author.display_name}</span>
                      <span className="font-mono">{formatDate(p.published_at || p.created_at)}</span>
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
    </TwoColumnLayout>
  )
}

export function CategoriesPage() {
  const overview = useOverview()
  const [searchParams, setSearchParams] = useSearchParams()
  const active = searchParams.get('name') || ''
  const [posts, setPosts] = useState<BlogPostSummary[]>([])

  useEffect(() => {
    api
      .listPosts({ category: active || undefined, page_size: 30 })
      .then((res) => setPosts(res.items))
      .catch(() => setPosts([]))
  }, [active])

  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="sakura-spring" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            {active ? `分类 · ${active}` : '全部分类'}
          </h1>
        </HeroCover>
      }
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface flex flex-wrap gap-2.5 rounded-2xl p-5">
        <button
          type="button"
          onClick={() => setSearchParams({})}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
            !active ? 'btn-shoka' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
          }`}
        >
          <FolderOpen className="h-3.5 w-3.5" /> 全部
        </button>
        {overview?.categories.map((c) => (
          <button
            key={c.name}
            type="button"
            onClick={() => setSearchParams({ name: c.name })}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              active === c.name ? 'btn-shoka' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
            }`}
          >
            {c.name}
            <span className="opacity-75">({c.post_count})</span>
          </button>
        ))}
      </div>

      <div className="space-y-5">
        {posts.map((p, idx) => (
          <PostCard key={p.id} post={p} index={idx} />
        ))}
      </div>
    </TwoColumnLayout>
  )
}

export function TagsPage() {
  const overview = useOverview()
  const [searchParams, setSearchParams] = useSearchParams()
  const active = searchParams.get('name') || ''
  const [posts, setPosts] = useState<BlogPostSummary[]>([])

  useEffect(() => {
    api
      .listPosts({ tag: active || undefined, page_size: 30 })
      .then((res) => setPosts(res.items))
      .catch(() => setPosts([]))
  }, [active])

  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="starry-night" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            {active ? `标签 · #${active}` : '标签云'}
          </h1>
        </HeroCover>
      }
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface flex flex-wrap items-center gap-2.5 rounded-2xl p-6">
        {overview?.tags.map((t) => (
          <button
            key={t.name}
            type="button"
            onClick={() => setSearchParams(active === t.name ? {} : { name: t.name })}
            className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold transition hover:scale-105 ${
              active === t.name ? 'btn-shoka shadow-sm' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
            }`}
          >
            <Tag className="h-3 w-3" /> {t.name} ({t.post_count})
          </button>
        ))}
      </div>

      <div className="space-y-5">
        {posts.map((p, idx) => (
          <PostCard key={p.id} post={p} index={idx} />
        ))}
      </div>
    </TwoColumnLayout>
  )
}

export function BloggersPage() {
  const overview = useOverview()

  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="sunset-campus" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            集训队博主目录
          </h1>
          <p className="motion-rise shadow-text mt-3 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
            = 每位队员都拥有独立的 Koharu 风格个人主页、歌单与追番墙 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        {overview?.top_authors.map((item, idx) => {
          const av = resolveAssetUrl(item.author.avatar_url)
          const name = item.author.nickname || item.author.display_name
          return (
            <Link
              key={item.author.id}
              to={`/u/${encodeURIComponent(item.author_key)}`}
              className="koharu-surface motion-rise group flex items-center gap-4 rounded-2xl p-5 transition hover:-translate-y-1 hover:border-[hsl(var(--primary)/0.45)]"
              style={{ '--i': Math.min(idx, 5) } as React.CSSProperties}
            >
              {av ? (
                <img src={av} alt="" className="h-16 w-16 shrink-0 rounded-full object-cover ring-2 ring-[hsl(var(--primary)/0.35)]" />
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
    </TwoColumnLayout>
  )
}
