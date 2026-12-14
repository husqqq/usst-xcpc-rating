import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Award, LogIn, LogOut, Settings, Shield, Trophy, User as UserIcon } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export function Navbar() {
  const { user, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const navLinkClass = (path: string) =>
    `flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
      location.pathname === path
        ? 'bg-indigo-50 text-indigo-700'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`

  const handleLogout = () => {
    logout()
    navigate('/')
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <div className="flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2 font-bold text-slate-900">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Trophy className="h-4 w-4" />
            </div>
            <span className="tracking-tight">USST XCPC Rating</span>
          </Link>

          <nav className="flex items-center gap-1">
            <Link to="/" className={navLinkClass('/')}>
              <Award className="h-4 w-4" />
              Rating 总榜
            </Link>
            <Link to="/contests" className={navLinkClass('/contests')}>
              <Trophy className="h-4 w-4" />
              比赛列表
            </Link>
            {user?.role === 'admin' && (
              <Link to="/admin" className={navLinkClass('/admin')}>
                <Shield className="h-4 w-4" />
                管理后台
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {user ? (
            <>
              {user.student_id && (
                <Link
                  to={`/u/${encodeURIComponent(user.student_id)}`}
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  <UserIcon className="h-4 w-4 text-slate-400" />
                  <span>{user.display_name}</span>
                  <span className="text-xs text-slate-400">({user.student_id})</span>
                </Link>
              )}
              {user.role === 'admin' && (
                <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                  Admin
                </span>
              )}
              <Link
                to="/settings"
                className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
                title="个人设置"
              >
                <Settings className="h-4 w-4" />
                <span className="hidden sm:inline">设置</span>
              </Link>
              <button
                onClick={handleLogout}
                className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-slate-600 hover:bg-rose-50 hover:text-rose-600"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">退出</span>
              </button>
            </>
          ) : (
            <Link
              to="/login"
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-xs hover:bg-indigo-700"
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
