import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Archive,
  ArrowUpRight,
  Bell,
  CheckCheck,
  ChevronDown,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Languages,
  LogIn,
  LogOut,
  Menu,
  MessageSquareHeart,
  Moon,
  MoreHorizontal,
  PenSquare,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Sun,
  Tag,
  Trophy,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react'
import { api, PORTAL_URL, RATING_URL, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import { useI18n } from '../context/I18nContext'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import type { BlogNotificationItem } from '../types'

export interface SiteHeaderProps {
  onOpenMobileDrawer?: () => void
  siteTitle?: string
  siteSub?: string
  brandHref?: string
}

export function SiteHeader({
  onOpenMobileDrawer,
  siteTitle,
  siteSub = '',
  brandHref = '/',
}: SiteHeaderProps) {
  const { user, myProfile, logout, sessionVersion, getSessionVersion } = useAuth()
  const { dark, toggleDark, setSearchOpen, setSettingsOpen } = useKoharu()
  const { locale, toggleLocale, t } = useI18n()
  const { siteConfig } = useSiteConfig()
  const location = useLocation()
  const navigate = useNavigate()

  const [scrolled, setScrolled] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [articlesOpen, setArticlesOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [moreToolsOpen, setMoreToolsOpen] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(max-width: 639px)').matches
      : false
  )
  const [notifications, setNotifications] = useState<BlogNotificationItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [notifLoading, setNotifLoading] = useState(false)
  const lastYRef = useRef(0)
  const mountedRef = useRef(true)
  const notifReqSeqRef = useRef(0)
  const headerRef = useRef<HTMLElement | null>(null)
  const mobileNotifPopoverRef = useRef<HTMLDivElement | null>(null)
  const mobileToolsPopoverRef = useRef<HTMLDivElement | null>(null)
  const userId = user?.id ?? null

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 639px)')
    if (!media) return
    const sync = () => setIsMobileViewport(media.matches)
    sync()
    if (media.addEventListener) {
      media.addEventListener('change', sync)
      return () => media.removeEventListener('change', sync)
    }
    media.addListener(sync)
    return () => media.removeListener(sync)
  }, [])

  const fetchNotifications = useCallback(async () => {
    if (!userId) {
      ++notifReqSeqRef.current
      setNotifications([])
      setUnreadCount(0)
      setNotifLoading(false)
      return
    }
    const seq = ++notifReqSeqRef.current
    const startSession = getSessionVersion()
    setNotifLoading(true)
    try {
      const res = await api.listNotifications(1, 15)
      if (!mountedRef.current || seq !== notifReqSeqRef.current || startSession !== getSessionVersion()) return
      setNotifications(res.items)
      setUnreadCount(res.unread_count)
    } catch {
      // ignore transient errors
    } finally {
      if (mountedRef.current && seq === notifReqSeqRef.current && startSession === getSessionVersion()) {
        setNotifLoading(false)
      }
    }
  }, [userId, getSessionVersion])

  useEffect(() => {
    ++notifReqSeqRef.current
    setNotifications([])
    setUnreadCount(0)
    setNotifOpen(false)
    setUserMenuOpen(false)
    setMoreToolsOpen(false)
    setNotifLoading(false)
    if (!userId) return
    void fetchNotifications()
    const timer = window.setInterval(() => {
      void fetchNotifications()
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [userId, sessionVersion, fetchNotifications])

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY
      setScrolled(y > 64)
      if (y > 260 && y - lastYRef.current > 10) {
        setHidden(true)
        setArticlesOpen(false)
        setMoreOpen(false)
        setMoreToolsOpen(false)
        setUserMenuOpen(false)
        setNotifOpen(false)
      } else if (lastYRef.current - y > 6 || y < 120) {
        setHidden(false)
      }
      lastYRef.current = y
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (hidden) {
      setNotifOpen(false)
      setMoreToolsOpen(false)
      setUserMenuOpen(false)
      setMoreOpen(false)
      setArticlesOpen(false)
    }
  }, [hidden])

  useEffect(() => {
    setArticlesOpen(false)
    setMoreOpen(false)
    setMoreToolsOpen(false)
    setUserMenuOpen(false)
    setNotifOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const anyOpen = articlesOpen || moreOpen || moreToolsOpen || userMenuOpen || notifOpen
    if (!anyOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (
        headerRef.current?.contains(target) ||
        mobileNotifPopoverRef.current?.contains(target) ||
        mobileToolsPopoverRef.current?.contains(target)
      ) {
        return
      }
      setArticlesOpen(false)
      setMoreOpen(false)
      setMoreToolsOpen(false)
      setUserMenuOpen(false)
      setNotifOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setArticlesOpen(false)
        setMoreOpen(false)
        setMoreToolsOpen(false)
        setUserMenuOpen(false)
        setNotifOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [articlesOpen, moreOpen, moreToolsOpen, userMenuOpen, notifOpen])

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path)

  const navBtnClass = (active: boolean) =>
    `header-nav-link relative flex items-center rounded-full font-medium transition-all duration-200 ${
      active
        ? scrolled
          ? 'bg-[hsl(var(--primary)/0.14)] text-[hsl(var(--primary))] font-semibold'
          : 'bg-white/22 text-white font-semibold'
        : scrolled
          ? 'text-[hsl(var(--foreground)/0.85)] hover:bg-[hsl(var(--primary)/0.1)] hover:text-[hsl(var(--primary))]'
          : 'text-white/95 hover:bg-white/16 hover:text-white'
    }`

  const resolvedTitle = siteTitle || siteConfig.site_title || 'USST XCPC 博客园'
  const myKey = user ? user.student_id || user.username : ''
  const avatarSrc = resolveAssetUrl(user?.avatar_url)
  const hasSecondaryExternal = Boolean(RATING_URL || PORTAL_URL)

  const handleOpenNotif = () => {
    const next = !notifOpen
    setNotifOpen(next)
    setUserMenuOpen(false)
    setMoreToolsOpen(false)
    setMoreOpen(false)
    if (next) void fetchNotifications()
  }

  const handleNotifClick = async (item: BlogNotificationItem) => {
    setNotifOpen(false)
    if (!item.is_read) {
      const seq = ++notifReqSeqRef.current
      const startSession = getSessionVersion()
      try {
        await api.markNotificationRead(item.id)
        if (!mountedRef.current || startSession !== getSessionVersion()) return
        if (seq === notifReqSeqRef.current) {
          setNotifications((prev) =>
            prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
          )
          setUnreadCount((c) => Math.max(0, c - 1))
        }
      } catch {
        if (!mountedRef.current || startSession !== getSessionVersion()) return
        if (seq === notifReqSeqRef.current) {
          void fetchNotifications()
        }
      }
    }
    navigate(`/post/${encodeURIComponent(item.post_slug)}`)
  }

  const handleMarkAllRead = async () => {
    const seq = ++notifReqSeqRef.current
    const startSession = getSessionVersion()
    try {
      await api.markAllNotificationsRead()
      if (!mountedRef.current || seq !== notifReqSeqRef.current || startSession !== getSessionVersion()) return
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))
      setUnreadCount(0)
    } catch {
      if (!mountedRef.current || seq !== notifReqSeqRef.current || startSession !== getSessionVersion()) return
      void fetchNotifications()
    }
  }

  const renderNotificationsBody = () => (
    <>
      <div className="flex items-center justify-between border-b border-[hsl(var(--border))] px-2.5 py-2">
        <span className="text-sm font-bold">
          {t('notifications')}
          {unreadCount > 0 ? ` (${unreadCount})` : ''}
        </span>
        <div className="flex items-center gap-1">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.1)]"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {t('markAllRead')}
            </button>
          )}
          {isMobileViewport && (
            <button
              type="button"
              onClick={() => setNotifOpen(false)}
              aria-label={t('dismiss')}
              className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="max-h-80 space-y-1 overflow-y-auto pt-1.5">
        {notifLoading && notifications.length === 0 ? (
          <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
            加载中...
          </p>
        ) : notifications.length === 0 ? (
          <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
            {t('noNotifications')}
          </p>
        ) : (
          notifications.map((item) => {
            const actorAvatar = resolveAssetUrl(item.actor.avatar_url)
            const actorName = item.actor.nickname || item.actor.display_name
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleNotifClick(item)}
                className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-[hsl(var(--primary)/0.1)] ${
                  item.is_read ? 'opacity-70' : 'bg-[hsl(var(--primary)/0.06)]'
                }`}
              >
                {actorAvatar ? (
                  <img
                    src={actorAvatar}
                    alt=""
                    className="mt-0.5 h-7 w-7 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                    {actorName.slice(0, 1)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-1 text-xs font-semibold">
                    <span>{actorName}</span>{' '}
                    <span className="font-normal text-[hsl(var(--muted-foreground))]">
                      {item.kind === 'reply' ? t('repliedOn') : t('commentedOn')}
                    </span>
                  </p>
                  <p className="line-clamp-1 text-xs font-medium text-[hsl(var(--primary))]">
                    {item.post_title}
                  </p>
                  {item.excerpt && (
                    <p className="line-clamp-1 text-xs text-[hsl(var(--muted-foreground))]">
                      {item.excerpt}
                    </p>
                  )}
                </div>
                {!item.is_read && (
                  <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[hsl(var(--primary))]" />
                )}
              </button>
            )
          })
        )}
      </div>
    </>
  )

  return (
    <header
      ref={headerRef}
      id="site-header"
      className={`${scrolled ? 'with-background' : 'shadow-text'} ${hidden ? 'header-hidden' : ''}`}
    >
      <div className="header-inner">
        <div className="header-capsule" aria-hidden="true" />
        <div className="flex min-w-0 items-center justify-between gap-1.5 sm:gap-2 xl:gap-3">
          {/* Left: Mobile drawer button + Shrinkable Brand Lockup */}
          <div className="flex min-w-0 shrink items-center gap-1.5 sm:gap-2">
            {onOpenMobileDrawer && (
              <button
                type="button"
                onClick={onOpenMobileDrawer}
                aria-label={t('openSidebar')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 sm:h-9 sm:w-9 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
            )}
            <Link
              to={brandHref}
              title={siteSub ? `${resolvedTitle} · ${siteSub}` : resolvedTitle}
              className="group flex min-w-0 shrink items-center gap-2"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white shadow-md transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-6 xl:h-9 xl:w-9">
                <svg viewBox="0 0 28 28" className="h-[18px] w-[18px] xl:h-5 xl:w-5" fill="none" aria-hidden="true">
                  <path
                    d="M19.8 17.6A8.6 8.6 0 0 1 10.4 8.2a8.6 8.6 0 0 1 1.15-4.3A9.2 9.2 0 1 0 24.1 16.45a8.6 8.6 0 0 1-4.3 1.15Z"
                    fill="currentColor"
                  />
                  <circle cx="19.5" cy="7.2" r="1.8" fill="currentColor" />
                  <circle cx="22.8" cy="11.2" r="1.05" fill="currentColor" />
                </svg>
              </span>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="header-brand-title font-koharu-round truncate font-bold tracking-wide">
                  {resolvedTitle}
                </span>
                {siteSub && (
                  <span className="truncate text-[11px] tracking-[0.1em] opacity-80">
                    {siteSub}
                  </span>
                )}
              </span>
            </Link>
          </div>

          {/* Center: Desktop Nav */}
          <nav className="hidden shrink-0 items-center gap-0.5 xl:gap-1 lg:flex" aria-label="主导航">
            <Link to="/" className={navBtnClass(isActive('/'))}>
              <Home className="h-3.5 w-3.5 shrink-0 xl:h-4 xl:w-4" />
              {t('home')}
            </Link>
            <Link to="/moments" className={navBtnClass(isActive('/moments'))}>
              <MessageSquareHeart className="h-3.5 w-3.5 shrink-0 xl:h-4 xl:w-4" />
              {t('moments')}
            </Link>

            {/* Articles Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setArticlesOpen(true)}
              onMouseLeave={() => setArticlesOpen(false)}
            >
              <button
                type="button"
                aria-expanded={articlesOpen}
                onClick={() => setArticlesOpen((v) => !v)}
                className={navBtnClass(
                  isActive('/archives') || isActive('/categories') || isActive('/tags')
                )}
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                {t('articles')}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    articlesOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {articlesOpen && (
                <div className="absolute top-full left-0 pt-2">
                  <div className="nav-popover flex min-w-[140px] flex-col gap-0.5 p-1.5 text-[hsl(var(--foreground))]">
                    <Link
                      to="/archives"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <Archive className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('archives')}
                    </Link>
                    <Link
                      to="/categories"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <FolderOpen className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('categories')}
                    </Link>
                    <Link
                      to="/tags"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <Tag className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('tags')}
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <Link to="/bloggers" className={navBtnClass(isActive('/bloggers'))}>
              <Users className="h-3.5 w-3.5 shrink-0" />
              {t('authors')}
            </Link>

            <Link to="/studio" className={navBtnClass(isActive('/studio') || isActive('/write'))}>
              <PenSquare className="h-3.5 w-3.5 shrink-0" />
              {t('studio')}
            </Link>

            {/* Cross-site jump back to USST XCPC & Rating: direct on 2xl+, compact "More" menu below 2xl */}
            {RATING_URL && (
              <a
                href={RATING_URL}
                className={`${navBtnClass(false)} hidden 2xl:flex`}
                title={t('rating')}
              >
                <Trophy className="h-3.5 w-3.5 shrink-0" />
                {t('rating')}
                <ArrowUpRight className="h-3 w-3 opacity-70" />
              </a>
            )}
            {PORTAL_URL && (
              <a
                href={PORTAL_URL}
                className={`${navBtnClass(false)} hidden 2xl:flex`}
                title="返回 USST XCPC 主站"
              >
                {t('portal')}
                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-70" />
              </a>
            )}

            {hasSecondaryExternal && (
              <div
                className="relative 2xl:hidden"
                onMouseEnter={() => setMoreOpen(true)}
                onMouseLeave={() => setMoreOpen(false)}
              >
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  aria-haspopup="menu"
                  onClick={() => setMoreOpen((v) => !v)}
                  className={navBtnClass(false)}
                >
                  <span>{t('more')}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      moreOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {moreOpen && (
                  <div className="absolute top-full right-0 pt-2">
                    <div
                      role="menu"
                      className="nav-popover flex min-w-[140px] flex-col gap-0.5 p-1.5 text-[hsl(var(--foreground))]"
                    >
                      {RATING_URL && (
                        <a
                          href={RATING_URL}
                          role="menuitem"
                          className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                        >
                          <span className="flex items-center gap-2">
                            <Trophy className="h-4 w-4 text-[hsl(var(--primary))]" />
                            {t('rating')}
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 opacity-65" />
                        </a>
                      )}
                      {PORTAL_URL && (
                        <a
                          href={PORTAL_URL}
                          role="menuitem"
                          className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                        >
                          <span>{t('portal')}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 opacity-65" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </nav>

          {/* Right: Search, Locale, Notifications, Theme Ripple Toggle, Settings, Mobile MoreTools, Account */}
          <div className="flex shrink-0 items-center gap-1 xl:gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title={`${t('search')} (⌘K)`}
              aria-label={t('search')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90 xl:h-9 xl:w-9"
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={toggleLocale}
              title={t('language')}
              aria-label={t('language')}
              className="hidden h-8 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-bold whitespace-nowrap transition hover:bg-white/15 active:scale-90 sm:flex xl:h-9"
            >
              <Languages className="h-3.5 w-3.5 shrink-0" />
              <span>{locale === 'zh-CN' ? '中' : 'EN'}</span>
            </button>

            {user && (
              <div className="relative">
                <button
                  type="button"
                  onClick={handleOpenNotif}
                  title={t('notifications')}
                  aria-label={t('notifications')}
                  aria-expanded={notifOpen}
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90 xl:h-9 xl:w-9"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-xs font-bold leading-none text-white shadow">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && !isMobileViewport && (
                  <div className="nav-popover absolute top-full right-0 mt-2 w-80 max-w-[90vw] overflow-hidden p-2 text-[hsl(var(--foreground))]">
                    {renderNotificationsBody()}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={(e) => toggleDark({ x: e.clientX, y: e.clientY })}
              title={dark ? t('toggleLight') : t('toggleDark')}
              aria-label={dark ? t('toggleLight') : t('toggleDark')}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90 sm:flex xl:h-9 xl:w-9"
            >
              {dark ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title={t('visualSettings')}
              aria-label={t('visualSettings')}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90 sm:flex xl:h-9 xl:w-9"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>

            {/* Mobile-only compact More Tools button */}
            <button
              type="button"
              onClick={() => {
                setMoreToolsOpen((v) => !v)
                setNotifOpen(false)
                setUserMenuOpen(false)
              }}
              title={t('moreTools')}
              aria-label={t('moreTools')}
              aria-expanded={moreToolsOpen}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90 sm:hidden"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen((v) => !v)
                    setNotifOpen(false)
                    setMoreToolsOpen(false)
                  }}
                  aria-expanded={userMenuOpen}
                  className="header-user-btn flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 p-1 font-semibold backdrop-blur-md transition hover:bg-white/25 sm:py-1 sm:pr-3 sm:pl-1"
                >
                  {avatarSrc ? (
                    <img src={avatarSrc} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                      {(myProfile?.nickname || user.display_name).slice(0, 1)}
                    </span>
                  )}
                  <span className="hidden max-w-[9rem] truncate sm:inline xl:max-w-[11rem]">
                    {myProfile?.nickname || user.display_name}
                  </span>
                </button>

                {userMenuOpen && (
                  <div className="nav-popover absolute top-full right-0 mt-2 flex w-52 max-w-[calc(100vw-1rem)] flex-col gap-0.5 p-1.5 text-[hsl(var(--foreground))]">
                    <Link
                      to={`/u/${encodeURIComponent(myKey)}`}
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <UserIcon className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('myProfile')}
                    </Link>
                    <Link
                      to="/write"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <PenSquare className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('write')}
                    </Link>
                    <Link
                      to="/studio"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <FolderOpen className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('myStudioDrafts')}
                    </Link>
                    <Link
                      to="/media"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <ImageIcon className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('media')}
                    </Link>
                    <Link
                      to="/settings"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <Settings className="h-4 w-4 text-[hsl(var(--primary))]" />
                      {t('accountSettings')}
                    </Link>
                    {user.role === 'admin' && (
                      <Link
                        to="/admin"
                        className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                      >
                        <Shield className="h-4 w-4 text-[hsl(var(--primary))]" />
                        {t('admin')}
                      </Link>
                    )}
                    <div className="my-1 h-px bg-[hsl(var(--border))]" />
                    <button
                      type="button"
                      onClick={() => {
                        logout()
                        navigate('/')
                      }}
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-rose-500 transition hover:bg-rose-500/10"
                    >
                      <LogOut className="h-4 w-4" />
                      {t('logout')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className="btn-shoka inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold whitespace-nowrap shadow-sm sm:gap-1.5 sm:px-5 sm:py-2 sm:text-sm"
              >
                <LogIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                <span>{t('login')}</span>
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Portaled Notifications Popover */}
      {notifOpen && isMobileViewport && user &&
        createPortal(
          <div
            ref={mobileNotifPopoverRef}
            role="dialog"
            aria-label={t('notifications')}
            className="nav-popover fixed inset-x-2 top-[calc(4rem+env(safe-area-inset-top))] z-50 max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto p-2 text-[hsl(var(--foreground))]"
          >
            {renderNotificationsBody()}
          </div>,
          document.body
        )}

      {/* Mobile Portaled More Tools Popover */}
      {moreToolsOpen && isMobileViewport &&
        createPortal(
          <div
            ref={mobileToolsPopoverRef}
            role="dialog"
            aria-label={t('moreTools')}
            className="nav-popover fixed inset-x-2 top-[calc(4rem+env(safe-area-inset-top))] z-50 max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] space-y-1.5 overflow-y-auto p-3 text-[hsl(var(--foreground))]"
          >
            <div className="flex items-center justify-between border-b border-[hsl(var(--border))] pb-2">
              <span className="text-xs font-bold text-[hsl(var(--muted-foreground))]">
                {t('moreTools')}
              </span>
              <button
                type="button"
                onClick={() => setMoreToolsOpen(false)}
                aria-label={t('dismiss')}
                className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                toggleLocale()
                setMoreToolsOpen(false)
              }}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition hover:bg-[hsl(var(--primary)/0.1)]"
            >
              <span className="flex items-center gap-2.5">
                <Languages className="h-4 w-4 text-[hsl(var(--primary))]" />
                {t('language')}
              </span>
              <span className="rounded-full bg-[hsl(var(--muted))] px-2.5 py-0.5 text-xs font-bold">
                {locale === 'zh-CN' ? '简体中文' : 'English'}
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                toggleDark({ x: e.clientX, y: e.clientY })
                setMoreToolsOpen(false)
              }}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition hover:bg-[hsl(var(--primary)/0.1)]"
            >
              <span className="flex items-center gap-2.5">
                {dark ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-[hsl(var(--primary))]" />
                )}
                {dark ? t('toggleLight') : t('toggleDark')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMoreToolsOpen(false)
                setSettingsOpen(true)
              }}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition hover:bg-[hsl(var(--primary)/0.1)]"
            >
              <span className="flex items-center gap-2.5">
                <SlidersHorizontal className="h-4 w-4 text-[hsl(var(--primary))]" />
                {t('visualSettings')}
              </span>
            </button>
          </div>,
          document.body
        )}
    </header>
  )
}
