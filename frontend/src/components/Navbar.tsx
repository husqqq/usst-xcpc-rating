import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowUpRight, Award, BookOpen, Globe, Home, LogIn, LogOut, Medal, NotebookPen, Settings, Shield, Trophy } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { UserAvatar } from './UserAvatar'

const PORTAL_URL = (import.meta.env.VITE_PORTAL_URL as string | undefined)?.trim() || ''
const BLOG_URL = (import.meta.env.VITE_BLOG_URL as string | undefined)?.trim() || ''

export function Navbar() {
  const { user, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const navLinkClass = (path: string) => {
    const active =
      path === '/'
        ? location.pathname === '/'
        : location.pathname === path || location.pathname.startsWith(`${path}/`)
    return `flex items-center gap-1.5 rounded-full px-2.5 py-2 text-base font-medium whitespace-nowrap transition-all duration-200 max-[400px]:[&>svg]:hidden sm:gap-2 sm:px-4 xl:px-2.5 ${
      active
        ? 'bg-[#1D1D1F] text-white shadow-xs'
        : 'text-[#424245] hover:bg-black/[0.05] hover:text-[#1D1D1F]'
    }`
  }

  const handleLogout = () => {
    logout()
    navigate('/')
  }

  return (
    <header className="apple-glass-nav sticky top-0 z-30 border-b border-black/[0.06]">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-y-2 px-5 py-2.5 sm:px-8 xl:min-h-[68px]">
        <div className="contents xl:flex xl:items-center xl:gap-4">
          <Link to="/" className="flex items-center gap-2.5 text-[#1D1D1F] transition-opacity hover:opacity-80">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#0071E3] to-[#2997FF] text-white shadow-sm">
              <Trophy className="h-5 w-5" />
            </div>
            <span className="text-xl font-semibold tracking-tight">USST XCPC</span>
          </Link>

          <nav className="order-last flex w-full flex-wrap items-center justify-center gap-1.5 xl:order-none xl:w-auto">
            <Link to="/" className={navLinkClass('/')}>
              <Award className="h-4 w-4" />
              Rating 总榜
            </Link>
            <Link to="/contests" className={navLinkClass('/contests')}>
              <Trophy className="h-4 w-4" />
              比赛列表
            </Link>
            <Link to="/online-contests" className={navLinkClass('/online-contests')}>
              <Globe className="h-4 w-4" />
              在线比赛
            </Link>
            <Link to="/sheets" className={navLinkClass('/sheets')}>
              <BookOpen className="h-4 w-4" />
              题单
            </Link>
            <Link to="/honors" className={navLinkClass('/honors')}>
              <Medal className="h-4 w-4" />
              荣誉
            </Link>
            {BLOG_URL && (
              <a
                href={BLOG_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-full px-2.5 py-2 text-base font-medium whitespace-nowrap text-[#424245] transition-all duration-200 hover:bg-black/[0.05] hover:text-[#1D1D1F] max-[400px]:[&>svg]:hidden sm:gap-2 sm:px-4 xl:px-2.5"
              >
                <NotebookPen className="h-4 w-4" />
                博客园
                <ArrowUpRight className="h-3.5 w-3.5 opacity-60" />
              </a>
            )}
            <a
              href={PORTAL_URL || '/'}
              className="flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-black/[0.03] px-2.5 py-1.5 text-sm font-medium whitespace-nowrap text-[#424245] transition-all duration-200 hover:bg-black/[0.07] hover:text-[#1D1D1F] sm:px-3.5"
              title="返回 USST XCPC 主站"
            >
              <Home className="h-3.5 w-3.5" />
              返回 USST XCPC
            </a>
            {user?.role === 'admin' && (
              <Link to="/admin" className={navLinkClass('/admin')}>
                <Shield className="h-4 w-4" />
                管理后台
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {user ? (
            <>
              {user.student_id && (
                <Link
                  to={`/u/${encodeURIComponent(user.student_id)}`}
                  className="hidden items-center gap-2 rounded-full bg-black/[0.04] py-1 pr-3.5 pl-1.5 text-base font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] md:flex"
                >
                  <UserAvatar
                    name={user.display_name}
                    avatarUrl={user.avatar_url}
                    isActive={user.is_active}
                    size="xs"
                  />
                  <span>{user.display_name}</span>
                  <span className="font-mono text-sm text-[#6E6E73]">{user.student_id}</span>
                </Link>
              )}
              {user.role === 'admin' && (
                <span className="rounded-full bg-[#0071E3]/10 px-3 py-1 text-sm font-semibold text-[#0071E3] max-[360px]:hidden">
                  Admin
                </span>
              )}
              <Link
                to="/settings"
                aria-label="设置"
                className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-base font-medium text-[#424245] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F]"
              >
                <Settings className="h-4 w-4" />
                <span className="hidden sm:inline xl:hidden">设置</span>
              </Link>
              <button
                onClick={handleLogout}
                aria-label="退出"
                className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-base font-medium text-[#424245] transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline xl:hidden">退出</span>
              </button>
            </>
          ) : (
            <Link
              to="/login"
              className="flex items-center gap-2 rounded-full bg-[#0071E3] px-5 py-2 text-base font-medium text-white shadow-xs transition-all hover:bg-[#0077ED] active:scale-[0.98]"
            >
              <LogIn className="h-4 w-4" />
              登录
            </Link>
          )}
        </div>
      </div>
    </header>
  )
}
