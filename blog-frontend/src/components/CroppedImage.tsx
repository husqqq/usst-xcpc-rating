import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { resolveAssetUrl } from '../api'
import {
  computeCroppedImageLayout,
  parseCoverCrop,
  type NormalizedCropRect,
} from '../utils/coverCrop'

export interface CroppedImageProps {
  /** Raw cover URL (may contain `#crop=x,y,w,h` metadata). */
  rawUrl?: string | null
  /** Explicit image src override (e.g. ObjectURL or already-resolved preset URL). */
  srcOverride?: string | null
  /** Explicit crop rectangle override (used for live interactive preview). */
  cropRect?: NormalizedCropRect | null
  alt?: string
  loading?: 'lazy' | 'eager'
  /** Additional scale multiplier (e.g. 1.06 for HeroCover parallax bleed). */
  extraScale?: number
  /** Vertical parallax offset in pixels (for HeroCover). */
  translateY?: number
  className?: string
  imgClassName?: string
}

export function CroppedImage({
  rawUrl,
  srcOverride,
  cropRect,
  alt = '',
  loading,
  extraScale = 1,
  translateY = 0,
  className = '',
  imgClassName = '',
}: CroppedImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const [natSize, setNatSize] = useState<{ width: number; height: number } | null>(null)

  const src = srcOverride ?? resolveAssetUrl(rawUrl) ?? ''
  const effectiveCrop = cropRect !== undefined ? cropRect : parseCoverCrop(rawUrl)

  useEffect(() => {
    setNatSize(null)
  }, [src])

  useLayoutEffect(() => {
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNatSize({ width: img.naturalWidth, height: img.naturalHeight })
    }
  }, [src])

  useEffect(() => {
    const el = containerRef.current
    if (!el || !effectiveCrop) return
    const sync = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setBoxSize((prev) =>
          Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
            ? prev
            : { width: rect.width, height: rect.height }
        )
      }
    }
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [Boolean(effectiveCrop)])

  const layout =
    effectiveCrop && natSize && boxSize.width > 0 && boxSize.height > 0
      ? computeCroppedImageLayout(
          effectiveCrop,
          natSize.width,
          natSize.height,
          boxSize.width,
          boxSize.height
        )
      : null

  const wrapperTransform: CSSProperties | undefined =
    translateY !== 0 || extraScale !== 1
      ? {
          transform: `translate3d(0, ${Math.round(translateY)}px, 0) scale(${extraScale})`,
        }
      : undefined

  if (!src) return null

  // Exact non-destructive crop placement once image natural dimensions and box dimensions are known
  if (effectiveCrop && layout) {
    return (
      <div
        ref={containerRef}
        className={`relative h-full w-full overflow-hidden ${className}`}
        style={wrapperTransform}
      >
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          loading={loading}
          onLoad={(e) => {
            const target = e.currentTarget
            if (target.naturalWidth > 0 && target.naturalHeight > 0) {
              setNatSize({ width: target.naturalWidth, height: target.naturalHeight })
            }
          }}
          className={`pointer-events-none absolute max-w-none select-none ${imgClassName}`}
          style={{
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            left: `${layout.left}px`,
            top: `${layout.top}px`,
          }}
        />
      </div>
    )
  }

  // Fallback before naturalWidth loads, or when no crop metadata is set
  const focalPosition = effectiveCrop
    ? `${((effectiveCrop.x + effectiveCrop.width / 2) * 100).toFixed(2)}% ${((effectiveCrop.y + effectiveCrop.height / 2) * 100).toFixed(2)}%`
    : undefined

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden ${className}`}
      style={wrapperTransform}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        loading={loading}
        onLoad={(e) => {
          const target = e.currentTarget
          if (target.naturalWidth > 0 && target.naturalHeight > 0) {
            setNatSize({ width: target.naturalWidth, height: target.naturalHeight })
          }
        }}
        className={`h-full w-full object-cover ${imgClassName}`}
        style={focalPosition ? { objectPosition: focalPosition } : undefined}
      />
    </div>
  )
}
