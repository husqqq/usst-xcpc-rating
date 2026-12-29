import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Disc3, LogIn, Music, Play, Sparkles, Star, Tv } from 'lucide-react'
import { api } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_PLAYLIST, useKoharu } from '../context/KoharuContext'
import type { BlogOverviewResponse } from '../types'

function useOverview() {
  const [overview, setOverview] = useState<BlogOverviewResponse | null>(null)
  useEffect(() => {
    api.getOverview().then(setOverview).catch(() => {})
  }, [])
  return overview
}

export function AboutSitePage() {
  const overview = useOverview()
  const { user, myProfile } = useAuth()
  return (
    <TwoColumnLayout
      cover={
        <HeroCover presetKey="sakura-spring" compact>
          <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
            关于 USST XCPC 博客园
          </h1>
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
      <div className="koharu-surface koharu-prose rounded-2xl p-6 sm:p-9">
        <h2>欢迎来到樱花与算法交织的集训队花园</h2>
        <p>
          <strong>USST XCPC 博客园</strong>是独立于 Rating 系统的上海理工大学 ICPC/XCPC 集训队多人技术博客社区，
          致敬 <code>astro-koharu</code> 的樱花日系视觉与细腻交互动效，为每位队员提供专属的个人主页。
        </p>
        <h3>核心特性</h3>
        <ul>
          <li>每位队员拥有独立个人空间（<code>/u/学号</code>），可自由上传头图、自定义壁纸背景、强调色、鼠标点击动效、歌单与追番墙；</li>
          <li>完整支持 Markdown、KaTeX 数学公式、Mac 风格高亮代码块一键复制、Ctrl+V 粘贴截图；</li>
          <li>四级文章可见性：<strong>公开可见 / 仅队内可见 / 仅自己可见（严格私密）/ 草稿箱</strong>；</li>
          <li>支持「杂谈」动态流、楼中楼评论、点赞收藏、Cmd+K 全站搜索与悬浮唱片 BGM 播放器。</li>
        </ul>
        {user && (
          <p>
            你已登录为 <strong>{myProfile?.nickname || user.display_name}</strong>，可前往{' '}
            <Link to="/settings">主页与账号设置</Link> 装扮你的专属个人主页！
          </p>
        )}
      </div>
    </TwoColumnLayout>
  )
}

export function MusicHubPage() {
  const overview = useOverview()
  const { user, myProfile } = useAuth()
  const { setBgmOpen, setActivePlaylist } = useKoharu()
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
              onClick={() => {
                setActivePlaylist(songs)
                setBgmOpen(true)
              }}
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
          {songs.map((s) => (
            <div
              key={s.id}
              onClick={() => {
                setActivePlaylist(songs)
                setBgmOpen(true)
              }}
              className="flex cursor-pointer items-center gap-3.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white">
                <Music className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{s.title}</p>
                <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{s.artist}</p>
                {s.note && <p className="mt-0.5 truncate text-[11px] text-[hsl(var(--primary))]">{s.note}</p>}
              </div>
            </div>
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
            登录博客园
          </h1>
          <p className="motion-rise shadow-text mt-2 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
            使用你的 USST XCPC 集训队学号账号登录，开启专属个人博客主页
          </p>
        </HeroCover>
      }
    >
      <form onSubmit={submit} className="koharu-surface mx-auto max-w-md space-y-5 rounded-2xl p-8">
        <div className="text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[hsl(var(--primary))]" />
          <h2 className="font-koharu-round mt-2 text-xl font-bold">欢迎回来</h2>
        </div>

        <div className="space-y-3">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            placeholder="学号 / 管理员账号（如 2023000101）"
            className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            placeholder="密码"
            className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
          />
        </div>

        {error && <p className="text-xs text-rose-500">{error}</p>}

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
