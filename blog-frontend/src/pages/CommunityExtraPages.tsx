import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Disc3, LogIn, Play, Sparkles, Tv } from 'lucide-react'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { BangumiGrid, PlaylistGrid } from '../components/MediaShowcase'
import { useOverviewRequest } from '../components/Pagination'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_PLAYLIST, useKoharu } from '../context/KoharuContext'
import { authorSpaceBasePath } from '../utils/blogLinks'

export function MusicHubPage() {
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const { user, myProfile } = useAuth()
  const { playTrack } = useKoharu()
  const songs = myProfile?.playlist?.length ? myProfile.playlist : DEFAULT_PLAYLIST
  const myKey = user ? user.student_id || user.username : ''

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="starry-night" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            歌单 · BGM
          </h1>
          <p
            className="motion-rise shadow-text mt-2 text-sm text-white/90"
            style={{ '--i': 1 } as React.CSSProperties}
          >
            = 戴上耳机，在旋律里刷题与写作 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          variant="plaza"
          statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
            <Disc3 className="h-5 w-5 text-[hsl(var(--primary))]" />
            {myProfile?.playlist?.length ? '我的专属歌单' : '博客园推荐歌单'}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => playTrack(songs, 0)}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5" /> 播放全部
            </button>
            {user && (
              <>
                <Link
                  to="/settings?tab=music"
                  className="rounded-full bg-[hsl(var(--muted))] px-3.5 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
                >
                  编辑歌单
                </Link>
                <Link
                  to={authorSpaceBasePath(myKey)}
                  className="text-xs font-semibold text-[hsl(var(--primary))] hover:underline"
                >
                  前往我的主页 →
                </Link>
              </>
            )}
          </div>
        </div>

        <PlaylistGrid songs={songs} onPlayTrack={playTrack} />
      </div>
    </TwoColumnLayout>
  )
}

export function BangumiHubPage() {
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const { user, myProfile } = useAuth()
  const items = myProfile?.bangumi || []
  const myKey = user ? user.student_id || user.username : ''

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="misty-sky" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            追番 · Bangumi
          </h1>
          <p
            className="motion-rise shadow-text mt-2 text-sm text-white/90"
            style={{ '--i': 1 } as React.CSSProperties}
          >
            = 刷题之余的精神补给站 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          variant="plaza"
          statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
            <Tv className="h-5 w-5 text-[hsl(var(--primary))]" />
            我的追番墙
          </h2>
          {user && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/settings?tab=bangumi"
                className="btn-shoka rounded-full px-4 py-1.5 text-xs font-semibold"
              >
                管理我的追番
              </Link>
              <Link
                to={authorSpaceBasePath(myKey)}
                className="text-xs font-semibold text-[hsl(var(--primary))] hover:underline"
              >
                前往我的主页 →
              </Link>
            </div>
          )}
        </div>

        <BangumiGrid
          items={items}
          emptyMessage={
            user
              ? '你还没有添加追番记录，点击右上角「管理我的追番」添加你喜欢的作品吧！'
              : '登录后可维护自己的追番清单，或前往任意博主主页查看 TA 的追番墙。'
          }
          emptyAction={
            !user ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Link
                  to="/login"
                  className="btn-shoka rounded-full px-5 py-2 text-xs font-semibold"
                >
                  登录维护我的追番
                </Link>
                <Link
                  to="/bloggers"
                  className="rounded-full bg-[hsl(var(--muted))] px-5 py-2 text-xs font-semibold hover:text-[hsl(var(--primary))]"
                >
                  浏览博主目录
                </Link>
              </div>
            ) : undefined
          }
        />
      </div>
    </TwoColumnLayout>
  )
}

export function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(username.trim(), password)
      navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查账号和密码')
    } finally {
      setBusy(false)
    }
  }

  return (
    <TwoColumnLayout
      cover={
        <HeroCover scope="plaza" presetKey="sakura-spring" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
            登录 USST XCPC 博客园
          </h1>
          <p
            className="motion-rise shadow-text mt-2 text-sm text-white/90"
            style={{ '--i': 1 } as React.CSSProperties}
          >
            本系统不开放自助注册，请使用管理员下发的学号与密码登录
          </p>
        </HeroCover>
      }
    >
      <form onSubmit={submit} className="koharu-surface mx-auto max-w-md space-y-5 rounded-2xl p-5 sm:p-8">
        <div className="text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[hsl(var(--primary))]" />
          <h2 className="font-koharu-round mt-2 text-xl font-bold">登录 USST XCPC 博客园</h2>
          <p className="mt-1.5 text-sm text-[hsl(var(--muted-foreground))]">
            本系统不开放自助注册，请使用管理员下发的学号与密码登录
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="blog-login-username" className="mb-1.5 block text-sm font-medium">
              学号
            </label>
            <input
              id="blog-login-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              placeholder="请输入学号"
              className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="blog-login-password" className="mb-1.5 block text-sm font-medium">
              密码
            </label>
            <input
              id="blog-login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              placeholder="请输入密码"
              className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="btn-shoka flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-sm font-semibold shadow-md disabled:opacity-50"
        >
          <LogIn className="h-4 w-4" />
          {busy ? '登录中...' : '登录'}
        </button>
      </form>
    </TwoColumnLayout>
  )
}
