import { ReaderSettings } from './ReaderSettings'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  Disc3,
  MessageSquare,
  Moon,
  Music,
  Pause,
  PenSquare,
  Play,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Waves,
  X,
} from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../context/AuthContext'
import { useKoharu, type MotionLevel } from '../context/KoharuContext'
import type { BlogPostSummary, ClickEffectMode } from '../types'

/* ── 1. FloatingGroup with Live SVG Reading Progress Ring ── */
function ReadingProgressBar({ progress }: { progress: number }) {
  return <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px] origin-left bg-gradient-to-r from-[#ed6ea0] to-[#ec8c69] print:hidden"
    style={{ transform: `scaleX(${progress})` }} />
}

export function FloatingGroup({ showCommentsJump = false }: { showCommentsJump?: boolean }) {
  const { user } = useAuth()
  const { dark, toggleDark, setSettingsOpen, bgmOpen, setBgmOpen } = useKoharu()
  const navigate = useNavigate()
  const [expanded, setExpanded] = useState(true)
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement
      const total = doc.scrollHeight - window.innerHeight
      setProgress(total <= 0 ? 0 : Math.min(1, Math.max(0, window.scrollY / total)))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(onScroll)
    observer.observe(document.body)
    window.addEventListener('resize', onScroll)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  const r = 20
  const circ = 2 * Math.PI * r
  const offset = circ * (1 - progress)

  const btnCls =
    'flex h-10 w-10 items-center justify-center rounded-full border border-[hsl(var(--primary)/0.16)] bg-[hsl(var(--card)/0.88)] text-[hsl(var(--primary))] shadow-md backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-90'

  return (
    <div className="fixed right-4 bottom-5 z-40 flex flex-col items-center gap-2 sm:right-6">
      <ReadingProgressBar progress={progress} />
      {expanded && (
        <div className="flex flex-col items-center gap-2">
          {user && (
            <button
              type="button"
              onClick={() => navigate('/write')}
              title="写新博客"
              className="btn-shoka flex h-10 w-10 items-center justify-center rounded-full shadow-md"
            >
              <PenSquare className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setBgmOpen(!bgmOpen)}
            title="歌单音乐播放器"
            className={`${btnCls} ${bgmOpen ? 'ring-2 ring-[hsl(var(--primary))]' : ''}`}
          >
            <Music className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={(e) => toggleDark({ x: e.clientX, y: e.clientY })}
            title={dark ? '切换春樱浅色' : '切换夜樱暗色'}
            className={btnCls}
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="动效与显示设置"
            className={btnCls}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
          {showCommentsJump && (
            <button
              type="button"
              onClick={() =>
                document.getElementById('blog-comments')?.scrollIntoView({ behavior: 'smooth' })
              }
              title="跳到评论区"
              className={btnCls}
            >
              <MessageSquare className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            title="回到顶部"
            className={btnCls}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() =>
              window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })
            }
            title="直达底部"
            className={btnCls}
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? '收起工具栏' : '展开工具栏'}
        className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[hsl(var(--primary)/0.2)] bg-[hsl(var(--card)/0.95)] text-[hsl(var(--primary))] shadow-lg backdrop-blur-md transition hover:scale-105 active:scale-90"
      >
        <svg className="pointer-events-none absolute -inset-0.5 -rotate-90" viewBox="0 0 44 44">
          <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" strokeWidth="1.8" className="opacity-15" />
          <circle
            cx="22"
            cy="22"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
          />
        </svg>
        {expanded ? <X className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
      </button>
    </div>
  )
}

/* ── 2. Koharu Visual & Motion Settings Drawer ── */
export function SettingsDrawer() {
  const { user } = useAuth()
  const {
    dark,
    toggleDark,
    wave,
    setWave,
    clickEffect,
    setClickEffect,
    motionLevel,
    setMotionLevel,
    settingsOpen,
    setSettingsOpen,
  } = useKoharu()

  if (!settingsOpen) return null

  const clickOpts: { id: ClickEffectMode; label: string }[] = [
    { id: 'sakura', label: '樱花绽放' },
    { id: 'sparkle', label: '星光烟花' },
    { id: 'hearts', label: '樱色爱心' },
    { id: 'ripple', label: '水波涟漪' },
    { id: 'off', label: '关闭' },
  ]

  const motionOpts: { id: MotionLevel; label: string }[] = [
    { id: 'lively', label: '灵动' },
    { id: 'subtle', label: '轻柔' },
    { id: 'reduced', label: '减弱' },
  ]

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/35 backdrop-blur-xs"
        onClick={() => setSettingsOpen(false)}
      />
      <div className="nav-popover relative z-10 m-3 flex h-[calc(100%-1.5rem)] w-80 max-w-[90vw] flex-col justify-between overflow-y-auto p-5">
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="font-koharu-round flex items-center gap-2 text-base font-bold">
              <SlidersHorizontal className="h-4 w-4 text-[hsl(var(--primary))]" />
              界面与动效设置
            </h3>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Theme Mode */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">外观主题</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={(e) => {
                  if (dark) toggleDark({ x: e.clientX, y: e.clientY })
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
                  !dark
                    ? 'btn-shoka shadow-sm'
                    : 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))] hover:opacity-85'
                }`}
              >
                <Sun className="h-4 w-4" />
                春樱浅色
              </button>
              <button
                type="button"
                onClick={(e) => {
                  if (!dark) toggleDark({ x: e.clientX, y: e.clientY })
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition ${
                  dark
                    ? 'btn-shoka shadow-sm'
                    : 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))] hover:opacity-85'
                }`}
              >
                <Moon className="h-4 w-4" />
                夜樱暗色
              </button>
            </div>
          </div>

          {/* Click Effects */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
              鼠标点击动效
            </span>
            <div className="grid grid-cols-2 gap-2">
              {clickOpts.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setClickEffect(opt.id)}
                  className={`rounded-xl py-2 text-xs font-semibold transition ${
                    clickEffect === opt.id
                      ? 'btn-shoka shadow-xs'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))] hover:text-[hsl(var(--primary))]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Motion Level */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">动效强度</span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[hsl(var(--muted))] p-1">
              {motionOpts.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMotionLevel(opt.id)}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    motionLevel === opt.id
                      ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                      : 'text-[hsl(var(--muted-foreground))]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <ReaderSettings />
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center justify-between rounded-xl bg-[hsl(var(--muted)/0.65)] px-3.5 py-2.5 text-xs font-medium">
              <span className="flex items-center gap-2">
                <Waves className="h-4 w-4 text-[hsl(var(--primary))]" />
                三层动态波浪
              </span>
              <input
                type="checkbox"
                checked={wave}
                onChange={(e) => setWave(e.target.checked)}
                className="h-4 w-4 accent-[#e9546b]"
              />
            </label>
          </div>
        </div>

        {user && (
          <Link
            to="/settings"
            onClick={() => setSettingsOpen(false)}
            className="btn-shoka mt-6 flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold"
          >
            <Settings className="h-4 w-4" />
            自定义我的个人主页与背景
          </Link>
        )}
      </div>
    </div>
  )
}

/* ── 3. Cmd+K Quick Search Dialog ── */
export function SearchDialog() {
  const { searchOpen, setSearchOpen } = useKoharu()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<BlogPostSummary[]>([])
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    if (!searchOpen) return
    const timer = window.setTimeout(() => {
      setLoading(true)
      api
        .listPosts({ q: query.trim() || undefined, page_size: 8 })
        .then((res) => setResults(res.items))
        .catch(() => setResults([]))
        .finally(() => setLoading(false))
    }, 180)
    return () => window.clearTimeout(timer)
  }, [query, searchOpen])

  if (!searchOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-xs"
        onClick={() => setSearchOpen(false)}
      />
      <div className="nav-popover relative z-10 w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-3 border-b border-[hsl(var(--border))] px-4 py-3.5">
          <Search className="h-5 w-5 text-[hsl(var(--primary))]" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索博客标题、正文、分类、标签或博主..."
            className="min-w-0 flex-1 bg-transparent text-sm text-[hsl(var(--foreground))] placeholder:text-[hsl(var(--muted-foreground))] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="rounded-lg bg-[hsl(var(--muted))] px-2 py-0.5 font-mono text-xs text-[hsl(var(--muted-foreground))]"
          >
            ESC
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2.5">
          {loading ? (
            <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
              正在检索博客园...
            </p>
          ) : results.length > 0 ? (
            <div className="space-y-1">
              {results.map((post) => (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => {
                    setSearchOpen(false)
                    navigate(`/post/${encodeURIComponent(post.slug)}`)
                  }}
                  className="flex w-full flex-col items-start gap-1 rounded-xl px-3.5 py-2.5 text-left transition hover:bg-[hsl(var(--primary)/0.1)]"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="line-clamp-1 text-sm font-semibold text-[hsl(var(--foreground))]">
                      {post.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-xs font-medium text-[hsl(var(--primary))]">
                      {post.category}
                    </span>
                  </div>
                  <p className="line-clamp-1 text-xs text-[hsl(var(--muted-foreground))]">
                    {post.author.nickname || post.author.display_name} · {post.summary || '点击查看文章'}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
              没有找到匹配的文章
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/* ── 4. Floating Global BGM Vinyl Player ── */
export function GlobalBGMPlayer() {
  const { bgmOpen, setBgmOpen, activePlaylist } = useKoharu()
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const synthTimerRef = useRef<number | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const current = activePlaylist[idx] ?? activePlaylist[0]

  const stopSynth = () => {
    if (synthTimerRef.current !== null) {
      window.clearInterval(synthTimerRef.current)
      synthTimerRef.current = null
    }
  }

  const startGentleChime = () => {
    stopSynth()
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx()
    const ctx = audioCtxRef.current
    if (ctx.state === 'suspended') void ctx.resume()

    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]
    let step = 0
    const playNote = () => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = notes[(step * 2 + idx) % notes.length]
      gain.gain.setValueAtTime(0.001, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.035, ctx.currentTime + 0.08)
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.35)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 1.4)
      step += 1
    }
    playNote()
    synthTimerRef.current = window.setInterval(playNote, 1500)
  }

  useEffect(() => {
    if (!playing) {
      audioRef.current?.pause()
      stopSynth()
      return
    }
    if (current?.audio_url) {
      stopSynth()
      if (!audioRef.current) audioRef.current = new Audio()
      audioRef.current.src = current.audio_url
      audioRef.current.play().catch(() => startGentleChime())
    } else {
      audioRef.current?.pause()
      startGentleChime()
    }
    return () => {
      stopSynth()
    }
  }, [playing, idx, current?.audio_url])

  useEffect(() => {
    return () => {
      audioRef.current?.pause()
      stopSynth()
    }
  }, [])

  if (!bgmOpen) return null

  return (
    <div className="nav-popover fixed bottom-5 left-4 z-40 w-76 p-4 sm:left-6">
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <span className="flex items-center gap-1.5 text-xs font-bold text-[hsl(var(--primary))]">
          <Disc3 className={`h-4 w-4 ${playing ? 'animate-vinyl' : ''}`} />
          Koharu BGM 播放器
        </span>
        <button
          type="button"
          onClick={() => setBgmOpen(false)}
          className="rounded-full p-1 hover:bg-[hsl(var(--muted))]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {current && (
        <div className="flex items-center gap-3">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white shadow-md ${
              playing ? 'animate-vinyl' : ''
            }`}
          >
            <Music className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">{current.title}</p>
            <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{current.artist}</p>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => setIdx((i) => (i - 1 + activePlaylist.length) % activePlaylist.length)}
          className="rounded-full p-2 hover:bg-[hsl(var(--muted))]"
          aria-label="上一首"
        >
          <SkipBack className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="btn-shoka flex h-9 w-9 items-center justify-center rounded-full shadow-sm"
          aria-label={playing ? '暂停' : '播放'}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
        </button>
        <button
          type="button"
          onClick={() => setIdx((i) => (i + 1) % activePlaylist.length)}
          className="rounded-full p-2 hover:bg-[hsl(var(--muted))]"
          aria-label="下一首"
        >
          <SkipForward className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 max-h-32 space-y-1 overflow-y-auto border-t border-[hsl(var(--border))] pt-2">
        {activePlaylist.map((track, i) => (
          <button
            key={track.id || i}
            type="button"
            onClick={() => {
              setIdx(i)
              setPlaying(true)
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs transition ${
              i === idx
                ? 'bg-[hsl(var(--primary)/0.14)] font-semibold text-[hsl(var(--primary))]'
                : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]'
            }`}
          >
            <span className="truncate">{track.title}</span>
            <span className="ml-2 shrink-0 text-xs opacity-75">{track.artist}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
