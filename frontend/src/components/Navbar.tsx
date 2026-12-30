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
    return `flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[15px] font-medium whitespace-nowrap transition-all duration-200 max-[400px]:[&>svg]:hidden sm:px-3.5 sm:py-2 xl:px-2.5 xl:py-1.5 ${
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
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 sm:px-6 xl:min-h-[66px] xl:flex-nowrap">
        <div className="contents xl:flex xl:min-w-0 xl:items-center xl:gap-3">
          <Link to="/" className="flex shrink-0 items-center gap-2 text-[#1D1D1F] transition-opacity hover:opacity-80">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0071E3] to-[#2997FF] text-white shadow-sm">
              <Trophy className="h-[18px] w-[18px]" />
            </div>
            <span className="text-lg font-semibold tracking-tight whitespace-nowrap">USST XCPC</span>
          </Link>

          <nav className="order-last flex w-full flex-wrap items-center justify-center gap-1 xl:order-none xl:w-auto xl:flex-nowrap">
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
                className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[15px] font-medium whitespace-nowrap text-[#424245] transition-all duration-200 hover:bg-black/[0.05] hover:text-[#1D1D1F] max-[400px]:[&>svg]:hidden sm:px-3.5 sm:py-2 xl:px-2.5 xl:py-1.5"
              >
                <NotebookPen className="h-4 w-4" />
                博客园
                <ArrowUpRight className="h-3 w-3 opacity-60" />
              </a>
            )}
            <a
              href={PORTAL_URL || '/'}
              className="flex shrink-0 items-center gap-1 rounded-full border border-black/[0.08] bg-black/[0.03] px-2.5 py-1.5 text-sm font-medium whitespace-nowrap text-[#424245] transition-all duration-200 hover:bg-black/[0.07] hover:text-[#1D1D1F]"
              title="返回 USST XCPC 主站"
            >
              <Home className="h-3.5 w-3.5" />
              返回主站
            </a>
            {user?.role === 'admin' && (
              <Link to="/admin" className={navLinkClass('/admin')}>
                <Shield className="h-4 w-4" />
                管理后台
              </Link>
            )}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {user ? (
            <>
              {user.student_id && (
                <Link
                  to={`/u/${encodeURIComponent(user.student_id)}`}
                  title={`${user.display_name} (${user.student_id}) · 我的个人主页`}
                  className="flex items-center gap-1.5 rounded-full bg-black/[0.04] py-1 pr-1.5 pl-1.5 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] sm:pr-3"
                >
                  <UserAvatar
                    name={user.display_name}
                    avatarUrl={user.avatar_url}
                    isActive={user.is_active}
                    size="xs"
                  />
                  <span className="hidden max-w-[6.5rem] truncate sm:inline">{user.display_name}</span>
                  <span className="hidden font-mono text-xs text-[#6E6E73] md:inline">{user.student_id}</span>
                </Link>
              )}
              {user.role === 'admin' && (
                <span className="rounded-full bg-[#0071E3]/10 px-2.5 py-1 text-xs font-semibold text-[#0071E3] max-[360px]:hidden">
                  Admin
                </span>
              )}
              <Link
                to="/settings"
                aria-label="设置"
                title="设置"
                className="flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium text-[#424245] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F] xl:p-2"
              >
                <Settings className="h-4 w-4" />
                <span className="hidden sm:inline xl:hidden">设置</span>
              </Link>
              <button
                onClick={handleLogout}
                aria-label="退出"
                title="退出登录"
                className="flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium text-[#424245] transition-colors hover:bg-rose-50 hover:text-rose-600 xl:p-2"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline xl:hidden">退出</span>
              </button>
            </>
          ) : (
            <Link
              to="/login"
              className="flex items-center gap-1.5 rounded-full bg-[#0071E3] px-4 py-1.5 text-sm font-medium text-white shadow-xs transition-all hover:bg-[#0077ED] active:scale-[0.98]"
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
