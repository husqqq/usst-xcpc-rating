const BASE_PREFIX = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')

/** Resolve a backend `/api/avatars/...` path so it works both at `/` and `/rating/`. */
export function resolveAvatarUrl(avatarUrl?: string | null): string | null {
  if (!avatarUrl) return null
  if (/^https?:\/\//i.test(avatarUrl) || avatarUrl.startsWith('data:')) {
    return avatarUrl
  }
  const normalized = avatarUrl.startsWith('/') ? avatarUrl : `/${avatarUrl}`
  if (BASE_PREFIX && normalized.startsWith(`${BASE_PREFIX}/`)) {
    return normalized
  }
  return `${BASE_PREFIX}${normalized}`
}

/**
 * Center-crop and resize a user-selected photo to a crisp 256x256 square WebP/JPEG blob.
 * Keeps uploads tiny (~15-35 KB) and automatically strips EXIF metadata.
 */
export async function prepareAvatarFile(file: File, targetSize = 256): Promise<File> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（JPG / PNG / WebP）')
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('原图不能超过 15 MB')
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('无法读取该图片，请换一张 JPG/PNG/WebP 照片'))
      el.src = objectUrl
    })

    const srcW = img.naturalWidth || img.width
    const srcH = img.naturalHeight || img.height
    if (!srcW || !srcH) {
      throw new Error('图片尺寸无效')
    }

    const side = Math.min(srcW, srcH)
    const sx = Math.floor((srcW - side) / 2)
    const sy = Math.floor((srcH - side) / 2)

    const canvas = document.createElement('canvas')
    canvas.width = targetSize
    canvas.height = targetSize
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('浏览器不支持图片处理')
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize)

    const toBlob = (mime: string, quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality))

    let blob = await toBlob('image/webp', 0.88)
    let ext = 'webp'
    if (!blob || blob.type !== 'image/webp') {
      blob = await toBlob('image/jpeg', 0.9)
      ext = 'jpg'
    }
    if (!blob) {
      throw new Error('图片压缩失败，请重试')
    }
    return new File([blob], `avatar.${ext}`, { type: blob.type })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
