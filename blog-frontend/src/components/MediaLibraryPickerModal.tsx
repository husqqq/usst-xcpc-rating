import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Search,
  Upload,
  X,
} from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import type { BlogMediaItem } from '../types'
import { classifyUploadError } from '../utils/uploadGuard'

export interface MediaLibraryPickerModalProps {
  open: boolean
  title?: string
  description?: string
  onClose: () => void
  onSelect: (item: BlogMediaItem) => void
}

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

export function MediaLibraryPickerModal({
  open,
  title = '从个人媒体库选择图片',
  description = '点击任意已上传图片即可直接导入，也可在此直接上传新图片',
  onClose,
  onSelect,
}: MediaLibraryPickerModalProps) {
  const { user, sessionVersion, getSessionVersion, getActiveToken } = useAuth()
  const headingId = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const openSessionRef = useRef<number | null>(null)
  const reqSeqRef = useRef(0)

  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [items, setItems] = useState<BlogMediaItem[]>([])
  const [total, setTotal] = useState(0)
  const [pageSize, setPageSize] = useState(24)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadPage = useCallback(
    async (targetPage: number) => {
      if (!user) return
      const seq = ++reqSeqRef.current
      const startSession = getSessionVersion()
      setLoading(true)
      setError(null)
      try {
        const res = await api.listMyMedia(targetPage, 24)
        if (seq !== reqSeqRef.current || startSession !== getSessionVersion()) return
        setItems(res.items)
        setTotal(res.total)
        setPageSize(res.page_size || 24)
      } catch (err) {
        if (seq !== reqSeqRef.current || startSession !== getSessionVersion()) return
        setError(err instanceof Error ? err.message : '加载媒体库失败')
      } finally {
        if (seq === reqSeqRef.current && startSession === getSessionVersion()) {
          setLoading(false)
        }
      }
    },
    [user, getSessionVersion]
  )

  useEffect(() => {
    if (!open) {
      openSessionRef.current = null
      return
    }
    if (openSessionRef.current === null) {
      openSessionRef.current = sessionVersion
    } else if (openSessionRef.current !== sessionVersion) {
      onClose()
    }
  }, [open, sessionVersion, onClose])

  useEffect(() => {
    if (!open) return
    setPage(1)
    setKeyword('')
    void loadPage(1)
  }, [open, loadPage])

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose, uploading])

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return items
    return items.filter((it) => it.filename.toLowerCase().includes(q))
  }, [items, keyword])

  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))

  const handleUploadNew = async (file: File) => {
    const startSession = getSessionVersion()
    const startToken = getActiveToken()
    setUploading(true)
    setError(null)
    try {
      await api.uploadImage(file, startToken, startSession)
      if (startSession !== getSessionVersion()) return
      setPage(1)
      await loadPage(1)
    } catch (err) {
      if (startSession === getSessionVersion()) {
        setError(classifyUploadError(err).message)
      }
    } finally {
      if (startSession === getSessionVersion()) setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-2 sm:p-4">
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-sm"
        onClick={() => {
          if (!uploading) onClose()
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="koharu-surface relative z-10 flex max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[hsl(var(--border))] px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2 id={headingId} className="font-koharu-round flex items-center gap-2 text-base font-bold sm:text-lg">
              <ImageIcon className="h-5 w-5 shrink-0 text-[hsl(var(--primary))]" />
              <span className="truncate">{title}</span>
            </h2>
            <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">{description}</p>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-4 py-2.5 sm:px-6">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按文件名筛选当前页图片…"
              className="w-full rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--background))] py-1.5 pr-3 pl-8 text-xs focus:border-[hsl(var(--primary))] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
              共 {total} 张
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleUploadNew(f)
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? '上传中…' : '上传新图到媒体库'}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <div key={i} className="aspect-[4/3] animate-pulse rounded-xl bg-[hsl(var(--muted))]" />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-14 text-center text-sm text-[hsl(var(--muted-foreground))]">
              <ImageIcon className="mx-auto h-10 w-10 opacity-50" />
              <p className="mt-2.5">
                {items.length === 0
                  ? '媒体库还没有图片，点击右上角「上传新图到媒体库」即可添加'
                  : '当前页没有匹配该文件名的图片'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {filteredItems.map((item) => {
                const src = resolveAssetUrl(item.url) || item.url
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelect(item)
                      onClose()
                    }}
                    className="group flex flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] text-left transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary))] hover:shadow-md focus:outline-2 focus:outline-[hsl(var(--primary))]"
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[hsl(var(--muted))]">
                      <img
                        src={src}
                        alt={item.filename}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/30 group-hover:opacity-100">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary))] px-3 py-1 text-xs font-semibold shadow">
                          <Check className="h-3.5 w-3.5" /> 选择
                        </span>
                      </span>
                    </div>
                    <div className="w-full space-y-0.5 p-2.5">
                      <p className="truncate text-xs font-semibold" title={item.filename}>
                        {item.filename}
                      </p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                        {formatBytes(item.size_bytes)}
                        {item.ref_count > 0 ? ` · 引用 ${item.ref_count}` : ''}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Footer Pagination */}
        <div className="flex items-center justify-between gap-3 border-t border-[hsl(var(--border))] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
            {totalPages > 1 && (
              <>
                <button
                  type="button"
                  disabled={loading || page <= 1}
                  onClick={() => {
                    const next = Math.max(1, page - 1)
                    setPage(next)
                    void loadPage(next)
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-2.5 py-1 font-medium hover:text-[hsl(var(--primary))] disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                </button>
                <span className="tabular-nums">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={loading || page >= totalPages}
                  onClick={() => {
                    const next = Math.min(totalPages, page + 1)
                    setPage(next)
                    void loadPage(next)
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-2.5 py-1 font-medium hover:text-[hsl(var(--primary))] disabled:opacity-40"
                >
                  下一页 <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="rounded-full bg-[hsl(var(--muted))] px-4 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))] disabled:opacity-50"
          >
            取消
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
