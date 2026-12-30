import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  Copy,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Lock,
  Trash2,
  Upload,
} from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { ImageLightbox } from '../components/ImageLightbox'
import { ErrorCard, Pagination, usePage, useRequest } from '../components/Pagination'
import { formatDate } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { usePageMeta } from '../hooks/usePageMeta'
import type { BlogMediaItem } from '../types'
import { copyTextToClipboard } from '../utils/clipboard'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx += 1
  }
  return idx === 0
    ? `${Math.round(val)} ${units[idx]}`
    : `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`
}

export function MediaLibraryPage() {
  const { sessionVersion } = useAuth()
  return <MediaLibraryContent key={sessionVersion} />
}

function MediaLibraryContent() {
  usePageMeta({
    title: '个人媒体库',
    description: '管理你在 USST XCPC 博客园上传的图片资源、引用统计与存储空间配额',
  })

  const { user, loading: authLoading, sessionVersion, getSessionVersion, getActiveToken } =
    useAuth()
  const { page, go } = usePage()
  const { data, error, loading, refresh } = useRequest(
    useCallback(() => api.listMyMedia(page, 24), [page, sessionVersion]),
    !!user
  )

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const activePageRef = useRef(page)
  activePageRef.current = page

  useEffect(() => {
    if (!data) return
    const maxPage = Math.max(1, Math.ceil(data.total / (data.page_size || 24)))
    if (page > maxPage) go(maxPage, true)
  }, [data, page, go])

  const handleUpload = async (file: File) => {
    const startPage = activePageRef.current
    const startToken = getActiveToken()
    const startSession = getSessionVersion()
    setUploading(true)
    setFeedback(null)
    setActionError(null)
    try {
      await api.uploadImage(file, startToken, startSession)
      if (!mountedRef.current || startSession !== getSessionVersion()) return
      setFeedback(`已上传图片「${file.name}」`)
      if (activePageRef.current === startPage) {
        if (startPage !== 1) go(1, true)
        else refresh()
      }
    } catch (err) {
      if (mountedRef.current && startSession === getSessionVersion()) {
        setActionError(err instanceof Error ? err.message : '上传图片失败')
      }
    } finally {
      if (mountedRef.current && startSession === getSessionVersion()) setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const copyText = async (key: string, text: string) => {
    setActionError(null)
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedKey(key)
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur))
      }, 2000)
    } else {
      setActionError('复制失败，请手动选中复制或检查浏览器剪贴板权限')
    }
  }

  const handleDelete = async (item: BlogMediaItem) => {
    const confirmMsg =
      item.ref_count > 0
        ? `警告：图片「${item.filename}」当前正被 ${item.ref_count} 处内容引用，删除后对应文章或资料中的图片将无法显示！确定仍要删除吗？`
        : `确定删除图片「${item.filename}」吗？此操作不可撤销。`
    if (!window.confirm(confirmMsg)) return

    const startPage = activePageRef.current
    const startSession = getSessionVersion()
    setBusyId(item.id)
    setFeedback(null)
    setActionError(null)
    try {
      await api.deleteMedia(item.id)
      if (!mountedRef.current || startSession !== getSessionVersion()) return
      setFeedback(`已删除图片「${item.filename}」`)
      if (activePageRef.current === startPage) refresh()
    } catch (err) {
      if (mountedRef.current && startSession === getSessionVersion()) {
        setActionError(err instanceof Error ? err.message : '删除图片失败')
      }
    } finally {
      if (mountedRef.current && startSession === getSessionVersion()) setBusyId(null)
    }
  }

  const cover = (
    <HeroCover scope="plaza" presetKey="misty-sky" compact>
      <p className="motion-rise shadow-text text-xs font-semibold tracking-[0.25em] text-white/90 uppercase">
        Personal Media · Assets
      </p>
      <h1
        className="motion-rise cover-title-shadow font-koharu-round mt-2 text-2xl font-extrabold tracking-widest sm:text-4xl"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        个人媒体库
      </h1>
      <p
        className="motion-rise shadow-text mt-2 text-xs text-white/90 sm:text-sm"
        style={{ '--i': 2 } as React.CSSProperties}
      >
        管理你上传的图片附件、Markdown 引用与存储空间配额
      </p>
    </HeroCover>
  )

  if (authLoading) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-lg rounded-2xl p-6 text-center text-sm text-[hsl(var(--muted-foreground))] sm:p-10">
          正在加载用户信息…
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
            登录集训队账号后即可查看并管理你的个人媒体库
          </p>
          <Link
            to="/login"
            className="btn-shoka mt-5 inline-flex rounded-full px-6 py-2 text-xs font-semibold"
          >
            前往登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  const totalBytes = data?.total_bytes ?? 0
  const quotaBytes = data?.quota_bytes || 100 * 1024 * 1024
  const pct = Math.min(100, Math.round((totalBytes / Math.max(1, quotaBytes)) * 100))
  const barColor =
    pct >= 95
      ? 'bg-rose-500'
      : pct >= 80
        ? 'bg-amber-500'
        : 'bg-gradient-to-r from-[#ed6ea0] to-[#ec8c69]'

  return (
    <TwoColumnLayout cover={cover}>
      {/* Top Bar: Quota + Upload */}
      <section className="koharu-surface flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="inline-flex items-center gap-2 font-bold">
              <HardDrive className="h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
              存储配额使用情况
            </span>
            <span className="font-mono text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
              {formatBytes(totalBytes)} / {formatBytes(quotaBytes)} ({pct}%)
              {data ? ` · 共 ${data.total} 张图片` : ''}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
            <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleUpload(file)
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="btn-shoka inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold shadow-sm disabled:opacity-50 sm:text-sm"
          >
            <Upload className="h-4 w-4" />
            {uploading ? '上传中…' : '上传新图片'}
          </button>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-sm font-medium text-emerald-700 dark:text-emerald-300"
        >
          {feedback}
        </div>
      )}
      <ErrorCard error={error || actionError} />

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="koharu-surface h-64 animate-pulse rounded-2xl opacity-70" />
          ))}
        </div>
      ) : !data?.items.length ? (
        <div className="koharu-surface rounded-2xl px-4 py-12 text-center sm:py-16">
          <ImageIcon className="mx-auto h-12 w-12 text-[hsl(var(--muted-foreground))] opacity-60" />
          <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">
            媒体库还没有图片，点击右上角「上传新图片」或在写作室粘贴截图吧 ✨
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {data.items.map((item) => {
            const imgSrc = resolveAssetUrl(item.url) || item.url
            const mdSnippet = `![${item.filename}](${item.url})`
            const mdCopied = copiedKey === `md:${item.id}`
            const urlCopied = copiedKey === `url:${item.id}`
            const deleting = busyId === item.id

            return (
              <article
                key={item.id}
                className="koharu-surface flex min-w-0 flex-col overflow-hidden rounded-2xl transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[hsl(var(--muted))]">
                  <ImageLightbox
                    src={imgSrc}
                    alt={item.filename}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-300 hover:scale-105"
                  />
                  <span
                    className={`pointer-events-none absolute top-2.5 right-2.5 rounded-full px-2.5 py-0.5 text-xs font-semibold backdrop-blur-md ${
                      item.ref_count > 0
                        ? 'bg-emerald-500/85 text-white'
                        : 'bg-black/55 text-white/90'
                    }`}
                  >
                    {item.ref_count > 0 ? `被引用 ${item.ref_count} 处` : '未被引用'}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between gap-3 p-4 sm:p-5">
                  <div className="min-w-0 space-y-1">
                    <h3 className="truncate text-sm font-bold" title={item.filename}>
                      {item.filename}
                    </h3>
                    <div className="flex items-center justify-between gap-2 text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                      <span>{formatBytes(item.size_bytes)}</span>
                      <span>{formatDate(item.created_at)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void copyText(`md:${item.id}`, mdSnippet)}
                      className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-full bg-[hsl(var(--muted))] px-2.5 py-1.5 text-xs font-semibold transition hover:text-[hsl(var(--primary))]"
                    >
                      {mdCopied ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">{mdCopied ? '已复制' : '复制 Markdown'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText(`url:${item.id}`, item.url)}
                      title="复制图片链接"
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-2.5 py-1.5 text-xs font-semibold transition hover:text-[hsl(var(--primary))]"
                    >
                      {urlCopied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                      {urlCopied ? '已复制' : '复制链接'}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDelete(item)}
                      title="删除图片"
                      aria-label={`删除 ${item.filename}`}
                      className="inline-flex shrink-0 items-center justify-center rounded-full bg-rose-500/12 p-1.5 text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {data && (
        <Pagination
          data={{
            page: data.page,
            total_pages: Math.max(1, Math.ceil(data.total / data.page_size)),
          }}
        />
      )}
    </TwoColumnLayout>
  )
}
