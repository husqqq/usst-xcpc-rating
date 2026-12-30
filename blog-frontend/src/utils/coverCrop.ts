import {
  isSameOriginAssetUrl,
  resolveAssetUrlWithEnv,
  stripCoverCropFragment,
  type AssetUrlEnv,
} from './assetUrl.ts'

export { isSameOriginAssetUrl, resolveAssetUrlWithEnv, stripCoverCropFragment }
export type { AssetUrlEnv }

export const MAX_COVER_UPLOAD_BYTES = 10 * 1024 * 1024
export const MAX_COVER_OUTPUT_DIM = 2400
export const MAX_COVER_OUTPUT_PIXELS = 4_000_000
export const COVER_FALLBACK_BG = '#1e1742'
export const COVER_JPEG_QUALITIES = [0.92, 0.85, 0.78, 0.70] as const

export type SupportedCoverOutputMime = 'image/jpeg' | 'image/png' | 'image/webp'
export const SUPPORTED_COVER_OUTPUT_MIMES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
])

export type CoverCropErrorCode =
  | 'INVALID_SOURCE'
  | 'ENCODE_FAILED'
  | 'NULL_BLOB'
  | 'UNSUPPORTED_MIME'
  | 'SIZE_LIMIT_EXCEEDED'

export class CoverCropError extends Error {
  readonly code: CoverCropErrorCode
  constructor(code: CoverCropErrorCode, message: string) {
    super(message)
    this.name = 'CoverCropError'
    this.code = code
  }
}

export interface NormalizedCropRect {
  x: number
  y: number
  width: number
  height: number
}

export interface CroppedImageLayout {
  width: number
  height: number
  left: number
  top: number
}

const CROP_FRAGMENT_RE =
  /#crop=(0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/

export function parseCoverCrop(rawUrl: string | null | undefined): NormalizedCropRect | null {
  const trimmed = rawUrl?.trim()
  if (!trimmed) return null
  const match = CROP_FRAGMENT_RE.exec(trimmed)
  if (!match) return null
  const x = Number(match[1])
  const y = Number(match[2])
  const width = Number(match[3])
  const height = Number(match[4])
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    x < 0 ||
    x >= 1 ||
    y < 0 ||
    y >= 1 ||
    width < 0.05 ||
    width > 1 ||
    height < 0.05 ||
    height > 1 ||
    x + width > 1.0005 ||
    y + height > 1.0005
  ) {
    return null
  }
  return clampCropRect({ x, y, width, height })
}

export function stripCoverCrop(rawUrl: string | null | undefined): string {
  return stripCoverCropFragment(rawUrl)
}

export function isFullImageCrop(rect: NormalizedCropRect | null | undefined): boolean {
  if (!rect) return true
  return rect.x <= 0.0005 && rect.y <= 0.0005 && rect.width >= 0.9995 && rect.height >= 0.9995
}

function formatCropNum(v: number): string {
  const clamped = Math.min(1, Math.max(0, v))
  const fixed = clamped.toFixed(4)
  return fixed.replace(/\.?0+$/, '') || '0'
}

export function withCoverCrop(
  rawUrl: string,
  rect: NormalizedCropRect | null | undefined
): string {
  const base = stripCoverCropFragment(rawUrl)
  if (!base) return ''
  if (!rect || isFullImageCrop(rect)) return base
  const clamped = clampCropRect(rect)
  if (isFullImageCrop(clamped)) return base
  return `${base}#crop=${formatCropNum(clamped.x)},${formatCropNum(clamped.y)},${formatCropNum(clamped.width)},${formatCropNum(clamped.height)}`
}

/**
 * Computes exact rendered image dimensions and offsets inside an overflow-hidden
 * container so the normalized `crop` rectangle covers 100% of the container
 * without letterboxing, centered on the crop box and clamped within image bounds.
 */
export function computeCroppedImageLayout(
  crop: NormalizedCropRect,
  naturalWidth: number,
  naturalHeight: number,
  boxWidth: number,
  boxHeight: number
): CroppedImageLayout | null {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(boxWidth) ||
    !Number.isFinite(boxHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    boxWidth <= 0 ||
    boxHeight <= 0
  ) {
    return null
  }
  const safe = clampCropRect(crop)
  const cropW = safe.width * naturalWidth
  const cropH = safe.height * naturalHeight
  const cropAspect = cropW / cropH
  const boxAspect = boxWidth / boxHeight
  const natAspect = naturalWidth / naturalHeight

  let width: number
  let height: number
  if (cropAspect >= boxAspect) {
    height = boxHeight / safe.height
    width = height * natAspect
  } else {
    width = boxWidth / safe.width
    height = width / natAspect
  }

  // Guard against floating-point undershoot leaving a 1px seam
  if (width < boxWidth) {
    width = boxWidth
    height = width / natAspect
  }
  if (height < boxHeight) {
    height = boxHeight
    width = height * natAspect
  }

  const cx = safe.x + safe.width / 2
  const cy = safe.y + safe.height / 2
  const rawLeft = boxWidth / 2 - cx * width
  const rawTop = boxHeight / 2 - cy * height
  const left = Math.min(0, Math.max(boxWidth - width, rawLeft))
  const top = Math.min(0, Math.max(boxHeight - height, rawTop))
  return { width, height, left, top }
}

export interface PixelCropRect {
  sx: number
  sy: number
  sw: number
  sh: number
}

export type CropHandle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'

export function isGifMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false
  // GIF87a or GIF89a
  return (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
}

export async function detectGifBlob(
  blob: { slice: (start?: number, end?: number) => { arrayBuffer: () => Promise<ArrayBuffer> } }
): Promise<boolean> {
  const buf = await blob.slice(0, 6).arrayBuffer()
  return isGifMagicBytes(new Uint8Array(buf))
}

export function clampCropRect(rect: NormalizedCropRect, minSize = 0.05): NormalizedCropRect {
  const safeMin = Math.min(1, Math.max(0.01, minSize))
  const width = Math.min(1, Math.max(safeMin, Number.isFinite(rect.width) ? rect.width : 1))
  const height = Math.min(1, Math.max(safeMin, Number.isFinite(rect.height) ? rect.height : 1))
  const x = Math.min(1 - width, Math.max(0, Number.isFinite(rect.x) ? rect.x : 0))
  const y = Math.min(1 - height, Math.max(0, Number.isFinite(rect.y) ? rect.y : 0))
  return { x, y, width, height }
}

export function fitAspectCropRect(
  naturalWidth: number,
  naturalHeight: number,
  targetAspect: number | null
): NormalizedCropRect {
  if (
    !targetAspect ||
    !Number.isFinite(targetAspect) ||
    targetAspect <= 0 ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { x: 0, y: 0, width: 1, height: 1 }
  }
  const imgAspect = naturalWidth / naturalHeight
  if (imgAspect > targetAspect) {
    const width = Math.min(1, Math.max(0.05, targetAspect / imgAspect))
    return clampCropRect({
      x: (1 - width) / 2,
      y: 0,
      width,
      height: 1,
    })
  }
  const height = Math.min(1, Math.max(0.05, imgAspect / targetAspect))
  return clampCropRect({
    x: 0,
    y: (1 - height) / 2,
    width: 1,
    height,
  })
}

export function moveCropRect(rect: NormalizedCropRect, dx: number, dy: number): NormalizedCropRect {
  const clamped = clampCropRect(rect)
  return {
    x: Math.min(1 - clamped.width, Math.max(0, clamped.x + dx)),
    y: Math.min(1 - clamped.height, Math.max(0, clamped.y + dy)),
    width: clamped.width,
    height: clamped.height,
  }
}

export function clientDeltaToNormalized(
  dxPx: number,
  dyPx: number,
  renderedWidth: number,
  renderedHeight: number
): { dx: number; dy: number } {
  if (renderedWidth <= 0 || renderedHeight <= 0) return { dx: 0, dy: 0 }
  return {
    dx: dxPx / renderedWidth,
    dy: dyPx / renderedHeight,
  }
}

export function resizeCropRectByHandle(
  rect: NormalizedCropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  options: {
    aspect?: number | null
    naturalAspect?: number
    minSize?: number
  } = {}
): NormalizedCropRect {
  const minSize = Math.min(0.5, Math.max(0.02, options.minSize ?? 0.05))
  const cur = clampCropRect(rect, minSize)
  const right0 = cur.x + cur.width
  const bottom0 = cur.y + cur.height

  const naturalAspect =
    options.naturalAspect && options.naturalAspect > 0 ? options.naturalAspect : 1
  const normAspect =
    options.aspect && options.aspect > 0 ? options.aspect / naturalAspect : null

  if (!normAspect) {
    let left = cur.x
    let top = cur.y
    let right = right0
    let bottom = bottom0

    if (handle.includes('w')) left = Math.min(right - minSize, Math.max(0, cur.x + dx))
    if (handle.includes('e')) right = Math.max(left + minSize, Math.min(1, right0 + dx))
    if (handle.includes('n')) top = Math.min(bottom - minSize, Math.max(0, cur.y + dy))
    if (handle.includes('s')) bottom = Math.max(top + minSize, Math.min(1, bottom0 + dy))

    return clampCropRect(
      {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      },
      minSize
    )
  }

  // Aspect-locked resize
  const minW = Math.max(minSize, minSize * normAspect)
  const minH = minW / normAspect

  if (handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se') {
    const anchorX = handle.includes('w') ? right0 : cur.x
    const anchorY = handle.includes('n') ? bottom0 : cur.y
    const signX = handle.includes('w') ? -1 : 1
    const signY = handle.includes('n') ? -1 : 1

    const candW = Math.max(minW, cur.width + signX * dx)
    const candH = Math.max(minH, cur.height + signY * dy)
    const maxW = handle.includes('w') ? anchorX : 1 - anchorX
    const maxH = handle.includes('n') ? anchorY : 1 - anchorY

    const useWidth = Math.abs(dx) >= Math.abs(dy)
    let w = useWidth ? candW : candH * normAspect
    const maxAllowedW = Math.min(maxW, maxH * normAspect)
    w = Math.min(maxAllowedW, Math.max(minW, w))
    const h = w / normAspect

    const x = handle.includes('w') ? anchorX - w : anchorX
    const y = handle.includes('n') ? anchorY - h : anchorY
    return clampCropRect({ x, y, width: w, height: h }, minSize)
  }

  // Edge handle with aspect lock: adjust perpendicular axis symmetrically
  const centerX = cur.x + cur.width / 2
  const centerY = cur.y + cur.height / 2

  if (handle === 'e' || handle === 'w') {
    const anchorX = handle === 'w' ? right0 : cur.x
    const maxWByX = handle === 'w' ? anchorX : 1 - anchorX
    const maxHByCenter = Math.min(centerY, 1 - centerY) * 2
    const maxW = Math.min(maxWByX, maxHByCenter * normAspect)
    const rawW = cur.width + (handle === 'w' ? -dx : dx)
    const w = Math.min(maxW, Math.max(minW, rawW))
    const h = w / normAspect
    const x = handle === 'w' ? anchorX - w : anchorX
    const y = Math.min(1 - h, Math.max(0, centerY - h / 2))
    return clampCropRect({ x, y, width: w, height: h }, minSize)
  }

  const anchorY = handle === 'n' ? bottom0 : cur.y
  const maxHByY = handle === 'n' ? anchorY : 1 - anchorY
  const maxWByCenter = Math.min(centerX, 1 - centerX) * 2
  const maxH = Math.min(maxHByY, maxWByCenter / normAspect)
  const rawH = cur.height + (handle === 'n' ? -dy : dy)
  const h = Math.min(maxH, Math.max(minH, rawH))
  const w = h * normAspect
  const x = Math.min(1 - w, Math.max(0, centerX - w / 2))
  const y = handle === 'n' ? anchorY - h : anchorY
  return clampCropRect({ x, y, width: w, height: h }, minSize)
}

export function toNaturalPixelCrop(
  rect: NormalizedCropRect,
  naturalWidth: number,
  naturalHeight: number
): PixelCropRect {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    throw new CoverCropError('INVALID_SOURCE', '图片尚未加载完成或尺寸无效')
  }
  const clamped = clampCropRect(rect, 0.01)
  const sx = Math.max(0, Math.min(naturalWidth - 1, Math.round(clamped.x * naturalWidth)))
  const sy = Math.max(0, Math.min(naturalHeight - 1, Math.round(clamped.y * naturalHeight)))
  const sw = Math.max(1, Math.min(naturalWidth - sx, Math.round(clamped.width * naturalWidth)))
  const sh = Math.max(1, Math.min(naturalHeight - sy, Math.round(clamped.height * naturalHeight)))
  return { sx, sy, sw, sh }
}

export function computeOutputDimensions(
  cropWidth: number,
  cropHeight: number
): { outW: number; outH: number } {
  if (
    !Number.isFinite(cropWidth) ||
    !Number.isFinite(cropHeight) ||
    cropWidth <= 0 ||
    cropHeight <= 0
  ) {
    throw new CoverCropError('INVALID_SOURCE', '裁剪尺寸无效')
  }

  let scale = 1
  if (cropWidth > MAX_COVER_OUTPUT_DIM) {
    scale = Math.min(scale, MAX_COVER_OUTPUT_DIM / cropWidth)
  }
  if (cropHeight > MAX_COVER_OUTPUT_DIM) {
    scale = Math.min(scale, MAX_COVER_OUTPUT_DIM / cropHeight)
  }

  let outW = Math.max(1, Math.floor(cropWidth * scale))
  let outH = Math.max(1, Math.floor(cropHeight * scale))

  if (outW * outH > MAX_COVER_OUTPUT_PIXELS) {
    const pixelScale = Math.sqrt(MAX_COVER_OUTPUT_PIXELS / (outW * outH))
    outW = Math.max(1, Math.floor(outW * pixelScale))
    outH = Math.max(1, Math.floor(outH * pixelScale))
    while (outW * outH > MAX_COVER_OUTPUT_PIXELS && (outW > 1 || outH > 1)) {
      if (outW >= outH && outW > 1) outW -= 1
      else if (outH > 1) outH -= 1
    }
  }

  return { outW, outH }
}

export function mimeExtension(mimeType: string): 'jpg' | 'png' | 'webp' {
  if (mimeType === 'image/png') return 'png'
  if (mimeType === 'image/webp') return 'webp'
  return 'jpg'
}

export function buildCoverFilename(base: string | undefined, mimeType: string): string {
  const cleanBase = (base || 'cover').replace(/\.[^.]+$/, '').trim() || 'cover'
  return `${cleanBase}.${mimeExtension(mimeType)}`
}

export interface CoverSourceMeta {
  naturalWidth: number
  naturalHeight: number
  preferredMime?: SupportedCoverOutputMime
  filenameBase?: string
}

export interface EncodeRequest {
  sx: number
  sy: number
  sw: number
  sh: number
  outW: number
  outH: number
  mimeType: SupportedCoverOutputMime
  quality?: number
  backgroundColor?: string
}

export interface EncodedBlobLike {
  size: number
  type: string
  arrayBuffer?: () => Promise<ArrayBuffer>
}

export interface CoverEncoderAdapter {
  encode: (req: EncodeRequest) => Promise<EncodedBlobLike | null>
}

export interface ExportCroppedCoverResult {
  blob: EncodedBlobLike
  filename: string
  mimeType: SupportedCoverOutputMime
  outW: number
  outH: number
  quality?: number
}

async function runEncodeAttempt(
  encoderAdapter: CoverEncoderAdapter,
  req: EncodeRequest
): Promise<EncodedBlobLike> {
  let blob: EncodedBlobLike | null
  try {
    blob = await encoderAdapter.encode(req)
  } catch (err) {
    if (err instanceof CoverCropError) throw err
    const msg = err instanceof Error ? err.message : '图片编码失败'
    throw new CoverCropError('ENCODE_FAILED', msg)
  }
  if (blob === null) {
    throw new CoverCropError('NULL_BLOB', '浏览器未能生成裁剪图片数据，请重试或更换图片')
  }
  if (!SUPPORTED_COVER_OUTPUT_MIMES.has(blob.type)) {
    throw new CoverCropError('UNSUPPORTED_MIME', `不支持的导出图片格式: ${blob.type || 'unknown'}`)
  }
  return blob
}

export async function exportCroppedCover(
  source: CoverSourceMeta,
  crop: NormalizedCropRect,
  encoderAdapter: CoverEncoderAdapter
): Promise<ExportCroppedCoverResult> {
  const { sx, sy, sw, sh } = toNaturalPixelCrop(crop, source.naturalWidth, source.naturalHeight)
  const { outW, outH } = computeOutputDimensions(sw, sh)

  if (source.preferredMime === 'image/png' || source.preferredMime === 'image/webp') {
    const quality = source.preferredMime === 'image/webp' ? 0.92 : undefined
    const blob = await runEncodeAttempt(encoderAdapter, {
      sx,
      sy,
      sw,
      sh,
      outW,
      outH,
      mimeType: source.preferredMime,
      quality,
    })
    if (blob.size <= MAX_COVER_UPLOAD_BYTES) {
      return {
        blob,
        filename: buildCoverFilename(source.filenameBase, blob.type),
        mimeType: blob.type as SupportedCoverOutputMime,
        outW,
        outH,
        quality,
      }
    }
  }

  for (const quality of COVER_JPEG_QUALITIES) {
    const blob = await runEncodeAttempt(encoderAdapter, {
      sx,
      sy,
      sw,
      sh,
      outW,
      outH,
      mimeType: 'image/jpeg',
      quality,
      backgroundColor: COVER_FALLBACK_BG,
    })
    if (blob.size <= MAX_COVER_UPLOAD_BYTES) {
      return {
        blob,
        filename: buildCoverFilename(source.filenameBase, blob.type),
        mimeType: blob.type as SupportedCoverOutputMime,
        outW,
        outH,
        quality,
      }
    }
  }

  throw new CoverCropError(
    'SIZE_LIMIT_EXCEEDED',
    '裁剪导出图片仍超过 10 MiB 上限，请缩小框选范围或更换图片'
  )
}
