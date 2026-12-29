import { useCallback, useEffect, useState } from 'react'
import { usePage, useRequest, Pagination } from '../components/Pagination'
import { ImageLightbox } from '../components/ImageLightbox'
import { WritingHeatmap } from '../components/WritingHeatmap'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  Disc3,
  ExternalLink,
  FilePenLine,
  Lock,
  Music,
  PenSquare,
  Play,
  Rss,
  Settings,
  Star,
  Tv,
  Users,
} from 'lucide-react'
import { api, resolveAssetUrl, rssUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { MarkdownRenderer } from '../components/MarkdownRenderer'
import { formatDate, PostCard } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_PLAYLIST, useKoharu } from '../context/KoharuContext'
import { usePageMeta } from '../hooks/usePageMeta'
import type {
  BlogVisibility,
} from '../types'

interface AuthorSpacePageProps {
  section?: 'home' | 'moments' | 'archives' | 'categories' | 'tags' | 'about' | 'music' | 'bangumi'
}

export function AuthorSpacePage({ section = 'home' }: AuthorSpacePageProps) {
  const { authorKey } = useParams<{ authorKey: string }>()
  const { user } = useAuth()
  const { setActiveSpaceTheme, playTrack } = useKoharu()
  const [searchParams, setSearchParams] = useSearchParams()

  const { page } = usePage()
  const { data: space, error: spaceError, loading: spaceLoading } = useRequest(useCallback(
    () => api.getAuthorSpace(authorKey!), [authorKey]
  ), !!authorKey)
  const visibility = (searchParams.get('visibility') as BlogVisibility | '') || ''
  const filterCat = searchParams.get('category') || ''
  const filterTag = searchParams.get('tag') || ''

  const isOwner = !!user && user.id === space?.profile.user_id
  const moduleKey = section === 'tags' || section === 'categories' ? 'archives' : section
  const hidden = moduleKey !== 'home' && space?.profile.theme_config?.visible_modules?.[moduleKey] === false
  const announcement = space?.profile.theme_config?.announcement?.trim()
  const [dismissed, setDismissed] = useState('')

  useEffect(() => {
    setActiveSpaceTheme(space?.profile.theme_config ?? null)
    return () => setActiveSpaceTheme(null)
  }, [space, setActiveSpaceTheme])

  const visible = !!space && (!hidden || isOwner)
  const postList = useRequest(useCallback(() => api.listPosts({
    author: authorKey, category: filterCat || undefined, tag: filterTag || undefined,
    visibility: visibility || undefined, include_private: isOwner,
    page, page_size: section === 'archives' ? 50 : 12,
  }), [authorKey, filterCat, filterTag, visibility, isOwner, page, section]),
    visible && ['home', 'archives', 'categories', 'tags'].includes(section))
  const momentList = useRequest(useCallback(() => api.listMoments({
    author: authorKey, include_private: isOwner, page, page_size: 30,
  }), [authorKey, isOwner, page]), visible && section === 'moments')
  const moments = momentList.data?.items ?? []
  const posts = postList.data
  const loading = postList.loading || momentList.loading
  const error = spaceError || postList.error || momentList.error

  const songs = space?.profile.playlist?.length ? space.profile.playlist : DEFAULT_PLAYLIST
  const displayName = space?.profile.nickname || space?.author.nickname || space?.author.display_name || authorKey || ''
  const siteTitle = space?.profile.site_title || `${displayName} 的物语`
  const siteSubtitle = space?.profile.site_subtitle || space?.profile.bio || '欢迎来到我的个人博客空间'
  const basePath = `/u/${encodeURIComponent(authorKey || '')}`

  usePageMeta({
    title: space ? (space.profile.site_title || `${displayName} 的个人主页`) : (authorKey ? `${authorKey} 的个人主页` : '博主主页'),
    description: space?.profile.bio || space?.profile.site_subtitle || 'USST XCPC 集训队成员个人博客空间',
    image: resolveAssetUrl(space?.profile.hero_cover_url) || resolveAssetUrl(space?.author.avatar_url),
  })

  const cover = (
    <HeroCover coverUrl={space?.profile.hero_cover_url} compact={section !== 'home'}>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-3xl font-extrabold tracking-widest sm:text-5xl">
        {section === 'home'
          ? siteTitle
          : section === 'moments'
            ? `${displayName} · 杂谈`
            : section === 'about'
              ? `关于 ${displayName}`
              : section === 'music'
                ? `${displayName} 的歌单`
                : section === 'bangumi'
                  ? `${displayName} 的追番`
                  : `${displayName} · 文章`}
      </h1>
      <p
        className="motion-rise shadow-text mt-3 text-sm tracking-wider text-white/90"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        = {siteSubtitle} =
      </p>
      {(space || isOwner) && (
        <div
          className="motion-rise mt-5 flex flex-wrap items-center justify-center gap-2.5"
          style={{ '--i': 2 } as React.CSSProperties}
        >
          {space && (
            <a
              href={rssUrl(space.author_key)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/35 bg-white/18 px-4 py-1.5 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-white/28"
            >
              <Rss className="h-3.5 w-3.5 text-amber-300" />
              订阅 RSS
            </a>
          )}
          {isOwner && (
            <>
              <Link
                to="/write"
                className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold shadow-md"
              >
                <PenSquare className="h-3.5 w-3.5" />
                写新文章
              </Link>
              <Link
                to="/settings"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/35 bg-white/18 px-4 py-1.5 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-white/28"
              >
                <Settings className="h-3.5 w-3.5" />
                自定义主页背景 / 歌单 / 追番
              </Link>
            </>
          )}
        </div>
      )}
    </HeroCover>
  )

  const sider = (
    <HomeSider
      mode="home"
      author={space?.author}
      profile={space?.profile}
      spaceBase={basePath}
      stats={{
        articles: space?.post_count ?? 0,
        categories: space?.categories.length ?? 0,
        tags: space?.tags.length ?? 0,
      }}
    />
  )

  return (
    <TwoColumnLayout
      cover={cover}
      sider={sider}
      siteTitle={siteTitle}
      siteSub={displayName}
    >
      {spaceLoading && <p role="status">正在加载博主主页…</p>}
      {error && (
        <div className="koharu-surface rounded-2xl p-8 text-center text-sm text-rose-500">
          {error}
        </div>
      )}

      {announcement && dismissed !== basePath + announcement && (
        <aside className="flex items-center gap-3 rounded-2xl border border-pink-300/40 bg-gradient-to-r from-pink-300/20 to-orange-200/20 px-5 py-3 text-sm">
          <strong className="shrink-0 text-[hsl(var(--primary))]">公告</strong>
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{announcement}</span>
          <button type="button" aria-label="关闭公告" onClick={() => setDismissed(basePath + announcement)}>✕</button>
        </aside>
      )}
      {hidden && !isOwner ? (
        <div className="koharu-surface space-y-5 rounded-2xl p-10 text-center">
          <p>该博主暂未开放此模块</p>
          <Link className="btn-shoka inline-block rounded-full px-5 py-2" to={basePath}>返回博主主页</Link>
        </div>
      ) : space && <>
        {hidden && <p className="w-fit rounded-full bg-pink-300/20 px-4 py-2 text-sm">当前模块对访客已隐藏，仅你可见</p>}
        {section === 'archives' && (isOwner || space.profile.theme_config?.visible_modules?.stats !== false) && (
          <WritingHeatmap author={authorKey} />
        )}
        {/* Owner visibility filter bar */}
        {isOwner && space?.own_counts && section === 'home' && (
          <div className="koharu-surface flex flex-wrap items-center gap-2 rounded-2xl p-3.5 text-xs">
            <span className="px-1 font-semibold text-[hsl(var(--muted-foreground))]">我的可见性：</span>
            {(
              [
                { k: '', label: `全部 (${space.own_counts.total})` },
                { k: 'public', label: `公开 (${space.own_counts.public})` },
                { k: 'team', label: `仅队内 (${space.own_counts.team})`, icon: Users },
                { k: 'private', label: `仅自己可见 (${space.own_counts.private})`, icon: Lock },
                { k: 'draft', label: `草稿 (${space.own_counts.draft})`, icon: FilePenLine },
              ] as const
            ).map((t) => {
              const Icon = 'icon' in t ? t.icon : null
              return (
                <button
                  key={t.k || 'all'}
                  type="button"
                  onClick={() => setSearchParams(t.k ? { visibility: t.k } : {})}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-semibold transition ${
                    visibility === t.k
                      ? 'btn-shoka shadow-xs'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
                  }`}
                >
                  {Icon && <Icon className="h-3 w-3" />}
                  {t.label}
                </button>
              )
            })}
          </div>
        )}

        {/* Section: Home / Categories / Tags */}
        {(section === 'home' || section === 'categories' || section === 'tags') && (
          <div className="space-y-5">
            {section === 'categories' && space && (
              <div className="koharu-surface flex flex-wrap gap-2 rounded-2xl p-5">
                {space.categories.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => setSearchParams(filterCat === c.name ? {} : { category: c.name })}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      filterCat === c.name ? 'btn-shoka' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
                    }`}
                  >
                    {c.name} ({c.post_count})
                  </button>
                ))}
              </div>
            )}

            {section === 'tags' && space && (
              <div className="koharu-surface flex flex-wrap gap-2 rounded-2xl p-5">
                {space.tags.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => setSearchParams(filterTag === t.name ? {} : { tag: t.name })}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      filterTag === t.name ? 'btn-shoka' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
                    }`}
                  >
                    #{t.name} ({t.post_count})
                  </button>
                ))}
              </div>
            )}

            {loading ? (
              <div className="koharu-surface h-52 animate-pulse rounded-xl opacity-70" />
            ) : posts && posts.items.length > 0 ? (
              posts.items.map((p, idx) => (
                <PostCard key={p.id} post={p} index={idx} showVisibility={isOwner} />
              ))
            ) : (
              <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
                暂时还没有文章
              </div>
            )}
          </div>
        )}

        {/* Section: Archives Timeline */}
        {section === 'archives' && (
          <div className="koharu-surface space-y-6 rounded-2xl p-6 sm:p-8">
            <h2 className="font-koharu-round text-xl font-bold">时间线归档</h2>
            {loading ? <p>加载中…</p> : posts && posts.items.length > 0 ? (
              <div className="space-y-3 border-l-2 border-[hsl(var(--primary)/0.25)] pl-5">
                {posts.items.map((p) => (
                  <Link
                    key={p.id}
                    to={`/post/${encodeURIComponent(p.slug)}`}
                    className="group relative flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 transition hover:bg-[hsl(var(--primary)/0.08)]"
                  >
                    <span className="absolute top-1/2 -left-[27px] h-3 w-3 -translate-y-1/2 rounded-full border-2 border-[hsl(var(--card))] bg-[hsl(var(--primary))]" />
                    <span className="font-semibold group-hover:text-[hsl(var(--primary))]">{p.title}</span>
                    <span className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      {formatDate(p.published_at || p.created_at)}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">暂无归档文章</p>
            )}
          </div>
        )}

        {/* Section: Moments */}
        {section === 'moments' && (
          <div className="space-y-4">
            {loading ? <p>加载中…</p> : moments.length > 0 ? (
              moments.map((m) => (
                <div key={m.id} className="koharu-surface space-y-3 rounded-2xl p-5">
                  <div className="flex items-center justify-between text-xs text-[hsl(var(--muted-foreground))]">
                    <span>{formatDate(m.created_at)}</span>
                    <div className="flex items-center gap-2">
                      {m.mood && (
                        <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 font-medium text-[hsl(var(--primary))]">
                          {m.mood}
                        </span>
                      )}
                      {m.visibility !== 'public' && (
                        <span className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5">
                          {m.visibility === 'private' ? '仅自己可见' : '仅队内'}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{m.content}</p>
                  {m.images.length > 0 && (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {m.images.map((img, idx) => (
                        <ImageLightbox
                          key={idx}
                          src={resolveAssetUrl(img) || img}
                          alt=""
                          className="h-36 w-full rounded-xl object-cover"
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
                这位博主还没有发布杂谈 ✨
              </div>
            )}
          </div>
        )}

        {/* Section: About */}
        {section === 'about' && (
          <div className="koharu-surface rounded-2xl p-6 sm:p-9">
            {space?.profile.about_md ? (
              <MarkdownRenderer content={space.profile.about_md} />
            ) : (
              <div className="py-10 text-center text-sm text-[hsl(var(--muted-foreground))]">
                <p>你好！我是 {displayName}，USST XCPC 集训队成员。</p>
                {isOwner && (
                  <Link to="/settings" className="btn-shoka mt-4 inline-flex rounded-full px-5 py-2 text-xs font-semibold">
                    去编辑我的「关于」页面
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Section: Music Playlist */}
        {section === 'music' && (
          <div className="koharu-surface space-y-5 rounded-2xl p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
                <Disc3 className="h-5 w-5 text-[hsl(var(--primary))]" />
                {displayName} 的歌单
              </h2>
              <button
                type="button"
                onClick={() => playTrack(songs, 0)}
                className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
              >
                <Play className="h-3.5 w-3.5" />
                打开悬浮唱片播放器
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {songs.map((song, i) => {
                const trackCover = resolveAssetUrl(song.cover_url)
                return (
                  <button
                    type="button"
                    onClick={() => playTrack(songs, i)}
                    key={song.id || i}
                    className="flex items-center gap-3.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3.5 text-left transition hover:border-[hsl(var(--primary)/0.45)]"
                  >
                    {trackCover ? (
                      <img
                        src={trackCover}
                        alt={song.title}
                        className="h-12 w-12 shrink-0 rounded-xl object-cover shadow-sm"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white shadow-sm">
                        <Music className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{song.title}</p>
                      <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{song.artist}</p>
                      {song.note && (
                        <p className="mt-0.5 truncate text-xs text-[hsl(var(--primary))]">{song.note}</p>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Section: Bangumi Shelf */}
        {section === 'bangumi' && (
          <div className="koharu-surface space-y-5 rounded-2xl p-6 sm:p-8">
            <div className="flex items-center justify-between">
              <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
                <Tv className="h-5 w-5 text-[hsl(var(--primary))]" />
                {displayName} 的追番 / 书影音
              </h2>
              {isOwner && (
                <Link to="/settings?tab=bangumi" className="text-xs font-semibold text-[hsl(var(--primary))] hover:underline">
                  管理追番列表 →
                </Link>
              )}
            </div>
            {space?.profile.bangumi?.length ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {space.profile.bangumi.map((item) => {
                  const coverSrc = resolveAssetUrl(item.cover_url)
                  const externalHref =
                    item.bangumi_url && /^https?:\/\//i.test(item.bangumi_url) ? item.bangumi_url : null
                  return (
                    <div
                      key={item.id}
                      className="flex gap-3.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
                    >
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt={item.title}
                          className="h-24 w-18 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="flex h-24 w-18 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#ed6ea0]/25 to-[#60a5fa]/25 text-[hsl(var(--primary))]">
                          <Tv className="h-6 w-6" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <h3 className="truncate font-bold">{item.title}</h3>
                            {externalHref && (
                              <a
                                href={externalHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="前往番剧链接"
                                aria-label={`打开 ${item.title} 外部链接`}
                                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-600 dark:text-amber-300">
                            <Star className="h-3 w-3 fill-current" />
                            {item.score}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                          <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 font-medium text-[hsl(var(--primary))]">
                            {item.status === 'watching' ? '在看' : item.status === 'watched' ? '看过' : '想看'}
                          </span>
                          {item.progress && <span>进度：{item.progress}</span>}
                        </div>
                        {item.comment && (
                          <p className="line-clamp-2 text-xs text-[hsl(var(--muted-foreground))]">{item.comment}</p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
                还没有添加追番记录
                {isOwner && (
                  <div className="mt-4">
                    <Link to="/settings?tab=bangumi" className="btn-shoka rounded-full px-5 py-2 text-xs font-semibold">
                      添加第一部番剧
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </>}
      <Pagination data={posts ?? momentList.data} />
    </TwoColumnLayout>
  )
}
