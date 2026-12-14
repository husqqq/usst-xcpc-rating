import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { resolveAvatarUrl } from '../utils/avatar'
import { getMemberDisplayTier } from '../utils/colors'

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

interface UserAvatarProps {
  name: string
  avatarUrl?: string | null
  rating?: number | null
  isActive?: boolean
  size?: AvatarSize
  editable?: boolean
  uploading?: boolean
  onSelectFile?: (file: File) => void
  className?: string
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'h-6 w-6 text-[11px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-[72px] w-[72px] text-2xl',
}

function getInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  // For Chinese names (2-4 chars), showing the last character feels friendly & clean; for ASCII use first letter.
  if (/^[\u4e00-\u9fff]{2,4}$/.test(trimmed)) {
    return trimmed.slice(-1)
  }
  return trimmed.slice(0, 1).toUpperCase()
}

export function UserAvatar({
  name,
  avatarUrl,
  rating = null,
  isActive = true,
  size = 'sm',
  editable = false,
  uploading = false,
  onSelectFile,
  className = '',
}: UserAvatarProps) {
  const resolved = resolveAvatarUrl(avatarUrl)
  const [imgFailed, setImgFailed] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setImgFailed(false)
  }, [resolved])

  const tier = getMemberDisplayTier(rating, isActive)
  const showImage = Boolean(resolved && !imgFailed)
  const sizeCls = SIZE_CLASSES[size]

  const avatarNode = (
    <span
      className={`relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full ring-1 ${
        isActive ? 'ring-black/[0.08]' : 'ring-[#8E4A65]/35'
      } ${showImage ? 'bg-[#F5F5F7]' : ''} ${sizeCls} ${className}`}
      style={
        showImage
          ? undefined
          : {
              backgroundColor: isActive ? '#F2F3F5' : '#F9EFF3',
              color: tier.color,
            }
      }
    >
      {showImage ? (
        <img
          src={resolved!}
          alt={`${name} 头像`}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="font-semibold leading-none">{getInitial(name)}</span>
      )}
    </span>
  )

  if (!editable || !onSelectFile) {
    return avatarNode
  }

  return (
    <div className="relative inline-flex shrink-0">
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        title="点击上传或更换头像"
        aria-label={`为 ${name} 上传或更换头像`}
        className="group relative inline-flex rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3] disabled:opacity-60"
      >
        {avatarNode}
        <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100">
          <Camera className={size === 'xl' ? 'h-5 w-5' : 'h-3.5 w-3.5'} />
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) onSelectFile(f)
        }}
      />
    </div>
  )
}
