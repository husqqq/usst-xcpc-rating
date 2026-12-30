import { ReaderSettings } from './ReaderSettings'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Disc3,
  ListMusic,
  MessageSquare,
  Moon,
  Music,
  Pause,
  PenSquare,
  Play,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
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
  const { user, loading: authLoading, sessionVersion } = useAuth()
  const viewerId = user?.id ?? null
  const searchSeq = useRef(0)
  const { searchOpen, setSearchOpen } = useKoharu()
  const [query, setQuery] = useState('')
  const [searchState, setSearchState] = useState<{
    items: BlogPostSummary[]
    viewerId: number | null
    sessionVersion: number
    query: string
  } | null>(null)
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const seq = ++searchSeq.current
    setLoading(searchOpen)
    if (!searchOpen || authLoading) return
    const targetViewerId = viewerId
    const targetSession = sessionVersion
    const targetQuery = query
    const timer = window.setTimeout(() => {
      api
        .listPosts({ q: targetQuery.trim() || undefined, page_size: 8 })
        .then((res) => {
          if (seq === searchSeq.current) {
            setSearchState({
              items: res.items,
              viewerId: targetViewerId,
              sessionVersion: targetSession,
              query: targetQuery,
            })
          }
        })
        .catch(() => {
          if (seq === searchSeq.current) {
            setSearchState({
              items: [],
              viewerId: targetViewerId,
              sessionVersion: targetSession,
              query: targetQuery,
            })
          }
        })
        .finally(() => seq === searchSeq.current && setLoading(false))
    }, 180)
    return () => {
      ++searchSeq.current
      window.clearTimeout(timer)
    }
  }, [query, searchOpen, viewerId, sessionVersion, authLoading])

  if (!searchOpen) return null

  // Associate rendered results synchronously with viewer, sessionVersion, and query so
  // previous-session results can never flash during account transitions or sign-out.
  const isFresh =
    !authLoading &&
    searchState !== null &&
    searchState.viewerId === viewerId &&
    searchState.sessionVersion === sessionVersion &&
    searchState.query === query
  const results = isFresh ? searchState.items : []
  const isLoading = authLoading || loading || !isFresh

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
          {isLoading ? (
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

/* ── 4. Floating Global Koharu .bgm-panel Vinyl Player ── */
type PlayMode = 'sequential' | 'loop-one' | 'shuffle'

interface ParsedLyricLine {
  time: number | null
  text: string
}

const LRC_TAG_RE = /^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/
const LRC_META_RE = /^\[(ti|ar|al|by|offset):.*\]$/i

function parseLyrics(raw?: string | null): { lines: ParsedLyricLine[]; timed: boolean } {
  if (!raw || !raw.trim()) return { lines: [], timed: false }
  const parsed: ParsedLyricLine[] = []
  let hasTimed = false
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (LRC_META_RE.test(trimmed)) continue
    let rest = trimmed
    const timestamps: number[] = []
    while (true) {
      const m = LRC_TAG_RE.exec(rest)
      if (!m) break
      const min = Number(m[1])
      const sec = Number(m[2])
      const fracRaw = m[3] || '0'
      const frac = Number(fracRaw) / Math.pow(10, fracRaw.length)
      timestamps.push(min * 60 + sec + frac)
      rest = rest.slice(m[0].length)
    }
    const text = rest.trim()
    if (timestamps.length > 0) {
      hasTimed = true
      if (text) {
        for (const t of timestamps) parsed.push({ time: t, text })
      }
    } else {
      parsed.push({ time: null, text: trimmed })
    }
  }
  if (hasTimed) {
    parsed.sort((a, b) => (a.time ?? 0) - (b.time ?? 0))
  }
  return { lines: parsed, timed: hasTimed }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const whole = Math.floor(seconds)
  const mins = Math.floor(whole / 60)
  const secs = whole % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function GlobalBGMPlayer() {
  const {
    bgmOpen,
    setBgmOpen,
    activePlaylist,
    currentTrackIndex: idx,
    isPlaying: playing,
    setPlaying,
    setTrackIndex: setIdx,
  } = useKoharu()

  const playAttemptRef = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const synthTimerRef = useRef<number | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const lyricsContainerRef = useRef<HTMLDivElement | null>(null)

  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.75)
  const [muted, setMuted] = useState(false)
  const [playMode, setPlayMode] = useState<PlayMode>('sequential')
  const [lyricsOpen, setLyricsOpen] = useState(false)

  const current = activePlaylist[idx] ?? activePlaylist[0]
  const coverSrc = resolveAssetUrl(current?.cover_url)
  const { lines: lyricLines, timed: hasTimedLyrics } = useMemo(
    () => parseLyrics(current?.lyrics),
    [current?.lyrics]
  )

  const activeLyricIndex = useMemo(() => {
    if (!hasTimedLyrics || lyricLines.length === 0) return -1
    let active = -1
    for (let i = 0; i < lyricLines.length; i++) {
      const t = lyricLines[i].time
      if (t !== null && t <= currentTime + 0.15) active = i
      else break
    }
    return active
  }, [hasTimedLyrics, lyricLines, currentTime])

  useEffect(() => {
    if (!lyricsOpen || activeLyricIndex < 0) return
    const container = lyricsContainerRef.current
    if (!container) return
    const activeEl = container.children[activeLyricIndex] as HTMLElement | undefined
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [activeLyricIndex, lyricsOpen])

  const masterGainRef = useRef<GainNode | null>(null)
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  const mutedRef = useRef(muted)
  mutedRef.current = muted
  const loadedTrackKeyRef = useRef<string | null>(null)

  const stopSynth = () => {
    if (synthTimerRef.current !== null) {
      window.clearInterval(synthTimerRef.current)
      synthTimerRef.current = null
    }
  }

  useEffect(() => {
    return () => {
      stopSynth()
      masterGainRef.current = null
      const ctx = audioCtxRef.current
      audioCtxRef.current = null
      if (ctx && typeof ctx.close === 'function') {
        void ctx.close().catch(() => undefined)
      }
    }
  }, [])

  const syncMasterGain = () => {
    const ctx = audioCtxRef.current
    const master = masterGainRef.current
    if (!ctx || !master) return
    const target = mutedRef.current ? 0 : Math.max(0, Math.min(1, volumeRef.current))
    if (typeof master.gain.setTargetAtTime === 'function') {
      master.gain.setTargetAtTime(target, ctx.currentTime, 0.015)
    } else if (typeof master.gain.setValueAtTime === 'function') {
      master.gain.setValueAtTime(target, ctx.currentTime)
    } else {
      master.gain.value = target
    }
  }

  const startGentleChime = async (attempt: number) => {
    stopSynth()
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) throw new Error('音频不可用')
    if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx()
    const ctx = audioCtxRef.current
    if (ctx.state !== 'running') await ctx.resume()
    if (attempt !== playAttemptRef.current) return
    if (ctx.state !== 'running') throw new Error('音频不可用')
    if (!masterGainRef.current) {
      const master = ctx.createGain()
      master.connect(ctx.destination)
      masterGainRef.current = master
    }
    syncMasterGain()

    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]
    let step = 0
    const playNote = () => {
      const master = masterGainRef.current
      if (!master) return
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = notes[(step * 2 + idx) % notes.length]
      gain.gain.setValueAtTime(0.001, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.045, ctx.currentTime + 0.08)
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.35)
      osc.connect(gain)
      gain.connect(master)
      osc.start()
      osc.stop(ctx.currentTime + 1.4)
      step += 1
    }
    playNote()
    synthTimerRef.current = window.setInterval(playNote, 1500)
  }

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume
      audioRef.current.muted = muted
    }
    syncMasterGain()
  }, [volume, muted])

  useEffect(() => {
    setCurrentTime(0)
    setDuration(0)
  }, [idx, current?.id, current?.audio_url])

  const playModeRef = useRef<PlayMode>(playMode)
  playModeRef.current = playMode

  useEffect(() => {
    const attempt = ++playAttemptRef.current
    if (!playing || !current) return
    let resumeTimeout: number | undefined
    let fallbackStarted = false
    const audio = audioRef.current
    const fallback = () => {
      if (attempt !== playAttemptRef.current || fallbackStarted) return
      fallbackStarted = true
      audioRef.current?.pause()
      const stopIfCurrent = () => {
        if (attempt === playAttemptRef.current) setPlaying(false)
      }
      // Browsers can leave resume() pending until another user gesture.
      resumeTimeout = window.setTimeout(stopIfCurrent, 3000)
      void startGentleChime(attempt)
        .catch(stopIfCurrent)
        .finally(() => window.clearTimeout(resumeTimeout))
    }

    const onTimeUpdate = () => {
      if (audioRef.current) setCurrentTime(audioRef.current.currentTime || 0)
    }
    const onLoadedMeta = () => {
      if (audioRef.current) {
        const d = audioRef.current.duration
        setDuration(Number.isFinite(d) ? d : 0)
      }
    }

    if (current.audio_url) {
      const targetAudio = (audioRef.current ??= new Audio())
      targetAudio.volume = volumeRef.current
      targetAudio.muted = mutedRef.current
      targetAudio.addEventListener('error', fallback)
      targetAudio.addEventListener('timeupdate', onTimeUpdate)
      targetAudio.addEventListener('loadedmetadata', onLoadedMeta)
      targetAudio.addEventListener('durationchange', onLoadedMeta)
      const trackKey = `${idx}:${current.id ?? ''}:${current.audio_url}`
      if (
        loadedTrackKeyRef.current !== trackKey ||
        targetAudio.getAttribute('src') !== current.audio_url ||
        targetAudio.error
      ) {
        loadedTrackKeyRef.current = trackKey
        targetAudio.src = current.audio_url
        targetAudio.currentTime = 0
      }
      targetAudio.onended = () => {
        if (attempt !== playAttemptRef.current || fallbackStarted) return
        const mode = playModeRef.current
        if (mode === 'loop-one') {
          targetAudio.currentTime = 0
          setCurrentTime(0)
          void targetAudio.play().catch(fallback)
          return
        }
        if (mode === 'shuffle' && activePlaylist.length > 1) {
          let nextIdx = idx
          while (nextIdx === idx) {
            nextIdx = Math.floor(Math.random() * activePlaylist.length)
          }
          setIdx(nextIdx)
          return
        }
        if (activePlaylist.length <= 1) setPlaying(false)
        else setIdx((i) => (i + 1) % activePlaylist.length)
      }
      void targetAudio.play().catch(fallback)
      return () => {
        ++playAttemptRef.current
        window.clearTimeout(resumeTimeout)
        targetAudio.removeEventListener('error', fallback)
        targetAudio.removeEventListener('timeupdate', onTimeUpdate)
        targetAudio.removeEventListener('loadedmetadata', onLoadedMeta)
        targetAudio.removeEventListener('durationchange', onLoadedMeta)
        targetAudio.onended = null
        targetAudio.pause()
        stopSynth()
      }
    } else {
      void audio
      fallback()
      return () => {
        ++playAttemptRef.current
        window.clearTimeout(resumeTimeout)
        if (audioRef.current) {
          audioRef.current.removeEventListener('error', fallback)
          audioRef.current.onended = null
          audioRef.current.pause()
        }
        stopSynth()
      }
    }
  }, [playing, idx, current?.audio_url, current?.id, activePlaylist.length])

  const handleSeek = (nextTime: number) => {
    setCurrentTime(nextTime)
    if (audioRef.current && current?.audio_url) {
      audioRef.current.currentTime = nextTime
    }
  }

  const stepTrack = (delta: number) => {
    if (activePlaylist.length <= 1) return
    if (playMode === 'shuffle') {
      let nextIdx = idx
      while (nextIdx === idx) {
        nextIdx = Math.floor(Math.random() * activePlaylist.length)
      }
      setIdx(nextIdx)
      return
    }
    setIdx((i) => (i + delta + activePlaylist.length) % activePlaylist.length)
  }

  const cyclePlayMode = () => {
    setPlayMode((prev) =>
      prev === 'sequential' ? 'loop-one' : prev === 'loop-one' ? 'shuffle' : 'sequential'
    )
  }

  const playModeLabel =
    playMode === 'sequential' ? '列表顺序' : playMode === 'loop-one' ? '单曲循环' : '随机播放'

  if (!bgmOpen) return null

  return (
    <div className="bgm-panel nav-popover fixed bottom-5 left-4 z-40 flex w-80 max-w-[calc(100vw-2rem)] flex-col rounded-2xl shadow-xl sm:left-6">
      <div className="bgm-panel-player audio-player flex h-full flex-col p-4">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <span className="flex items-center gap-1.5 text-xs font-bold text-[hsl(var(--primary))]">
            <Disc3 className={`h-4 w-4 ${playing ? 'animate-vinyl' : ''}`} />
            Koharu BGM 播放器
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={cyclePlayMode}
              title={`播放模式：${playModeLabel}`}
              aria-label={`播放模式：${playModeLabel}`}
              className="flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-[hsl(var(--muted-foreground))] transition hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]"
            >
              {playMode === 'sequential' && <Repeat className="h-3.5 w-3.5" />}
              {playMode === 'loop-one' && <Repeat1 className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />}
              {playMode === 'shuffle' && <Shuffle className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />}
              <span>{playModeLabel}</span>
            </button>
            <button
              type="button"
              onClick={() => setBgmOpen(false)}
              aria-label="关闭播放器"
              className="rounded-full p-1 hover:bg-[hsl(var(--muted))]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Koharu Vinyl Disc + Track Meta */}
        {current && (
          <div className="flex items-center gap-3.5 py-1">
            <div className="relative h-16 w-16 shrink-0">
              <div
                className={`relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border-4 border-zinc-900/85 bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white shadow-md dark:border-zinc-700 ${
                  playing ? 'animate-vinyl' : ''
                }`}
              >
                {coverSrc ? (
                  <img src={coverSrc} alt={current.title} className="h-full w-full object-cover" />
                ) : (
                  <Music className="h-6 w-6" />
                )}
                <span className="pointer-events-none absolute h-3.5 w-3.5 rounded-full border-2 border-white/80 bg-zinc-900/90" />
              </div>
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute -top-1 -right-1 h-6 w-1.5 origin-top rounded-full bg-gradient-to-b from-zinc-400 to-zinc-600 shadow transition-transform duration-300 ${
                  playing ? 'rotate-[22deg]' : 'rotate-0'
                }`}
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-[hsl(var(--foreground))]">{current.title}</p>
              <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                {current.artist || 'USST XCPC'}
              </p>
              {current.note && (
                <p className="mt-0.5 truncate text-xs text-[hsl(var(--primary)/0.85)]">{current.note}</p>
              )}
            </div>
          </div>
        )}

        {/* Seekable Progress Bar */}
        <div className="mt-2.5 space-y-1">
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.5}
            value={duration > 0 ? Math.min(currentTime, duration) : 0}
            disabled={!current?.audio_url || duration <= 0}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="播放进度"
            className="h-1.5 w-full cursor-pointer accent-[#e9546b] disabled:cursor-not-allowed disabled:opacity-50"
          />
          <div className="flex items-center justify-between font-mono text-xs text-[hsl(var(--muted-foreground))]">
            <span>{current?.audio_url ? formatTime(currentTime) : 'Synth'}</span>
            <span>{current?.audio_url && duration > 0 ? formatTime(duration) : '--:--'}</span>
          </div>
        </div>

        {/* Transport & Volume Controls */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!current}
              onClick={() => stepTrack(-1)}
              className="rounded-full p-1.5 hover:bg-[hsl(var(--muted))] disabled:opacity-40"
              aria-label="上一首"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!current}
              onClick={() => setPlaying((p) => !p)}
              className="btn-shoka flex h-9 w-9 items-center justify-center rounded-full shadow-sm disabled:opacity-40"
              aria-label={playing ? '暂停' : '播放'}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
            </button>
            <button
              type="button"
              disabled={!current}
              onClick={() => stepTrack(1)}
              className="rounded-full p-1.5 hover:bg-[hsl(var(--muted))] disabled:opacity-40"
              aria-label="下一首"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? '取消静音' : '静音'}
              className="rounded-full p-1.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-rose-500" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const next = Number(e.target.value)
                setVolume(next)
                if (next > 0 && muted) setMuted(false)
              }}
              aria-label="音量"
              className="h-1.5 w-16 cursor-pointer accent-[#e9546b]"
            />
          </div>
        </div>

        {/* Collapsible LRC / Plain Lyrics Viewer */}
        <div className="mt-2.5 border-t border-[hsl(var(--border))] pt-2">
          <button
            type="button"
            onClick={() => setLyricsOpen((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-semibold text-[hsl(var(--muted-foreground))] transition hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
          >
            <span className="flex items-center gap-1.5">
              <ListMusic className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
              歌词 {lyricLines.length > 0 ? `(${lyricLines.length})` : ''}
            </span>
            {lyricsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {lyricsOpen && (
            <div
              ref={lyricsContainerRef}
              className="mt-1.5 max-h-28 space-y-1 overflow-y-auto rounded-xl bg-[hsl(var(--muted)/0.55)] px-3 py-2 text-center text-xs leading-relaxed"
            >
              {lyricLines.length > 0 ? (
                lyricLines.map((line, i) => {
                  const isActive = hasTimedLyrics && i === activeLyricIndex
                  return (
                    <p
                      key={`${i}-${line.time ?? 'p'}`}
                      className={`transition-colors ${
                        isActive
                          ? 'font-bold text-[hsl(var(--primary))]'
                          : 'text-[hsl(var(--muted-foreground))]'
                      }`}
                    >
                      {line.text}
                    </p>
                  )
                })
              ) : (
                <p className="py-2 text-xs text-[hsl(var(--muted-foreground))]">当前曲目暂无歌词</p>
              )}
            </div>
          )}
        </div>

        {/* Playlist */}
        <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto border-t border-[hsl(var(--border))] pt-2">
          {activePlaylist.map((track, i) => (
            <button
              key={track.id || i}
              type="button"
              onClick={() => {
                setIdx(i)
                setPlaying(true)
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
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
    </div>
  )
}
