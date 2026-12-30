import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Archive,
  ChevronDown,
  Code2,
  FolderOpen,
  Github,
  Globe,
  Home,
  Image as ImageIcon,
  Info,
  Layers,
  ListTree,
  Mail,
  MessageSquareHeart,
  Music,
  PenSquare,
  Rss,
  Settings,
  Shield,
  Sparkles,
  Tag,
  Tv,
  User as UserIcon,
} from 'lucide-react'
import { resolveAssetUrl, rssUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import { useI18n } from '../context/I18nContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import type {
  BlogAuthorSummary,
  BlogPostRef,
  BlogProfile,
  BlogSocialLinks,
} from '../types'

export interface TocHeading {
  id: string
  text: string
  level: number
}

function getGreeting(): string {
  const h = new Date().getHours()
  if (h >= 5 && h < 12) return '早安，今天也要元气满满 ✨'
  if (h >= 12 && h < 18) return '午安，来写篇题解或杂谈吧'
  if (h >= 18 && h < 23) return '晚上好，今天也刷题了吗 ✨'
  return '夜深了，注意早点休息呀 🌙'
}

function SocialIconsRow({ links, rssHref }: { links?: BlogSocialLinks; rssHref: string }) {
  const items: { href: string; label: string; color: string; icon: React.ReactNode }[] = []
  if (links?.github) {
    items.push({
      href: links.github,
      label: 'GitHub',
      color: '#24292e',
      icon: <Github className="h-[18px] w-[18px]" />,
    })
  }
  if (links?.bilibili) {
    items.push({
      href: links.bilibili,
      label: 'Bilibili',
      color: '#fb7299',
      icon: <Tv className="h-[18px] w-[18px]" />,
    })
  }
  if (links?.netease) {
    items.push({
      href: links.netease,
      label: '网易云音乐',
      color: '#e60026',
      icon: <Music className="h-[18px] w-[18px]" />,
    })
  }
  if (links?.codeforces) {
    items.push({
      href: links.codeforces,
      label: 'Codeforces',
      color: '#1f8acb',
      icon: <Code2 className="h-[18px] w-[18px]" />,
    })
  }
  if (links?.email) {
    const href = links.email.startsWith('mailto:') ? links.email : `mailto:${links.email}`
    items.push({
      href,
      label: 'Email',
      color: '#3b82f6',
      icon: <Mail className="h-[18px] w-[18px]" />,
    })
  }
  if (links?.website) {
    items.push({
      href: links.website,
      label: '个人主页',
      color: '#f59e0b',
      icon: <Globe className="h-[18px] w-[18px]" />,
    })
  }
  if (items.length === 0) {
    items.push(
      { href: 'https://github.com', label: 'GitHub', color: '#24292e', icon: <Github className="h-[18px] w-[18px]" /> },
      { href: 'https://codeforces.com', label: 'Codeforces', color: '#1f8acb', icon: <Code2 className="h-[18px] w-[18px]" /> },
      { href: 'https://atcoder.jp', label: 'AtCoder', color: '#fb7299', icon: <Sparkles className="h-[18px] w-[18px]" /> },
    )
  }

  items.push({
    href: rssHref,
    label: 'RSS',
    color: '#f97316',
    icon: <Rss className="h-[18px] w-[18px]" />,
  })

  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
      {items.map((item) => (
        <a
          key={item.label}
          href={item.href}
          target={item.href.startsWith('http') || item.label === 'RSS' ? '_blank' : undefined}
          rel={item.href.startsWith('http') || item.label === 'RSS' ? 'noopener noreferrer' : undefined}
          title={item.label}
          aria-label={item.label}
          style={{ color: item.color }}
          className="flex h-8 w-8 items-center justify-center rounded-full transition-transform duration-200 hover:scale-115 hover:bg-[hsl(var(--primary)/0.1)] dark:brightness-125"
        >
          {item.icon}
        </a>
      ))}
    </div>
  )
}

interface HomeSiderProps {
  mode?: 'home' | 'post'
  /** Optional blogger context when viewing `/u/:authorKey` or a post */
  author?: BlogAuthorSummary | null
  profile?: BlogProfile | null
  stats?: { articles: number; categories: number; tags: number }
  /** Post-mode props */
  headings?: TocHeading[]
  seriesName?: string | null
  seriesPosts?: BlogPostRef[]
  currentSlug?: string
  /** Optional author base path `/u/:key` vs plaza `/` */
  spaceBase?: string
  onNavigate?: () => void
}

export function HomeSider({
  mode = 'home',
  author,
  profile,
  stats = { articles: 0, categories: 0, tags: 0 },
  headings = [],
  seriesName,
  seriesPosts = [],
  currentSlug,
  spaceBase = '',
  onNavigate,
}: HomeSiderProps) {
  const { user, myProfile } = useAuth()
  const { siteConfig } = useSiteConfig()
  const { t } = useI18n()
  const location = useLocation()
  const [postTab, setPostTab] = useState<'toc' | 'info' | 'series'>('toc')
  const [articlesExpanded, setArticlesExpanded] = useState(
    () =>
      location.pathname.includes('/archives') ||
      location.pathname.includes('/categories') ||
      location.pathname.includes('/tags')
  )
  const [activeHeading, setActiveHeading] = useState<string>(headings[0]?.id || '')

  useEffect(() => {
    if (mode !== 'post' || !headings.length) return
    setActiveHeading(headings[0].id)
    const els = headings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => el !== null)
    if (!els.length) return
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible.length > 0) setActiveHeading(visible[0].target.id)
      },
      { rootMargin: '-84px 0px -65% 0px', threshold: [0, 1] }
    )
    els.forEach((el) => obs.observe(el))
    return () => obs.disconnect()
  }, [mode, headings])

  const displayName =
    profile?.nickname ||
    author?.nickname ||
    author?.display_name ||
    (spaceBase ? '' : siteConfig.site_title || myProfile?.nickname || user?.display_name || 'USST XCPC')

  const displayBio =
    profile?.bio ||
    author?.bio ||
    (!spaceBase && (siteConfig.site_subtitle || myProfile?.bio)) ||
    'USST XCPC 集训队技术博客与算法笔记社区'

  const avatarSrc = resolveAssetUrl(
    author ? author.avatar_url : user?.avatar_url
  )

  const visible = spaceBase
    ? profile?.theme_config?.visible_modules ?? {
        moments: false,
        music: false,
        bangumi: false,
        about: false,
        archives: false,
        social: false,
        stats: false,
      }
    : undefined
  const links: BlogSocialLinks | undefined =
    profile?.social_links || (!spaceBase ? myProfile?.social_links : undefined)

  const authorKey = spaceBase
    ? author?.student_id ||
      author?.username ||
      profile?.author_key ||
      (spaceBase.startsWith('/u/') ? decodeURIComponent(spaceBase.slice(3)) : undefined)
    : undefined

  const prefix = spaceBase // e.g. `/u/2023000101` or ``
  const homePath = prefix || '/'
  const momentsPath = prefix ? `${prefix}/moments` : '/moments'
  const archivesPath = prefix ? `${prefix}/archives` : '/archives'
  const categoriesPath = prefix ? `${prefix}/categories` : '/categories'
  const tagsPath = prefix ? `${prefix}/tags` : '/tags'
  const aboutPath = prefix ? `${prefix}/about` : '/about'
  const musicPath = prefix ? `${prefix}/music` : '/music'
  const bangumiPath = prefix ? `${prefix}/bangumi` : '/bangumi'

  const isExact = (p: string) => location.pathname === p

  const renderProfileAndNav = () => (
    <div className="flex flex-col">
      {/* Stacked Centered Shoka Profile (exact match to user screenshot) */}
      <div className="flex flex-col items-center pt-4 text-center">
        <div className="home-avatar mb-4">
          <span className="home-greeting">{getGreeting()}</span>
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt={displayName}
              className="home-avatar-img h-full w-full rounded-full object-cover"
            />
          ) : (
            <div className="home-avatar-img flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-[#f472b6] via-[#ed6ea0] to-[#ec8c69] text-3xl font-bold text-white">
              {(displayName || 'U').slice(0, 1)}
            </div>
          )}
        </div>

        <h2 className="font-koharu-round text-xl font-bold tracking-wide text-[hsl(var(--foreground))]">
          {displayName}
        </h2>
        <p className="mt-2 max-w-[240px] text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
          {displayBio}
        </p>

        {visible?.social !== false && (
          <SocialIconsRow links={links} rssHref={rssUrl(authorKey)} />
        )}

        {/* 3-Column Hairline Stats */}
        {visible?.stats !== false && (
          <div className="home-stats w-full">
            {([
              [archivesPath, stats.articles, t('articles')],
              [categoriesPath, stats.categories, t('categories')],
              [tagsPath, stats.tags, t('tags')],
            ] as const).map(([path, count, label]) => {
              const content = <>
                <span className="text-xl font-bold tabular-nums group-hover:text-[hsl(var(--primary))]">{count}</span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{label}</span>
              </>
              return visible?.archives === false
                ? <div key={path} className="home-stat">{content}</div>
                : <Link key={path} to={path} onClick={onNavigate} className="home-stat group">{content}</Link>
            })}
          </div>
        )}
      </div>

      {/* Vertical Navigation Menu matching user's screenshot (NO 友链!) */}
      <nav className="home-nav" aria-label="侧栏导航">
        <Link
          to={homePath}
          onClick={onNavigate}
          aria-current={isExact(homePath) ? 'page' : undefined}
          className="home-nav-row"
        >
          <Home className="h-[18px] w-[18px] shrink-0 opacity-75" />
          <span>{t('home')}</span>
        </Link>

        {visible?.moments !== false && (
          <Link
            to={momentsPath}
            onClick={onNavigate}
            aria-current={isExact(momentsPath) ? 'page' : undefined}
            className="home-nav-row"
          >
            <MessageSquareHeart className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('moments')}</span>
          </Link>
        )}

        {/* Collapsible 文章 Group with Silk Thread & Active Bead */}
        {visible?.archives !== false && (
          <div>
            <button
              type="button"
              onClick={() => setArticlesExpanded((v) => !v)}
              aria-expanded={articlesExpanded}
              className="home-nav-row"
            >
              <FolderOpen className="h-[18px] w-[18px] shrink-0 opacity-75" />
              <span>{t('articles')}</span>
              <ChevronDown
                className={`ml-auto h-4 w-4 opacity-50 transition-transform duration-300 ${
                  articlesExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>
            <div className="home-nav-collapse" data-open={articlesExpanded}>
              <div className="home-nav-children">
                <Link
                  to={archivesPath}
                  onClick={onNavigate}
                  aria-current={isExact(archivesPath) ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Archive className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('archives')}</span>
                </Link>
                <Link
                  to={categoriesPath}
                  onClick={onNavigate}
                  aria-current={isExact(categoriesPath) ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('categories')}</span>
                </Link>
                <Link
                  to={tagsPath}
                  onClick={onNavigate}
                  aria-current={isExact(tagsPath) ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Tag className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('tags')}</span>
                </Link>
              </div>
            </div>
          </div>
        )}

        {spaceBase && visible?.about !== false && (
          <Link
            to={aboutPath}
            onClick={onNavigate}
            aria-current={isExact(aboutPath) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Info className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('about')}</span>
          </Link>
        )}

        {visible?.music !== false && (
          <Link
            to={musicPath}
            onClick={onNavigate}
            aria-current={isExact(musicPath) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Music className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('music')}</span>
          </Link>
        )}

        <Link
          to="/studio"
          onClick={onNavigate}
          aria-current={isExact('/studio') || isExact('/write') ? 'page' : undefined}
          className="home-nav-row"
        >
          <PenSquare className="h-[18px] w-[18px] shrink-0 opacity-75" />
          <span>{t('studio')}</span>
        </Link>

        {visible?.bangumi !== false && (
          <Link
            to={bangumiPath}
            onClick={onNavigate}
            aria-current={isExact(bangumiPath) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Tv className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('bangumi')}</span>
          </Link>
        )}

        {user && (
          <Link
            to="/media"
            onClick={onNavigate}
            aria-current={isExact('/media') ? 'page' : undefined}
            className="home-nav-row"
          >
            <ImageIcon className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('media')}</span>
          </Link>
        )}

        {user && (
          <Link
            to="/settings"
            onClick={onNavigate}
            aria-current={isExact('/settings') ? 'page' : undefined}
            className="home-nav-row"
          >
            <Settings className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('settings')}</span>
          </Link>
        )}

        {user?.role === 'admin' && (
          <Link
            to="/admin"
            onClick={onNavigate}
            aria-current={isExact('/admin') ? 'page' : undefined}
            className="home-nav-row"
          >
            <Shield className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('admin')}</span>
          </Link>
        )}
      </nav>
    </div>
  )

  if (mode === 'post') {
    const minLevel = headings.length ? Math.min(...headings.map((h) => h.level)) : 2
    return (
      <div className="flex flex-col gap-3">
        {/* 3-Tab Segmented Switcher */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-[hsl(var(--muted))] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setPostTab('toc')}
            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
              postTab === 'toc'
                ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
            }`}
          >
            <ListTree className="h-3.5 w-3.5" />
            {t('toc')}
          </button>
          <button
            type="button"
            onClick={() => setPostTab('info')}
            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
              postTab === 'info'
                ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
            }`}
          >
            <UserIcon className="h-3.5 w-3.5" />
            {t('blogger')}
          </button>
          <button
            type="button"
            onClick={() => setPostTab('series')}
            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
              postTab === 'series'
                ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {t('series')}
          </button>
        </div>

        <div className="max-h-[calc(100vh-180px)] overflow-y-auto pr-1">
          {postTab === 'toc' && (
            headings.length > 0 ? (
              <nav className="relative space-y-0.5 border-l-2 border-[hsl(var(--border))] pl-2.5">
                {headings.map((h, i) => {
                  const active = h.id === activeHeading
                  return (
                    <a
                      key={`${h.id}-${i}`}
                      href={`#${encodeURIComponent(h.id)}`}
                      onClick={(e) => {
                        e.preventDefault()
                        document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        setActiveHeading(h.id)
                        onNavigate?.()
                      }}
                      style={{ paddingLeft: `${Math.max(0, h.level - minLevel) * 12 + 8}px` }}
                      className={`relative block rounded-r-lg py-1.5 pr-2 text-xs leading-snug transition ${
                        active
                          ? 'bg-[hsl(var(--primary)/0.12)] font-semibold text-[hsl(var(--primary))]'
                          : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]'
                      }`}
                    >
                      {active && (
                        <span className="absolute top-1.5 bottom-1.5 -left-[12px] w-[3px] rounded-full bg-[hsl(var(--primary))]" />
                      )}
                      <span className="line-clamp-2">{h.text}</span>
                    </a>
                  )
                })}
              </nav>
            ) : (
              <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                本文暂无标题目录
              </p>
            )
          )}

          {postTab === 'info' && renderProfileAndNav()}

          {postTab === 'series' && (
            <div className="space-y-2 py-2">
              {seriesName && seriesPosts.length > 0 ? (
                <>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>{seriesName}</span>
                    <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 text-[hsl(var(--primary))]">
                      {seriesPosts.length} 篇
                    </span>
                  </div>
                  {seriesPosts.map((sp, i) => (
                    <Link
                      key={sp.id}
                      onClick={onNavigate}
                      to={`/post/${encodeURIComponent(sp.slug)}`}
                      className={`flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-xs transition ${
                        sp.slug === currentSlug
                          ? 'bg-[hsl(var(--primary)/0.12)] font-semibold text-[hsl(var(--primary))]'
                          : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]'
                      }`}
                    >
                      <span className="font-mono opacity-65">{i + 1}.</span>
                      <span className="line-clamp-2">{sp.title}</span>
                    </Link>
                  ))}
                </>
              ) : (
                <p className="py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
                  该文章未归属专栏
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  return renderProfileAndNav()
}
