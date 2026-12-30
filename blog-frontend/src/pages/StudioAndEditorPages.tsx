import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePage, useRequest, Pagination, ErrorCard } from '../components/Pagination'
import { Link, UNSAFE_DataRouterContext, useBlocker, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Bold,
  Bookmark,
  BookOpen,
  ChevronDown,
  Code,
  Columns2,
  Crop,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FilePenLine,
  GitBranch,
  Globe,
  Heading2,
  Heart,
  HelpCircle,
  Home,
  Image as ImageIcon,
  Italic,
  KeyRound,
  Languages,
  Layers,
  Link2,
  Lock,
  MessageCircle,
  PenSquare,
  Pin,
  PinOff,
  Quote,
  RotateCcw,
  Save,
  Send,
  Sigma,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { api, COVER_PRESETS, getAssetUrlEnv } from '../api'
import { resolveCliBaseUrl } from '../utils/cliConfig'
import { beginImport, classifyFiles, importBlockedReason } from '../utils/editorImport'
import { prepareImport, type PreparedImportResult } from '../utils/markdownImport'
import { CoverCropModal, type CoverCropSource } from '../components/CoverCropModal'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { MarkdownRenderer } from '../components/MarkdownRenderer'
import { MediaLibraryPickerModal } from '../components/MediaLibraryPickerModal'
import { formatDate, visibilityLabel } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import type { BlogMediaItem, BlogPostPayload, BlogPostSummary, BlogVisibility } from '../types'
import {
  buildEditPostPatch,
  draftsDiffer,
  normalizeDraftSnapshot,
  resolveEffectiveSaveFlags,
  type DraftSnapshotCore,
} from '../utils/draftNormalize'
import {
  stripCoverCrop,
  withCoverCrop,
  type NormalizedCropRect,
} from '../utils/coverCrop'
import {
  classifyUploadError,
  createOperationGuard,
  createScopedBusyTracker,
  type OperationHandle,
} from '../utils/uploadGuard'

interface RetiredDraftSource {
  storageKey: string
  rev: string | null
  savedAt: string
  ownerId?: string
}

type DraftOwnerStatus = 'live' | 'abandoned' | 'uncertain'

interface LocalDraftSnapshot extends DraftSnapshotCore {
  savedAt: string
  rev?: string
  ownerId?: string
  draftSubject?: string
  summaryTouched?: boolean
  baseUpdatedAt?: string | null
  retiredSources?: RetiredDraftSource[]
  storageKey?: string
  ownerStatus?: DraftOwnerStatus
  isOutdated?: boolean
  legacySummaryCandidate?: string
}

const DRAFT_V2_PREFIX = 'koharu_draft_v2:'
const EDITOR_LEASE_PREFIX = 'koharu_editor_lease_'
const EDITOR_LEASE_TTL_MS = 10 * 60 * 1000
const EDITOR_LEASE_INTERVAL_MS = 15_000
const EDITOR_LEASE_STALE_GC_MS = 30 * 60 * 1000
const EDITOR_PRESENCE_CHANNEL = 'koharu_editor_presence'
const EDITOR_PRESENCE_PROBE_MS = 200

function makeDraftRev(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function makeEditorInstanceId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // fallback below
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 8)}`
}

function touchEditorLease(instanceId: string): void {
  try {
    localStorage.setItem(`${EDITOR_LEASE_PREFIX}${instanceId}`, String(Date.now()))
  } catch {
    // ignore
  }
}

function clearEditorLease(instanceId: string): void {
  try {
    localStorage.removeItem(`${EDITOR_LEASE_PREFIX}${instanceId}`)
  } catch {
    // ignore
  }
}

/**
 * Conservatively classify a draft owner's status:
 * - 'abandoned': legacy draft without ownerId, OR owner explicitly released its lease on clean unmount/close.
 * - 'live': own instance, OR lease timestamp refreshed within the 10-minute grace window.
 * - 'uncertain': lease key still exists in storage (tab never cleanly closed), but heartbeat is stale (>= 10 min),
 *   e.g. background-throttled or suspended tab. Must NOT be destructively deleted without liveness proof.
 */
function classifyDraftOwnerSync(ownerId: string | undefined, selfInstanceId: string): DraftOwnerStatus {
  if (!ownerId) return 'abandoned'
  if (ownerId === selfInstanceId) return 'live'
  try {
    const raw = localStorage.getItem(`${EDITOR_LEASE_PREFIX}${ownerId}`)
    if (raw === null) return 'abandoned'
    const ts = Number(raw)
    if (!Number.isFinite(ts)) return 'uncertain'
    return Date.now() - ts < EDITOR_LEASE_TTL_MS ? 'live' : 'uncertain'
  } catch {
    return 'uncertain'
  }
}

function probeDraftOwnerStatus(
  ownerId: string | undefined,
  selfInstanceId: string,
  timeoutMs = EDITOR_PRESENCE_PROBE_MS
): Promise<DraftOwnerStatus> {
  const initial = classifyDraftOwnerSync(ownerId, selfInstanceId)
  if (initial !== 'uncertain' || !ownerId) {
    return Promise.resolve(initial)
  }
  if (typeof BroadcastChannel !== 'function') {
    return Promise.resolve('uncertain')
  }
  return new Promise<DraftOwnerStatus>((resolve) => {
    let settled = false
    let channel: BroadcastChannel | null = null
    let timer: number | null = null
    const finish = (status: DraftOwnerStatus) => {
      if (settled) return
      settled = true
      if (timer !== null) window.clearTimeout(timer)
      try { channel?.close() } catch { /* ignore */ }
      resolve(status)
    }
    try {
      channel = new BroadcastChannel(EDITOR_PRESENCE_CHANNEL)
      channel.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type?: string; ownerId?: string } | null
        if (msg?.type === 'pong' && msg.ownerId === ownerId) {
          finish('live')
        }
      }
      timer = window.setTimeout(() => {
        // Re-check storage after probe window in case the owner refreshed its lease.
        finish(classifyDraftOwnerSync(ownerId, selfInstanceId))
      }, timeoutMs)
      channel.postMessage({ type: 'ping', ownerId })
    } catch {
      finish('uncertain')
    }
  })
}

function cleanupExpiredEditorLeases(): void {
  try {
    // Collect ownerIds still referenced by any draft so a suspended tab's lease is never GC'd prematurely.
    const referencedOwners = new Set<string>()
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)
      if (!k || (!k.startsWith(DRAFT_V2_PREFIX) && !k.startsWith('koharu_draft_'))) continue
      try {
        const raw = localStorage.getItem(k)
        if (!raw) continue
        const parsed = JSON.parse(raw) as Partial<LocalDraftSnapshot>
        if (typeof parsed.ownerId === 'string' && parsed.ownerId) {
          referencedOwners.add(parsed.ownerId)
        }
      } catch {
        // ignore
      }
    }
    const expired: string[] = []
    const now = Date.now()
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith(EDITOR_LEASE_PREFIX)) continue
      const ownerId = k.slice(EDITOR_LEASE_PREFIX.length)
      if (referencedOwners.has(ownerId)) continue
      const ts = Number(localStorage.getItem(k))
      if (Number.isFinite(ts) && now - ts > EDITOR_LEASE_STALE_GC_MS) {
        expired.push(k)
      }
    }
    for (const k of expired) localStorage.removeItem(k)
  } catch {
    // ignore
  }
}

function sanitizeRetiredSources(raw: unknown): RetiredDraftSource[] {
  if (!Array.isArray(raw)) return []
  const out: RetiredDraftSource[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<RetiredDraftSource>
    if (typeof rec.storageKey !== 'string' || !rec.storageKey) continue
    const rev = typeof rec.rev === 'string' ? rec.rev : null
    const savedAt = typeof rec.savedAt === 'string' ? rec.savedAt : ''
    const ownerId = typeof rec.ownerId === 'string' ? rec.ownerId : undefined
    const dedupe = `${rec.storageKey}|${rev ?? ''}|${savedAt}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    out.push({ storageKey: rec.storageKey, rev, savedAt, ownerId })
  }
  return out
}

function mergeRetiredSources(existing: RetiredDraftSource[], incoming: RetiredDraftSource[]): RetiredDraftSource[] {
  return sanitizeRetiredSources([...existing, ...incoming])
}

function isKeyInDraftNamespace(
  key: string,
  ownerId: string | undefined,
  draftV2Prefix: string | null,
  legacyExactSet: ReadonlySet<string>
): boolean {
  if (!key) return false
  if (draftV2Prefix && key.startsWith(draftV2Prefix)) {
    return Boolean(ownerId) && key === `${draftV2Prefix}${ownerId}`
  }
  if (legacyExactSet.has(key)) return true
  if (ownerId) {
    const suffix = `_${ownerId}`
    if (key.endsWith(suffix)) {
      const baseKey = key.slice(0, -suffix.length)
      return legacyExactSet.has(baseKey)
    }
  }
  return false
}

function formatHms(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function formatDraftDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const y = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${mo}-${day} ${formatHms(iso)}`
}

const DEFAULT_CATEGORIES = ['题解', '算法笔记', '比赛游记', '模板整理', '学习随笔', '经验分享']

const VISIBILITY_CARDS: {
  id: BlogVisibility
  label: string
  desc: string
  icon: typeof Globe
}[] = [
  { id: 'public', label: '公开可见', desc: '所有人可通过文章链接或个人主页阅读', icon: Globe },
  { id: 'team', label: '仅队内可见', desc: '仅登录后的集训队成员可见', icon: Users },
  { id: 'private', label: '仅自己可见', desc: '严格私密，他人与管理员均不可见', icon: Lock },
  { id: 'draft', label: '保存草稿', desc: '未发布草稿，仅自己在写作室可见', icon: FilePenLine },
]

export function StudioPage() {
  const { sessionVersion } = useAuth()
  return <StudioContent key={sessionVersion} />
}

function StudioContent() {
  const { user, sessionVersion, getSessionVersion, refreshMySpaceStats } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (searchParams.get('tab') || 'all') as 'all' | BlogVisibility | 'bookmarked'
  const { page, go } = usePage()
  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionErrorState, setActionErrorState] = useState<{ context: string; message: string } | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const activeContext = `${sessionVersion}:${tab}:${page}`
  const activeContextRef = useRef(activeContext)
  activeContextRef.current = activeContext
  const visibleActionError = actionErrorState?.context === activeContext ? actionErrorState.message : ''
  const { data, error, loading, refresh } = useRequest(useCallback(() => api.listPosts(
    tab === 'bookmarked' ? { bookmarked: true, page, page_size: 40 } : {
      mine: true, visibility: tab === 'all' ? undefined : tab, sort: 'updated', page, page_size: 40,
    }
  ), [tab, page, sessionVersion]), !!user)

  useEffect(() => {
    if (!data) return
    const maxPage = Math.max(1, Math.ceil(data.total / (data.page_size || 40)))
    if (page > maxPage) go(maxPage, true)
  }, [data, page, go])

  const patchPostQuick = async (
    post: BlogPostSummary,
    patch: Partial<BlogPostPayload>,
    conflictMsg: string
  ) => {
    const startSession = getSessionVersion()
    const startContext = activeContextRef.current
    setActionErrorState(null)
    setBusyId(post.id)
    try {
      await api.updatePost(post.id, { ...patch, expected_updated_at: post.updated_at })
      if (mountedRef.current && startSession === getSessionVersion()) {
        refresh()
        void refreshMySpaceStats()
      }
    } catch (err) {
      if (!mountedRef.current || startSession !== getSessionVersion()) return
      const status = (err as { status?: number })?.status
      if (status === 409) {
        if (activeContextRef.current === startContext) {
          setActionErrorState({ context: startContext, message: conflictMsg })
        }
        refresh()
      } else if (activeContextRef.current === startContext) {
        setActionErrorState({
          context: startContext,
          message: err instanceof Error ? err.message : '操作失败',
        })
      }
    } finally {
      if (mountedRef.current && startSession === getSessionVersion()) setBusyId(null)
    }
  }

  const changeVis = (post: BlogPostSummary, v: BlogVisibility) =>
    patchPostQuick(
      post,
      { visibility: v },
      '文章已在其他标签页或设备被更新，列表已刷新，请重新核对内容与可见性后再修改'
    )

  const toggleAuthorPinned = (post: BlogPostSummary) => {
    if (post.visibility === 'draft') return
    return patchPostQuick(
      post,
      { author_pinned: !post.author_pinned },
      '文章已在其他标签页或设备被更新，列表已刷新，请重新核对置顶状态后再修改'
    )
  }

  const toggleShowInPlaza = (post: BlogPostSummary) => {
    if ((post.visibility !== 'public' && post.visibility !== 'team') || post.plaza_hidden) return
    return patchPostQuick(
      post,
      { show_in_plaza: !post.show_in_plaza },
      '文章已在其他标签页或设备被更新，列表已刷新，请重新核对广场展示设置后再修改'
    )
  }

  const del = async (post: BlogPostSummary) => {
    if (!window.confirm(`确定删除《${post.title}》吗？`)) return
    const startSession = getSessionVersion()
    const startContext = activeContextRef.current
    setActionErrorState(null)
    setBusyId(post.id)
    try {
      await api.deletePost(post.id, post.updated_at)
      if (mountedRef.current && startSession === getSessionVersion()) {
        refresh()
        void refreshMySpaceStats()
      }
    } catch (err) {
      if (!mountedRef.current || startSession !== getSessionVersion()) return
      const status = (err as { status?: number })?.status
      if (status === 409) {
        if (activeContextRef.current === startContext) {
          setActionErrorState({
            context: startContext,
            message: '文章已在其他标签页或设备被更新，列表已刷新，请重新核对最新内容后再决定是否删除',
          })
        }
        refresh()
      } else if (activeContextRef.current === startContext) {
        setActionErrorState({
          context: startContext,
          message: err instanceof Error ? err.message : '操作失败',
        })
      }
    } finally {
      if (mountedRef.current && startSession === getSessionVersion()) setBusyId(null)
    }
  }

  const cover = (
    <HeroCover scope="plaza" presetKey="sakura-spring" compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-2xl font-extrabold tracking-widest sm:text-4xl">
        写作室 · Studio
      </h1>
      <p className="motion-rise shadow-text mt-3 text-xs text-white/90 sm:text-sm" style={{ '--i': 1 } as React.CSSProperties}>
        = 管理你的公开文章、队内分享、仅自己可见私密笔记与草稿箱 =
      </p>
      {user && (
        <div className="motion-rise mt-5 flex flex-wrap items-center justify-center gap-3" style={{ '--i': 2 } as React.CSSProperties}>
          <Link to="/write" className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold shadow-md">
            <PenSquare className="h-4 w-4" /> 新建文章
          </Link>
          <Link
            to="/media"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/40 bg-white/18 px-5 py-2 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-white/28"
          >
            <ImageIcon className="h-4 w-4" /> 媒体库
          </Link>
        </div>
      )}
    </HeroCover>
  )

  if (!user) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-6 text-center sm:p-10">
          <Lock className="mx-auto h-10 w-10 text-[hsl(var(--primary))]" />
          <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">登录集训队账号后即可进入写作室</p>
          <Link to="/login" className="btn-shoka mt-5 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            立即登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  const tabs = [
    { id: 'all', label: '全部我的', icon: BookOpen },
    { id: 'public', label: '公开', icon: Globe },
    { id: 'team', label: '仅队内', icon: Users },
    { id: 'private', label: '仅自己可见', icon: Lock },
    { id: 'draft', label: '草稿箱', icon: FilePenLine },
    { id: 'bookmarked', label: '我的收藏', icon: Bookmark },
  ] as const

  return (
    <TwoColumnLayout
      cover={cover}
      sider={<HomeSider variant="plaza" />}
    >
      <div className="koharu-surface flex items-center gap-2 overflow-x-auto rounded-2xl p-3.5 sm:flex-wrap sm:overflow-visible">
        {tabs.map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSearchParams(t.id === 'all' ? {} : { tab: t.id })}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === t.id ? 'btn-shoka shadow-xs' : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          )
        })}
      </div>

      <ErrorCard error={visibleActionError} />
      {error ? <ErrorCard error={error} /> : loading ? (
        <div className="koharu-surface h-40 animate-pulse rounded-2xl opacity-70" />
      ) : data && data.items.length > 0 ? (
        <div className="space-y-3.5">
          {data.items.map((p) => {
            const vis = visibilityLabel(p.visibility)
            const isCommunity = p.visibility === 'public' || p.visibility === 'team'
            const isSpaceOnly = isCommunity && !p.show_in_plaza
            const pinDisabled = busyId === p.id || p.visibility === 'draft'
            const plazaDisabled = busyId === p.id || !isCommunity || p.plaza_hidden
            const pinTitle =
              p.visibility === 'draft'
                ? '草稿不支持个人主页置顶'
                : p.author_pinned
                  ? '取消在个人主页置顶'
                  : '在我的个人主页置顶'
            const plazaTitle = !isCommunity
              ? '私密与草稿文章不会进入全站广场'
              : p.plaza_hidden
                ? '管理员已将本文撤出广场，无法恢复广场展示'
                : p.show_in_plaza
                  ? '切换为仅个人主页展示'
                  : '恢复同时展示到全站广场'
            return (
              <div
                key={p.id}
                className="koharu-surface flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:p-5"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${vis.cls}`}>
                      {vis.label}
                    </span>
                    <span className="rounded-full bg-[hsl(var(--muted))] px-2.5 py-0.5 text-xs">
                      {p.category}
                    </span>
                    {p.author_pinned && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#e9546b]/15 px-2.5 py-0.5 text-xs font-semibold text-[#e9546b]">
                        <Pin className="h-3 w-3" /> 个人置顶
                      </span>
                    )}
                    {p.is_pinned && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
                        <Sparkles className="h-3 w-3" /> 全站置顶
                      </span>
                    )}
                    {p.plaza_hidden && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/12 px-2.5 py-0.5 text-xs font-semibold text-rose-600 dark:text-rose-300">
                        <EyeOff className="h-3 w-3" /> 已被管理员撤出广场
                      </span>
                    )}
                    {!p.plaza_hidden && isSpaceOnly && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-500/30 bg-slate-500/12 px-2.5 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <Home className="h-3 w-3" /> 仅个人主页
                      </span>
                    )}
                  </div>
                  <Link
                    to={`/post/${encodeURIComponent(p.slug)}`}
                    className="block truncate font-koharu-round text-lg font-bold text-[hsl(var(--primary))] hover:text-[var(--color-blue)]"
                  >
                    {p.title}
                  </Link>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                    <span>更新于 {formatDate(p.updated_at)}</span>
                    <span>{p.word_count} 字</span>
                    <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> {p.view_count}</span>
                    <span className="inline-flex items-center gap-1"><Heart className="h-3.5 w-3.5 text-[var(--color-pink)]" /> {p.like_count}</span>
                    <span className="inline-flex items-center gap-1"><MessageCircle className="h-3.5 w-3.5 text-[var(--color-blue)]" /> {p.comment_count}</span>
                  </div>
                </div>

                {tab !== 'bookmarked' && p.author.id === user.id && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={p.visibility}
                      disabled={busyId === p.id}
                      onChange={(e) => void changeVis(p, e.target.value as BlogVisibility)}
                      className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2.5 py-1.5 text-xs font-medium"
                    >
                      <option value="public">公开可见</option>
                      <option value="team">仅队内可见</option>
                      <option value="private">仅自己可见</option>
                      <option value="draft">草稿</option>
                    </select>
                    <button
                      type="button"
                      disabled={pinDisabled}
                      title={pinTitle}
                      onClick={() => void toggleAuthorPinned(p)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        p.author_pinned
                          ? 'border-[#e9546b]/40 bg-[#e9546b]/12 text-[#e9546b]'
                          : 'border-[hsl(var(--border))] hover:text-[hsl(var(--primary))]'
                      }`}
                    >
                      {p.author_pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                      {p.author_pinned ? '取消个人置顶' : '个人置顶'}
                    </button>
                    <button
                      type="button"
                      disabled={plazaDisabled}
                      title={plazaTitle}
                      onClick={() => void toggleShowInPlaza(p)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        isCommunity && p.show_in_plaza && !p.plaza_hidden
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                          : 'border-[hsl(var(--border))] hover:text-[hsl(var(--primary))]'
                      }`}
                    >
                      {p.show_in_plaza && !p.plaza_hidden ? (
                        <>
                          <Globe className="h-3.5 w-3.5" /> 展示在广场
                        </>
                      ) : (
                        <>
                          <Home className="h-3.5 w-3.5" /> 仅个人主页
                        </>
                      )}
                    </button>
                    <Link
                      to={`/write/${p.id}`}
                      className="inline-flex items-center gap-1 rounded-xl border border-[hsl(var(--border))] px-3 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> 编辑
                    </Link>
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => void del(p)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 删除
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
          这里暂时空空如也 ✨
        </div>
      )}
      <Pagination data={data} />
    </TwoColumnLayout>
  )
}

function DataRouterExitBlocker({ shouldBlock }: { shouldBlock: () => boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (currentLocation.pathname === nextLocation.pathname && currentLocation.search === nextLocation.search) {
      return false
    }
    return shouldBlock()
  })
  useEffect(() => {
    if (blocker.state === 'blocked') {
      blocker.reset()
    }
  }, [blocker])
  return null
}

export function WritePostPage() {
  const { id } = useParams()
  const { sessionVersion, loading } = useAuth()
  if (loading) return <TwoColumnLayout cover={null}><p className="pt-24">加载中…</p></TwoColumnLayout>
  return <PostEditor key={JSON.stringify([id, sessionVersion])} />
}

function PostEditor() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const legacyNavAlias = (location.state as { legacyDraftAlias?: string } | null)?.legacyDraftAlias
  const isEdit = Boolean(id)
  const {
    user,
    myProfile,
    verifyActiveSession,
    refreshMe,
    getSessionVersion,
    getActiveToken,
    refreshMySpaceStats,
  } = useAuth()
  const { categories: siteCategories, categoriesLoaded, loading: siteConfigLoading } = useSiteConfig()
  const navigate = useNavigate()
  const inDataRouter = useContext(UNSAFE_DataRouterContext) !== null
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const enabledCategoryNames = useMemo(
    () => siteCategories.filter((c) => c.is_enabled).map((c) => c.name),
    [siteCategories]
  )
  const defaultNewCategory = useMemo(() => {
    if (categoriesLoaded) return enabledCategoryNames[0] ?? ''
    if (!siteConfigLoading) return DEFAULT_CATEGORIES[0]
    return ''
  }, [categoriesLoaded, enabledCategoryNames, siteConfigLoading])
  const allCategoriesDisabled =
    !isEdit && categoriesLoaded && enabledCategoryNames.length === 0

  const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(min-width: 768px)').matches ? 'split' : 'edit'
  )
  const [ready, setReady] = useState(!isEdit)
  const [resolvedPostId, setResolvedPostId] = useState<number | null>(null)
  const [resolvedSlug, setResolvedSlug] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [contentMd, setContentMd] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [category, setCategory] = useState(() => (isEdit ? DEFAULT_CATEGORIES[0] : defaultNewCategory))
  const [seriesName, setSeriesName] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  const [visibility, setVisibility] = useState<BlogVisibility>('public')
  const [authorPinned, setAuthorPinned] = useState(false)
  const [showInPlaza, setShowInPlaza] = useState(true)
  const [plazaHidden, setPlazaHidden] = useState(false)
  const [relatedUrl, setRelatedUrl] = useState('')
  const [commentsEnabled, setCommentsEnabled] = useState(true)
  const [isPasswordProtected, setIsPasswordProtected] = useState(false)
  const [postPassword, setPostPassword] = useState('')
  const [clearPassword, setClearPassword] = useState(false)

  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const initialPostRef = useRef<(BlogPostPayload & {
    id: number
    slug: string
    updated_at: string
    summary_is_auto: boolean
    summary_confirmed: boolean
    is_password_protected: boolean
  }) | null>(null)
  const baselineDraftRef = useRef<DraftSnapshotCore>({
    title: '',
    summary: '',
    contentMd: '',
    coverUrl: '',
    category: isEdit ? DEFAULT_CATEGORIES[0] : defaultNewCategory,
    seriesName: '',
    tags: [],
    visibility: 'public',
    authorPinned: false,
    showInPlaza: true,
    relatedUrl: '',
    commentsEnabled: true,
  })
  const categoryTouchedRef = useRef(false)
  const [summaryTouched, setSummaryTouched] = useState(false)
  const summaryTouchedRef = useRef(false)
  summaryTouchedRef.current = summaryTouched
  const [draftChecked, setDraftChecked] = useState(false)
  const skipBeforeUnloadRef = useRef(false)
  const [pendingDraft, setPendingDraft] = useState<LocalDraftSnapshot | null>(null)
  const [restoreLegacySummary, setRestoreLegacySummary] = useState(false)
  const [localSavedAt, setLocalSavedAt] = useState<string | null>(null)
  const [draftPersistFailed, setDraftPersistFailed] = useState(false)
  const draftPersistFailedRef = useRef(false)
  const [staleDraftNeedsConfirm, setStaleDraftNeedsConfirm] = useState(false)
  const [staleDraftConfirmed, setStaleDraftConfirmed] = useState(false)
  const draftBaseUpdatedAtRef = useRef<string | null>(null)
  const recoveredSourcesRef = useRef<RetiredDraftSource[]>([])

  const coverGuardRef = useRef(createOperationGuard<'cover'>())
  const busyTrackerRef = useRef(createScopedBusyTracker<'cover' | 'body' | 'import'>())
  const importingRef = useRef(false)
  const editorMutationGenRef = useRef(0)
  const renderGeneration = editorMutationGenRef.current
  const importJobRef = useRef<ReturnType<typeof beginImport> | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState({ done: 0, count: 0 })
  const [importNotice, setImportNotice] = useState('')
  // PostEditor is keyed by both article and session version.
  useLayoutEffect(() => () => { importJobRef.current?.cancel() }, [])
  const [, setBusyTick] = useState(0)
  const uploadingCount = busyTrackerRef.current.totalCount()
  const coverUploading = busyTrackerRef.current.isBusy('cover')
  const [cropModalState, setCropModalState] = useState<{
    source: CoverCropSource
    handle: OperationHandle<'cover'>
  } | null>(null)
  const cropCompletedRef = useRef(false)
  const [mediaPickerTarget, setMediaPickerTarget] = useState<'cover' | 'body' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const instanceIdRef = useRef<string | null>(null)
  if (instanceIdRef.current === null) instanceIdRef.current = makeEditorInstanceId()
  const instanceId = instanceIdRef.current

  const draftSubject = isEdit ? (resolvedPostId !== null ? String(resolvedPostId) : null) : 'new'
  const draftV2Prefix = user && draftSubject ? `${DRAFT_V2_PREFIX}${user.id}:${draftSubject}:` : null
  const legacyExactKeys = useMemo(() => {
    if (!user || !draftSubject) return [] as string[]
    const keys = new Set<string>([`koharu_draft_${user.id}_${draftSubject}`])
    if (isEdit) {
      if (legacyNavAlias && legacyNavAlias !== draftSubject) keys.add(`koharu_draft_${user.id}_${legacyNavAlias}`)
      if (id && id !== draftSubject) keys.add(`koharu_draft_${user.id}_${id}`)
      if (resolvedSlug && resolvedSlug !== draftSubject) keys.add(`koharu_draft_${user.id}_${resolvedSlug}`)
    }
    return [...keys]
  }, [user?.id, isEdit, draftSubject, legacyNavAlias, id, resolvedSlug])
  const draftKey = draftV2Prefix ? `${draftV2Prefix}${instanceId}` : null

  const categoryOptions = useMemo(() => {
    if (!isEdit) {
      if (categoriesLoaded) return enabledCategoryNames
      return siteConfigLoading ? [] : DEFAULT_CATEGORIES
    }
    const base =
      categoriesLoaded
        ? enabledCategoryNames
        : siteConfigLoading
          ? []
          : DEFAULT_CATEGORIES
    const initialCat = initialPostRef.current?.category?.trim()
    if (initialCat && !base.includes(initialCat)) {
      return [...base, initialCat]
    }
    return base
  }, [isEdit, categoriesLoaded, enabledCategoryNames, siteConfigLoading])

  // Auto-sync initial category for new posts before user manually picks one or restores a draft
  useEffect(() => {
    if (isEdit || categoryTouchedRef.current || pendingDraft !== null) return
    baselineDraftRef.current = {
      ...baselineDraftRef.current,
      category: defaultNewCategory,
    }
    setCategory((prev) => (prev === defaultNewCategory ? prev : defaultNewCategory))
  }, [isEdit, defaultNewCategory, pendingDraft])

  useEffect(() => {
    if (!isEdit || !id || !user) return
    let alive = true
    api
      .getPost(id, false)
      .then((p) => {
        if (!alive) return
        if (!p.can_edit) return setError('你没有权限编辑这篇文章')
        const loadedCategory = p.category || DEFAULT_CATEGORIES[0]
        const loadedCommentsEnabled = p.comments_enabled ?? true
        const loadedSummaryIsAuto = Boolean(p.summary_is_auto)
        const loadedSummaryConfirmed = p.summary_confirmed !== false
        const editorSummary = loadedSummaryIsAuto ? '' : (p.summary || '')
        const loadedAuthorPinned = Boolean(p.author_pinned)
        const loadedShowInPlaza = p.show_in_plaza !== false
        initialPostRef.current = {
          id: p.id,
          slug: p.slug,
          updated_at: p.updated_at,
          summary_is_auto: loadedSummaryIsAuto,
          summary_confirmed: loadedSummaryConfirmed,
          is_password_protected: Boolean(p.is_password_protected),
          title: p.title.trim(),
          summary: editorSummary.trim(),
          content_md: p.content_md || '',
          cover_url: p.cover_url?.trim() || null,
          category: p.category?.trim() || DEFAULT_CATEGORIES[0],
          series_name: p.series_name?.trim() || null,
          tags: p.tags || [],
          visibility: p.visibility,
          author_pinned: loadedAuthorPinned,
          show_in_plaza: loadedShowInPlaza,
          related_problem_url: p.related_problem_url?.trim() || null,
          comments_enabled: loadedCommentsEnabled,
        }
        setResolvedPostId(p.id)
        setResolvedSlug(p.slug)
        draftBaseUpdatedAtRef.current = p.updated_at
        if (String(p.id) !== id) {
          navigate(`/write/${p.id}`, { replace: true, state: { legacyDraftAlias: id } })
        }
        baselineDraftRef.current = {
          title: p.title,
          summary: editorSummary,
          contentMd: p.content_md || '',
          coverUrl: p.cover_url || '',
          category: loadedCategory,
          seriesName: p.series_name || '',
          tags: p.tags || [],
          visibility: p.visibility,
          authorPinned: loadedAuthorPinned,
          showInPlaza: loadedShowInPlaza,
          relatedUrl: p.related_problem_url || '',
          commentsEnabled: loadedCommentsEnabled,
        }
        setSummaryTouched(false)
        setReady(true)
        setTitle(p.title)
        setSummary(editorSummary)
        setContentMd(p.content_md || '')
        setCoverUrl(p.cover_url || '')
        setCategory(loadedCategory)
        setSeriesName(p.series_name || '')
        setTags(p.tags || [])
        setVisibility(p.visibility)
        setAuthorPinned(loadedAuthorPinned)
        setShowInPlaza(loadedShowInPlaza)
        setPlazaHidden(Boolean(p.plaza_hidden))
        setRelatedUrl(p.related_problem_url || '')
        setCommentsEnabled(loadedCommentsEnabled)
        setIsPasswordProtected(Boolean(p.is_password_protected))
        setPostPassword('')
        setClearPassword(false)
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : '加载失败'))
    return () => { alive = false }
  }, [id, isEdit, user?.id])

  // Check for existing local draft once ready:
  // - v2 keys require exact namespace + matching ownerId suffix + matching canonical draftSubject
  // - legacy keys match exact alias key OR exact `<alias>_<ownerId>` when parsed.ownerId matches the complete suffix
  //   (preventing slug prefix collisions such as `hello` matching `hello_world`).
  useEffect(() => {
    if (!ready || (!isEdit && siteConfigLoading) || !draftV2Prefix || !draftSubject || !draftKey || draftChecked) return
    setDraftChecked(true)
    cleanupExpiredEditorLeases()
    try {
      const legacyExactSet = new Set(legacyExactKeys)
      const legacyUserPrefix = user ? `koharu_draft_${user.id}_` : null
      const candidateKeys: string[] = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i)
        if (!k) continue
        if (k.startsWith(draftV2Prefix) || legacyExactSet.has(k) || (legacyUserPrefix && k.startsWith(legacyUserPrefix))) {
          candidateKeys.push(k)
        }
      }
      let best: LocalDraftSnapshot | null = null
      let bestScore = -1
      const currentServerUpdatedAt = initialPostRef.current?.updated_at ?? null
      for (const k of candidateKeys) {
        const raw = localStorage.getItem(k)
        if (!raw) continue
        try {
          const parsed = JSON.parse(raw) as Partial<LocalDraftSnapshot>
          if (!parsed || typeof parsed !== 'object') continue
          const ownerId = typeof parsed.ownerId === 'string' && parsed.ownerId ? parsed.ownerId : undefined
          if (k.startsWith(draftV2Prefix)) {
            if (!ownerId || k !== `${draftV2Prefix}${ownerId}`) continue
            if (parsed.draftSubject !== draftSubject) continue
          } else if (!legacyExactSet.has(k)) {
            // Legacy instance-specific key: only match if ownerId matches the exact suffix after an exact legacy key.
            if (!ownerId) continue
            const suffix = `_${ownerId}`
            if (!k.endsWith(suffix)) continue
            const baseKey = k.slice(0, -suffix.length)
            if (!legacyExactSet.has(baseKey)) continue
          }
          const baseUpdatedAt = typeof parsed.baseUpdatedAt === 'string' ? parsed.baseUpdatedAt : null
          const normalizedResult = normalizeDraftSnapshot({
            raw: parsed,
            isEdit,
            baseline: baselineDraftRef.current,
            currentServerUpdatedAt,
          })
          const normalized: LocalDraftSnapshot = {
            ...normalizedResult.snapshot,
            rev: typeof parsed.rev === 'string' ? parsed.rev : undefined,
            ownerId,
            draftSubject,
            summaryTouched: normalizedResult.snapshot.summaryTouched,
            baseUpdatedAt,
            retiredSources: sanitizeRetiredSources(parsed.retiredSources),
            storageKey: k,
            ownerStatus: classifyDraftOwnerSync(ownerId, instanceId),
            isOutdated: normalizedResult.isOutdated,
            legacySummaryCandidate: normalizedResult.legacySummaryCandidate,
          }
          if (!draftsDiffer(normalized, baselineDraftRef.current) && normalized.legacySummaryCandidate === undefined) continue
          const ts = Date.parse(normalized.savedAt)
          const score = (Number.isFinite(ts) ? ts : 0) + (k === draftKey ? 1 : 0)
          if (score > bestScore) {
            best = normalized
            bestScore = score
          }
        } catch {
          // ignore corrupted draft
        }
      }
      if (best) {
        setRestoreLegacySummary(false)
        setPendingDraft(best)
      }
    } catch {
      // ignore storage errors
    }
  }, [ready, isEdit, siteConfigLoading, user?.id, draftV2Prefix, draftSubject, legacyExactKeys, draftKey, draftChecked, instanceId])

  const currentSnapshot = useMemo<DraftSnapshotCore>(
    () => ({
      title,
      summary,
      contentMd,
      coverUrl,
      category,
      seriesName,
      tags,
      visibility,
      authorPinned,
      showInPlaza,
      relatedUrl,
      commentsEnabled,
    }),
    [title, summary, contentMd, coverUrl, category, seriesName, tags, visibility, authorPinned, showInPlaza, relatedUrl, commentsEnabled]
  )

  const hasUnsavedFieldEdits = useMemo(
    () => ready && draftsDiffer(currentSnapshot, baselineDraftRef.current),
    [ready, currentSnapshot]
  )
  const hasPasswordDraftChanges = Boolean(postPassword.trim()) || clearPassword
  const hasUnsavedChanges = hasUnsavedFieldEdits || hasPasswordDraftChanges

  const ownedDraftRevRef = useRef<string | null>(null)
  const flushDraftStateRef = useRef({
    draftKey: null as string | null,
    draftSubject: null as string | null,
    ready: false,
    draftChecked: false,
    hasPendingDraft: false,
    canFlush: false,
    hasUnsavedChanges: false,
    hasPasswordDraftChanges: false,
    snapshot: currentSnapshot,
    instanceId,
  })
  flushDraftStateRef.current = {
    draftKey,
    draftSubject,
    ready,
    draftChecked,
    hasPendingDraft: pendingDraft !== null,
    canFlush: ready && draftChecked && !saving && !skipBeforeUnloadRef.current && pendingDraft === null && hasUnsavedFieldEdits,
    hasUnsavedChanges,
    hasPasswordDraftChanges,
    snapshot: currentSnapshot,
    instanceId,
  }

  const removeDraftIfOwned = useCallback(
    (
      key: string | null,
      expectedRev: string | null,
      expectedSavedAt?: string | null,
      expectedOwnerId?: string
    ) => {
      if (!key) return
      const legacyExactSet = new Set(legacyExactKeys)
      try {
        const raw = localStorage.getItem(key)
        if (!raw) return
        const parsed = JSON.parse(raw) as Partial<LocalDraftSnapshot>
        const storedOwnerId = typeof parsed?.ownerId === 'string' && parsed.ownerId ? parsed.ownerId : undefined
        // Validate namespace strictly against the STORED record's ownerId (never trust caller-supplied ownerId
        // to authorize an ownerless key under a suffixed legacy alias like `12_foo`).
        if (draftV2Prefix && key.startsWith(draftV2Prefix)) {
          if (!storedOwnerId || key !== `${draftV2Prefix}${storedOwnerId}`) return
          if (parsed?.draftSubject !== draftSubject) return
          if (expectedOwnerId !== undefined && storedOwnerId !== expectedOwnerId) return
        } else if (legacyExactSet.has(key)) {
          if (expectedOwnerId !== undefined && storedOwnerId !== expectedOwnerId) return
        } else {
          // Instance-specific legacy key `<legacyExact>_<storedOwnerId>`: require an exact stored ownerId match.
          if (!storedOwnerId) return
          const suffix = `_${storedOwnerId}`
          if (!key.endsWith(suffix)) return
          const baseKey = key.slice(0, -suffix.length)
          if (!legacyExactSet.has(baseKey)) return
          if (expectedOwnerId !== undefined && storedOwnerId !== expectedOwnerId) return
        }
        const matchesRev = expectedRev !== null && parsed?.rev === expectedRev
        const matchesLegacy = expectedRev === null && expectedSavedAt != null && !parsed?.rev && parsed?.savedAt === expectedSavedAt
        if (matchesRev || matchesLegacy) {
          localStorage.removeItem(key)
          if (ownedDraftRevRef.current === expectedRev) ownedDraftRevRef.current = null
        }
      } catch {
        // ignore storage errors
      }
    },
    [draftV2Prefix, draftSubject, legacyExactKeys]
  )

  const flushLocalDraft = useCallback(
    (options?: {
      renewLease?: boolean
      snapshotOverride?: Partial<Omit<LocalDraftSnapshot, 'savedAt'>>
    }): { ok: boolean; savedAt: string | null; rev: string | null } => {
      const state = flushDraftStateRef.current
      if (!state.draftKey || skipBeforeUnloadRef.current) return { ok: true, savedAt: null, rev: null }
      const effectiveSnapshot = options?.snapshotOverride
        ? { ...state.snapshot, ...options.snapshotOverride }
        : state.snapshot
      const effectiveHasEdits = options?.snapshotOverride
        ? state.ready && draftsDiffer(effectiveSnapshot, baselineDraftRef.current)
        : state.canFlush
      const canProceed = options?.snapshotOverride
        ? state.ready && state.draftChecked && !savingRef.current && !state.hasPendingDraft && effectiveHasEdits
        : state.canFlush
      if (!canProceed) return { ok: true, savedAt: null, rev: null }
      if (options?.renewLease !== false) {
        touchEditorLease(state.instanceId)
      }
      const savedAt = new Date().toISOString()
      const rev = makeDraftRev()
      const payload: LocalDraftSnapshot = {
        ...effectiveSnapshot,
        savedAt,
        rev,
        ownerId: state.instanceId,
        draftSubject: state.draftSubject ?? undefined,
        summaryTouched: summaryTouchedRef.current,
        baseUpdatedAt: draftBaseUpdatedAtRef.current,
        retiredSources: recoveredSourcesRef.current.length > 0 ? recoveredSourcesRef.current : undefined,
      }
      try {
        localStorage.setItem(state.draftKey, JSON.stringify(payload))
        ownedDraftRevRef.current = rev
        draftPersistFailedRef.current = false
        if (mounted.current) {
          setDraftPersistFailed(false)
          setLocalSavedAt(savedAt)
        }
        return { ok: true, savedAt, rev }
      } catch {
        draftPersistFailedRef.current = true
        if (mounted.current) {
          setDraftPersistFailed(true)
          setLocalSavedAt(null)
          setError('本地草稿暂存失败（浏览器存储空间不足或受限），请勿离开页面并及时保存或备份内容')
        }
        return { ok: false, savedAt: null, rev: null }
      }
    },
    []
  )

  // Consolidate heartbeat lease, BroadcastChannel presence responder, and final unmount flush into ONE lifecycle
  // effect so unmount always flushes WITHOUT renewing the lease and ALWAYS clears the lease last in `finally`.
  useEffect(() => {
    if (!user) return
    touchEditorLease(instanceId)
    const timer = window.setInterval(() => touchEditorLease(instanceId), EDITOR_LEASE_INTERVAL_MS)
    const refreshLease = () => {
      if (typeof document === 'undefined' || !document.hidden) touchEditorLease(instanceId)
    }
    const releaseOnPageHide = () => {
      try {
        flushLocalDraft({ renewLease: false })
      } finally {
        clearEditorLease(instanceId)
      }
    }
    window.addEventListener('focus', refreshLease)
    document.addEventListener('visibilitychange', refreshLease)
    window.addEventListener('pagehide', releaseOnPageHide)
    let channel: BroadcastChannel | null = null
    try {
      if (typeof BroadcastChannel === 'function') {
        channel = new BroadcastChannel(EDITOR_PRESENCE_CHANNEL)
        channel.onmessage = (ev: MessageEvent) => {
          const msg = ev.data as { type?: string; ownerId?: string } | null
          if (msg?.type === 'ping' && (!msg.ownerId || msg.ownerId === instanceId)) {
            touchEditorLease(instanceId)
            channel?.postMessage({ type: 'pong', ownerId: instanceId })
          }
        }
      }
    } catch {
      channel = null
    }
    return () => {
      try {
        flushLocalDraft({ renewLease: false })
      } finally {
        window.clearInterval(timer)
        window.removeEventListener('focus', refreshLease)
        document.removeEventListener('visibilitychange', refreshLease)
        window.removeEventListener('pagehide', releaseOnPageHide)
        try { channel?.close() } catch { /* ignore */ }
        clearEditorLease(instanceId)
      }
    }
  }, [user?.id, instanceId, flushLocalDraft])

  // Debounced auto-save to localStorage (1500ms); suspended while pendingDraft awaits user choice,
  // and clears stale local draft when edits are reverted back to baseline (only if owned by this instance).
  useEffect(() => {
    if (!ready || !draftChecked || !draftKey || saving || pendingDraft !== null) return
    if (!hasUnsavedFieldEdits) {
      if (ownedDraftRevRef.current) {
        removeDraftIfOwned(draftKey, ownedDraftRevRef.current)
      }
      draftPersistFailedRef.current = false
      setDraftPersistFailed(false)
      setLocalSavedAt(null)
      return
    }
    const timer = window.setTimeout(() => {
      if (savingRef.current) return
      flushLocalDraft()
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [ready, draftChecked, draftKey, saving, pendingDraft, hasUnsavedFieldEdits, currentSnapshot, flushLocalDraft, removeDraftIfOwned])

  const shouldBlockSpaExit = useCallback((): boolean => {
    if (skipBeforeUnloadRef.current) return false
    if (savingRef.current) {
      const msg = draftPersistFailedRef.current
        ? '文章正在保存且本地草稿暂存失败，此时离开可能丢失未保存修改，确定离开吗？'
        : '文章正在保存中，建议等待保存完成。确定离开吗？'
      return !window.confirm(msg)
    }
    const state = flushDraftStateRef.current
    if (state.hasUnsavedChanges || draftPersistFailedRef.current) {
      const flushed = flushLocalDraft()
      if (!flushed.ok || draftPersistFailedRef.current || state.hasPasswordDraftChanges) {
        const msg = !flushed.ok || draftPersistFailedRef.current
          ? '本地草稿暂存失败，离开页面可能丢失未保存内容，确定离开吗？'
          : '访问密码修改不会被暂存到本地草稿，离开页面将丢失该设置，确定离开吗？'
        return !window.confirm(msg)
      }
    }
    return false
  }, [flushLocalDraft])

  // Leave guard for browser unload AND fallback SPA link-click guard when rendered outside a data router.
  useEffect(() => {
    if (!hasUnsavedChanges && !saving && !draftPersistFailed) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (skipBeforeUnloadRef.current) return
      flushLocalDraft({ renewLease: false })
      e.preventDefault()
      e.returnValue = ''
    }
    const onDocumentClickCapture = (e: MouseEvent) => {
      if (skipBeforeUnloadRef.current) return
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const target = e.target as Element | null
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      if (anchor.target && anchor.target !== '_self') return
      if (anchor.hasAttribute('download')) return
      const rawHref = anchor.getAttribute('href')
      if (!rawHref || rawHref.startsWith('#')) return
      if (shouldBlockSpaExit()) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    if (!inDataRouter) {
      document.addEventListener('click', onDocumentClickCapture, true)
    }
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      if (!inDataRouter) {
        document.removeEventListener('click', onDocumentClickCapture, true)
      }
    }
  }, [hasUnsavedChanges, saving, draftPersistFailed, inDataRouter, flushLocalDraft, shouldBlockSpaExit])

  const retireAbandonedSources = useCallback(async (sources: RetiredDraftSource[]) => {
    const legacyExactSet = new Set(legacyExactKeys)
    for (const src of sources) {
      if (!src.storageKey || src.storageKey === draftKey) continue
      // Strictly reject any ancestor reference outside the current user + canonical article namespace.
      if (!isKeyInDraftNamespace(src.storageKey, src.ownerId, draftV2Prefix, legacyExactSet)) continue
      const status = await probeDraftOwnerStatus(src.ownerId, instanceId)
      if (status === 'abandoned') {
        removeDraftIfOwned(src.storageKey, src.rev, src.savedAt, src.ownerId)
      }
    }
  }, [draftKey, draftV2Prefix, legacyExactKeys, instanceId, removeDraftIfOwned])

  const restoreDraft = () => {
    if (!pendingDraft) return
    categoryTouchedRef.current = true
    ownedDraftRevRef.current = pendingDraft.storageKey === draftKey ? (pendingDraft.rev ?? null) : null
    const legacyExactSet = new Set(legacyExactKeys)
    const chain: RetiredDraftSource[] = (pendingDraft.retiredSources ?? []).filter((src) =>
      isKeyInDraftNamespace(src.storageKey, src.ownerId, draftV2Prefix, legacyExactSet)
    )
    if (pendingDraft.storageKey && pendingDraft.storageKey !== draftKey) {
      chain.push({
        storageKey: pendingDraft.storageKey,
        rev: pendingDraft.rev ?? null,
        savedAt: pendingDraft.savedAt,
        ownerId: pendingDraft.ownerId,
      })
    }
    recoveredSourcesRef.current = mergeRetiredSources(recoveredSourcesRef.current, chain)
    if (isEdit && pendingDraft.isOutdated) {
      // Keep original stale baseUpdatedAt immutable until server persistence succeeds; consent stays ephemeral.
      draftBaseUpdatedAtRef.current = pendingDraft.baseUpdatedAt ?? null
      setStaleDraftNeedsConfirm(true)
      setStaleDraftConfirmed(false)
    } else if (isEdit) {
      draftBaseUpdatedAtRef.current = initialPostRef.current?.updated_at ?? null
      setStaleDraftNeedsConfirm(false)
      setStaleDraftConfirmed(false)
    }
    const optedLegacySummary =
      pendingDraft.legacySummaryCandidate !== undefined && restoreLegacySummary
    const restoreManualSummary =
      pendingDraft.summaryTouched === true ||
      optedLegacySummary ||
      (!isEdit && pendingDraft.summaryTouched === undefined && Boolean(pendingDraft.summary.trim()))
    const restoredSummaryValue = optedLegacySummary
      ? pendingDraft.legacySummaryCandidate!
      : restoreManualSummary
        ? pendingDraft.summary
        : baselineDraftRef.current.summary
    setSummaryTouched(restoreManualSummary)
    setTitle(pendingDraft.title)
    setSummary(restoredSummaryValue)
    setContentMd(pendingDraft.contentMd)
    setCoverUrl(pendingDraft.coverUrl)
    setCategory(pendingDraft.category)
    setSeriesName(pendingDraft.seriesName)
    setTags(pendingDraft.tags)
    setVisibility(pendingDraft.visibility)
    setAuthorPinned(pendingDraft.authorPinned)
    setShowInPlaza(pendingDraft.showInPlaza)
    setRelatedUrl(pendingDraft.relatedUrl)
    setCommentsEnabled(pendingDraft.commentsEnabled)
    setLocalSavedAt(pendingDraft.savedAt)
    setRestoreLegacySummary(false)
    setPendingDraft(null)
  }

  const ignoreDraft = () => {
    // Explicitly promised non-destructive dismiss: NEVER remove any draft or ancestor from storage,
    // regardless of whether the owning tab subsequently releases its lease.
    setRestoreLegacySummary(false)
    setPendingDraft(null)
    setLocalSavedAt(null)
  }

  const discardDraft = () => {
    const target = pendingDraft
    setRestoreLegacySummary(false)
    setPendingDraft(null)
    setLocalSavedAt(null)
    if (!target || target.ownerStatus !== 'abandoned') return
    // Actively probe presence before destructive removal; only delete when provably abandoned.
    void (async () => {
      const status = await probeDraftOwnerStatus(target.ownerId, instanceId)
      if (status === 'abandoned') {
        removeDraftIfOwned(target.storageKey ?? draftKey, target.rev ?? null, target.savedAt, target.ownerId)
        if (target.retiredSources?.length) {
          await retireAbandonedSources(target.retiredSources)
        }
      }
    })()
  }

  const insert = (before: string, after = '', ph = '') => {
    if (importingRef.current) return
    if (renderGeneration !== editorMutationGenRef.current) return
    const el = textareaRef.current
    if (!el) return setContentMd((s) => `${s}${before}${ph}${after}`)
    const s = el.selectionStart
    const e = el.selectionEnd
    const sel = el.value.slice(s, e) || ph
    setContentMd(prev => prev.slice(0, s) + before + (prev.slice(s, e) || ph) + after + prev.slice(e))
    window.requestAnimationFrame(() => {
      if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
      el.focus()
      el.setSelectionRange(s + before.length, s + before.length + sel.length)
    })
  }

  const openCoverCropModal = (source: CoverCropSource) => {
    if (importingRef.current) return
    if (renderGeneration !== editorMutationGenRef.current) return
    if (savingRef.current) return
    if (!verifyActiveSession()) {
      flushLocalDraft()
      setError('当前登录状态已在其他标签页变更，请确认账号后再操作')
      void refreshMe()
      return
    }
    setError(null)
    cropCompletedRef.current = false
    const handle = coverGuardRef.current.begin(
      getSessionVersion(),
      getActiveToken(),
      'cover'
    )
    setCropModalState({ source, handle })
  }

  const handleCloseCoverCropModal = () => {
    if (cropModalState) {
      coverGuardRef.current.finish(cropModalState.handle)
      if (!cropCompletedRef.current) {
        coverGuardRef.current.invalidate()
      }
    }
    cropCompletedRef.current = false
    setCropModalState(null)
  }

  const handleConfirmCroppedCover = async (file: File, cropRect: NormalizedCropRect) => {
    if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
    if (!cropModalState) return
    const { handle } = cropModalState
    if (
      !coverGuardRef.current.isCurrent(
        handle,
        getSessionVersion(),
        getActiveToken(),
        mounted.current
      )
    ) {
      return
    }
    const release = busyTrackerRef.current.start('cover')
    setBusyTick((t) => t + 1)
    setError(null)
    try {
      const res = await api.uploadImage(file, handle.token, handle.sessionVersion)
      if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
      if (
        !coverGuardRef.current.isCurrent(
          handle,
          getSessionVersion(),
          getActiveToken(),
          mounted.current
        )
      ) {
        return
      }
      cropCompletedRef.current = true
      setCoverUrl(withCoverCrop(res.url, cropRect))
    } finally {
      release()
      if (mounted.current) setBusyTick((t) => t + 1)
    }
  }

  const handleConfirmFramedCoverUrl = (framedUrl: string) => {
    if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
    cropCompletedRef.current = true
    setCoverUrl(framedUrl)
  }

  const handleSelectFromMediaLibrary = (item: BlogMediaItem) => {
    if (importingRef.current) return
    if (renderGeneration !== editorMutationGenRef.current) return
    if (savingRef.current) return
    if (mediaPickerTarget === 'cover') {
      openCoverCropModal({ kind: 'url', url: item.url })
    } else if (mediaPickerTarget === 'body') {
      insert(`\n![${item.filename}](${item.url})\n`)
    }
  }

  const uploadBodyImage = async (file: File) => {
    if (importingRef.current) return
    if (renderGeneration !== editorMutationGenRef.current || pendingDraft !== null || !mounted.current) return
    if (savingRef.current) return
    if (!verifyActiveSession()) {
      flushLocalDraft()
      setError('当前登录状态已在其他标签页变更，请确认账号后再上传')
      void refreshMe()
      return
    }
    const startSession = getSessionVersion()
    const startToken = getActiveToken()
    const release = busyTrackerRef.current.start('body')
    setBusyTick((t) => t + 1)
    setError(null)
    try {
      const res = await api.uploadImage(file, startToken, startSession)
      if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
      if (!mounted.current || startSession !== getSessionVersion() || startToken !== getActiveToken()) {
        return
      }
      insert(`![image](${res.url})\n`)
    } catch (err) {
      if (mounted.current && startSession === getSessionVersion()) {
        setError(classifyUploadError(err).message)
      }
    } finally {
      release()
      if (mounted.current) setBusyTick((t) => t + 1)
    }
  }

  function cancelImport() {
    importJobRef.current?.cancel()
    importJobRef.current = null
    setImporting(false)
    setImportNotice('导入已取消，原文未改动。已上传图片保留在媒体库中。')
  }

  function applyImport({ snapshot, categoryTouched, summaryTouched, stats, ignored }: PreparedImportResult) {
    // Only apply draft fields. Preserve postPassword, clearPassword and the
    // server/draft conflict baselines, including staleDraftNeedsConfirm.
    categoryTouchedRef.current = categoryTouched
    summaryTouchedRef.current = summaryTouched
    setSummaryTouched(summaryTouched)
    setTitle(snapshot.title)
    setSummary(snapshot.summary)
    setContentMd(snapshot.contentMd)
    setCoverUrl(snapshot.coverUrl)
    setCategory(snapshot.category)
    setSeriesName(snapshot.seriesName)
    setTags(snapshot.tags)
    setTagInput('')
    setVisibility(snapshot.visibility)
    setAuthorPinned(snapshot.authorPinned)
    setShowInPlaza(snapshot.showInPlaza)
    setRelatedUrl(snapshot.relatedUrl)
    setCommentsEnabled(snapshot.commentsEnabled)
    setLocalSavedAt(null)
    if (staleDraftNeedsConfirm) setStaleDraftConfirmed(false)
    setImportNotice(
      `已导入编辑器，尚未提交。上传 ${stats.uploaded} 张图片，复用 ${stats.reused} 张，跳过 ${stats.skipped} 张。` +
      (stats.skipped ? '缺失或不支持的正文图片保留原路径，缺失的本地封面沿用原设置。' : '') +
      (ignored.length ? '网页未导入字段：' + ignored.join('、') + '。' : '') +
      '请核对可见性、摘要和访问密码设置。'
    )
  }

  async function handleFiles(files: File[]) {
    if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
    const kind = classifyFiles(files)
    if (kind === 'unsupported') return setError('请单独选择一个 .md 或 .zip 文件，或仅拖入 JPG、PNG、WebP、GIF 图片。')
    if (kind === 'images') {
      if (pendingDraft || savingRef.current) return setError('请先完成保存或处理本地草稿')
      for (const file of files) await uploadBodyImage(file)
      return
    }
    const blocked = importBlockedReason(
      saving || savingRef.current, pendingDraft !== null, busyTrackerRef.current.totalCount(),
      cropModalState !== null, mediaPickerTarget !== null
    )
    if (blocked) return setError(blocked)
    if (hasUnsavedChanges && !window.confirm('导入将替换当前正文和相关字段，保留访问密码及清除密码的选择。确定覆盖未保存的修改吗？')) return
    const session = getSessionVersion()
    const token = getActiveToken()
    const sameSession = () => session === getSessionVersion() && token === getActiveToken() && verifyActiveSession()
    if (!sameSession()) return setError('登录状态已变更，请确认账号后重试')
    const job = beginImport(busyTrackerRef.current, importingRef, editorMutationGenRef)
    importJobRef.current = job
    coverGuardRef.current.invalidate()
    setImporting(true)
    setImportNotice('')
    setError(null)
    setProgress({ done: 0, count: 0 })
    try {
      const result = await prepareImport(files[0], {
        current: currentSnapshot, isEdit, categoryTouched: categoryTouchedRef.current,
        summaryTouched, defaultCategory: defaultNewCategory,
      }, {
        base: resolveCliBaseUrl(getAssetUrlEnv(), window.location.origin),
        signal: job.signal,
        progress: (done, count) => { if (job.current()) setProgress({ done, count }) },
        upload: (file, signal) => {
          if (!job.current() || !sameSession()) throw new Error('登录状态已变更，已停止导入')
          return api.uploadImage(file, signal)
        },
      })
      if (!job.current() || !mounted.current) return
      if (!sameSession()) throw new Error('登录状态已变更，已停止导入')
      applyImport(result)
    } catch (err) {
      if (job.current() && mounted.current) {
        setError((err instanceof Error ? err.message : '导入失败') + '。原文未改动，已上传图片保留在媒体库中。')
      }
    } finally {
      if (job.finish()) {
        importJobRef.current = null
        setImporting(false)
      }
    }
  }

  const save = async (overrideVis?: BlogVisibility) => {
    if (importingRef.current || renderGeneration !== editorMutationGenRef.current) return
    if (!ready || !draftChecked || pendingDraft !== null || savingRef.current) return
    const { effectiveVis, effectiveAuthorPinned, effectiveShowInPlaza } = resolveEffectiveSaveFlags({
      visibility,
      overrideVis,
      authorPinned,
      showInPlaza,
    })
    const snapshotOverride: Partial<DraftSnapshotCore> | undefined =
      overrideVis !== undefined || effectiveAuthorPinned !== authorPinned
        ? {
            visibility: effectiveVis,
            authorPinned: effectiveAuthorPinned,
            showInPlaza: effectiveShowInPlaza,
          }
        : undefined
    if (overrideVis !== undefined) {
      if (effectiveVis !== visibility) setVisibility(effectiveVis)
      if (effectiveAuthorPinned !== authorPinned) setAuthorPinned(effectiveAuthorPinned)
      flushDraftStateRef.current = {
        ...flushDraftStateRef.current,
        snapshot: {
          ...flushDraftStateRef.current.snapshot,
          visibility: effectiveVis,
          authorPinned: effectiveAuthorPinned,
          showInPlaza: effectiveShowInPlaza,
        },
      }
    }
    if (!verifyActiveSession()) {
      flushLocalDraft({ snapshotOverride })
      setError('当前登录状态已在其他标签页变更，已暂存草稿并暂停发布，正在刷新登录状态')
      void refreshMe()
      return
    }
    if (allCategoriesDisabled) return setError('管理员已停用所有分类，请先启用分类后再发布')
    if (isEdit && staleDraftNeedsConfirm && !staleDraftConfirmed) {
      return setError('当前恢复的草稿基于较旧的服务端版本，请先核对正文与可见性设置并勾选上方确认覆盖后再保存')
    }
    if (busyTrackerRef.current.totalCount() > 0) return setError('图片正在上传中，请稍候完成后再保存')
    if (!title.trim()) return setError('请先填写标题')
    // Persist the latest snapshot (including any draft visibility override) synchronously BEFORE entering
    // saving state so navigating away or retrying after a failed save never restores public visibility.
    const flushed = flushLocalDraft({ snapshotOverride })
    const submittedDraftRev = flushed.rev ?? ownedDraftRevRef.current
    const submittedDraftAt = flushed.savedAt
    savingRef.current = true
    setSaving(true)
    if (flushed.ok) {
      setError(null)
    } else {
      draftPersistFailedRef.current = true
      setDraftPersistFailed(true)
      setError('本地草稿暂存失败，正在尝试直接提交至服务器，保存完成前请勿离开页面')
    }
    const trimmedPassword = postPassword.trim()
    const payload: BlogPostPayload = {
      title: title.trim(),
      summary: summary.trim(),
      content_md: contentMd,
      cover_url: coverUrl.trim() || null,
      category:
        category.trim() ||
        defaultNewCategory ||
        (isEdit ? initialPostRef.current?.category || DEFAULT_CATEGORIES[0] : DEFAULT_CATEGORIES[0]),
      series_name: seriesName.trim() || null,
      tags,
      visibility: effectiveVis,
      author_pinned: effectiveAuthorPinned,
      show_in_plaza: effectiveShowInPlaza,
      related_problem_url: relatedUrl.trim() || null,
      comments_enabled: commentsEnabled,
    }
    const clearDraftAndLeave = async (slug: string) => {
      skipBeforeUnloadRef.current = true
      draftPersistFailedRef.current = false
      if (draftKey && (submittedDraftRev !== null || submittedDraftAt !== null)) {
        removeDraftIfOwned(draftKey, submittedDraftRev, submittedDraftAt)
      }
      if (recoveredSourcesRef.current.length > 0) {
        const toRetire = recoveredSourcesRef.current
        recoveredSourcesRef.current = []
        await retireAbandonedSources(toRetire)
      }
      if (mounted.current) {
        setDraftPersistFailed(false)
        navigate(`/post/${encodeURIComponent(slug)}`)
      }
    }
    try {
      let savedPost
      if (isEdit && id) {
        const initial = initialPostRef.current
        if (!initial) throw new Error('文章尚未加载完成')
        const patch = buildEditPostPatch(payload, initial, {
          summaryTouched: summaryTouchedRef.current,
          clearPassword,
          isPasswordProtected,
          trimmedPassword,
        })
        if (!Object.keys(patch).length) {
          await clearDraftAndLeave(initial.slug)
          return
        }
        patch.expected_updated_at = initial.updated_at
        savedPost = await api.updatePost(initial.id, patch)
      } else {
        const createPayload: BlogPostPayload = { ...payload }
        if (trimmedPassword) {
          createPayload.password = trimmedPassword
        }
        savedPost = await api.createPost(createPayload)
      }
      const nextSummary = savedPost.summary_is_auto ? '' : (savedPost.summary || '')
      initialPostRef.current = {
        id: savedPost.id,
        slug: savedPost.slug,
        updated_at: savedPost.updated_at,
        summary_is_auto: Boolean(savedPost.summary_is_auto),
        summary_confirmed: savedPost.summary_confirmed !== false,
        is_password_protected: Boolean(savedPost.is_password_protected),
        title: savedPost.title.trim(),
        summary: nextSummary.trim(),
        content_md: savedPost.content_md || '',
        cover_url: savedPost.cover_url?.trim() || null,
        category: savedPost.category?.trim() || DEFAULT_CATEGORIES[0],
        series_name: savedPost.series_name?.trim() || null,
        tags: savedPost.tags || [],
        visibility: savedPost.visibility,
        author_pinned: Boolean(savedPost.author_pinned),
        show_in_plaza: savedPost.show_in_plaza !== false,
        related_problem_url: savedPost.related_problem_url?.trim() || null,
        comments_enabled: savedPost.comments_enabled ?? true,
      }
      baselineDraftRef.current = {
        title: savedPost.title,
        summary: nextSummary,
        contentMd: savedPost.content_md || '',
        coverUrl: savedPost.cover_url || '',
        category: savedPost.category || DEFAULT_CATEGORIES[0],
        seriesName: savedPost.series_name || '',
        tags: savedPost.tags || [],
        visibility: savedPost.visibility,
        authorPinned: Boolean(savedPost.author_pinned),
        showInPlaza: savedPost.show_in_plaza !== false,
        relatedUrl: savedPost.related_problem_url || '',
        commentsEnabled: savedPost.comments_enabled ?? true,
      }
      void refreshMySpaceStats()
      await clearDraftAndLeave(savedPost.slug)
    } catch (err) {
      skipBeforeUnloadRef.current = false
      const status = (err as { status?: number })?.status
      const rawMessage = err instanceof Error ? err.message : '保存失败'
      if (status === 409 && rawMessage !== 'Slug already in use') {
        setError('保存冲突：文章已在其他标签页或设备更新，你的改动已保留在本地草稿中，请先备份或刷新对比后再保存')
      } else {
        setError(rawMessage)
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const cover = (
    <HeroCover
      scope="post"
      coverUrl={coverUrl || null}
      fallbackCoverUrl={myProfile?.hero_cover_url}
      compact
    >
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-2xl font-extrabold sm:text-4xl">
        {isEdit ? '编辑文章' : '创作新文章'}
      </h1>
      <p className="motion-rise shadow-text mt-2 text-xs text-white/90 sm:text-sm" style={{ '--i': 1 } as React.CSSProperties}>
        Markdown · KaTeX 数学公式 · Mac 代码高亮 · 粘贴传图 · 四级可见性
      </p>
    </HeroCover>
  )

  if (!user) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-10 text-center">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">请先登录后再写作</p>
          <Link to="/login" className="btn-shoka mt-4 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  if (!ready || !draftChecked) return <TwoColumnLayout cover={cover}>
    {error ? <ErrorCard error={error} /> : <p role="status" className="py-10 text-center">正在加载编辑器…</p>}
  </TwoColumnLayout>

  return (
    <TwoColumnLayout cover={cover} fullWidth>
      {inDataRouter && <DataRouterExitBlocker shouldBlock={shouldBlockSpaExit} />}
      {pendingDraft && (
        <div className="koharu-surface mb-5 space-y-2.5 rounded-2xl border border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--primary)/0.08)] px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-medium text-[hsl(var(--foreground))]">
              <RotateCcw className="h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
              <span>
                {pendingDraft.ownerStatus && pendingDraft.ownerStatus !== 'abandoned'
                  ? `检测到另一活跃或挂起标签页存在未保存草稿（保存于 ${formatDraftDateTime(pendingDraft.savedAt)}），可复制恢复或忽略（忽略不会删除另一标签页草稿）`
                  : `检测到本地未保存草稿（保存于 ${formatDraftDateTime(pendingDraft.savedAt)}），请先选择恢复或丢弃后再继续编辑`}
                {pendingDraft.isOutdated ? '（警告：该草稿基于较旧或未知服务端版本，恢复后需核对正文与可见性再保存）' : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={restoreDraft}
                className="btn-shoka rounded-full px-3.5 py-1 text-xs font-semibold"
              >
                恢复草稿
              </button>
              {pendingDraft.ownerStatus === 'abandoned' ? (
                <button
                  type="button"
                  onClick={discardDraft}
                  className="rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3.5 py-1 text-xs font-semibold text-[hsl(var(--muted-foreground))] hover:text-rose-500"
                >
                  丢弃
                </button>
              ) : (
                <button
                  type="button"
                  onClick={ignoreDraft}
                  className="rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3.5 py-1 text-xs font-semibold text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]"
                >
                  忽略
                </button>
              )}
            </div>
          </div>
          {pendingDraft.legacySummaryCandidate !== undefined && (
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-200">
              <input
                type="checkbox"
                checked={restoreLegacySummary}
                onChange={(e) => setRestoreLegacySummary(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[hsl(var(--primary))]"
              />
              <span>
                {initialPostRef.current?.is_password_protected
                  ? `同时恢复该历史草稿中的摘要「${pendingDraft.legacySummaryCandidate.slice(0, 60)}${pendingDraft.legacySummaryCandidate.length > 60 ? '…' : ''}」（注意：本文已加密，勾选后该摘要将作为公开简介展示给未解锁访客，请确认其不含正文敏感内容）`
                  : `同时恢复该历史草稿中修改的摘要「${pendingDraft.legacySummaryCandidate.slice(0, 60)}${pendingDraft.legacySummaryCandidate.length > 60 ? '…' : ''}」（不勾选则保留服务器当前摘要）`}
              </span>
            </label>
          )}
        </div>
      )}
      {isEdit && staleDraftNeedsConfirm && (
        <div
          role="alert"
          className="koharu-surface mb-5 space-y-2.5 rounded-2xl border border-amber-500/45 bg-amber-500/10 px-5 py-3.5 text-xs text-amber-800 dark:text-amber-200"
        >
          <p className="font-semibold">
            你恢复的草稿基于较旧或历史服务端版本，文章可能已在其他标签页或设备修改（服务器当前可见性：{visibilityLabel(initialPostRef.current?.visibility ?? 'public').label}）。
          </p>
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={staleDraftConfirmed}
              disabled={importing}
              onChange={(e) => setStaleDraftConfirmed(e.target.checked)}
              className="h-4 w-4 rounded accent-[hsl(var(--primary))]"
            />
            <span>我已核对当前正文与可见性设置，确认覆盖服务器上的最新版本</span>
          </label>
        </div>
      )}
      <input
        ref={importInputRef}
        type="file"
        hidden
        accept=".md,.zip"
        onChange={e => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) void handleFiles(files)
        }}
      />
      {importing && <div className="koharu-surface sticky top-16 z-20 mb-4 flex flex-wrap items-center gap-3 rounded-xl p-3 text-sm">
        <span role="status">{progress.count ? `正在上传图片 ${progress.done + 1}/${progress.count}` : '正在读取并检查文章…'}</span>
        <progress className="w-24" aria-label="导入进度" max={progress.count || 1} value={progress.count ? progress.done : undefined} />
        <button type="button" className="btn-shoka rounded-full px-3 py-2" onClick={cancelImport}>取消导入</button>
        <button type="button" onClick={() => { cancelImport(); importInputRef.current?.click() }}>重新选择</button>
        <span className="text-xs">取消后已上传图片保留在媒体库中。</span>
      </div>}
      {importNotice && <p role="status" className="koharu-surface mb-4 rounded-xl p-3 text-sm [overflow-wrap:anywhere]">{importNotice}</p>}
      <div
        onDragOver={e => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDrop={e => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          if (importingRef.current) return
          void handleFiles(Array.from(e.dataTransfer.files))
        }}
      >
      <fieldset disabled={saving || pendingDraft !== null || importing} className="min-w-0 space-y-5">
        <div className="koharu-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 sm:px-5">
          <Link
            to="/studio"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]"
          >
            <ArrowLeft className="h-4 w-4" /> 返回写作室
          </Link>
          <button type="button" className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3 py-2 text-xs font-semibold hover:text-[hsl(var(--primary))]"
            onClick={() => importInputRef.current?.click()}>
            <Upload className="h-4 w-4" /> 导入 .md / .zip
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {draftPersistFailed ? (
              <span className="rounded-full bg-rose-500/12 px-3 py-1 text-xs font-medium text-rose-500">
                本地草稿暂存失败
              </span>
            ) : localSavedAt && (
              <span className="rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-300 tabular-nums">
                已本地暂存 {formatHms(localSavedAt)}
              </span>
            )}
            <div className="flex rounded-full bg-[hsl(var(--muted))] p-0.5 text-xs">
              {(
                [
                  { id: 'edit', label: '纯编辑', icon: FilePenLine },
                  { id: 'split', label: '分栏预览', icon: Columns2 },
                  { id: 'preview', label: '纯预览', icon: Eye },
                ] as const
              ).map((m) => {
                const Icon = m.icon
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setViewMode(m.id)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium ${
                      viewMode === m.id ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs' : 'text-[hsl(var(--muted-foreground))]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" /> {m.label}
                  </button>
                )
              })}
            </div>
            {!importing && uploadingCount > 0 && <span role="status" className="text-sm">正在上传 {uploadingCount} 张图片…</span>}
            <button
              type="button"
              disabled={saving || uploadingCount > 0 || allCategoriesDisabled || (isEdit && staleDraftNeedsConfirm && !staleDraftConfirmed)}
              onClick={() => void save('draft')}
              className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] px-4 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> 存草稿
            </button>
            <button
              type="button"
              disabled={saving || uploadingCount > 0 || allCategoriesDisabled || (isEdit && staleDraftNeedsConfirm && !staleDraftConfirmed)}
              onClick={() => void save()}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-5 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" /> {saving ? '保存中...' : isEdit ? '保存更新' : visibility === 'draft' ? '保存草稿' : '发布文章'}
            </button>
          </div>
        </div>
        {error && (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
            {error}
          </div>
        )}

        {/* Metadata */}
        <div className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-6">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="输入一个响亮的标题..."
            className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 font-koharu-round text-lg font-bold focus:border-[hsl(var(--primary))] focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>摘要 {Array.from(summary).length}/600</span>
            {isEdit && initialPostRef.current?.summary_is_auto && !summaryTouched && (
              <span className="text-xs text-[hsl(var(--muted-foreground))]">
                （当前为自动提取摘要，留空将继续随正文自动更新，加密文章不会对未解锁访客展示自动摘要）
              </span>
            )}
          </div>
          <input
            value={summary}
            onChange={(e) => {
              setSummaryTouched(true)
              setSummary(e.target.value)
            }}
            aria-label="摘要（选填）"
            placeholder="留空将自动从正文提取摘要"
            className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm"
          />

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {VISIBILITY_CARDS.map((v) => {
              const Icon = v.icon
              const active = visibility === v.id
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVisibility(v.id)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                    active
                      ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)]'
                      : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] hover:border-[hsl(var(--primary)/0.4)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-bold">
                    <Icon className="h-4 w-4 text-[hsl(var(--primary))]" /> {v.label}
                  </span>
                  <span className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">{v.desc}</span>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">分类</label>
              <input
                type="text"
                value={category}
                disabled={allCategoriesDisabled}
                onChange={(e) => {
                  categoryTouchedRef.current = true
                  setCategory(e.target.value)
                }}
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm disabled:opacity-50"
              />
              {allCategoriesDisabled ? (
                <p className="mt-2 text-xs font-medium text-rose-500">
                  管理员已停用所有分类，请先启用分类后再发布
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {categoryOptions.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        categoryTouchedRef.current = true
                        setCategory(c)
                      }}
                      className={`rounded-full px-2.5 py-0.5 text-xs ${
                        category === c ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">专栏 / 系列（可选）</label>
              <input
                type="text"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
                placeholder="如：动态规划专题"
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm"
              />
              <input
                type="url"
                value={relatedUrl}
                onChange={(e) => setRelatedUrl(e.target.value)}
                placeholder="关联原题链接 https://...（可选）"
                className="mt-2 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">标签 {tags.length}/10（每个最多 32 字，回车添加）</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault()
                      const clean = tagInput.trim().replace(/^#/, '')
                      if (Array.from(clean).length > 32) return setError('每个标签最多 32 字')
                      if (clean && !tags.includes(clean) && tags.length < 10) setTags([...tags, clean])
                      setTagInput('')
                    }
                  }}
                  placeholder="DP、图论、CF..."
                  className="min-w-0 flex-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary)/0.14)] px-2.5 py-0.5 text-xs font-medium text-[hsl(var(--primary))]"
                  >
                    #{t}
                    <button type="button" onClick={() => setTags(tags.filter((x) => x !== t))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Space Pinning & Plaza Distribution Switches */}
          <div className="grid grid-cols-1 gap-4 border-t border-[hsl(var(--border))] pt-4 md:grid-cols-2">
            <div className="space-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3">
              <label
                className={`flex items-center justify-between gap-3 text-sm ${
                  visibility === 'public' || visibility === 'team'
                    ? 'cursor-pointer'
                    : 'cursor-not-allowed opacity-60'
                }`}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Globe className="h-4 w-4 text-[hsl(var(--primary))]" />
                  同时发布到全站广场
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  disabled={visibility !== 'public' && visibility !== 'team'}
                  checked={showInPlaza}
                  onChange={(e) => setShowInPlaza(e.target.checked)}
                  className="h-6 w-11 shrink-0 appearance-none rounded-full bg-slate-400 p-1 transition before:block before:size-4 before:rounded-full before:bg-white before:transition checked:bg-[hsl(var(--primary))] checked:before:translate-x-5"
                />
              </label>
              {visibility !== 'public' && visibility !== 'team' ? (
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  私密与草稿文章仅自己可见，不会进入全站广场
                </p>
              ) : isEdit && plazaHidden ? (
                <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-300">
                  管理员已将本文撤出广场，个人主页与直链仍可正常访问
                </p>
              ) : (
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  关闭后本文仅在你的个人主页与直链中展示，不进入全站广场流
                </p>
              )}
            </div>

            <div className="space-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3">
              <label
                className={`flex items-center justify-between gap-3 text-sm ${
                  visibility === 'draft' ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                }`}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <Pin className="h-4 w-4 text-[hsl(var(--primary))]" />
                  在我的个人主页置顶
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  disabled={visibility === 'draft'}
                  checked={visibility === 'draft' ? false : authorPinned}
                  onChange={(e) => setAuthorPinned(e.target.checked)}
                  className="h-6 w-11 shrink-0 appearance-none rounded-full bg-slate-400 p-1 transition before:block before:size-4 before:rounded-full before:bg-white before:transition checked:bg-[hsl(var(--primary))] checked:before:translate-x-5"
                />
              </label>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {visibility === 'draft'
                  ? '草稿不支持置顶'
                  : '置顶文章将优先展示在你的个人空间列表顶部'}
              </p>
            </div>
          </div>

          {/* Comments Toggle & Optional Post Password Protection */}
          <div className="grid grid-cols-1 gap-4 border-t border-[hsl(var(--border))] pt-4 md:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm">
              <span className="flex items-center gap-2 font-semibold">
                <MessageCircle className="h-4 w-4 text-[hsl(var(--primary))]" />
                允许读者评论
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={commentsEnabled}
                onChange={(e) => setCommentsEnabled(e.target.checked)}
                className="h-6 w-11 shrink-0 appearance-none rounded-full bg-slate-400 p-1 transition before:block before:size-4 before:rounded-full before:bg-white before:transition checked:bg-[hsl(var(--primary))] checked:before:translate-x-5"
              />
            </label>

            {visibility !== 'private' && (
              <div className="space-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <KeyRound className="h-4 w-4 text-[hsl(var(--primary))]" />
                    访问密码保护（选填）
                  </span>
                  {isEdit && isPasswordProtected && (
                    <span className="rounded-full bg-[hsl(var(--primary)/0.14)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
                      已开启密码保护
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={clearPassword}
                  value={postPassword}
                  onChange={(e) => setPostPassword(e.target.value)}
                  placeholder="留空则不设置 / 保持原密码"
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-xs focus:border-[hsl(var(--primary))] focus:outline-none disabled:opacity-50"
                />
                {isEdit && isPasswordProtected && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setClearPassword(checked)
                        if (checked) setPostPassword('')
                      }}
                      className="rounded accent-[#e9546b]"
                    />
                    清除访问密码
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Cover picker */}
          <div className="flex flex-wrap items-center gap-2 border-t border-[hsl(var(--border))] pt-4 text-xs">
            <span className="font-semibold text-[hsl(var(--muted-foreground))]">文章封面：</span>
            {COVER_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                disabled={saving}
                onClick={() => {
                  coverGuardRef.current.invalidate()
                  setCoverUrl(`preset:${p.key}`)
                }}
                className={`overflow-hidden rounded-lg border-2 transition ${
                  stripCoverCrop(coverUrl) === `preset:${p.key}` ? 'border-[hsl(var(--primary))] scale-105' : 'border-transparent opacity-80 hover:opacity-100'
                }`}
                title={p.name}
              >
                <img src={p.url} alt={p.name} className="h-9 w-16 object-cover" />
              </button>
            ))}
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 font-semibold hover:text-[hsl(var(--primary))]">
              <Upload className="h-3.5 w-3.5" /> {coverUploading ? '上传中...' : '上传自定义封面'}
              <input
                type="file"
                disabled={saving}
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  if (savingRef.current) return
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) openCoverCropModal({ kind: 'file', file: f })
                }}
              />
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={() => setMediaPickerTarget('cover')}
              className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary)/0.12)] px-3 py-1.5 font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.2)] disabled:opacity-50"
            >
              <ImageIcon className="h-3.5 w-3.5" /> 从媒体库选择
            </button>
            {coverUrl && (
              <button
                type="button"
                disabled={saving}
                onClick={() => openCoverCropModal({ kind: 'url', url: coverUrl })}
                className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] px-3 py-1.5 font-semibold hover:text-[hsl(var(--primary))] disabled:opacity-50"
              >
                <Crop className="h-3.5 w-3.5" /> 预览与框选当前封面
              </button>
            )}
            {coverUrl && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  coverGuardRef.current.invalidate()
                  setCoverUrl('')
                }}
                className="text-rose-500 hover:underline"
              >
                清除封面
              </button>
            )}
          </div>
        </div>

        <div className="text-sm">正文 {Array.from(contentMd).length.toLocaleString('en-US')}/200,000</div>
        {/* Split Editor */}
        <div className="koharu-surface overflow-hidden rounded-2xl">
          <div className="flex flex-col gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
            <div className="flex flex-nowrap items-center gap-1 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
              <button type="button" onClick={() => insert('## ', '', '小节标题')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Heading2 className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('**', '**', '加粗')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Bold className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('*', '*', '斜体')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Italic className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('`', '`', 'code')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Code className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('\n```cpp\n', '\n```\n', '#include <bits/stdc++.h>')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><FileCode2 className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('\n$$\n', '\n$$\n', 'dp[i] = \\min_{j<i}(dp[j] + w(j,i))')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Sigma className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('\n> ', '\n', '引用说明')} className="shrink-0 rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Quote className="h-4 w-4" /></button>
              <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.12)]">
                <ImageIcon className="h-4 w-4" /> 插图
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    if (savingRef.current) return
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void uploadBodyImage(f)
                  }}
                />
              </label>
              <button
                type="button"
                disabled={saving}
                onClick={() => setMediaPickerTarget('body')}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.12)] disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" /> 媒体库
              </button>
            </div>
            <span className="text-xs text-[hsl(var(--muted-foreground))]">可拖入 .md、含配图的 .zip 或图片，也可用 Ctrl/Cmd+V 粘贴截图</span>
          </div>
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-3 py-2 text-xs sm:flex-wrap sm:overflow-visible sm:px-4">
            <span className="mr-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold text-[hsl(var(--muted-foreground))]">
              <Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" /> 扩展语法：
            </span>
            <button type="button" onClick={() => insert('\n:::note 提示\n', '\n:::\n', '内容...')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              提示块
            </button>
            <button type="button" onClick={() => insert('\n:::details 点击展开详情\n', '\n:::\n', '内容...')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <ChevronDown className="h-3.5 w-3.5" /> 折叠块
            </button>
            <button type="button" onClick={() => insert('\n:::tabs\n@tab C++\n```cpp\n// code\n```\n@tab Python\n```python\n# code\n```\n:::\n')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <Layers className="h-3.5 w-3.5" /> 标签卡
            </button>
            <button type="button" onClick={() => insert('\n```mermaid\ngraph LR\n  A[Start] --> B[AC]\n```\n')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <GitBranch className="h-3.5 w-3.5" /> Mermaid
            </button>
            <button type="button" onClick={() => insert('\n```quiz\nQ: 快速排序的平均时间复杂度是？\n- [ ] O(n)\n- [x] O(n log n)\n- [ ] O(n^2)\n> 平均情况下为 O(n log n)。\n```\n')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <HelpCircle className="h-3.5 w-3.5" /> Quiz
            </button>
            <button type="button" onClick={() => insert('||', '||', '隐藏内容')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <EyeOff className="h-3.5 w-3.5" /> 剧透
            </button>
            <button type="button" onClick={() => insert('{', '}(zhù yīn)', '汉字')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <Languages className="h-3.5 w-3.5" /> 注音
            </button>
            <button type="button" onClick={() => insert('\n:::card\ntitle: USST XCPC\nurl: https://example.com\ndesc: 算法竞赛学习资料\n:::\n')} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <Link2 className="h-3.5 w-3.5" /> 链接卡
            </button>
          </div>

          <div className={`grid min-h-[540px] ${viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2 lg:divide-x lg:divide-[hsl(var(--border))]' : 'grid-cols-1'}`}>
            {viewMode !== 'preview' && (
              <textarea
                ref={textareaRef}
                value={contentMd}
                onChange={(e) => setContentMd(e.target.value)}
                onPaste={(e) => {
                  if (importingRef.current) return
                  if (savingRef.current) return
                  const img = Array.from(e.clipboardData.items).find((i) => i.type.startsWith('image/'))
                  const f = img?.getAsFile()
                  if (f) {
                    e.preventDefault()
                    void uploadBodyImage(f)
                  }
                }}
                placeholder="## 思路分析\n\n支持 LaTeX 公式 $O(n\\log n)$ 与 Mac 代码块..."
                className="min-h-[540px] w-full resize-y bg-[hsl(var(--card))] p-4 font-mono text-sm leading-7 focus:outline-none sm:p-5"
              />
            )}
            {viewMode !== 'edit' && (
              <div className="max-h-[760px] overflow-y-auto bg-[hsl(var(--card))] p-4 sm:p-6">
                {contentMd.trim() ? (
                  <MarkdownRenderer content={contentMd} />
                ) : (
                  <p className="py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
                    左侧输入 Markdown，这里将实时呈现文章排版效果 ✨
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </fieldset>
      </div>
      <CoverCropModal
        open={cropModalState !== null}
        source={cropModalState?.source ?? null}
        title="文章封面预览与无损框选"
        previewTitle={title.trim() || (isEdit ? '编辑文章' : '创作新文章')}
        previewSubtitle={summary.trim() || 'Markdown · KaTeX 数学公式 · Mac 代码高亮'}
        onClose={handleCloseCoverCropModal}
        onConfirmFile={handleConfirmCroppedCover}
        onConfirmUrl={handleConfirmFramedCoverUrl}
      />
      <MediaLibraryPickerModal
        open={mediaPickerTarget !== null}
        title={mediaPickerTarget === 'cover' ? '从媒体库选择文章封面' : '从媒体库插入图片到正文'}
        description={
          mediaPickerTarget === 'cover'
            ? '选中图片后可预览文章头图效果，支持直接使用原图或框选裁剪'
            : '点击任意已上传图片即可插入 Markdown 图片语法到当前光标位置'
        }
        onClose={() => setMediaPickerTarget(null)}
        onSelect={handleSelectFromMediaLibrary}
      />
    </TwoColumnLayout>
  )
}
