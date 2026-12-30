import type { ReactNode } from 'react'
import { ExternalLink, Music, Star, Tv } from 'lucide-react'
import { resolveAssetUrl } from '../api'
import type { BangumiItem, PlaylistItem } from '../types'

export interface PlaylistGridProps {
  songs: PlaylistItem[]
  onPlayTrack: (songs: PlaylistItem[], index: number) => void
}

export function PlaylistGrid({ songs, onPlayTrack }: PlaylistGridProps) {
  if (!songs.length) return null
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {songs.map((song, i) => {
        const trackCover = resolveAssetUrl(song.cover_url)
        return (
          <button
            type="button"
            key={song.id || i}
            onClick={() => onPlayTrack(songs, i)}
            className="flex cursor-pointer items-center gap-3.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3.5 text-left transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
          >
            {trackCover ? (
              <img
                src={trackCover}
                alt={song.title}
                className="h-12 w-12 shrink-0 rounded-xl object-cover shadow-sm"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-white shadow-sm">
                <Music className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{song.title}</p>
              <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                {song.artist || 'USST XCPC'}
              </p>
              {song.note && (
                <p className="mt-0.5 truncate text-xs text-[hsl(var(--primary))]">{song.note}</p>
              )}
            </div>
          </button>
        )
      })}
    </div>
  )
}

export interface BangumiGridProps {
  items: BangumiItem[]
  emptyMessage?: string
  emptyAction?: ReactNode
}

function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const trimmed = url.trim()
  return /^https?:\/\//i.test(trimmed) ? trimmed : null
}

function statusLabel(status: BangumiItem['status']): string {
  switch (status) {
    case 'watching':
      return '在看'
    case 'watched':
      return '看过'
    default:
      return '想看'
  }
}

export function BangumiGrid({
  items,
  emptyMessage = '还没有添加追番记录',
  emptyAction,
}: BangumiGridProps) {
  if (!items.length) {
    return (
      <div className="py-12 text-center text-sm text-[hsl(var(--muted-foreground))]">
        <p>{emptyMessage}</p>
        {emptyAction && <div className="mt-4">{emptyAction}</div>}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {items.map((item) => {
        const coverSrc = resolveAssetUrl(item.cover_url)
        const externalHref = safeExternalUrl(item.bangumi_url)
        return (
          <div
            key={item.id}
            className="flex gap-3.5 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 transition hover:-translate-y-0.5 hover:border-[hsl(var(--primary)/0.45)]"
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={item.title}
                className="h-24 w-[4.5rem] shrink-0 rounded-lg object-cover"
              />
            ) : (
              <div className="flex h-24 w-[4.5rem] shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#ed6ea0]/25 to-[#60a5fa]/25 text-[hsl(var(--primary))]">
                <Tv className="h-6 w-6" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h3 className="truncate font-bold">{item.title}</h3>
                  {externalHref && (
                    <a
                      href={externalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="前往番剧链接"
                      aria-label={`打开 ${item.title} 外部链接`}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-600 dark:text-amber-300">
                  <Star className="h-3 w-3 fill-current" />
                  {item.score}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 font-medium text-[hsl(var(--primary))]">
                  {statusLabel(item.status)}
                </span>
                {item.progress && <span>进度：{item.progress}</span>}
              </div>
              {item.tags && item.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {item.tags.slice(0, 4).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px] text-[hsl(var(--muted-foreground))]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
              {item.comment && (
                <p className="line-clamp-2 text-xs text-[hsl(var(--muted-foreground))]">
                  {item.comment}
                </p>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
