import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Disc3, LogIn, Music, Play, Sparkles, Star, Tv } from 'lucide-react'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { useOverviewRequest } from '../components/Pagination'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_PLAYLIST, useKoharu } from '../context/KoharuContext'

function useOverview() {
  return useOverviewRequest().data ?? null
}

export function MusicHubPage() {
  const overview = useOverview()
  const { user, myProfile } = useAuth()
  const { playTrack } = useKoharu()
  const songs = myProfile?.playlist?.length ? myProfile.playlist : DEFAULT_PLAYLIST

  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="starry-night" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            歌单 · BGM
          </h1>
          <p className="motion-rise shadow-text mt-2 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
            = 戴上耳机，在旋律里刷题与写作 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface space-y-5 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
            <Disc3 className="h-5 w-5 text-[hsl(var(--primary))]" />
            {myProfile?.playlist?.length ? '我的专属歌单' : '博客园推荐歌单'}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => playTrack(songs, 0)}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5" /> 播放全部
            </button>
            {user && (
              <Link to="/settings?tab=music" className="rounded-full bg-[hsl(var(--muted))] px-3.5 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]">
                编辑歌单
              </Link>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {songs.map((s, i) => (
            <button type="button"
              key={s.id}
              onClick={() => playTrack(songs, i)}
              className="flex cursor-pointer items-center gap-3.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white">
                <Music className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{s.title}</p>
                <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{s.artist}</p>
                {s.note && <p className="mt-0.5 truncate text-xs text-[hsl(var(--primary))]">{s.note}</p>}
              </div>
            </button>
          ))}
        </div>
      </div>
    </TwoColumnLayout>
  )
}

export function BangumiHubPage() {
  const overview = useOverview()
  const { user, myProfile } = useAuth()
  const items = myProfile?.bangumi || []

  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="misty-sky" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            追番 · Bangumi
          </h1>
          <p className="motion-rise shadow-text mt-2 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
            = 刷题之余的精神补给站 =
          </p>
        </HeroCover>
      }
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface space-y-5 rounded-2xl p-6 sm:p-8">
        <div className="flex items-center justify-between">
          <h2 className="font-koharu-round flex items-center gap-2 text-xl font-bold">
            <Tv className="h-5 w-5 text-[hsl(var(--primary))]" />
            我的追番墙
          </h2>
          {user && (
            <Link to="/settings?tab=bangumi" className="btn-shoka rounded-full px-4 py-1.5 text-xs font-semibold">
              管理我的追番
            </Link>
          )}
        </div>

        {items.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {items.map((b) => (
              <div key={b.id} className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">{b.title}</h3>
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-600">
                    <Star className="h-3 w-3 fill-current" /> {b.score}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                  {b.status === 'watching' ? '在看' : b.status === 'watched' ? '看过' : '想看'} · 进度 {b.progress}
                </p>
                {b.comment && <p className="mt-2 text-xs leading-relaxed">{b.comment}</p>}
              </div>
            ))}
          </div>
        ) : (
          <div className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
            {user
              ? '你还没有添加追番记录，点击右上角「管理我的追番」添加你喜欢的作品吧！'
              : '登录后可维护自己的追番清单，或前往任意博主主页查看 TA 的追番墙。'}
          </div>
        )}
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
        <HeroCover presetKey="sakura-spring" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            登录 USST XCPC 博客园
          </h1>
          <p className="motion-rise shadow-text mt-2 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
            本系统不开放自助注册，请使用管理员下发的学号与密码登录
          </p>
        </HeroCover>
      }
    >
      <form onSubmit={submit} className="koharu-surface mx-auto max-w-md space-y-5 rounded-2xl p-8">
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
