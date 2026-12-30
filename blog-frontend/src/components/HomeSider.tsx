import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Archive,
  ArrowLeft,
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
  Users,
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
  MySpaceStatsStatus,
} from '../types'

export type HomeSiderVariant = 'plaza' | 'space' | 'post'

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

function buildSocialItems(links?: BlogSocialLinks, includeCommunityDefaults = false) {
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
  if (links?.atcoder) {
    items.push({
      href: links.atcoder,
      label: 'AtCoder',
      color: '#fb7299',
      icon: <Sparkles className="h-[18px] w-[18px]" />,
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
  if (items.length === 0 && includeCommunityDefaults) {
    items.push(
      { href: 'https://github.com', label: 'GitHub', color: '#24292e', icon: <Github className="h-[18px] w-[18px]" /> },
      { href: 'https://codeforces.com', label: 'Codeforces', color: '#1f8acb', icon: <Code2 className="h-[18px] w-[18px]" /> },
      { href: 'https://atcoder.jp', label: 'AtCoder', color: '#fb7299', icon: <Sparkles className="h-[18px] w-[18px]" /> },
    )
  }
  return items
}

function SocialIconsRow({
  links,
  rssHref,
  showSocial = true,
  includeCommunityDefaults = false,
}: {
  links?: BlogSocialLinks
  rssHref: string
  showSocial?: boolean
  includeCommunityDefaults?: boolean
}) {
  const items = showSocial ? buildSocialItems(links, includeCommunityDefaults) : []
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

export interface HomeSiderProps {
  variant?: HomeSiderVariant
  /** @deprecated Use `variant` instead */
  mode?: 'home' | 'post'
  /** Optional blogger context when viewing `/u/:authorKey` or a post */
  author?: BlogAuthorSummary | null
  profile?: BlogProfile | null
  stats?: { articles: number; categories: number; tags: number }
  statsStatus?: MySpaceStatsStatus
  spaceLoading?: boolean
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
  variant,
  mode,
  author,
  profile,
  stats = { articles: 0, categories: 0, tags: 0 },
  statsStatus = 'ready',
  spaceLoading = false,
  headings = [],
  seriesName,
  seriesPosts = [],
  currentSlug,
  spaceBase = '',
  onNavigate,
}: HomeSiderProps) {
  const { user, myProfile, mySpaceStats, mySpaceStatsStatus } = useAuth()
  const { siteConfig } = useSiteConfig()
  const { t } = useI18n()
  const location = useLocation()

  const resolvedVariant: HomeSiderVariant =
    variant ?? (mode === 'post' ? 'post' : spaceBase ? 'space' : 'plaza')

  const [postTab, setPostTab] = useState<'toc' | 'info' | 'series'>('toc')
  const [articlesExpanded, setArticlesExpanded] = useState(
    () =>
      location.pathname.includes('/archives') ||
      location.pathname.includes('/categories') ||
      location.pathname.includes('/tags')
  )
  const [plazaExpanded, setPlazaExpanded] = useState(
    () =>
      location.pathname === '/moments' ||
      location.pathname.startsWith('/archives') ||
      location.pathname.startsWith('/categories') ||
      location.pathname.startsWith('/tags') ||
      location.pathname.startsWith('/bloggers') ||
      location.pathname.startsWith('/music') ||
      location.pathname.startsWith('/bangumi')
  )
  const [activeHeading, setActiveHeading] = useState<string>(headings[0]?.id || '')

  useEffect(() => {
    if (resolvedVariant !== 'post' || !headings.length) return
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
  }, [resolvedVariant, headings])

  const isExact = (p: string) => location.pathname === p
  const myKey = user ? user.student_id || user.username : ''
  const myBasePath = myKey ? `/u/${encodeURIComponent(myKey)}` : ''

  const renderCreationLinks = () => (
    <>
      <Link
        to="/studio"
        onClick={onNavigate}
        aria-current={isExact('/studio') || isExact('/write') ? 'page' : undefined}
        className="home-nav-row"
      >
        <PenSquare className="h-[18px] w-[18px] shrink-0 opacity-75" />
        <span>{t('studio')}</span>
      </Link>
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
    </>
  )

  const renderHiddenBadge = () => (
    <span className="ml-auto rounded-full bg-pink-500/12 px-2 py-0.5 text-[11px] font-medium text-[hsl(var(--primary))]">
      {t('moduleHidden')}
    </span>
  )

  const renderPlazaLoggedIn = () => {
    const personalName = myProfile?.nickname || user?.display_name || myKey
    const personalBio = myProfile?.bio || '写点代码、算法题解与生活随想 ✨'
    const avatarSrc = resolveAssetUrl(user?.avatar_url)
    const statsUnavailable =
      mySpaceStatsStatus === 'loading' || mySpaceStatsStatus === 'error' || !mySpaceStats
    const articlesVal = statsUnavailable ? '—' : mySpaceStats.articles
    const categoriesVal = statsUnavailable ? '—' : mySpaceStats.categories
    const tagsVal = statsUnavailable ? '—' : mySpaceStats.tags

    return (
      <div className="flex flex-col">
        <div className="flex flex-col items-center pt-4 text-center">
          <div className="home-avatar mb-4">
            <span className="home-greeting">{getGreeting()}</span>
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={personalName}
                className="home-avatar-img h-full w-full rounded-full object-cover"
              />
            ) : (
              <div className="home-avatar-img flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-[#f472b6] via-[#ed6ea0] to-[#ec8c69] text-3xl font-bold text-white">
                {(personalName || 'U').slice(0, 1)}
              </div>
            )}
          </div>

          <h2 className="font-koharu-round max-w-full truncate text-xl font-bold tracking-wide text-[hsl(var(--foreground))]">
            {personalName}
          </h2>
          <p className="mt-2 max-w-[240px] text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            {personalBio}
          </p>

          <SocialIconsRow
            links={myProfile?.social_links}
            rssHref={rssUrl(myKey)}
            showSocial
            includeCommunityDefaults={false}
          />

          <div className="home-stats w-full">
            {(
              [
                [`${myBasePath}/archives`, articlesVal, t('articles')],
                [`${myBasePath}/categories`, categoriesVal, t('categories')],
                [`${myBasePath}/tags`, tagsVal, t('tags')],
              ] as const
            ).map(([path, count, label]) => (
              <Link key={path} to={path} onClick={onNavigate} className="home-stat group">
                <span className="text-xl font-bold tabular-nums group-hover:text-[hsl(var(--primary))]">
                  {count}
                </span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{label}</span>
              </Link>
            ))}
          </div>
        </div>

        <nav className="home-nav" aria-label="侧栏导航">
          <p className="px-3 pb-1 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
            {t('mySpace')}
          </p>
          <Link
            to={myBasePath}
            onClick={onNavigate}
            aria-current={isExact(myBasePath) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Home className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('myProfile')}</span>
          </Link>
          <Link
            to={`${myBasePath}/moments`}
            onClick={onNavigate}
            aria-current={isExact(`${myBasePath}/moments`) ? 'page' : undefined}
            className="home-nav-row"
          >
            <MessageSquareHeart className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('moments')}</span>
          </Link>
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
                  to={`${myBasePath}/archives`}
                  onClick={onNavigate}
                  aria-current={isExact(`${myBasePath}/archives`) ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Archive className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('archives')}</span>
                </Link>
                <Link
                  to={`${myBasePath}/categories`}
                  onClick={onNavigate}
                  aria-current={isExact(`${myBasePath}/categories`) ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('categories')}</span>
                </Link>
                <Link
                  to={`${myBasePath}/tags`}
                  onClick={onNavigate}
                  aria-current={isExact(`${myBasePath}/tags`) ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Tag className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('tags')}</span>
                </Link>
              </div>
            </div>
          </div>
          <Link
            to={`${myBasePath}/about`}
            onClick={onNavigate}
            aria-current={isExact(`${myBasePath}/about`) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Info className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('about')}</span>
          </Link>
          <Link
            to={`${myBasePath}/music`}
            onClick={onNavigate}
            aria-current={isExact(`${myBasePath}/music`) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Music className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('music')}</span>
          </Link>
          <Link
            to={`${myBasePath}/bangumi`}
            onClick={onNavigate}
            aria-current={isExact(`${myBasePath}/bangumi`) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Tv className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('bangumi')}</span>
          </Link>

          <div className="my-2 h-px bg-[hsl(var(--border)/0.75)]" />

          {/* ② Collapsible Plaza Group */}
          <div>
            <button
              type="button"
              onClick={() => setPlazaExpanded((v) => !v)}
              aria-expanded={plazaExpanded}
              className="home-nav-row"
            >
              <Globe className="h-[18px] w-[18px] shrink-0 opacity-75" />
              <span>{t('plaza')}</span>
              <ChevronDown
                className={`ml-auto h-4 w-4 opacity-50 transition-transform duration-300 ${
                  plazaExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>
            <div className="home-nav-collapse" data-open={plazaExpanded}>
              <div className="home-nav-children">
                <Link
                  to="/"
                  onClick={onNavigate}
                  aria-current={isExact('/') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Home className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('home')}</span>
                </Link>
                <Link
                  to="/moments"
                  onClick={onNavigate}
                  aria-current={isExact('/moments') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <MessageSquareHeart className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('moments')}</span>
                </Link>
                <Link
                  to="/archives"
                  onClick={onNavigate}
                  aria-current={isExact('/archives') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Archive className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('archives')}</span>
                </Link>
                <Link
                  to="/categories"
                  onClick={onNavigate}
                  aria-current={isExact('/categories') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('categories')}</span>
                </Link>
                <Link
                  to="/tags"
                  onClick={onNavigate}
                  aria-current={isExact('/tags') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Tag className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('tags')}</span>
                </Link>
                <Link
                  to="/bloggers"
                  onClick={onNavigate}
                  aria-current={isExact('/bloggers') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Users className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('authors')}</span>
                </Link>
                <Link
                  to="/music"
                  onClick={onNavigate}
                  aria-current={isExact('/music') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Music className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('music')}</span>
                </Link>
                <Link
                  to="/bangumi"
                  onClick={onNavigate}
                  aria-current={isExact('/bangumi') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Tv className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('bangumi')}</span>
                </Link>
                <a
                  href={rssUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onNavigate}
                  className="home-nav-child"
                >
                  <Rss className="h-4 w-4 shrink-0 text-orange-500" />
                  <span>{t('plazaRss')}</span>
                </a>
              </div>
            </div>
          </div>

          <div className="my-2 h-px bg-[hsl(var(--border)/0.75)]" />

          {/* ③ Creation & Management */}
          <p className="px-3 pb-1 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
            {t('creationAndManage')}
          </p>
          {renderCreationLinks()}
        </nav>
      </div>
    )
  }

  const renderPlazaGuest = () => {
    const communityTitle = siteConfig.site_title || 'USST XCPC 博客园'
    const communitySubtitle =
      siteConfig.site_subtitle || 'USST XCPC 集训队技术博客与算法笔记社区'
    const statsUnavailable = statsStatus === 'loading' || statsStatus === 'error'
    const articlesVal = statsUnavailable ? '—' : stats.articles
    const categoriesVal = statsUnavailable ? '—' : stats.categories
    const tagsVal = statsUnavailable ? '—' : stats.tags

    return (
      <div className="flex flex-col">
        <div className="flex flex-col items-center pt-4 text-center">
          <div className="home-avatar mb-4">
            <span className="home-greeting">{getGreeting()}</span>
            <div className="home-avatar-img flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white">
              <svg viewBox="0 0 28 28" className="h-14 w-14" fill="none" aria-hidden="true">
                <path
                  d="M19.8 17.6A8.6 8.6 0 0 1 10.4 8.2a8.6 8.6 0 0 1 1.15-4.3A9.2 9.2 0 1 0 24.1 16.45a8.6 8.6 0 0 1-4.3 1.15Z"
                  fill="currentColor"
                />
                <circle cx="19.5" cy="7.2" r="1.8" fill="currentColor" />
                <circle cx="22.8" cy="11.2" r="1.05" fill="currentColor" />
              </svg>
            </div>
          </div>

          <h2 className="font-koharu-round max-w-full truncate text-xl font-bold tracking-wide text-[hsl(var(--foreground))]">
            {communityTitle}
          </h2>
          <p className="mt-2 max-w-[240px] text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            {communitySubtitle}
          </p>

          <SocialIconsRow
            rssHref={rssUrl()}
            showSocial
            includeCommunityDefaults
          />

          <div className="home-stats w-full">
            {(
              [
                ['/archives', articlesVal, t('articles')],
                ['/categories', categoriesVal, t('categories')],
                ['/tags', tagsVal, t('tags')],
              ] as const
            ).map(([path, count, label]) => (
              <Link key={path} to={path} onClick={onNavigate} className="home-stat group">
                <span className="text-xl font-bold tabular-nums group-hover:text-[hsl(var(--primary))]">
                  {count}
                </span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{label}</span>
              </Link>
            ))}
          </div>
        </div>

        <nav className="home-nav" aria-label="侧栏导航">
          <Link
            to="/"
            onClick={onNavigate}
            aria-current={isExact('/') ? 'page' : undefined}
            className="home-nav-row"
          >
            <Home className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('home')}</span>
          </Link>
          <Link
            to="/moments"
            onClick={onNavigate}
            aria-current={isExact('/moments') ? 'page' : undefined}
            className="home-nav-row"
          >
            <MessageSquareHeart className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('moments')}</span>
          </Link>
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
                  to="/archives"
                  onClick={onNavigate}
                  aria-current={isExact('/archives') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Archive className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('archives')}</span>
                </Link>
                <Link
                  to="/categories"
                  onClick={onNavigate}
                  aria-current={isExact('/categories') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('categories')}</span>
                </Link>
                <Link
                  to="/tags"
                  onClick={onNavigate}
                  aria-current={isExact('/tags') ? 'page' : undefined}
                  className="home-nav-child"
                >
                  <Tag className="h-4 w-4 shrink-0 opacity-70" />
                  <span>{t('tags')}</span>
                </Link>
              </div>
            </div>
          </div>
          <Link
            to="/bloggers"
            onClick={onNavigate}
            aria-current={isExact('/bloggers') ? 'page' : undefined}
            className="home-nav-row"
          >
            <Users className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('authors')}</span>
          </Link>
          <Link
            to="/music"
            onClick={onNavigate}
            aria-current={isExact('/music') ? 'page' : undefined}
            className="home-nav-row"
          >
            <Music className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('music')}</span>
          </Link>
          <Link
            to="/studio"
            onClick={onNavigate}
            aria-current={isExact('/studio') || isExact('/write') ? 'page' : undefined}
            className="home-nav-row"
          >
            <PenSquare className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('studio')}</span>
          </Link>
          <Link
            to="/bangumi"
            onClick={onNavigate}
            aria-current={isExact('/bangumi') ? 'page' : undefined}
            className="home-nav-row"
          >
            <Tv className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('bangumi')}</span>
          </Link>
        </nav>
      </div>
    )
  }

  const renderSpaceSider = () => {
    const authorKey =
      author?.student_id ||
      author?.username ||
      profile?.author_key ||
      (spaceBase.startsWith('/u/') ? decodeURIComponent(spaceBase.slice(3)) : undefined)

    const isOwner = Boolean(
      user &&
        ((profile?.user_id !== undefined && profile.user_id === user.id) ||
          (author?.id !== undefined && author.id === user.id))
    )

    const prefix = spaceBase || (authorKey ? `/u/${encodeURIComponent(authorKey)}` : '')
    const homePath = prefix || '/'
    const momentsPath = `${prefix}/moments`
    const archivesPath = `${prefix}/archives`
    const categoriesPath = `${prefix}/categories`
    const tagsPath = `${prefix}/tags`
    const aboutPath = `${prefix}/about`
    const musicPath = `${prefix}/music`
    const bangumiPath = `${prefix}/bangumi`

    const displayName =
      profile?.nickname ||
      author?.nickname ||
      author?.display_name ||
      authorKey ||
      ''
    const displayBio = profile?.bio || author?.bio || ''
    const avatarSrc = resolveAssetUrl(author?.avatar_url)

    const visible = profile?.theme_config?.visible_modules ?? {
      moments: false,
      music: false,
      bangumi: false,
      about: false,
      archives: false,
      social: false,
      stats: false,
    }

    const statsUnavailable = statsStatus === 'loading' || statsStatus === 'error'
    const archivesHiddenForVisitor = visible.archives === false && !isOwner
    const statItems = [
      {
        path: archivesPath,
        value: statsUnavailable ? '—' : stats.articles,
        label: t('articles'),
        clickable: !statsUnavailable && !archivesHiddenForVisitor,
      },
      {
        path: categoriesPath,
        value: statsUnavailable || archivesHiddenForVisitor ? '—' : stats.categories,
        label: t('categories'),
        clickable: !statsUnavailable && !archivesHiddenForVisitor,
      },
      {
        path: tagsPath,
        value: statsUnavailable || archivesHiddenForVisitor ? '—' : stats.tags,
        label: t('tags'),
        clickable: !statsUnavailable && !archivesHiddenForVisitor,
      },
    ]

    return (
      <div className="flex flex-col">
        <div className="flex flex-col items-center pt-4 text-center">
          <div className="home-avatar mb-4">
            <span className="home-greeting">{getGreeting()}</span>
            {spaceLoading && !author && !profile ? (
              <div
                aria-hidden="true"
                className="h-full w-full animate-pulse rounded-full bg-[hsl(var(--muted))]"
              />
            ) : avatarSrc ? (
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

          {spaceLoading && !displayName ? (
            <div className="h-6 w-28 animate-pulse rounded-lg bg-[hsl(var(--muted))]" />
          ) : (
            <h2 className="font-koharu-round max-w-full truncate text-xl font-bold tracking-wide text-[hsl(var(--foreground))]">
              {displayName}
            </h2>
          )}

          {displayBio && (
            <p className="mt-2 max-w-[240px] text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
              {displayBio}
            </p>
          )}

          <SocialIconsRow
            links={profile?.social_links}
            rssHref={rssUrl(authorKey)}
            showSocial={visible.social !== false}
            includeCommunityDefaults={false}
          />

          {(visible.stats !== false || isOwner) && (
            <div className="home-stats w-full">
              {statItems.map((item) => {
                const content = (
                  <>
                    <span className="text-xl font-bold tabular-nums group-hover:text-[hsl(var(--primary))]">
                      {item.value}
                    </span>
                    <span className="text-xs text-[hsl(var(--muted-foreground))]">{item.label}</span>
                  </>
                )
                return item.clickable ? (
                  <Link key={item.path} to={item.path} onClick={onNavigate} className="home-stat group">
                    {content}
                  </Link>
                ) : (
                  <div key={item.path} className="home-stat">
                    {content}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <nav className="home-nav" aria-label="博主空间导航">
          <Link
            to={homePath}
            onClick={onNavigate}
            aria-current={isExact(homePath) ? 'page' : undefined}
            className="home-nav-row"
          >
            <Home className="h-[18px] w-[18px] shrink-0 opacity-75" />
            <span>{t('home')}</span>
          </Link>

          {(visible.moments !== false || isOwner) && (
            <Link
              to={momentsPath}
              onClick={onNavigate}
              aria-current={isExact(momentsPath) ? 'page' : undefined}
              className="home-nav-row"
            >
              <MessageSquareHeart className="h-[18px] w-[18px] shrink-0 opacity-75" />
              <span>{t('moments')}</span>
              {visible.moments === false && isOwner && renderHiddenBadge()}
            </Link>
          )}

          {(visible.archives !== false || isOwner) && (
            <div>
              <button
                type="button"
                onClick={() => setArticlesExpanded((v) => !v)}
                aria-expanded={articlesExpanded}
                className="home-nav-row"
              >
                <FolderOpen className="h-[18px] w-[18px] shrink-0 opacity-75" />
                <span>{t('articles')}</span>
                {visible.archives === false && isOwner && renderHiddenBadge()}
                <ChevronDown
                  className={`${visible.archives === false && isOwner ? 'ml-1' : 'ml-auto'} h-4 w-4 opacity-50 transition-transform duration-300 ${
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

          {(visible.about !== false || isOwner) && (
            <Link
              to={aboutPath}
              onClick={onNavigate}
              aria-current={isExact(aboutPath) ? 'page' : undefined}
              className="home-nav-row"
            >
              <Info className="h-[18px] w-[18px] shrink-0 opacity-75" />
              <span>{t('about')}</span>
              {visible.about === false && isOwner && renderHiddenBadge()}
            </Link>
          )}

          {(visible.music !== false || isOwner) && (
            <Link
              to={musicPath}
              onClick={onNavigate}
              aria-current={isExact(musicPath) ? 'page' : undefined}
              className="home-nav-row"
            >
              <Music className="h-[18px] w-[18px] shrink-0 opacity-75" />
              <span>{t('music')}</span>
              {visible.music === false && isOwner && renderHiddenBadge()}
            </Link>
          )}

          {(visible.bangumi !== false || isOwner) && (
            <Link
              to={bangumiPath}
              onClick={onNavigate}
              aria-current={isExact(bangumiPath) ? 'page' : undefined}
              className="home-nav-row"
            >
              <Tv className="h-[18px] w-[18px] shrink-0 opacity-75" />
              <span>{t('bangumi')}</span>
              {visible.bangumi === false && isOwner && renderHiddenBadge()}
            </Link>
          )}

          {isOwner && (
            <>
              <div className="my-2 h-px bg-[hsl(var(--border)/0.75)]" />
              <p className="px-3 pb-1 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                {t('creationAndManage')}
              </p>
              {renderCreationLinks()}
            </>
          )}

          <div className="my-2 h-px bg-[hsl(var(--border)/0.75)]" />
          <Link
            to="/"
            onClick={onNavigate}
            className="home-nav-row text-[hsl(var(--primary))]"
          >
            <ArrowLeft className="h-[18px] w-[18px] shrink-0" />
            <span>{t('backToPlaza')}</span>
          </Link>
        </nav>
      </div>
    )
  }

  const renderProfileAndNav = () => {
    if (resolvedVariant === 'space' || resolvedVariant === 'post') {
      return renderSpaceSider()
    }
    return user ? renderPlazaLoggedIn() : renderPlazaGuest()
  }

  if (resolvedVariant === 'post') {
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
