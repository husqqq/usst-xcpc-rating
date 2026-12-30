import { ReaderSettings } from './ReaderSettings'
import { useEffect, useRef, useState } from 'react'
import { Link, useMatch, useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ListTree,
  MessageSquare,
  Moon,
  PenSquare,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Users,
  Waves,
  X,
} from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import { useKoharu, type MotionLevel } from '../context/KoharuContext'
import type { BlogAuthorRank, BlogPostSummary, ClickEffectMode } from '../types'

/* ── 1. FloatingGroup with Live SVG Reading Progress Ring ── */
function ReadingProgressBar({ progress }: { progress: number }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px] origin-left bg-gradient-to-r from-[#ed6ea0] to-[#ec8c69] print:hidden"
      style={{ transform: `scaleX(${progress})` }}
    />
  )
}

export function FloatingGroup({ showCommentsJump = false }: { showCommentsJump?: boolean }) {
  const { user } = useAuth()
  const { dark, toggleDark, setSettingsOpen, setMobileDrawerOpen } = useKoharu()
  const navigate = useNavigate()
  const [expanded, setExpanded] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(min-width: 768px)').matches
      : true
  )
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 768px)')
    if (!media) return
    const onChange = () => {
      setExpanded(media.matches)
    }
    if (media.addEventListener) {
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    }
    media.addListener(onChange)
    return () => media.removeListener(onChange)
  }, [])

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
    'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[hsl(var(--primary)/0.16)] bg-[hsl(var(--card)/0.88)] text-[hsl(var(--primary))] shadow-md backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-90'

  return (
    <div className="fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 sm:right-6 print:hidden">
      <ReadingProgressBar progress={progress} />
      {expanded && (
        <div className="flex max-h-[calc(100dvh-7.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col items-center gap-2 overflow-y-auto py-1">
          {user && (
            <button
              type="button"
              onClick={() => navigate('/write')}
              title="写新博客"
              className="btn-shoka flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-md"
            >
              <PenSquare className="h-4 w-4" />
            </button>
          )}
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
              onClick={() => setMobileDrawerOpen(true)}
              title="目录 / 博主"
              aria-label="目录 / 博主"
              className={`${btnCls} lg:hidden`}
            >
              <ListTree className="h-4 w-4" />
            </button>
          )}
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
        aria-expanded={expanded}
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
      <div className="nav-popover relative z-10 m-3 flex max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-80 max-w-[90vw] flex-col justify-between overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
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
type SearchScope = 'plaza' | 'space'

interface SearchFreshnessTuple {
  openEpoch: number
  viewerId: number | null
  sessionVersion: number
  scope: SearchScope
  authorKey: string | null
  query: string
}

function isTupleEqual(a: SearchFreshnessTuple, b: SearchFreshnessTuple): boolean {
  return (
    a.openEpoch === b.openEpoch &&
    a.viewerId === b.viewerId &&
    a.sessionVersion === b.sessionVersion &&
    a.scope === b.scope &&
    a.authorKey === b.authorKey &&
    a.query === b.query
  )
}

interface SearchDialogBodyProps {
  openEpoch: number
  spaceAuthorKey: string | null
  sessionVersion: number
  viewerId: number | null
  authLoading: boolean
  onClose: () => void
}

function SearchDialogBody({
  openEpoch,
  spaceAuthorKey,
  sessionVersion,
  viewerId,
  authLoading,
  onClose,
}: SearchDialogBodyProps) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SearchScope>(spaceAuthorKey ? 'space' : 'plaza')

  const postsSeqRef = useRef(0)
  const authorsSeqRef = useRef(0)

  const [postsState, setPostsState] = useState<{
    items: BlogPostSummary[]
    error: string | null
    tuple: SearchFreshnessTuple
  } | null>(null)
  const [postsLoading, setPostsLoading] = useState(false)

  const [authorsState, setAuthorsState] = useState<{
    items: BlogAuthorRank[]
    error: string | null
    tuple: SearchFreshnessTuple
  } | null>(null)
  const [authorsLoading, setAuthorsLoading] = useState(false)

  const effectiveScope: SearchScope = scope === 'space' && spaceAuthorKey ? 'space' : 'plaza'
  const effectiveAuthorKey = effectiveScope === 'space' ? spaceAuthorKey : null

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (authLoading) return
    const pSeq = ++postsSeqRef.current
    const aSeq = ++authorsSeqRef.current
    const tuple: SearchFreshnessTuple = {
      openEpoch,
      viewerId,
      sessionVersion,
      scope: effectiveScope,
      authorKey: effectiveAuthorKey,
      query,
    }
    const trimmed = query.trim()

    setPostsLoading(true)
    const shouldSearchAuthors = effectiveScope === 'plaza' && trimmed.length > 0
    if (shouldSearchAuthors) {
      setAuthorsLoading(true)
    } else {
      setAuthorsLoading(false)
      setAuthorsState({ items: [], error: null, tuple })
    }

    const timer = window.setTimeout(() => {
      api
        .listPosts({
          author: effectiveAuthorKey ?? undefined,
          q: trimmed || undefined,
          page_size: 8,
        })
        .then((res) => {
          if (pSeq === postsSeqRef.current) {
            setPostsState({ items: res.items, error: null, tuple })
          }
        })
        .catch((err) => {
          if (pSeq === postsSeqRef.current) {
            setPostsState({
              items: [],
              error: err instanceof Error ? err.message : '检索文章失败',
              tuple,
            })
          }
        })
        .finally(() => {
          if (pSeq === postsSeqRef.current) setPostsLoading(false)
        })

      if (shouldSearchAuthors) {
        api
          .listAuthors(1, 4, trimmed)
          .then((res) => {
            if (aSeq === authorsSeqRef.current) {
              setAuthorsState({ items: res.items, error: null, tuple })
            }
          })
          .catch((err) => {
            if (aSeq === authorsSeqRef.current) {
              setAuthorsState({
                items: [],
                error: err instanceof Error ? err.message : '检索博主失败',
                tuple,
              })
            }
          })
          .finally(() => {
            if (aSeq === authorsSeqRef.current) setAuthorsLoading(false)
          })
      }
    }, 180)

    return () => {
      ++postsSeqRef.current
      ++authorsSeqRef.current
      window.clearTimeout(timer)
    }
  }, [openEpoch, viewerId, sessionVersion, effectiveScope, effectiveAuthorKey, query, authLoading])

  const currentTuple: SearchFreshnessTuple = {
    openEpoch,
    viewerId,
    sessionVersion,
    scope: effectiveScope,
    authorKey: effectiveAuthorKey,
    query,
  }

  const postsFresh = !authLoading && postsState !== null && isTupleEqual(postsState.tuple, currentTuple)
  const authorsFresh = !authLoading && authorsState !== null && isTupleEqual(authorsState.tuple, currentTuple)
  const posts = postsFresh ? postsState.items : []
  const postsError = postsFresh ? postsState.error : null
  const authors = authorsFresh ? authorsState.items : []
  const authorsError = authorsFresh ? authorsState.error : null
  const isPostsLoading = authLoading || postsLoading || !postsFresh
  const isAuthorsLoading =
    effectiveScope === 'plaza' && query.trim().length > 0 && (authLoading || authorsLoading || !authorsFresh)

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[10vh] sm:px-4 sm:pt-[12vh]">
      <div className="fixed inset-0 bg-black/45 backdrop-blur-xs" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="站内搜索"
        className="nav-popover relative z-10 flex max-h-[calc(100dvh-6rem)] w-full max-w-xl flex-col overflow-hidden"
      >
        <div className="flex items-center gap-3 border-b border-[hsl(var(--border))] px-4 py-3.5">
          <Search className="h-5 w-5 shrink-0 text-[hsl(var(--primary))]" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              effectiveScope === 'space'
                ? '搜索当前博主空间的文章标题、正文或标签...'
                : '搜索博客标题、正文、分类、标签或博主...'
            }
            className="min-w-0 flex-1 bg-transparent text-sm text-[hsl(var(--foreground))] placeholder:text-[hsl(var(--muted-foreground))] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[hsl(var(--muted))] px-2 py-0.5 font-mono text-xs text-[hsl(var(--muted-foreground))]"
          >
            ESC
          </button>
        </div>

        {spaceAuthorKey && (
          <div className="flex items-center gap-2 border-b border-[hsl(var(--border)/0.6)] px-4 py-2 text-xs">
            <button
              type="button"
              onClick={() => setScope('space')}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                effectiveScope === 'space'
                  ? 'btn-shoka'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
              }`}
            >
              当前博主空间
            </button>
            <button
              type="button"
              onClick={() => setScope('plaza')}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                effectiveScope === 'plaza'
                  ? 'btn-shoka'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
              }`}
            >
              全站广场
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5">
          {/* Matched Bloggers Section */}
          {effectiveScope === 'plaza' && query.trim().length > 0 && (isAuthorsLoading || authors.length > 0 || authorsError) && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 px-2 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                <Users className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                <span>匹配博主</span>
              </div>
              {isAuthorsLoading ? (
                <p className="px-2 py-2 text-xs text-[hsl(var(--muted-foreground))]">检索博主中...</p>
              ) : authorsError ? (
                <p className="px-2 py-1 text-xs text-rose-500">{authorsError}</p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {authors.map((item) => {
                    const av = resolveAssetUrl(item.author.avatar_url)
                    const name = item.author.nickname || item.author.display_name
                    return (
                      <Link
                        key={item.author.id}
                        to={`/u/${encodeURIComponent(item.author_key)}`}
                        onClick={onClose}
                        className="flex items-center gap-2.5 rounded-xl bg-[hsl(var(--muted)/0.65)] px-3 py-2 transition hover:bg-[hsl(var(--primary)/0.12)]"
                      >
                        {av ? (
                          <img src={av} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                        ) : (
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                            {name.slice(0, 1)}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-[hsl(var(--foreground))]">{name}</p>
                          <p className="truncate text-[11px] text-[hsl(var(--muted-foreground))]">
                            {item.post_count} 篇 · {item.total_likes} 赞
                          </p>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Matched Posts Section */}
          {isPostsLoading ? (
            <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
              正在检索博客园...
            </p>
          ) : postsError ? (
            <p className="py-8 text-center text-xs text-rose-500">{postsError}</p>
          ) : posts.length > 0 ? (
            <div className="space-y-1">
              {posts.map((post) => (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => {
                    onClose()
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
          ) : authors.length === 0 ? (
            <p className="py-10 text-center text-xs text-[hsl(var(--muted-foreground))]">
              没有找到匹配的文章
            </p>
          ) : (
            <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
              暂无匹配文章，可点击上方博主卡片访问个人主页
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export function SearchDialog() {
  const { user, loading: authLoading, sessionVersion } = useAuth()
  const { searchOpen, setSearchOpen } = useKoharu()
  const spaceMatch = useMatch('/u/:authorKey/*')
  const spaceAuthorKey = spaceMatch?.params.authorKey ?? null

  const [openEpoch, setOpenEpoch] = useState(0)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (searchOpen && !wasOpenRef.current) {
      setOpenEpoch((n) => n + 1)
    }
    wasOpenRef.current = searchOpen
  }, [searchOpen])

  if (!searchOpen) return null

  return (
    <SearchDialogBody
      key={JSON.stringify([sessionVersion, openEpoch])}
      openEpoch={openEpoch}
      spaceAuthorKey={spaceAuthorKey}
      sessionVersion={sessionVersion}
      viewerId={user?.id ?? null}
      authLoading={authLoading}
      onClose={() => setSearchOpen(false)}
    />
  )
}
