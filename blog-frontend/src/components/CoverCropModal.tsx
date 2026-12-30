import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Crop,
  Monitor,
  RotateCcw,
  Smartphone,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { isSameOriginAssetUrl, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import {
  clampCropRect,
  clientDeltaToNormalized,
  CoverCropError,
  detectGifBlob,
  exportCroppedCover,
  fitAspectCropRect,
  MAX_COVER_UPLOAD_BYTES,
  moveCropRect,
  resizeCropRectByHandle,
  toNaturalPixelCrop,
  type CoverEncoderAdapter,
  type CropHandle,
  type NormalizedCropRect,
  type SupportedCoverOutputMime,
} from '../utils/coverCrop'
import { classifyUploadError } from '../utils/uploadGuard'
import { WaveSvg } from './HeroCover'

export type CoverCropSource =
  | { kind: 'file'; file: File }
  | { kind: 'url'; url: string }

export interface CoverCropModalProps {
  open: boolean
  source: CoverCropSource | null
  title?: string
  previewTitle?: string
  previewSubtitle?: string
  defaultAspect?: 'desktop' | 'mobile' | 'free'
  onClose: () => void
  onConfirmFile: (file: File) => Promise<void> | void
  onUseOriginalUrl?: (url: string) => void
}

type AspectPreset = 'desktop' | 'wide' | 'free'
type PreviewViewport = 'desktop' | 'mobile'

const ASPECT_RATIO_MAP: Record<AspectPreset, number | null> = {
  desktop: 16 / 9,
  wide: 21 / 9,
  free: null,
}

const CROP_HANDLES: {
  id: CropHandle
  posCls: string
  cursorCls: string
  label: string
}[] = [
  { id: 'nw', posCls: '-top-2 -left-2', cursorCls: 'cursor-nwse-resize', label: '左上角' },
  { id: 'ne', posCls: '-top-2 -right-2', cursorCls: 'cursor-nesw-resize', label: '右上角' },
  { id: 'sw', posCls: '-bottom-2 -left-2', cursorCls: 'cursor-nesw-resize', label: '左下角' },
  { id: 'se', posCls: '-bottom-2 -right-2', cursorCls: 'cursor-nwse-resize', label: '右下角' },
  { id: 'n', posCls: '-top-2 left-1/2 -translate-x-1/2', cursorCls: 'cursor-ns-resize', label: '上边' },
  { id: 's', posCls: '-bottom-2 left-1/2 -translate-x-1/2', cursorCls: 'cursor-ns-resize', label: '下边' },
  { id: 'w', posCls: 'top-1/2 -left-2 -translate-y-1/2', cursorCls: 'cursor-ew-resize', label: '左边' },
  { id: 'e', posCls: 'top-1/2 -right-2 -translate-y-1/2', cursorCls: 'cursor-ew-resize', label: '右边' },
]

function preferredOutputMime(rawType?: string | null): SupportedCoverOutputMime {
  if (rawType === 'image/png') return 'image/png'
  if (rawType === 'image/webp') return 'image/webp'
  return 'image/jpeg'
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selectors = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',')
  return Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    (el) => !el.hasAttribute('hidden') && el.offsetParent !== null
  )
}

export function CoverCropModal({
  open,
  source,
  title = '头图预览与交互式框选裁剪',
  previewTitle = 'USST XCPC 博客园',
  previewSubtitle = '= 记录每一道 AC 与每一次成长 =',
  defaultAspect = 'desktop',
  onClose,
  onConfirmFile,
  onUseOriginalUrl,
}: CoverCropModalProps) {
  const { sessionVersion } = useAuth()
  const headingId = useId()

  const dialogRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const desktopCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const mobileCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const openSessionRef = useRef<number | null>(null)
  const loadSeqRef = useRef(0)

  const [previewSrc, setPreviewSrc] = useState<string | null>(null)
  const [sourceMime, setSourceMime] = useState<SupportedCoverOutputMime>('image/jpeg')
  const [filenameBase, setFilenameBase] = useState<string>('cover')
  const [isGif, setIsGif] = useState(false)
  const [canCrop, setCanCrop] = useState(false)
  const [loadingSource, setLoadingSource] = useState(false)
  const [previewNotice, setPreviewNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null)
  const [renderedSize, setRenderedSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>(
    defaultAspect === 'free' ? 'free' : 'desktop'
  )
  const [previewViewport, setPreviewViewport] = useState<PreviewViewport>(
    defaultAspect === 'mobile' ? 'mobile' : 'desktop'
  )
  const [cropRect, setCropRect] = useState<NormalizedCropRect>({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  })

  const dragRef = useRef<{
    pointerId: number
    mode: 'move' | CropHandle
    startX: number
    startY: number
    startRect: NormalizedCropRect
  } | null>(null)

  const revokeCurrentObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
  }, [])

  // Auto-close if user logs out or switches account while modal is open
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

  // Save & restore focus, trap Tab, and handle Escape
  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusTimer = window.requestAnimationFrame(() => {
      const container = dialogRef.current
      if (!container) return
      const focusables = getFocusableElements(container)
      if (focusables.length > 0) {
        focusables[0].focus()
      } else {
        container.focus()
      }
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (!submitting) onClose()
        return
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current)
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(focusTimer)
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
      const prevEl = previousFocusRef.current
      previousFocusRef.current = null
      if (prevEl && typeof prevEl.focus === 'function') {
        window.requestAnimationFrame(() => prevEl.focus())
      }
    }
  }, [open, onClose, submitting])

  // Load source image, detect GIF magic bytes, and enforce same-origin safety
  useEffect(() => {
    if (!open || !source) {
      revokeCurrentObjectUrl()
      setPreviewSrc(null)
      setNaturalSize(null)
      setError(null)
      setPreviewNotice(null)
      return
    }

    const seq = ++loadSeqRef.current
    revokeCurrentObjectUrl()
    setPreviewSrc(null)
    setNaturalSize(null)
    setIsGif(false)
    setCanCrop(false)
    setPreviewNotice(null)
    setError(null)
    setLoadingSource(true)
    setAspectPreset(defaultAspect === 'free' ? 'free' : 'desktop')
    setPreviewViewport(defaultAspect === 'mobile' ? 'mobile' : 'desktop')

    if (source.kind === 'file') {
      const file = source.file
      setFilenameBase(file.name.replace(/\.[^.]+$/, '') || 'cover')
      setSourceMime(preferredOutputMime(file.type))

      void detectGifBlob(file)
        .then((gif) => {
          if (seq !== loadSeqRef.current) return
          const url = URL.createObjectURL(file)
          objectUrlRef.current = url
          setPreviewSrc(url)
          setIsGif(gif)
          if (gif) {
            setCanCrop(false)
            if (file.size > MAX_COVER_UPLOAD_BYTES) {
              setError('GIF 动图超过 10 MiB 单图上限，无法上传原图，请压缩后再试')
            } else {
              setPreviewNotice('已识别 GIF 动图：将保留原始动效上传，不进行静态裁剪。')
            }
          } else {
            setCanCrop(true)
          }
        })
        .catch(() => {
          if (seq !== loadSeqRef.current) return
          setError('读取图片文件失败，请重新选择图片')
        })
        .finally(() => {
          if (seq === loadSeqRef.current) setLoadingSource(false)
        })
    } else {
      const resolvedUrl = resolveAssetUrl(source.url)
      if (!resolvedUrl) {
        setError('当前未设置可预览的头图地址')
        setLoadingSource(false)
        return
      }
      setFilenameBase('cover')

      if (!isSameOriginAssetUrl(source.url)) {
        setPreviewSrc(resolvedUrl)
        setCanCrop(false)
        setPreviewNotice('当前头图为跨域外链或预设地址，受浏览器跨域策略限制仅支持效果预览；如需框选裁剪请上传本地图片。')
        setLoadingSource(false)
        return
      }

      const controller = new AbortController()
      void fetch(resolvedUrl, { signal: controller.signal })
        .then(async (res) => {
          if (seq !== loadSeqRef.current) return
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          // Verify post-redirect URL is still same-origin before reading pixel data
          if (res.url && !isSameOriginAssetUrl(res.url)) {
            setPreviewSrc(resolvedUrl)
            setCanCrop(false)
            setPreviewNotice('图片重定向至跨域资源，已切换为仅效果预览模式。')
            return
          }
          const blob = await res.blob()
          if (seq !== loadSeqRef.current) return
          const gif = await detectGifBlob(blob)
          if (seq !== loadSeqRef.current) return
          const objUrl = URL.createObjectURL(blob)
          objectUrlRef.current = objUrl
          setPreviewSrc(objUrl)
          setSourceMime(preferredOutputMime(blob.type))
          setIsGif(gif)
          if (gif) {
            setCanCrop(false)
            setPreviewNotice('已识别同源 GIF 动图：将保留当前原图动效，不重复上传覆盖。')
          } else {
            setCanCrop(true)
          }
        })
        .catch((err) => {
          if (seq !== loadSeqRef.current || (err as { name?: string })?.name === 'AbortError') return
          setPreviewSrc(resolvedUrl)
          setCanCrop(false)
          setPreviewNotice('未能读取同源图片像素数据进行二次裁剪，当前仅支持效果预览。')
        })
        .finally(() => {
          if (seq === loadSeqRef.current) setLoadingSource(false)
        })

      return () => {
        controller.abort()
        revokeCurrentObjectUrl()
      }
    }

    return () => {
      revokeCurrentObjectUrl()
    }
  }, [open, source, defaultAspect, revokeCurrentObjectUrl])

  // Observe actual rendered <img> dimensions so pointer drag matches natural pixels accurately
  useEffect(() => {
    const imgEl = imgRef.current
    if (!imgEl || !previewSrc) return
    const syncSize = () => {
      const rect = imgEl.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setRenderedSize({ width: rect.width, height: rect.height })
      }
    }
    syncSize()
    const observer = new ResizeObserver(syncSize)
    observer.observe(imgEl)
    window.addEventListener('resize', syncSize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncSize)
    }
  }, [previewSrc, naturalSize])

  const handleImageLoad = () => {
    const imgEl = imgRef.current
    if (!imgEl) return
    const natW = imgEl.naturalWidth
    const natH = imgEl.naturalHeight
    if (natW <= 0 || natH <= 0) {
      setError('图片尺寸无效或尚未加载完成')
      return
    }
    setNaturalSize({ width: natW, height: natH })
    const rect = imgEl.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      setRenderedSize({ width: rect.width, height: rect.height })
    }
    const targetAspect = ASPECT_RATIO_MAP[aspectPreset]
    setCropRect(fitAspectCropRect(natW, natH, targetAspect))
  }

  const applyAspectPreset = (preset: AspectPreset) => {
    setAspectPreset(preset)
    if (!naturalSize) return
    setCropRect(fitAspectCropRect(naturalSize.width, naturalSize.height, ASPECT_RATIO_MAP[preset]))
  }

  // Draw live cropped region onto preview canvas (desktop & mobile) replicating HeroCover object-cover + scale(1.06)
  useEffect(() => {
    const imgEl = imgRef.current
    const canvas = previewViewport === 'desktop' ? desktopCanvasRef.current : mobileCanvasRef.current
    if (!canCrop || !imgEl || !canvas || !naturalSize || naturalSize.width <= 0 || naturalSize.height <= 0) {
      return
    }
    let pixelRect
    try {
      pixelRect = toNaturalPixelCrop(cropRect, naturalSize.width, naturalSize.height)
    } catch {
      return
    }
    const cw = previewViewport === 'desktop' ? 640 : 320
    const ch = previewViewport === 'desktop' ? 320 : 220
    if (canvas.width !== cw) canvas.width = cw
    if (canvas.height !== ch) canvas.height = ch
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#1e1742'
    ctx.fillRect(0, 0, cw, ch)

    const srcAspect = pixelRect.sw / pixelRect.sh
    const dstAspect = cw / ch
    let drawW = cw
    let drawH = ch
    let dx = 0
    let dy = 0
    if (srcAspect > dstAspect) {
      drawH = ch
      drawW = ch * srcAspect
      dx = (cw - drawW) / 2
    } else {
      drawW = cw
      drawH = cw / srcAspect
      dy = (ch - drawH) / 2
    }
    ctx.drawImage(
      imgEl,
      pixelRect.sx,
      pixelRect.sy,
      pixelRect.sw,
      pixelRect.sh,
      dx,
      dy,
      drawW,
      drawH
    )
  }, [canCrop, cropRect, naturalSize, previewViewport])

  const startPointerDrag = (
    e: React.PointerEvent<HTMLElement>,
    mode: 'move' | CropHandle
  ) => {
    if (!canCrop || submitting) return
    e.preventDefault()
    e.stopPropagation()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore if pointer capture is unsupported
    }
    dragRef.current = {
      pointerId: e.pointerId,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startRect: cropRect,
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const { dx, dy } = clientDeltaToNormalized(
      e.clientX - drag.startX,
      e.clientY - drag.startY,
      renderedSize.width,
      renderedSize.height
    )
    if (drag.mode === 'move') {
      setCropRect(moveCropRect(drag.startRect, dx, dy))
    } else {
      const natAspect = naturalSize && naturalSize.height > 0 ? naturalSize.width / naturalSize.height : 1
      setCropRect(
        resizeCropRectByHandle(drag.startRect, drag.mode, dx, dy, {
          aspect: ASPECT_RATIO_MAP[aspectPreset],
          naturalAspect: natAspect,
        })
      )
    }
  }

  const stopPointerDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null
    }
  }

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canCrop || submitting) return
    const step = 0.02
    const natAspect = naturalSize && naturalSize.height > 0 ? naturalSize.width / naturalSize.height : 1
    const resizeOpts = { aspect: ASPECT_RATIO_MAP[aspectPreset], naturalAspect: natAspect }

    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setCropRect((prev) =>
        e.shiftKey ? resizeCropRectByHandle(prev, 'e', -step, 0, resizeOpts) : moveCropRect(prev, -step, 0)
      )
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setCropRect((prev) =>
        e.shiftKey ? resizeCropRectByHandle(prev, 'e', step, 0, resizeOpts) : moveCropRect(prev, step, 0)
      )
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCropRect((prev) =>
        e.shiftKey ? resizeCropRectByHandle(prev, 's', 0, -step, resizeOpts) : moveCropRect(prev, 0, -step)
      )
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCropRect((prev) =>
        e.shiftKey ? resizeCropRectByHandle(prev, 's', 0, step, resizeOpts) : moveCropRect(prev, 0, step)
      )
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      setCropRect((prev) => resizeCropRectByHandle(prev, 'se', step, step, resizeOpts))
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault()
      setCropRect((prev) => resizeCropRectByHandle(prev, 'se', -step, -step, resizeOpts))
    }
  }

  const handleConfirm = async () => {
    if (!source || submitting) return
    setError(null)

    if (isGif) {
      if (source.kind === 'url') {
        onClose()
        return
      }
      if (source.file.size > MAX_COVER_UPLOAD_BYTES) {
        setError('GIF 原图超过 10 MiB 单图上限，请压缩后再上传')
        return
      }
      setSubmitting(true)
      try {
        await onConfirmFile(source.file)
        onClose()
      } catch (err) {
        setError(classifyUploadError(err).message)
      } finally {
        setSubmitting(false)
      }
      return
    }

    if (!canCrop) {
      onClose()
      return
    }

    const imgEl = imgRef.current
    if (!imgEl || !naturalSize || naturalSize.width <= 0 || naturalSize.height <= 0) {
      setError('图片尚未加载完成，请稍候再试')
      return
    }

    const encoderAdapter: CoverEncoderAdapter = {
      encode: (req) =>
        new Promise((resolve, reject) => {
          const canvas = document.createElement('canvas')
          canvas.width = req.outW
          canvas.height = req.outH
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            reject(new CoverCropError('ENCODE_FAILED', '浏览器无法创建 Canvas 2D 上下文'))
            return
          }
          if (req.backgroundColor) {
            ctx.fillStyle = req.backgroundColor
            ctx.fillRect(0, 0, req.outW, req.outH)
          }
          ctx.drawImage(
            imgEl,
            req.sx,
            req.sy,
            req.sw,
            req.sh,
            0,
            0,
            req.outW,
            req.outH
          )
          canvas.toBlob(
            (blob) => {
              resolve(blob)
            },
            req.mimeType,
            req.quality
          )
        }),
    }

    setSubmitting(true)
    try {
      const exported = await exportCroppedCover(
        {
          naturalWidth: naturalSize.width,
          naturalHeight: naturalSize.height,
          preferredMime: sourceMime,
          filenameBase,
        },
        cropRect,
        encoderAdapter
      )
      const blob = exported.blob as Blob
      const file = new File([blob], exported.filename, { type: exported.mimeType })
      await onConfirmFile(file)
      onClose()
    } catch (err) {
      setError(classifyUploadError(err).message)
    } finally {
      setSubmitting(false)
    }
  }

  if (!open || !source) return null

  const pixelInfo =
    naturalSize && canCrop
      ? (() => {
          try {
            return toNaturalPixelCrop(cropRect, naturalSize.width, naturalSize.height)
          } catch {
            return null
          }
        })()
      : null

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        onClick={() => {
          if (!submitting) onClose()
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="koharu-surface relative z-10 flex max-h-[calc(100dvh-1rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full max-w-5xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[hsl(var(--border))] px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Crop className="h-5 w-5 shrink-0 text-[hsl(var(--primary))]" />
            <h2 id={headingId} className="font-koharu-round truncate text-base font-bold sm:text-lg">
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body (scrollable on mobile) */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {loadingSource ? (
            <div className="flex h-64 items-center justify-center text-sm text-[hsl(var(--muted-foreground))]">
              正在加载并解析图片...
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left: Interactive Crop Stage */}
              <div className="space-y-3 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {canCrop && (
                      <>
                        {(
                          [
                            { id: 'desktop', label: '16:9 桌面横幅' },
                            { id: 'wide', label: '21:9 宽屏' },
                            { id: 'free', label: '自由框选' },
                          ] as const
                        ).map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyAspectPreset(preset.id)}
                            className={`rounded-full px-3 py-1 font-semibold transition ${
                              aspectPreset === preset.id
                                ? 'btn-shoka'
                                : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => applyAspectPreset(aspectPreset)}
                          className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-2.5 py-1 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          重置选区
                        </button>
                      </>
                    )}
                  </div>
                  {pixelInfo && (
                    <span className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      {pixelInfo.sw} × {pixelInfo.sh} px
                    </span>
                  )}
                </div>

                {previewNotice && (
                  <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                    {previewNotice}
                  </div>
                )}

                <div className="relative flex min-h-[220px] items-center justify-center overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-zinc-950/90 p-2 select-none">
                  {previewSrc ? (
                    <div
                      className={`relative inline-block max-w-full ${canCrop ? 'touch-none' : ''}`}
                      style={canCrop ? { touchAction: 'none' } : undefined}
                    >
                      <img
                        ref={imgRef}
                        src={previewSrc}
                        alt="头图原图"
                        onLoad={handleImageLoad}
                        draggable={false}
                        className="block max-h-[44vh] max-w-full object-contain"
                      />
                      {canCrop && naturalSize && (
                        <>
                          {/* Dim outside crop area */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 bg-black/45"
                            style={{
                              clipPath: `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${
                                cropRect.y * 100
                              }%, ${cropRect.x * 100}% ${cropRect.y * 100}%, ${
                                cropRect.x * 100
                              }% ${(cropRect.y + cropRect.height) * 100}%, ${
                                (cropRect.x + cropRect.width) * 100
                              }% ${(cropRect.y + cropRect.height) * 100}%, ${
                                (cropRect.x + cropRect.width) * 100
                              }% ${cropRect.y * 100}%, 0% ${cropRect.y * 100}%)`,
                            }}
                          />
                          {/* Draggable & keyboard-accessible crop frame */}
                          <div
                            role="slider"
                            tabIndex={0}
                            aria-label="头图裁剪框，使用方向键移动，Shift+方向键或 +/- 缩放"
                            aria-valuetext={
                              pixelInfo
                                ? `宽 ${pixelInfo.sw} 高 ${pixelInfo.sh}`
                                : '已选区'
                            }
                            onKeyDown={handleStageKeyDown}
                            onPointerDown={(e) => startPointerDrag(e, 'move')}
                            onPointerMove={handlePointerMove}
                            onPointerUp={stopPointerDrag}
                            onPointerCancel={stopPointerDrag}
                            onLostPointerCapture={stopPointerDrag}
                            style={{
                              left: `${cropRect.x * 100}%`,
                              top: `${cropRect.y * 100}%`,
                              width: `${cropRect.width * 100}%`,
                              height: `${cropRect.height * 100}%`,
                              touchAction: 'none',
                            }}
                            className="absolute cursor-move border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)] focus:outline-2 focus:outline-[hsl(var(--primary))]"
                          >
                            {/* Rule of thirds grid */}
                            <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                              <div className="border-r border-b border-white/25" />
                              <div className="border-r border-b border-white/25" />
                              <div className="border-b border-white/25" />
                              <div className="border-r border-b border-white/25" />
                              <div className="border-r border-b border-white/25" />
                              <div className="border-b border-white/25" />
                              <div className="border-r border-white/25" />
                              <div className="border-r border-white/25" />
                              <div />
                            </div>

                            {CROP_HANDLES.map((h) => (
                              <button
                                key={h.id}
                                type="button"
                                tabIndex={-1}
                                aria-label={`调整${h.label}裁剪边界`}
                                onPointerDown={(e) => startPointerDrag(e, h.id)}
                                onPointerMove={handlePointerMove}
                                onPointerUp={stopPointerDrag}
                                onPointerCancel={stopPointerDrag}
                                onLostPointerCapture={stopPointerDrag}
                                style={{ touchAction: 'none' }}
                                className={`absolute h-4 w-4 rounded-full border-2 border-[hsl(var(--primary))] bg-white shadow ${h.posCls} ${h.cursorCls}`}
                              />
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-white/70">暂无图片预览</span>
                  )}
                </div>

                {canCrop && (
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    提示：拖拽边框或圆点调整构图；支持键盘方向键移动选区、Shift+方向键或 +/- 缩放。
                  </p>
                )}
              </div>

              {/* Right: Dual Live HeroCover Preview */}
              <div className="space-y-3 lg:col-span-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold">
                    <Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                    真实头图效果预览
                  </span>
                  <div className="flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setPreviewViewport('desktop')}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition ${
                        previewViewport === 'desktop'
                          ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                          : 'text-[hsl(var(--muted-foreground))]'
                      }`}
                    >
                      <Monitor className="h-3 w-3" />
                      桌面横幅
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewViewport('mobile')}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition ${
                        previewViewport === 'mobile'
                          ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs'
                          : 'text-[hsl(var(--muted-foreground))]'
                      }`}
                    >
                      <Smartphone className="h-3 w-3" />
                      手机横幅
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] p-3">
                  <div
                    className={`cover-hero relative mx-auto h-auto overflow-hidden rounded-xl bg-[#1e1742] ${
                      previewViewport === 'desktop'
                        ? 'min-h-[200px] w-full'
                        : 'min-h-[195px] w-[260px] max-w-full'
                    }`}
                  >
                    <div className="absolute inset-0 z-0 overflow-hidden bg-[#1e1742]">
                      {canCrop ? (
                        <canvas
                          ref={
                            previewViewport === 'desktop'
                              ? desktopCanvasRef
                              : mobileCanvasRef
                          }
                          className="h-full w-full object-cover"
                          style={{ transform: 'scale(1.06)' }}
                        />
                      ) : previewSrc ? (
                        <img
                          src={previewSrc}
                          alt=""
                          className="h-full w-full object-cover"
                          style={{ transform: 'scale(1.06)' }}
                        />
                      ) : null}
                    </div>
                    <div className="cover-scrim absolute inset-0 z-[1]" />
                    <div className="relative z-[5] mx-auto flex w-full flex-col items-center justify-center px-4 pt-10 pb-12 text-center text-white">
                      <h3 className="cover-title-shadow font-koharu-round line-clamp-2 text-lg font-extrabold tracking-wider sm:text-xl">
                        {previewTitle}
                      </h3>
                      <p className="shadow-text mt-1.5 line-clamp-2 text-xs text-white/90">
                        {previewSubtitle}
                      </p>
                    </div>
                    <WaveSvg />
                  </div>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300"
            >
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[hsl(var(--border))] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-full bg-[hsl(var(--muted))] px-4 py-2 text-xs font-semibold text-[hsl(var(--foreground))] hover:opacity-85 disabled:opacity-40"
          >
            取消
          </button>
          {source.kind === 'url' && onUseOriginalUrl && (
            <button
              type="button"
              disabled={submitting || loadingSource}
              onClick={() => {
                onUseOriginalUrl(source.url)
                onClose()
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--primary)/0.45)] bg-[hsl(var(--primary)/0.1)] px-4 py-2 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.18)] disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" />
              {isGif ? '直接使用原图（保留动效）' : '直接使用原图'}
            </button>
          )}
          {isGif && source.kind === 'url' ? (
            !onUseOriginalUrl ? (
              <button
                type="button"
                onClick={onClose}
                className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold"
              >
                <Check className="h-3.5 w-3.5" />
                关闭预览（保留当前原图）
              </button>
            ) : null
          ) : (
            <button
              type="button"
              disabled={
                submitting ||
                loadingSource ||
                (isGif && source.kind === 'file' && source.file.size > MAX_COVER_UPLOAD_BYTES)
              }
              onClick={() => void handleConfirm()}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              {submitting
                ? '正在处理上传...'
                : isGif
                  ? '确认上传原图（保留动效）'
                  : canCrop
                    ? '确认裁剪并上传'
                    : '完成预览'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
