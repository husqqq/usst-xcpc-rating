import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Archive,
  ArrowUpRight,
  ChevronDown,
  FolderOpen,
  Home,
  LogIn,
  LogOut,
  Menu,
  MessageSquareHeart,
  Moon,
  PenSquare,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Tag,
  Trophy,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react'
import { PORTAL_URL, RATING_URL, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import { useKoharu } from '../context/KoharuContext'

interface SiteHeaderProps {
  onOpenMobileDrawer?: () => void
  siteTitle?: string
  siteSub?: string
}

export function SiteHeader({
  onOpenMobileDrawer,
  siteTitle = 'USST XCPC 博客园',
  siteSub = 'Koharu Garden',
}: SiteHeaderProps) {
  const { user, myProfile, logout } = useAuth()
  const { dark, toggleDark, setSearchOpen, setSettingsOpen } = useKoharu()
  const location = useLocation()
  const navigate = useNavigate()

  const [scrolled, setScrolled] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [articlesOpen, setArticlesOpen] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const lastYRef = useRef(0)

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY
      setScrolled(y > 64)
      if (y > 260 && y - lastYRef.current > 10) {
        setHidden(true)
        setArticlesOpen(false)
        setUserMenuOpen(false)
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
    setArticlesOpen(false)
    setUserMenuOpen(false)
  }, [location.pathname])

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path)

  const navBtnClass = (active: boolean) =>
    `relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-all duration-200 ${
      active
        ? scrolled
          ? 'bg-[hsl(var(--primary)/0.14)] text-[hsl(var(--primary))] font-semibold'
          : 'bg-white/22 text-white font-semibold'
        : scrolled
          ? 'text-[hsl(var(--foreground)/0.8)] hover:bg-[hsl(var(--primary)/0.1)] hover:text-[hsl(var(--primary))]'
          : 'text-white/92 hover:bg-white/16 hover:text-white'
    }`

  const myKey = user ? user.student_id || user.username : ''
  const avatarSrc = resolveAssetUrl(user?.avatar_url)

  return (
    <header
      id="site-header"
      className={`${scrolled ? 'with-background' : 'shadow-text'} ${hidden ? 'header-hidden' : ''}`}
    >
      <div className="header-inner">
        <div className="header-capsule" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3">
          {/* Left: Mobile drawer button + Koharu Moon-Star Brand Lockup */}
          <div className="flex items-center gap-2.5">
            {onOpenMobileDrawer && (
              <button
                type="button"
                onClick={onOpenMobileDrawer}
                aria-label="打开侧边栏"
                className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/15 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
            )}
            <Link to="/" className="group flex items-center gap-2.5 whitespace-nowrap">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white shadow-md transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-6">
                <svg viewBox="0 0 28 28" className="h-5 w-5" fill="none" aria-hidden="true">
                  <path
                    d="M19.8 17.6A8.6 8.6 0 0 1 10.4 8.2a8.6 8.6 0 0 1 1.15-4.3A9.2 9.2 0 1 0 24.1 16.45a8.6 8.6 0 0 1-4.3 1.15Z"
                    fill="currentColor"
                  />
                  <circle cx="19.5" cy="7.2" r="1.8" fill="currentColor" />
                  <circle cx="22.8" cy="11.2" r="1.05" fill="currentColor" />
                </svg>
              </span>
              <span className="flex flex-col leading-tight">
                <span className="font-koharu-round text-base font-bold tracking-wide">
                  {siteTitle}
                </span>
                <span className="text-[10px] tracking-[0.16em] opacity-75 uppercase">
                  {siteSub}
                </span>
              </span>
            </Link>
          </div>

          {/* Center: Desktop Nav */}
          <nav className="hidden items-center gap-1 lg:flex" aria-label="主导航">
            <Link to="/" className={navBtnClass(isActive('/'))}>
              <Home className="h-3.5 w-3.5" />
              首页
            </Link>
            <Link to="/moments" className={navBtnClass(isActive('/moments'))}>
              <MessageSquareHeart className="h-3.5 w-3.5" />
              杂谈
            </Link>

            {/* Articles Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setArticlesOpen(true)}
              onMouseLeave={() => setArticlesOpen(false)}
            >
              <button
                type="button"
                onClick={() => setArticlesOpen((v) => !v)}
                className={navBtnClass(
                  isActive('/archives') || isActive('/categories') || isActive('/tags')
                )}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                文章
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
                      归档
                    </Link>
                    <Link
                      to="/categories"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <FolderOpen className="h-4 w-4 text-[hsl(var(--primary))]" />
                      分类
                    </Link>
                    <Link
                      to="/tags"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <Tag className="h-4 w-4 text-[hsl(var(--primary))]" />
                      标签
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <Link to="/bloggers" className={navBtnClass(isActive('/bloggers'))}>
              <Users className="h-3.5 w-3.5" />
              博主
            </Link>

            <Link to="/studio" className={navBtnClass(isActive('/studio') || isActive('/write'))}>
              <PenSquare className="h-3.5 w-3.5" />
              写作室
            </Link>

            {/* Cross-site jump back to USST XCPC & Rating */}
            <a
              href={RATING_URL}
              className={navBtnClass(false)}
              title="前往 USST XCPC Rating 系统"
            >
              <Trophy className="h-3.5 w-3.5" />
              Rating
              <ArrowUpRight className="h-3 w-3 opacity-70" />
            </a>
            {PORTAL_URL && (
              <a
                href={PORTAL_URL}
                className={navBtnClass(false)}
                title="返回 USST XCPC 主站"
              >
                USST XCPC
                <ArrowUpRight className="h-3 w-3 opacity-70" />
              </a>
            )}
          </nav>

          {/* Right: Search, Theme Ripple Toggle, Settings, Account */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="全站搜索 (⌘K)"
              aria-label="全站搜索"
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90"
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={(e) => toggleDark({ x: e.clientX, y: e.clientY })}
              title={dark ? '切换春樱浅色' : '切换夜樱暗色'}
              aria-label="切换昼夜主题"
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90"
            >
              {dark ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="视觉与动效设置"
              aria-label="视觉与动效设置"
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>

            {user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-full border border-white/25 bg-white/15 py-1 pr-3 pl-1 text-xs font-semibold backdrop-blur-md transition hover:bg-white/25"
                >
                  {avatarSrc ? (
                    <img src={avatarSrc} alt="" className="h-6 w-6 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-[11px] font-bold text-white">
                      {(myProfile?.nickname || user.display_name).slice(0, 1)}
                    </span>
                  )}
                  <span className="hidden max-w-[84px] truncate sm:inline">
                    {myProfile?.nickname || user.display_name}
                  </span>
                </button>

                {userMenuOpen && (
                  <div className="nav-popover absolute top-full right-0 mt-2 flex w-48 flex-col gap-0.5 p-1.5 text-[hsl(var(--foreground))]">
                    <Link
                      to={`/u/${encodeURIComponent(myKey)}`}
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <UserIcon className="h-4 w-4 text-[hsl(var(--primary))]" />
                      我的个人主页
                    </Link>
                    <Link
                      to="/write"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <PenSquare className="h-4 w-4 text-[hsl(var(--primary))]" />
                      写新博客
                    </Link>
                    <Link
                      to="/studio"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <FolderOpen className="h-4 w-4 text-[hsl(var(--primary))]" />
                      写作室 & 私密/草稿
                    </Link>
                    <Link
                      to="/settings"
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <Settings className="h-4 w-4 text-[hsl(var(--primary))]" />
                      主页与账号设置
                    </Link>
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
                      退出登录
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold shadow-sm"
              >
                <LogIn className="h-3.5 w-3.5" />
                登录
              </Link>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
