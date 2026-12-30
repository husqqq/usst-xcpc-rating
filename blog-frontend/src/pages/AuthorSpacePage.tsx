import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { ErrorCard, Pagination, usePage, useRequest } from '../components/Pagination'
import { WritingHeatmap } from '../components/WritingHeatmap'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  Disc3,
  FilePenLine,
  Lock,
  PenSquare,
  Play,
  Rss,
  Settings,
  Tv,
  Users,
} from 'lucide-react'
import { api, resolveAssetUrl, rssUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { MarkdownRenderer } from '../components/MarkdownRenderer'
import { BangumiGrid, PlaylistGrid } from '../components/MediaShowcase'
import { MomentCard, MomentComposer, useMomentsFeed } from '../components/MomentFeed'
import { PostCard } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_PLAYLIST, useKoharu } from '../context/KoharuContext'
import { usePageMeta } from '../hooks/usePageMeta'
import type { BlogVisibility } from '../types'
import { authorSpaceBasePath, canVisitAuthorArchives } from '../utils/blogLinks'
import { formatShanghaiDate, groupPostsByShanghaiYear } from '../utils/dateFormat'

interface AuthorSpacePageProps {
  section?: 'home' | 'moments' | 'archives' | 'categories' | 'tags' | 'about' | 'music' | 'bangumi'
}

function AuthorSpaceMomentsSection({
  authorKey,
  isOwner,
  hidden,
}: {
  authorKey: string
  isOwner: boolean
  hidden: boolean
}) {
  const feed = useMomentsFeed({
    author: authorKey,
    includePrivate: isOwner,
    pageSize: 30,
  })

  return (
    <div className="space-y-4">
      {isOwner && <MomentComposer composer={feed.composer} />}
      <ErrorCard error={feed.listError || feed.feedError} />
      {feed.loading ? (
        <div className="koharu-surface h-40 animate-pulse rounded-2xl opacity-70" />
      ) : feed.moments.length > 0 ? (
        feed.moments.map((m, i) => (
          <MomentCard
            key={m.id}
            moment={m}
            index={i}
            linkAuthor={false}
            liking={feed.isLiking(m.id)}
            deleting={feed.isDeleting(m.id)}
            onToggleLike={feed.toggleLike}
            onDelete={feed.deleteMoment}
          />
        ))
      ) : (
        <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
          {hidden && isOwner ? '当前模块对访客已隐藏，还没有发布杂谈 ✨' : '这位博主还没有发布杂谈 ✨'}
        </div>
      )}
      <Pagination data={feed.data} />
    </div>
  )
}

export function AuthorSpacePage({ section = 'home' }: AuthorSpacePageProps) {
  const { authorKey } = useParams<{ authorKey: string }>()
  const { user, sessionVersion } = useAuth()
  const { playTrack, setSpaceThemeEntry, clearSpaceThemeEntry } = useKoharu()
  const [searchParams, setSearchParams] = useSearchParams()

  const { page } = usePage()
  const { data: space, error: spaceError, loading: spaceLoading } = useRequest(
    useCallback(() => api.getAuthorSpace(authorKey!), [authorKey]),
    !!authorKey
  )
  const visibility = (searchParams.get('visibility') as BlogVisibility | '') || ''
  const filterCat = searchParams.get('category') || ''
  const filterTag = searchParams.get('tag') || ''

  const isOwner = !!user && user.id === space?.profile.user_id
  const canVisitArchives = canVisitAuthorArchives(isOwner, space)
  const moduleKey = section === 'tags' || section === 'categories' ? 'archives' : section
  const hidden =
    moduleKey !== 'home' && space?.profile.theme_config?.visible_modules?.[moduleKey] === false
  const announcement = space?.profile.theme_config?.announcement?.trim()
  const [dismissed, setDismissed] = useState('')

  const spaceThemeKey = authorKey ? `space:${authorKey}` : undefined
  useLayoutEffect(() => {
    if (!spaceThemeKey) return
    if (space) {
      setSpaceThemeEntry({
        key: spaceThemeKey,
        sessionVersion,
        theme: space.profile.theme_config,
      })
    } else {
      clearSpaceThemeEntry(spaceThemeKey, sessionVersion)
    }
    return () => {
      clearSpaceThemeEntry(spaceThemeKey, sessionVersion)
    }
  }, [space, spaceThemeKey, sessionVersion, setSpaceThemeEntry, clearSpaceThemeEntry])

  const visible = !!space && (!hidden || isOwner)
  const postList = useRequest(
    useCallback(() => {
      if (section === 'home') {
        return api.listPosts({
          author: authorKey,
          visibility: visibility || undefined,
          include_private: isOwner,
          page,
          page_size: 12,
        })
      }
      if (section === 'archives') {
        return api.listPosts({
          author: authorKey,
          sort: 'archive',
          page,
          page_size: 50,
        })
      }
      if (section === 'categories') {
        return api.listPosts({
          author: authorKey,
          category: filterCat || undefined,
          page,
          page_size: 12,
        })
      }
      return api.listPosts({
        author: authorKey,
        tag: filterTag || undefined,
        page,
        page_size: 12,
      })
    }, [authorKey, filterCat, filterTag, visibility, isOwner, page, section]),
    visible && ['home', 'archives', 'categories', 'tags'].includes(section)
  )
  const posts = postList.data
  const loading = postList.loading
  const error = spaceError || (section !== 'moments' ? postList.error : undefined)

  const archiveGroups = useMemo(
    () => (section === 'archives' && posts?.items ? groupPostsByShanghaiYear(posts.items) : []),
    [section, posts?.items]
  )

  const songs = space?.profile.playlist?.length ? space.profile.playlist : DEFAULT_PLAYLIST
  const displayName =
    space?.profile.nickname || space?.author.nickname || space?.author.display_name || authorKey || ''
  const siteTitle = space?.profile.site_title || `${displayName} 的物语`
  const siteSubtitle =
    space?.profile.site_subtitle || space?.profile.bio || '欢迎来到我的个人博客空间'
  const basePath = authorSpaceBasePath(authorKey || '')

  usePageMeta({
    title: space
      ? space.profile.site_title || `${displayName} 的个人主页`
      : authorKey
        ? `${authorKey} 的个人主页`
        : '博主主页',
    description: space?.profile.bio || space?.profile.site_subtitle || 'USST XCPC 集训队成员个人博客空间',
    image: resolveAssetUrl(space?.profile.hero_cover_url) || resolveAssetUrl(space?.author.avatar_url),
  })

  const cover = (
    <HeroCover
      scope="space"
      coverUrl={space?.profile.hero_cover_url}
      compact={section !== 'home'}
    >
      <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl md:text-5xl">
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
      variant="space"
      author={space?.author}
      profile={space?.profile}
      spaceBase={basePath}
      spaceLoading={spaceLoading}
      statsStatus={spaceLoading ? 'loading' : spaceError ? 'error' : space ? 'ready' : 'idle'}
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
      brandHref={basePath}
      authorRssHref={space ? rssUrl(space.author_key) : undefined}
      drawerMode="space"
      isSpaceOwner={isOwner}
    >
      {spaceLoading && <p role="status">正在加载博主主页…</p>}
      {error && (
        <div className="koharu-surface rounded-2xl p-6 text-center text-sm text-rose-500 sm:p-8">
          {error}
        </div>
      )}

      {announcement && dismissed !== basePath + announcement && (
        <aside className="flex items-center gap-3 rounded-2xl border border-pink-300/40 bg-gradient-to-r from-pink-300/20 to-orange-200/20 px-4 py-3 text-sm sm:px-5">
          <strong className="shrink-0 text-[hsl(var(--primary))]">公告</strong>
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{announcement}</span>
          <button type="button" aria-label="关闭公告" onClick={() => setDismissed(basePath + announcement)}>
            ✕
          </button>
        </aside>
      )}

      {hidden && !isOwner ? (
        <div className="koharu-surface space-y-5 rounded-2xl p-8 text-center sm:p-10">
          <p>该博主暂未开放此模块</p>
          <Link className="btn-shoka inline-block rounded-full px-5 py-2" to={basePath}>
            返回博主主页
          </Link>
        </div>
      ) : (
        space && (
          <>
            {hidden && (
              <p className="w-fit rounded-full bg-pink-300/20 px-4 py-2 text-sm">
                当前模块对访客已隐藏，仅你可见
              </p>
            )}

            {section === 'archives' &&
              (isOwner || space.profile.theme_config?.visible_modules?.stats !== false) && (
                <WritingHeatmap author={authorKey} title={`${displayName} 的写作足迹 · 近 365 天`} />
              )}

            {/* Owner visibility filter bar */}
            {isOwner && space?.own_counts && section === 'home' && (
              <div className="koharu-surface flex flex-wrap items-center gap-1.5 rounded-2xl p-3 text-xs sm:gap-2 sm:p-3.5">
                <span className="px-1 font-semibold text-[hsl(var(--muted-foreground))]">
                  我的可见性：
                </span>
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
                      className={`inline-flex max-w-full items-center gap-1 rounded-full px-3 py-1.5 font-semibold transition ${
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
                  <div className="koharu-surface flex flex-wrap gap-2 rounded-2xl p-4 sm:p-5">
                    {space.categories.length > 0 ? (
                      space.categories.map((c) => (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() =>
                            setSearchParams(filterCat === c.name ? {} : { category: c.name })
                          }
                          className={`max-w-full rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                            filterCat === c.name
                              ? 'btn-shoka'
                              : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
                          }`}
                        >
                          {c.name} ({c.post_count})
                        </button>
                      ))
                    ) : (
                      <span className="text-xs text-[hsl(var(--muted-foreground))]">
                        暂无公开分类
                      </span>
                    )}
                  </div>
                )}

                {section === 'tags' && space && (
                  <div className="koharu-surface flex flex-wrap gap-2 rounded-2xl p-4 sm:p-5">
                    {space.tags.length > 0 ? (
                      space.tags.map((t) => (
                        <button
                          key={t.name}
                          type="button"
                          onClick={() =>
                            setSearchParams(filterTag === t.name ? {} : { tag: t.name })
                          }
                          className={`max-w-full rounded-full px-3 py-1 text-xs font-semibold transition ${
                            filterTag === t.name
                              ? 'btn-shoka'
                              : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
                          }`}
                        >
                          #{t.name} ({t.post_count})
                        </button>
                      ))
                    ) : (
                      <span className="text-xs text-[hsl(var(--muted-foreground))]">
                        暂无公开标签
                      </span>
                    )}
                  </div>
                )}

                {loading ? (
                  <div className="koharu-surface h-52 animate-pulse rounded-xl opacity-70" />
                ) : posts && posts.items.length > 0 ? (
                  posts.items.map((p, idx) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      index={idx}
                      linkSpaceBase={canVisitArchives ? basePath : undefined}
                      pinScope="space"
                      showVisibility={isOwner}
                      showPlazaStatus={isOwner}
                    />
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
              <div className="koharu-surface space-y-6 rounded-2xl p-4 sm:p-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-koharu-round text-xl font-bold">时间线归档</h2>
                  {posts && (
                    <span className="text-xs text-[hsl(var(--muted-foreground))]">
                      共 {posts.total} 篇已发布文章
                    </span>
                  )}
                </div>
                {loading ? (
                  <p>加载中…</p>
                ) : archiveGroups.length > 0 ? (
                  <div className="space-y-8">
                    {archiveGroups.map(([year, items]) => (
                      <div key={year} className="space-y-3">
                        <h3 className="font-koharu-round flex items-center gap-2 text-xl font-extrabold text-[hsl(var(--primary))]">
                          {year}
                          <span className="text-xs font-normal text-[hsl(var(--muted-foreground))]">
                            {(posts?.total_pages ?? 1) > 1
                              ? `（本页 ${items.length} 篇）`
                              : `(${items.length} 篇)`}
                          </span>
                        </h3>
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
                              <span className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
                                {formatShanghaiDate(p.published_at || p.created_at)}
                              </span>
                            </Link>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
                    暂无归档文章
                  </p>
                )}
              </div>
            )}

            {/* Section: Moments */}
            {section === 'moments' && authorKey && (
              <AuthorSpaceMomentsSection
                authorKey={authorKey}
                isOwner={isOwner}
                hidden={hidden}
              />
            )}

            {/* Section: About */}
            {section === 'about' && (
              <div className="koharu-surface rounded-2xl p-4 sm:p-9">
                {space?.profile.about_md ? (
                  <MarkdownRenderer content={space.profile.about_md} />
                ) : (
                  <div className="py-10 text-center text-sm text-[hsl(var(--muted-foreground))]">
                    <p>你好！我是 {displayName}，USST XCPC 集训队成员。</p>
                    {isOwner && (
                      <Link
                        to="/settings"
                        className="btn-shoka mt-4 inline-flex rounded-full px-5 py-2 text-xs font-semibold"
                      >
                        去编辑我的「关于」页面
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Section: Music Playlist */}
            {section === 'music' && (
              <div className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-8">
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
                <PlaylistGrid songs={songs} onPlayTrack={playTrack} />
              </div>
            )}

            {/* Section: Bangumi Shelf */}
            {section === 'bangumi' && (
              <div className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
                    <Tv className="h-5 w-5 text-[hsl(var(--primary))]" />
                    {displayName} 的追番 / 书影音
                  </h2>
                  {isOwner && (
                    <Link
                      to="/settings?tab=bangumi"
                      className="text-xs font-semibold text-[hsl(var(--primary))] hover:underline"
                    >
                      管理追番列表 →
                    </Link>
                  )}
                </div>
                <BangumiGrid
                  items={space?.profile.bangumi ?? []}
                  emptyMessage="还没有添加追番记录"
                  emptyAction={
                    isOwner ? (
                      <Link
                        to="/settings?tab=bangumi"
                        className="btn-shoka inline-block rounded-full px-5 py-2 text-xs font-semibold"
                      >
                        添加第一部番剧
                      </Link>
                    ) : undefined
                  }
                />
              </div>
            )}
          </>
        )
      )}
      {section !== 'moments' && <Pagination data={posts} />}
    </TwoColumnLayout>
  )
}
