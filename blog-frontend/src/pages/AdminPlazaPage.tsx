import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  BarChart3,
  Check,
  Crop,
  Edit3,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Lock,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api, COVER_PRESETS, resolveAssetUrl } from '../api'
import { CoverCropModal, type CoverCropSource } from '../components/CoverCropModal'
import { CroppedImage } from '../components/CroppedImage'
import { HeroCover } from '../components/HeroCover'
import { MediaLibraryPickerModal } from '../components/MediaLibraryPickerModal'
import { ErrorCard, Pagination, usePage, useRequest } from '../components/Pagination'
import { formatDateTime, visibilityLabel } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { usePageMeta } from '../hooks/usePageMeta'
import {
  stripCoverCrop,
  withCoverCrop,
  type NormalizedCropRect,
} from '../utils/coverCrop'
import {
  createOperationGuard,
  createScopedBusyTracker,
  type OperationHandle,
} from '../utils/uploadGuard'
import type {
  BlogCategoryItem,
  BlogSiteConfigPatch,
  BroadcastLevel,
  FestivalMode,
} from '../types'

type AdminTab = 'site' | 'categories' | 'comments' | 'analytics'

const CATEGORY_SWATCHES = ['#e9546b', '#38a1db', '#9333ea', '#10b981', '#f59e0b', '#ec8c69']

const BROADCAST_LEVELS: { id: BroadcastLevel; label: string; icon: typeof Info }[] = [
  { id: 'info', label: '通知 (Info)', icon: Info },
  { id: 'tip', label: '提示 (Tip)', icon: Sparkles },
  { id: 'warning', label: '警告 (Warning)', icon: AlertTriangle },
]

const FESTIVAL_MODES: { id: FestivalMode; label: string }[] = [
  { id: 'none', label: '关闭' },
  { id: 'christmas', label: '圣诞飘雪' },
  { id: 'spring', label: '新春灯笼' },
  { id: 'sakura-fest', label: '樱花祭典' },
]

function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function localInputToIso(val: string): string | null {
  const trimmed = val.trim()
  if (!trimmed) return null
  const d = new Date(trimmed)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

const inputCls =
  'w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2 text-sm focus:border-[hsl(var(--primary))] focus:outline-none'

export function AdminPlazaPage() {
  usePageMeta({
    title: '广场管理后台',
    description: 'USST XCPC 博客园站点配置、全局分类、评论审核与访问统计管理',
  })

  const { user, loading: authLoading } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const tab: AdminTab =
    rawTab === 'categories' || rawTab === 'comments' || rawTab === 'analytics' ? rawTab : 'site'

  const switchTab = (next: AdminTab) => {
    const params = new URLSearchParams()
    if (next !== 'site') params.set('tab', next)
    setSearchParams(params)
  }

  const cover = (
    <HeroCover scope="plaza" presetKey="starry-night" compact>
      <p className="motion-rise shadow-text text-xs font-semibold tracking-[0.25em] text-white/90 uppercase">
        Plaza Console · Admin
      </p>
      <h1
        className="motion-rise cover-title-shadow font-koharu-round mt-2 text-2xl font-extrabold tracking-widest sm:text-4xl"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        广场管理后台
      </h1>
      <p
        className="motion-rise shadow-text mt-2 text-xs text-white/90 sm:text-sm"
        style={{ '--i': 2 } as React.CSSProperties}
      >
        站点信息 · 广场广播 · 分类管理 · 评论审核 · 统计概览
      </p>
    </HeroCover>
  )

  if (authLoading) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-lg rounded-2xl p-6 text-center text-sm text-[hsl(var(--muted-foreground))] sm:p-10">
          正在验证管理员身份…
        </div>
      </TwoColumnLayout>
    )
  }

  if (!user) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-6 text-center sm:p-10">
          <Lock className="mx-auto h-10 w-10 text-[hsl(var(--primary))]" />
          <h2 className="font-koharu-round mt-3 text-lg font-bold">请先登录</h2>
          <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
            登录后使用管理员账号访问广场管理后台
          </p>
          <Link to="/login" className="btn-shoka mt-5 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            前往登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  if (user.role !== 'admin') {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-6 text-center sm:p-10">
          <ShieldAlert className="mx-auto h-10 w-10 text-rose-500" />
          <h2 className="font-koharu-round mt-3 text-lg font-bold">仅管理员可访问广场管理后台</h2>
          <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
            当前账号（{user.display_name}）为普通成员权限
          </p>
          <Link to="/" className="btn-shoka mt-5 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            返回博客园首页
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  const tabs: { id: AdminTab; label: string; icon: typeof Settings }[] = [
    { id: 'site', label: '站点与广场广播', icon: Settings },
    { id: 'categories', label: '全局分类管理', icon: FolderOpen },
    { id: 'comments', label: '评论审核', icon: MessageSquare },
    { id: 'analytics', label: '站点统计', icon: BarChart3 },
  ]

  return (
    <TwoColumnLayout cover={cover}>
      {/* Navigation Tabs */}
      <div className="koharu-surface flex items-center gap-2 overflow-x-auto rounded-2xl p-3 sm:flex-wrap sm:overflow-visible">
        {tabs.map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => switchTab(item.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                active
                  ? 'btn-shoka shadow-xs'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          )
        })}
      </div>

      {tab === 'site' && <SiteConfigTab />}
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'comments' && <CommentsTab />}
      {tab === 'analytics' && <AnalyticsTab />}
    </TwoColumnLayout>
  )
}

function SiteConfigTab() {
  const { getSessionVersion, getActiveToken } = useAuth()
  const { siteConfig, siteConfigLoaded, siteConfigLoading, applySiteConfig, refreshSiteConfig } = useSiteConfig()
  const [siteTitle, setSiteTitle] = useState(siteConfig.site_title)
  const [siteSubtitle, setSiteSubtitle] = useState(siteConfig.site_subtitle)
  const [heroCoverUrl, setHeroCoverUrl] = useState(siteConfig.hero_cover_url || '')
  const [footerCopyright, setFooterCopyright] = useState(siteConfig.footer_copyright)
  const [footerNote, setFooterNote] = useState(siteConfig.footer_note)

  const [broadcastEnabled, setBroadcastEnabled] = useState(siteConfig.broadcast_enabled)
  const [broadcastTitle, setBroadcastTitle] = useState(siteConfig.broadcast_title)
  const [broadcastContent, setBroadcastContent] = useState(siteConfig.broadcast_content)
  const [broadcastLevel, setBroadcastLevel] = useState<BroadcastLevel>(siteConfig.broadcast_level)
  const [broadcastExpiresAt, setBroadcastExpiresAt] = useState(
    isoToLocalInput(siteConfig.broadcast_expires_at)
  )

  const [commentsEnabled, setCommentsEnabled] = useState(siteConfig.comments_enabled)
  const [festivalMode, setFestivalMode] = useState<FestivalMode>(siteConfig.festival_mode)
  const [analyticsEnabled, setAnalyticsEnabled] = useState(siteConfig.analytics_enabled)

  const coverGuardRef = useRef(createOperationGuard<'admin-cover'>())
  const coverBusyRef = useRef(createScopedBusyTracker<'admin-cover'>())
  const [, setCoverBusyTick] = useState(0)
  const uploadingCover = coverBusyRef.current.isBusy('admin-cover')
  const [cropModalState, setCropModalState] = useState<{
    source: CoverCropSource
    handle: OperationHandle<'admin-cover'>
  } | null>(null)
  const cropCompletedRef = useRef(false)
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false)

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const hydratedStampRef = useRef<string | null>(null)
  const baselineConfigRef = useRef<typeof siteConfig | null>(null)
  const dirtyRef = useRef(false)
  const [hydrated, setHydrated] = useState(false)

  const hydrateFromConfig = (cfg: typeof siteConfig) => {
    hydratedStampRef.current = `${cfg.updated_at ?? ''}:${cfg.broadcast_version}`
    baselineConfigRef.current = cfg
    dirtyRef.current = false
    setHydrated(true)
    setSiteTitle(cfg.site_title)
    setSiteSubtitle(cfg.site_subtitle)
    setHeroCoverUrl(cfg.hero_cover_url || '')
    setFooterCopyright(cfg.footer_copyright)
    setFooterNote(cfg.footer_note)
    setBroadcastEnabled(cfg.broadcast_enabled)
    setBroadcastTitle(cfg.broadcast_title)
    setBroadcastContent(cfg.broadcast_content)
    setBroadcastLevel(cfg.broadcast_level)
    setBroadcastExpiresAt(isoToLocalInput(cfg.broadcast_expires_at))
    setCommentsEnabled(cfg.comments_enabled)
    setFestivalMode(cfg.festival_mode)
    setAnalyticsEnabled(cfg.analytics_enabled)
  }

  useEffect(() => {
    if (!siteConfigLoaded || savingRef.current || dirtyRef.current) return
    const stamp = `${siteConfig.updated_at ?? ''}:${siteConfig.broadcast_version}`
    if (hydrated && hydratedStampRef.current === stamp) return
    hydrateFromConfig(siteConfig)
  }, [siteConfig, siteConfigLoaded, hydrated])

  const openCoverCropModal = (source: CoverCropSource) => {
    if (!hydrated || savingRef.current) return
    setError(null)
    cropCompletedRef.current = false
    const handle = coverGuardRef.current.begin(
      getSessionVersion(),
      getActiveToken(),
      'admin-cover'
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
    if (!cropModalState) return
    const { handle } = cropModalState
    if (
      !coverGuardRef.current.isCurrent(
        handle,
        getSessionVersion(),
        getActiveToken(),
        mountedRef.current
      )
    ) {
      return
    }
    const release = coverBusyRef.current.start('admin-cover')
    setCoverBusyTick((t) => t + 1)
    setError(null)
    try {
      const res = await api.uploadImage(file, handle.token, handle.sessionVersion)
      if (
        !coverGuardRef.current.isCurrent(
          handle,
          getSessionVersion(),
          getActiveToken(),
          mountedRef.current
        ) ||
        savingRef.current
      ) {
        return
      }
      cropCompletedRef.current = true
      dirtyRef.current = true
      setHeroCoverUrl(withCoverCrop(res.url, cropRect))
      setMsg('封面图片已上传并应用框选，记得点击底部「保存站点配置」生效')
    } finally {
      release()
      if (mountedRef.current) setCoverBusyTick((t) => t + 1)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const base = baselineConfigRef.current
    if (!hydrated || !base || savingRef.current || uploadingCover) return
    const candidate: Omit<Required<BlogSiteConfigPatch>, 'broadcast_version' | 'expected_updated_at'> = {
      site_title: siteTitle.trim() || 'USST XCPC 博客园',
      site_subtitle: siteSubtitle.trim(),
      hero_cover_url: heroCoverUrl.trim() || null,
      footer_copyright: footerCopyright.trim(),
      footer_note: footerNote.trim(),
      broadcast_enabled: broadcastEnabled,
      broadcast_title: broadcastTitle.trim(),
      broadcast_content: broadcastContent.trim(),
      broadcast_level: broadcastLevel,
      broadcast_expires_at: localInputToIso(broadcastExpiresAt),
      comments_enabled: commentsEnabled,
      festival_mode: festivalMode,
      analytics_enabled: analyticsEnabled,
    }
    const baseNorm: Omit<Required<BlogSiteConfigPatch>, 'broadcast_version' | 'expected_updated_at'> = {
      site_title: base.site_title,
      site_subtitle: base.site_subtitle,
      hero_cover_url: base.hero_cover_url || null,
      footer_copyright: base.footer_copyright,
      footer_note: base.footer_note,
      broadcast_enabled: base.broadcast_enabled,
      broadcast_title: base.broadcast_title,
      broadcast_content: base.broadcast_content,
      broadcast_level: base.broadcast_level,
      broadcast_expires_at: localInputToIso(isoToLocalInput(base.broadcast_expires_at)),
      comments_enabled: base.comments_enabled,
      festival_mode: base.festival_mode,
      analytics_enabled: base.analytics_enabled,
    }
    const patch: BlogSiteConfigPatch = {}
    for (const key of Object.keys(candidate) as (keyof typeof candidate)[]) {
      if (candidate[key] !== baseNorm[key]) {
        Object.assign(patch, { [key]: candidate[key] })
      }
    }
    setError(null)
    if (!Object.keys(patch).length) {
      setMsg('当前没有需要保存的更改')
      return
    }
    if (base.updated_at) {
      patch.expected_updated_at = base.updated_at
    }
    savingRef.current = true
    setSaving(true)
    setMsg(null)
    try {
      const updated = await api.updateSiteConfig(patch)
      applySiteConfig(updated)
      hydrateFromConfig(updated)
      setMsg('站点配置与广场广播已保存并立即同步 ✨')
    } catch (err) {
      const status = (err as { status?: number })?.status
      if (status === 409) {
        dirtyRef.current = true
        setError('保存冲突：站点全局配置已在其他标签页或设备被更新。你当前的修改已保留在表单中，请刷新核对后再保存。')
      } else {
        setError(err instanceof Error ? err.message : '保存站点配置失败')
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (siteConfigLoading && !siteConfigLoaded) {
    return (
      <div role="status" className="koharu-surface rounded-2xl p-10 text-center text-sm text-[hsl(var(--muted-foreground))]">
        正在加载站点配置…
      </div>
    )
  }

  if (!siteConfigLoaded) {
    return (
      <div role="alert" className="koharu-surface space-y-4 rounded-2xl p-10 text-center">
        <p className="text-sm text-rose-500">站点配置加载失败，为避免覆盖现有配置已暂停编辑</p>
        <button
          type="button"
          onClick={() => void refreshSiteConfig()}
          className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold"
        >
          <RefreshCw className="h-3.5 w-3.5" /> 重新加载
        </button>
      </div>
    )
  }

  const rawPreviewCover = heroCoverUrl.trim() || 'preset:sakura-spring'
  const previewCover = resolveAssetUrl(rawPreviewCover)

  return (
    <>
    <form
      onSubmit={handleSave}
      onChangeCapture={() => { if (hydrated && !savingRef.current) dirtyRef.current = true }}
      onClickCapture={(e) => {
        const target = e.target as HTMLElement | null
        if (hydrated && !savingRef.current && target?.closest('button[type="button"]')) {
          dirtyRef.current = true
        }
      }}
    >
      <fieldset disabled={!hydrated || saving} className="space-y-6">
      {msg && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-sm font-medium text-emerald-700 dark:text-emerald-300"
        >
          <span className="inline-flex items-center gap-2">
            <Check className="h-4 w-4 shrink-0" />
            {msg}
          </span>
          <button type="button" onClick={() => setMsg(null)} aria-label="关闭提示">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {/* Basic Site Settings */}
      <section className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-6">
        <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] pb-3">
          <Settings className="h-5 w-5 text-[hsl(var(--primary))]" />
          <h2 className="font-koharu-round text-lg font-bold">站点基础信息与头图</h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">站点标题 (`site_title`)</span>
            <input
              type="text"
              required
              maxLength={80}
              value={siteTitle}
              onChange={(e) => setSiteTitle(e.target.value)}
              className={inputCls}
              placeholder="USST XCPC 博客园"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">站点副标题 (`site_subtitle`)</span>
            <input
              type="text"
              maxLength={160}
              value={siteSubtitle}
              onChange={(e) => setSiteSubtitle(e.target.value)}
              className={inputCls}
              placeholder="记录每一道 AC 与每一次成长"
            />
          </label>
        </div>

        {/* Hero Cover Picker */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold">广场默认封面图 (`hero_cover_url`)</span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (fileRef.current) fileRef.current.value = ''
                  if (f) openCoverCropModal({ kind: 'file', file: f })
                }}
              />
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3.5 py-1.5 text-xs font-semibold transition hover:text-[hsl(var(--primary))] disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {uploadingCover ? '上传中…' : '上传广场默认封面'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => setMediaPickerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--primary)/0.12)] px-3.5 py-1.5 text-xs font-semibold text-[hsl(var(--primary))] transition hover:bg-[hsl(var(--primary)/0.2)] disabled:opacity-50"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                从媒体库选择
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => openCoverCropModal({ kind: 'url', url: rawPreviewCover })}
                className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-3.5 py-1.5 text-xs font-semibold transition hover:text-[hsl(var(--primary))] disabled:opacity-50"
              >
                <Crop className="h-3.5 w-3.5" />
                预览与框选当前封面
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-[220px_1fr]">
            <div className="relative h-32 overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]">
              {previewCover && (
                <CroppedImage rawUrl={rawPreviewCover} srcOverride={previewCover} alt="广场封面预览" />
              )}
              <span className="absolute bottom-2 left-2 rounded-full bg-black/55 px-2.5 py-0.5 text-xs text-white backdrop-blur-xs">
                当前预览
              </span>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {COVER_PRESETS.map((preset) => {
                  const presetVal = `preset:${preset.key}`
                  const selected =
                    stripCoverCrop(heroCoverUrl) === presetVal ||
                    (!heroCoverUrl && preset.key === 'sakura-spring')
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => {
                        coverGuardRef.current.invalidate()
                        dirtyRef.current = true
                        setHeroCoverUrl(presetVal)
                      }}
                      className={`group overflow-hidden rounded-xl border text-left transition ${
                        selected
                          ? 'border-[hsl(var(--primary))] ring-2 ring-[hsl(var(--primary)/0.3)]'
                          : 'border-[hsl(var(--border))] hover:border-[hsl(var(--primary)/0.5)]'
                      }`}
                    >
                      <img src={preset.url} alt={preset.name} className="h-14 w-full object-cover" />
                      <div className="px-2 py-1.5 text-xs font-semibold">{preset.name}</div>
                    </button>
                  )
                })}
              </div>
              <input
                type="text"
                value={heroCoverUrl}
                onChange={(e) => {
                  coverGuardRef.current.invalidate()
                  dirtyRef.current = true
                  setHeroCoverUrl(e.target.value)
                }}
                className={inputCls}
                placeholder="preset:sakura-spring 或图片 URL"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">页脚版权 (`footer_copyright`)</span>
            <input
              type="text"
              maxLength={120}
              value={footerCopyright}
              onChange={(e) => setFooterCopyright(e.target.value)}
              className={inputCls}
              placeholder="© USST XCPC"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">页脚说明 (`footer_note`)</span>
            <input
              type="text"
              maxLength={200}
              value={footerNote}
              onChange={(e) => setFooterNote(e.target.value)}
              className={inputCls}
              placeholder="USST XCPC Blog Garden"
            />
          </label>
        </div>
      </section>

      {/* Plaza Broadcast */}
      <section className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] pb-3">
          <div className="flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-[hsl(var(--primary))]" />
            <h2 className="font-koharu-round text-lg font-bold">广场级广播</h2>
            <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
              当前版本 v{siteConfig.broadcast_version}
            </span>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={broadcastEnabled}
              onChange={(e) => setBroadcastEnabled(e.target.checked)}
              className="h-4 w-4 accent-[hsl(var(--primary))]"
            />
            启用全站顶部广播
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">广播标题 (`broadcast_title`)</span>
            <input
              type="text"
              maxLength={100}
              value={broadcastTitle}
              onChange={(e) => setBroadcastTitle(e.target.value)}
              className={inputCls}
              placeholder="如：校赛通知 / 新功能上线"
            />
          </label>

          <div className="space-y-1.5 text-sm">
            <span className="font-semibold">自动过期时间（可选）</span>
            <div className="flex items-center gap-2">
              <input
                type="datetime-local"
                value={broadcastExpiresAt}
                onChange={(e) => setBroadcastExpiresAt(e.target.value)}
                className={inputCls}
              />
              {broadcastExpiresAt && (
                <button
                  type="button"
                  onClick={() => setBroadcastExpiresAt('')}
                  className="shrink-0 rounded-xl bg-[hsl(var(--muted))] px-3 py-2 text-xs font-semibold hover:text-[hsl(var(--primary))]"
                >
                  清空
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2 text-sm">
          <span className="font-semibold">广播级别 (`broadcast_level`)</span>
          <div className="flex flex-wrap gap-2">
            {BROADCAST_LEVELS.map((lvl) => {
              const Icon = lvl.icon
              const active = broadcastLevel === lvl.id
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => setBroadcastLevel(lvl.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'btn-shoka shadow-xs'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {lvl.label}
                </button>
              )
            })}
          </div>
        </div>

        <label className="block space-y-1.5 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-semibold">广播正文 (`broadcast_content`)</span>
            <span className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
              {broadcastContent.length} / 1000
            </span>
          </div>
          <textarea
            rows={3}
            maxLength={1000}
            value={broadcastContent}
            onChange={(e) => setBroadcastContent(e.target.value)}
            className={inputCls}
            placeholder="输入面向全站访问者展示的广场公告内容…"
          />
        </label>
      </section>

      {/* Global Feature Toggles */}
      <section className="koharu-surface space-y-5 rounded-2xl p-4 sm:p-6">
        <div className="flex items-center gap-2 border-b border-[hsl(var(--border))] pb-3">
          <Sparkles className="h-5 w-5 text-[hsl(var(--primary))]" />
          <h2 className="font-koharu-round text-lg font-bold">全站功能开关</h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4">
            <div>
              <div className="text-sm font-bold">全站评论开关 (`comments_enabled`)</div>
              <div className="text-xs text-[hsl(var(--muted-foreground))]">
                关闭后全站文章将暂停新增评论
              </div>
            </div>
            <input
              type="checkbox"
              checked={commentsEnabled}
              onChange={(e) => setCommentsEnabled(e.target.checked)}
              className="h-4 w-4 accent-[hsl(var(--primary))]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4">
            <div>
              <div className="text-sm font-bold">隐私友好统计 (`analytics_enabled`)</div>
              <div className="text-xs text-[hsl(var(--muted-foreground))]">
                仅统计聚合路径浏览量，不采集个人隐私信息
              </div>
            </div>
            <input
              type="checkbox"
              checked={analyticsEnabled}
              onChange={(e) => setAnalyticsEnabled(e.target.checked)}
              className="h-4 w-4 accent-[hsl(var(--primary))]"
            />
          </label>
        </div>

        <div className="space-y-2 text-sm">
          <span className="font-semibold">全站节日氛围特效 (`festival_mode`)</span>
          <div className="flex flex-wrap gap-2">
            {FESTIVAL_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setFestivalMode(m.id)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  festivalMode === m.id
                    ? 'btn-shoka shadow-xs'
                    : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving || uploadingCover}
          className="btn-shoka inline-flex items-center gap-2 rounded-full px-7 py-2.5 text-sm font-semibold shadow-md disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? '保存中…' : '保存站点配置'}
        </button>
      </div>
      </fieldset>
    </form>
    <CoverCropModal
      open={cropModalState !== null}
      source={cropModalState?.source ?? null}
      title="广场默认头图预览与无损框选"
      previewTitle={siteTitle.trim() || 'USST XCPC 博客园'}
      previewSubtitle={siteSubtitle.trim() || '记录每一道 AC 与每一次成长'}
      onClose={handleCloseCoverCropModal}
      onConfirmFile={handleConfirmCroppedCover}
      onConfirmUrl={(framedUrl) => {
        cropCompletedRef.current = true
        dirtyRef.current = true
        setHeroCoverUrl(framedUrl)
        setMsg('已应用广场默认封面与框选区域，记得点击底部「保存站点配置」生效')
      }}
    />
    <MediaLibraryPickerModal
      open={mediaPickerOpen}
      title="从媒体库选择广场默认封面"
      description="选中图片后将进入头图预览与框选窗口，可直接应用原图或重新裁剪构图"
      onClose={() => setMediaPickerOpen(false)}
      onSelect={(item) => openCoverCropModal({ kind: 'url', url: item.url })}
    />
    </>
  )
}

function CategoriesTab() {
  const { refreshCategories } = useSiteConfig()
  const { data, error, loading, refresh } = useRequest(
    useCallback(() => api.listCategories(true), [])
  )

  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [color, setColor] = useState('#e9546b')
  const [description, setDescription] = useState('')
  const [sortOrder, setSortOrder] = useState(0)
  const [isEnabled, setIsEnabled] = useState(true)
  const [creating, setCreating] = useState(false)

  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingOrigCat, setEditingOrigCat] = useState<BlogCategoryItem | null>(null)
  const editingIdRef = useRef<number | null>(null)
  editingIdRef.current = editingId
  const editGenRef = useRef(0)
  const [editName, setEditName] = useState('')
  const [editSlug, setEditSlug] = useState('')
  const [editColor, setEditColor] = useState('#e9546b')
  const [editDescription, setEditDescription] = useState('')
  const [editSortOrder, setEditSortOrder] = useState(0)
  const [editEnabled, setEditEnabled] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const busyIdRef = useRef<number | null>(null)
  busyIdRef.current = busyId

  const [msg, setMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)

  const syncAll = async () => {
    refresh()
    await refreshCategories(false)
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !slug.trim() || creating) return
    setCreating(true)
    setMsg(null)
    setActionErr(null)
    try {
      await api.createCategory({
        name: name.trim(),
        slug: slug.trim(),
        color,
        description: description.trim(),
        sort_order: Number(sortOrder) || 0,
        is_enabled: isEnabled,
      })
      setName('')
      setSlug('')
      setDescription('')
      setSortOrder(0)
      setIsEnabled(true)
      setMsg('分类已创建')
      await syncAll()
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : '创建分类失败')
    } finally {
      setCreating(false)
    }
  }

  const closeEditIfCurrent = (targetId: number, expectedGen?: number) => {
    if (editingIdRef.current !== targetId) return
    if (expectedGen !== undefined && editGenRef.current !== expectedGen) return
    setEditingId(null)
    setEditingOrigCat(null)
  }

  const startEdit = (cat: BlogCategoryItem) => {
    if (busyIdRef.current !== null) return
    ++editGenRef.current
    setEditingId(cat.id)
    setEditingOrigCat(cat)
    setEditName(cat.name)
    setEditSlug(cat.slug)
    setEditColor(cat.color || '#e9546b')
    setEditDescription(cat.description || '')
    setEditSortOrder(cat.sort_order)
    setEditEnabled(cat.is_enabled)
    setActionErr(null)
  }

  const cancelEdit = () => {
    if (busyIdRef.current !== null) return
    ++editGenRef.current
    setEditingId(null)
    setEditingOrigCat(null)
  }

  const saveEdit = async (id: number) => {
    if (!editName.trim() || !editSlug.trim() || busyIdRef.current !== null) return
    const startGen = editGenRef.current
    const orig = editingOrigCat && editingOrigCat.id === id
      ? editingOrigCat
      : data?.items.find((c) => c.id === id) ?? null
    const nextValues = {
      name: editName.trim(),
      slug: editSlug.trim(),
      color: editColor,
      description: editDescription.trim(),
      sort_order: Number(editSortOrder) || 0,
      is_enabled: editEnabled,
    }
    const patch: Partial<typeof nextValues> & { expected_updated_at?: string | null } = {}
    if (!orig) {
      Object.assign(patch, nextValues)
    } else {
      if (nextValues.name !== orig.name) patch.name = nextValues.name
      if (nextValues.slug !== orig.slug) patch.slug = nextValues.slug
      if (nextValues.color !== (orig.color || '#e9546b')) patch.color = nextValues.color
      if (nextValues.description !== (orig.description || '')) patch.description = nextValues.description
      if (nextValues.sort_order !== orig.sort_order) patch.sort_order = nextValues.sort_order
      if (nextValues.is_enabled !== orig.is_enabled) patch.is_enabled = nextValues.is_enabled
      if (!Object.keys(patch).length) {
        closeEditIfCurrent(id, startGen)
        setMsg('当前分类没有需要保存的更改')
        return
      }
      patch.expected_updated_at = orig.updated_at
    }
    setBusyId(id)
    setMsg(null)
    setActionErr(null)
    try {
      await api.updateCategory(id, patch)
      closeEditIfCurrent(id, startGen)
      setMsg('分类已更新')
      await syncAll()
    } catch (err) {
      const status = (err as { status?: number })?.status
      const message = err instanceof Error ? err.message : '更新分类失败'
      if (status === 409 && !message.includes('已存在')) {
        closeEditIfCurrent(id, startGen)
        setActionErr('分类已在其他标签页或设备被更新，列表已刷新，请重新核对后再编辑')
        await syncAll()
      } else {
        setActionErr(message)
      }
    } finally {
      setBusyId(null)
    }
  }

  const toggleEnabled = async (cat: BlogCategoryItem) => {
    if (busyIdRef.current !== null) return
    setBusyId(cat.id)
    setMsg(null)
    setActionErr(null)
    try {
      await api.updateCategory(cat.id, {
        is_enabled: !cat.is_enabled,
        expected_updated_at: cat.updated_at,
      })
      setMsg(cat.is_enabled ? `已禁用分类「${cat.name}」` : `已启用分类「${cat.name}」`)
      await syncAll()
    } catch (err) {
      const status = (err as { status?: number })?.status
      if (status === 409) {
        setActionErr('分类已在其他标签页或设备被更新，列表已刷新，请重新核对后再切换状态')
        await syncAll()
      } else {
        setActionErr(err instanceof Error ? err.message : '状态切换失败')
      }
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (cat: BlogCategoryItem) => {
    if (busyIdRef.current !== null) return
    if (!window.confirm(`确定删除全局分类「${cat.name}」吗？已有文章的分类字段不会被清空。`)) return
    setBusyId(cat.id)
    setMsg(null)
    setActionErr(null)
    try {
      await api.deleteCategory(cat.id, cat.updated_at)
      closeEditIfCurrent(cat.id)
      setMsg(`已删除分类「${cat.name}」`)
      await syncAll()
    } catch (err) {
      const status = (err as { status?: number })?.status
      if (status === 409) {
        closeEditIfCurrent(cat.id)
        setActionErr('分类已在其他标签页或设备被更新，列表已刷新，请重新核对后再决定是否删除')
        await syncAll()
      } else {
        setActionErr(err instanceof Error ? err.message : '删除分类失败')
      }
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-sm font-medium text-emerald-700 dark:text-emerald-300"
        >
          {msg}
        </div>
      )}
      {actionErr && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-300"
        >
          {actionErr}
        </div>
      )}

      {/* Inline Create Form */}
      <form onSubmit={handleCreate} className="koharu-surface space-y-4 rounded-2xl p-4 sm:p-6">
        <h2 className="font-koharu-round flex items-center gap-2 text-lg font-bold">
          <Plus className="h-5 w-5 text-[hsl(var(--primary))]" />
          新建全局分类
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">分类名称 *</span>
            <input
              type="text"
              required
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputCls}
              placeholder="如：题解"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">Slug 标识 *</span>
            <input
              type="text"
              required
              maxLength={40}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className={inputCls}
              placeholder="如：solution"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">排序权重 (`sort_order`)</span>
            <input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(Number(e.target.value))}
              className={inputCls}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto]">
          <label className="space-y-1.5 text-sm">
            <span className="font-semibold">分类描述</span>
            <input
              type="text"
              maxLength={200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={inputCls}
              placeholder="简短介绍该分类收录的文章主题"
            />
          </label>
          <div className="space-y-1.5 text-sm">
            <span className="font-semibold">主题色</span>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                aria-label="选择分类颜色"
                className="h-9 w-11 cursor-pointer rounded-lg border border-[hsl(var(--border))] bg-transparent p-0.5"
              />
              {CATEGORY_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  aria-label={`选择颜色 ${hex}`}
                  className={`h-7 w-7 rounded-full border-2 transition ${
                    color.toLowerCase() === hex.toLowerCase()
                      ? 'scale-110 border-[hsl(var(--foreground))]'
                      : 'border-transparent opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="h-4 w-4 accent-[hsl(var(--primary))]"
            />
            立即启用
          </label>
          <button
            type="submit"
            disabled={creating}
            className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {creating ? '创建中…' : '添加分类'}
          </button>
        </div>
      </form>

      {/* Categories List */}
      <ErrorCard error={error} />
      <div className="koharu-surface space-y-4 rounded-2xl p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <h2 className="font-koharu-round text-lg font-bold">
            现有分类 ({data?.items.length ?? 0})
          </h2>
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </button>
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">加载分类列表中…</p>
        ) : !data?.items.length ? (
          <p className="py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">暂无全局分类</p>
        ) : (
          <div className="space-y-3">
            {data.items.map((cat) => {
              const isEditing = editingId === cat.id
              const busy = busyId === cat.id
              const anyBusy = busyId !== null
              return (
                <div
                  key={cat.id}
                  className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4"
                >
                  {isEditing ? (
                    <fieldset disabled={anyBusy} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className={inputCls}
                          placeholder="分类名称"
                        />
                        <input
                          type="text"
                          value={editSlug}
                          onChange={(e) => setEditSlug(e.target.value)}
                          className={inputCls}
                          placeholder="Slug"
                        />
                        <input
                          type="number"
                          value={editSortOrder}
                          onChange={(e) => setEditSortOrder(Number(e.target.value))}
                          className={inputCls}
                          placeholder="排序"
                        />
                      </div>
                      <input
                        type="text"
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        className={inputCls}
                        placeholder="分类描述"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="color"
                            value={editColor}
                            onChange={(e) => setEditColor(e.target.value)}
                            aria-label="编辑分类颜色"
                            className="h-8 w-10 cursor-pointer rounded border border-[hsl(var(--border))] bg-transparent p-0.5"
                          />
                          {CATEGORY_SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => setEditColor(hex)}
                              aria-label={`选择颜色 ${hex}`}
                              className="h-6 w-6 rounded-full border border-white/50"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                          <label className="ml-2 inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold">
                            <input
                              type="checkbox"
                              checked={editEnabled}
                              onChange={(e) => setEditEnabled(e.target.checked)}
                              className="h-4 w-4 accent-[hsl(var(--primary))]"
                            />
                            启用
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={anyBusy}
                            onClick={cancelEdit}
                            className="rounded-full bg-[hsl(var(--muted))] px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={busy || anyBusy}
                            onClick={() => void saveEdit(cat.id)}
                            className="btn-shoka inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" />
                            保存
                          </button>
                        </div>
                      </div>
                    </fieldset>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="h-3.5 w-3.5 shrink-0 rounded-full ring-2 ring-white/40"
                            style={{ backgroundColor: cat.color || '#e9546b' }}
                          />
                          <span className="font-bold">{cat.name}</span>
                          <span className="rounded-full bg-[hsl(var(--muted))] px-2.5 py-0.5 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                            {cat.slug}
                          </span>
                          <span className="text-xs text-[hsl(var(--muted-foreground))]">
                            排序: {cat.sort_order}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              cat.is_enabled
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                : 'bg-slate-500/15 text-[hsl(var(--muted-foreground))]'
                            }`}
                          >
                            {cat.is_enabled ? '已启用' : '已禁用'}
                          </span>
                        </div>
                        {cat.description && (
                          <p className="text-xs text-[hsl(var(--muted-foreground))]">
                            {cat.description}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={anyBusy}
                          onClick={() => void toggleEnabled(cat)}
                          className="rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 text-xs font-semibold transition hover:text-[hsl(var(--primary))] disabled:opacity-50"
                        >
                          {cat.is_enabled ? '禁用' : '启用'}
                        </button>
                        <button
                          type="button"
                          disabled={anyBusy}
                          onClick={() => startEdit(cat)}
                          className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 text-xs font-semibold transition hover:text-[hsl(var(--primary))] disabled:opacity-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          disabled={anyBusy}
                          onClick={() => void handleDelete(cat)}
                          className="inline-flex items-center gap-1 rounded-full bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          删除
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function CommentsTab() {
  const { page, go } = usePage()
  const { data, error, loading, refresh } = useRequest(
    useCallback(() => api.listAdminComments(page, 20), [page])
  )
  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const activePageRef = useRef(page)
  activePageRef.current = page

  useEffect(() => {
    if (!data) return
    const maxPage = Math.max(1, Math.ceil(data.total / (data.page_size || 20)))
    if (page > maxPage) go(maxPage, true)
  }, [data, page, go])

  const handleDelete = async (id: number) => {
    if (!window.confirm('确定删除这条评论吗？此操作不可撤销。')) return
    const startPage = activePageRef.current
    setBusyId(id)
    setActionErr(null)
    try {
      await api.deleteComment(id)
      if (mountedRef.current && activePageRef.current === startPage) refresh()
    } catch (err) {
      if (mountedRef.current) setActionErr(err instanceof Error ? err.message : '删除评论失败')
    } finally {
      if (mountedRef.current) setBusyId(null)
    }
  }

  return (
    <div className="space-y-5">
      <ErrorCard error={error || actionErr} />
      <div className="koharu-surface space-y-4 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-koharu-round flex items-center gap-2 text-lg font-bold">
            <MessageSquare className="h-5 w-5 text-[hsl(var(--primary))]" />
            全站评论审核
            {data && (
              <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
                {data.total} 条
              </span>
            )}
          </h2>
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </button>
        </div>

        {loading ? (
          <p className="py-10 text-center text-sm text-[hsl(var(--muted-foreground))]">加载评论中…</p>
        ) : !data?.items.length ? (
          <p className="py-10 text-center text-sm text-[hsl(var(--muted-foreground))]">暂无评论记录</p>
        ) : (
          <div className="space-y-3">
            {data.items.map((c) => {
              const authorName = c.author.nickname || c.author.display_name
              const avatarSrc = resolveAssetUrl(c.author.avatar_url)
              const vis = visibilityLabel(c.post_visibility)
              return (
                <div
                  key={c.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 sm:flex-row sm:items-start"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {avatarSrc ? (
                        <img src={avatarSrc} alt="" className="h-6 w-6 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                          {authorName.slice(0, 1)}
                        </span>
                      )}
                      <span className="font-bold text-[hsl(var(--foreground))]">{authorName}</span>
                      <span className="text-[hsl(var(--muted-foreground))]">
                        ({c.author.student_id || c.author.username})
                      </span>
                      <span className="font-mono text-[hsl(var(--muted-foreground))]">
                        {formatDateTime(c.created_at)}
                      </span>
                      {c.post_visibility !== 'public' && (
                        <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${vis.cls}`}>
                          {vis.label}
                        </span>
                      )}
                    </div>

                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                      {c.content}
                    </p>

                    <div className="text-xs text-[hsl(var(--muted-foreground))]">
                      所属文章：
                      <Link
                        to={`/post/${encodeURIComponent(c.post_slug)}`}
                        className="font-semibold text-[hsl(var(--primary))] hover:underline"
                      >
                        {c.post_title || c.post_slug}
                      </Link>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void handleDelete(c.id)}
                    className="inline-flex shrink-0 items-center gap-1 self-end rounded-full bg-rose-500/12 px-3.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 sm:self-start dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {busyId === c.id ? '删除中…' : '删除'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {data && (
        <Pagination
          data={{
            page: data.page,
            total_pages: Math.max(1, Math.ceil(data.total / data.page_size)),
          }}
        />
      )}
    </div>
  )
}

function AnalyticsTab() {
  const { data, error, loading, refresh } = useRequest(
    useCallback(() => api.getAnalyticsSummary(), [])
  )

  const daily = data?.daily ?? []
  const maxHits = Math.max(1, ...daily.map((d) => d.hits))
  const chartW = 640
  const chartH = 210
  const padL = 36
  const padR = 16
  const padT = 18
  const padB = 34
  const plotW = chartW - padL - padR
  const plotH = chartH - padT - padB

  const areaPoints =
    daily.length > 0
      ? daily
          .map((d, i) => {
            const x =
              daily.length === 1
                ? padL + plotW / 2
                : padL + (i / (daily.length - 1)) * plotW
            const y = padT + plotH - (d.hits / maxHits) * plotH
            return `${x.toFixed(1)},${y.toFixed(1)}`
          })
          .join(' ')
      : ''

  const areaPath =
    daily.length > 1
      ? `M ${padL},${padT + plotH} L ${areaPoints.split(' ').join(' L ')} L ${padL + plotW},${padT + plotH} Z`
      : ''

  return (
    <div className="space-y-6">
      <ErrorCard error={error} />

      <div className="flex items-center justify-between">
        <h2 className="font-koharu-round flex items-center gap-2 text-lg font-bold">
          <BarChart3 className="h-5 w-5 text-[hsl(var(--primary))]" />
          隐私友好访问统计
        </h2>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3.5 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          刷新数据
        </button>
      </div>

      {loading ? (
        <div className="koharu-surface rounded-2xl p-10 text-center text-sm text-[hsl(var(--muted-foreground))]">
          正在加载统计数据…
        </div>
      ) : data ? (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="koharu-surface rounded-2xl p-5">
              <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                14 日总访问量
              </div>
              <div className="font-koharu-round mt-2 text-3xl font-extrabold text-[hsl(var(--primary))] tabular-nums">
                {data.total_hits_14d.toLocaleString()}
              </div>
            </div>
            <div className="koharu-surface rounded-2xl p-5">
              <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                今日访问量
              </div>
              <div className="font-koharu-round mt-2 text-3xl font-extrabold text-[var(--color-blue)] tabular-nums">
                {data.today_hits.toLocaleString()}
              </div>
            </div>
            <div className="koharu-surface rounded-2xl p-5">
              <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                统计状态
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold ${
                    data.enabled
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-slate-500/15 text-[hsl(var(--muted-foreground))]'
                  }`}
                >
                  {data.enabled ? '已开启记录' : '已暂停记录'}
                </span>
              </div>
            </div>
          </div>

          {/* 14-day Trend Inline SVG Chart */}
          <section className="koharu-surface space-y-4 rounded-2xl p-4 sm:p-6">
            <h3 className="font-koharu-round text-base font-bold">近 14 日访问趋势</h3>
            {daily.length === 0 ? (
              <p className="py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
                暂无趋势数据
              </p>
            ) : (
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="h-52 w-full min-w-[460px]"
                  role="img"
                  aria-label="近14日访问量趋势图"
                >
                  <defs>
                    <linearGradient id="koharuAnalyticsBar" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#ed6ea0" stopOpacity="0.9" />
                      <stop offset="100%" stopColor="#ec8c69" stopOpacity="0.45" />
                    </linearGradient>
                    <linearGradient id="koharuAnalyticsArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#ed6ea0" stopOpacity="0.24" />
                      <stop offset="100%" stopColor="#ed6ea0" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>

                  {[0, 0.5, 1].map((ratio) => {
                    const y = padT + plotH * (1 - ratio)
                    const label = Math.round(maxHits * ratio)
                    return (
                      <g key={ratio}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke="currentColor"
                          strokeOpacity="0.12"
                          strokeDasharray="4 4"
                        />
                        <text
                          x={padL - 8}
                          y={y + 4}
                          textAnchor="end"
                          fontSize="12"
                          fill="currentColor"
                          opacity="0.55"
                        >
                          {label}
                        </text>
                      </g>
                    )
                  })}

                  {areaPath && <path d={areaPath} fill="url(#koharuAnalyticsArea)" />}
                  {daily.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#ed6ea0"
                      strokeWidth="2"
                      points={areaPoints}
                    />
                  )}

                  {daily.map((d, i) => {
                    const slotW = plotW / daily.length
                    const barW = Math.min(24, Math.max(8, slotW * 0.52))
                    const barH = (d.hits / maxHits) * plotH
                    const cx = padL + slotW * i + slotW / 2
                    const x = cx - barW / 2
                    const y = padT + plotH - barH
                    const showLabel = i % 2 === 0 || i === daily.length - 1
                    return (
                      <g key={d.date}>
                        <rect
                          x={x}
                          y={y}
                          width={barW}
                          height={Math.max(2, barH)}
                          rx={4}
                          fill="url(#koharuAnalyticsBar)"
                        >
                          <title>{`${d.date}: ${d.hits} 次访问`}</title>
                        </rect>
                        <circle cx={cx} cy={y} r={3} fill="#e9546b">
                          <title>{`${d.date}: ${d.hits} 次访问`}</title>
                        </circle>
                        {showLabel && (
                          <text
                            x={cx}
                            y={chartH - 10}
                            textAnchor="middle"
                            fontSize="12"
                            fill="currentColor"
                            opacity="0.65"
                          >
                            {d.date.slice(5)}
                          </text>
                        )}
                      </g>
                    )
                  })}
                </svg>
              </div>
            )}
          </section>

          {/* Top Pages Table */}
          <section className="koharu-surface space-y-4 rounded-2xl p-4 sm:p-6">
            <h3 className="font-koharu-round text-base font-bold">热门页面 Top Pages</h3>
            {data.top_paths.length === 0 ? (
              <p className="py-6 text-center text-sm text-[hsl(var(--muted-foreground))]">
                暂无页面访问记录
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[hsl(var(--border))] text-xs text-[hsl(var(--muted-foreground))]">
                      <th className="py-2.5 pr-3 font-semibold">#</th>
                      <th className="py-2.5 pr-3 font-semibold">页面路径</th>
                      <th className="py-2.5 text-right font-semibold">访问次数</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[hsl(var(--border)/0.6)]">
                    {data.top_paths.map((row, idx) => {
                      const maxTop = Math.max(1, data.top_paths[0]?.hits ?? 1)
                      const pct = Math.round((row.hits / maxTop) * 100)
                      return (
                        <tr key={row.path} className="hover:bg-[hsl(var(--primary)/0.04)]">
                          <td className="py-2.5 pr-3 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 pr-3">
                            <Link
                              to={row.path}
                              className="font-mono text-xs font-semibold text-[hsl(var(--primary))] hover:underline"
                            >
                              {row.path}
                            </Link>
                            <div className="mt-1 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[hsl(var(--muted))]">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-[#ed6ea0] to-[#ec8c69]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 text-right font-mono text-sm font-bold tabular-nums">
                            {row.hits.toLocaleString()}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
