import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Globe,
  Heart,
  Image as ImageIcon,
  Lock,
  MessageSquareHeart,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import type { BlogMoment, BlogMomentListResponse, MomentVisibility } from '../types'
import { classifyUploadError, createScopedBusyTracker } from '../utils/uploadGuard'
import { ImageLightbox } from './ImageLightbox'
import { usePage, useRequest } from './Pagination'
import { formatDateTime } from './PostCard'

export const MOMENT_MOODS = [
  '✨ 元气满满',
  '🎯 补题中',
  '🎉 AC 开心',
  '🌙 深夜思考',
  '🍵 摸鱼喝茶',
] as const

export interface UseMomentsFeedOptions {
  author?: string
  mine?: boolean
  includePrivate?: boolean
  pageSize?: number
}

export interface UseMomentsFeedResult {
  data: BlogMomentListResponse | undefined
  moments: BlogMoment[]
  loading: boolean
  listError: string | null | undefined
  feedError: string | null
  clearFeedError: () => void
  page: number
  go: (value: number, replace?: boolean) => void
  refresh: () => void
  composer: {
    content: string
    setContent: (next: string) => void
    mood: string
    setMood: (next: string) => void
    images: string[]
    removeImage: (idx: number) => void
    visibility: MomentVisibility
    setVisibility: (next: MomentVisibility) => void
    uploading: boolean
    publishing: boolean
    error: string | null
    uploadImage: (file: File) => Promise<void>
    submit: (e: React.FormEvent) => Promise<void>
  }
  toggleLike: (moment: BlogMoment) => Promise<void>
  deleteMoment: (id: number) => Promise<void>
  isLiking: (id: number) => boolean
  isDeleting: (id: number) => boolean
}

export function useMomentsFeed(options: UseMomentsFeedOptions = {}): UseMomentsFeedResult {
  const { author, mine = false, includePrivate = false, pageSize = 30 } = options
  const { user, sessionVersion, getSessionVersion, getActiveToken } = useAuth()
  const navigate = useNavigate()
  const { page, go } = usePage()

  const resolvedMine = Boolean(mine && user)
  const resolvedIncludePrivate = Boolean(includePrivate && user)
  const composerScope = `${sessionVersion}:${author ?? 'plaza'}`
  const feedContext = `${sessionVersion}:${author ?? 'all'}:${resolvedMine}:${resolvedIncludePrivate}:${pageSize}:${page}`

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const composerScopeRef = useRef(composerScope)
  composerScopeRef.current = composerScope
  const feedContextRef = useRef(feedContext)
  feedContextRef.current = feedContext

  const [content, setContent] = useState('')
  const [mood, setMood] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [visibility, setVisibility] = useState<MomentVisibility>('public')
  const [composerError, setComposerError] = useState<string | null>(null)
  const [feedError, setFeedError] = useState<string | null>(null)

  const imagesCountRef = useRef(0)
  imagesCountRef.current = images.length

  const uploadTrackerRef = useRef(createScopedBusyTracker<string>())
  const publishTrackerRef = useRef(createScopedBusyTracker<string>())
  const likeTrackerRef = useRef(createScopedBusyTracker<string>())
  const deleteTrackerRef = useRef(createScopedBusyTracker<string>())
  const [, setBusyTick] = useState(0)
  const bumpBusy = useCallback(() => {
    if (mountedRef.current) setBusyTick((t) => t + 1)
  }, [])

  // Reset composer state ONLY when session or target space changes (NOT when mine/page flips!)
  useEffect(() => {
    setContent('')
    setMood('')
    setImages([])
    setVisibility('public')
    setComposerError(null)
  }, [composerScope])

  useEffect(() => {
    setFeedError(null)
  }, [feedContext])

  const uploading = uploadTrackerRef.current.isBusy(composerScope)
  const publishing = publishTrackerRef.current.isBusy(composerScope)

  const { data, loading, error: listError, update, refresh } = useRequest(
    useCallback(
      () =>
        api.listMoments({
          author,
          mine: resolvedMine,
          include_private: resolvedIncludePrivate,
          page,
          page_size: pageSize,
        }),
      [author, resolvedMine, resolvedIncludePrivate, page, pageSize, sessionVersion]
    )
  )

  const moments = data?.items ?? []

  useEffect(() => {
    if (!data) return
    const maxPage = Math.max(1, Math.ceil(data.total / (data.page_size || pageSize)))
    if (page > maxPage) go(maxPage, true)
  }, [data, page, pageSize, go])

  const uploadImage = useCallback(
    async (file: File) => {
      const scopeAtStart = composerScopeRef.current
      if (publishTrackerRef.current.isBusy(scopeAtStart)) return
      const inFlightUploads = uploadTrackerRef.current.count(scopeAtStart)
      if (imagesCountRef.current + inFlightUploads >= 9) {
        setComposerError('最多只能上传 9 张配图')
        return
      }
      const startSession = getSessionVersion()
      const startToken = getActiveToken()
      const release = uploadTrackerRef.current.start(scopeAtStart)
      bumpBusy()
      setComposerError(null)
      try {
        const res = await api.uploadImage(file, startToken, startSession)
        if (
          mountedRef.current &&
          startSession === getSessionVersion() &&
          composerScopeRef.current === scopeAtStart
        ) {
          setImages((prev) => (prev.length >= 9 ? prev : [...prev, res.url]))
        }
      } catch (err) {
        if (
          mountedRef.current &&
          startSession === getSessionVersion() &&
          composerScopeRef.current === scopeAtStart
        ) {
          setComposerError(classifyUploadError(err).message)
        }
      } finally {
        release()
        bumpBusy()
      }
    },
    [getSessionVersion, getActiveToken, bumpBusy]
  )

  const submit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      const scopeAtStart = composerScopeRef.current
      const feedAtStart = feedContextRef.current
      if (publishTrackerRef.current.isBusy(scopeAtStart) || !content.trim()) return
      if (uploadTrackerRef.current.isBusy(scopeAtStart)) {
        setComposerError('图片仍在上传中，请稍候完成后再发布')
        return
      }
      const submittedContent = content
      const submittedMood = mood
      const submittedImages = images
      const submittedVisibility = visibility
      const startSession = getSessionVersion()
      const release = publishTrackerRef.current.start(scopeAtStart)
      bumpBusy()
      setComposerError(null)
      try {
        await api.createMoment({
          content: submittedContent.trim(),
          images: submittedImages,
          mood: submittedMood || null,
          visibility: submittedVisibility,
        })
        if (!mountedRef.current || startSession !== getSessionVersion()) return
        if (composerScopeRef.current === scopeAtStart) {
          setContent((prev) => (prev === submittedContent ? '' : prev))
          setImages((prev) => (prev === submittedImages ? [] : prev))
          setMood((prev) => (prev === submittedMood ? '' : prev))
        }
        if (feedContextRef.current === feedAtStart) {
          if (page === 1) refresh()
          else go(1, true)
        }
      } catch (err) {
        if (
          mountedRef.current &&
          startSession === getSessionVersion() &&
          composerScopeRef.current === scopeAtStart
        ) {
          setComposerError(err instanceof Error ? err.message : '发布失败')
        }
      } finally {
        release()
        bumpBusy()
      }
    },
    [content, mood, images, visibility, getSessionVersion, bumpBusy, page, refresh, go]
  )

  const toggleLike = useCallback(
    async (m: BlogMoment) => {
      if (!user) {
        navigate('/login')
        return
      }
      const feedAtStart = feedContextRef.current
      const key = `${feedAtStart}:${m.id}`
      if (likeTrackerRef.current.isBusy(key)) return
      const startSession = getSessionVersion()
      const release = likeTrackerRef.current.start(key)
      bumpBusy()
      try {
        const res = await api.toggleMomentLike(m.id)
        if (
          !mountedRef.current ||
          startSession !== getSessionVersion() ||
          feedContextRef.current !== feedAtStart
        ) {
          return
        }
        update((prev) => ({
          ...prev,
          items: prev.items.map((x) =>
            x.id === m.id ? { ...x, viewer_has_liked: res.liked, like_count: res.like_count } : x
          ),
        }))
      } catch (err) {
        if (
          mountedRef.current &&
          startSession === getSessionVersion() &&
          feedContextRef.current === feedAtStart
        ) {
          setFeedError(err instanceof Error ? err.message : '点赞操作失败')
        }
      } finally {
        release()
        bumpBusy()
      }
    },
    [user, navigate, getSessionVersion, bumpBusy, update]
  )

  const deleteMoment = useCallback(
    async (id: number) => {
      const feedAtStart = feedContextRef.current
      const key = `${feedAtStart}:${id}`
      if (deleteTrackerRef.current.isBusy(key) || !window.confirm('确定删除这条杂谈吗？')) return
      const startSession = getSessionVersion()
      const wasLastItemOnPage = moments.length === 1 && page > 1
      const release = deleteTrackerRef.current.start(key)
      bumpBusy()
      try {
        await api.deleteMoment(id)
        if (
          mountedRef.current &&
          startSession === getSessionVersion() &&
          feedContextRef.current === feedAtStart
        ) {
          if (wasLastItemOnPage) go(page - 1, true)
          else refresh()
        }
      } catch (err) {
        if (
          mountedRef.current &&
          startSession === getSessionVersion() &&
          feedContextRef.current === feedAtStart
        ) {
          setFeedError(err instanceof Error ? err.message : '删除杂谈失败')
        }
      } finally {
        release()
        bumpBusy()
      }
    },
    [moments.length, page, go, refresh, getSessionVersion, bumpBusy]
  )

  return {
    data,
    moments,
    loading,
    listError,
    feedError,
    clearFeedError: () => setFeedError(null),
    page,
    go,
    refresh,
    composer: {
      content,
      setContent: (next) => {
        if (!publishTrackerRef.current.isBusy(composerScopeRef.current)) setContent(next)
      },
      mood,
      setMood: (next) => {
        if (!publishTrackerRef.current.isBusy(composerScopeRef.current)) setMood(next)
      },
      images,
      removeImage: (idx) => {
        if (!publishTrackerRef.current.isBusy(composerScopeRef.current)) {
          setImages((prev) => prev.filter((_, i) => i !== idx))
        }
      },
      visibility,
      setVisibility: (next) => {
        if (!publishTrackerRef.current.isBusy(composerScopeRef.current)) setVisibility(next)
      },
      uploading,
      publishing,
      error: composerError,
      uploadImage,
      submit,
    },
    toggleLike,
    deleteMoment,
    isLiking: (id: number) => likeTrackerRef.current.isBusy(`${feedContext}:${id}`),
    isDeleting: (id: number) => deleteTrackerRef.current.isBusy(`${feedContext}:${id}`),
  }
}

export interface MomentComposerProps {
  composer: UseMomentsFeedResult['composer']
  placeholder?: string
  title?: string
}

export function MomentComposer({
  composer,
  placeholder = '今天切了什么题、遇到了什么趣事？支持选择心情与配图...',
  title = '发一条新杂谈',
}: MomentComposerProps) {
  return (
    <form onSubmit={composer.submit} className="koharu-surface rounded-2xl p-4 sm:p-6">
      <fieldset disabled={composer.publishing} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-koharu-round flex items-center gap-1.5 text-sm font-bold">
            <MessageSquareHeart className="h-4 w-4 text-[hsl(var(--primary))]" />
            {title}
          </span>
          <div className="flex flex-wrap items-center gap-1 text-xs">
            {(
              [
                { id: 'public', label: '公开', icon: Globe },
                { id: 'team', label: '仅队内', icon: Users },
                { id: 'private', label: '仅自己可见', icon: Lock },
              ] as const
            ).map((v) => {
              const Icon = v.icon
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => composer.setVisibility(v.id)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition ${
                    composer.visibility === v.id
                      ? 'btn-shoka'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]'
                  }`}
                >
                  <Icon className="h-3 w-3" /> {v.label}
                </button>
              )
            })}
          </div>
        </div>

        <textarea
          value={composer.content}
          onChange={(e) => composer.setContent(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder={placeholder}
          className="w-full resize-y rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2.5 text-sm focus:border-[hsl(var(--primary))] focus:outline-none sm:px-4 sm:py-3"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {MOMENT_MOODS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => composer.setMood(composer.mood === m ? '' : m)}
              className={`rounded-full px-2.5 py-1 text-xs transition ${
                composer.mood === m
                  ? 'bg-[hsl(var(--primary)/0.16)] font-semibold text-[hsl(var(--primary))]'
                  : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        {composer.images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {composer.images.map((url, idx) => (
              <div
                key={`${url}-${idx}`}
                className="relative h-20 w-20 overflow-hidden rounded-xl border border-[hsl(var(--border))]"
              >
                <ImageLightbox
                  src={resolveAssetUrl(url) || url}
                  alt=""
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  aria-label={`移除第 ${idx + 1} 张配图`}
                  onClick={() => composer.removeImage(idx)}
                  className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {composer.error && <p className="text-xs text-rose-500">{composer.error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            className={`inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3.5 py-1.5 text-xs font-medium text-[hsl(var(--foreground))] ${
              composer.publishing || composer.uploading || composer.images.length >= 9
                ? 'cursor-not-allowed opacity-50'
                : 'cursor-pointer hover:text-[hsl(var(--primary))]'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {composer.uploading
              ? '上传中...'
              : `添加配图 (${composer.images.length}/9)`}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              disabled={composer.publishing || composer.uploading || composer.images.length >= 9}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void composer.uploadImage(f)
              }}
            />
          </label>

          <button
            type="submit"
            disabled={composer.publishing || composer.uploading || !composer.content.trim()}
            className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {composer.uploading ? '配图上传中...' : composer.publishing ? '发布中...' : '发布杂谈'}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

export interface MomentCardProps {
  moment: BlogMoment
  index?: number
  linkAuthor?: boolean
  liking?: boolean
  deleting?: boolean
  onToggleLike: (moment: BlogMoment) => void
  onDelete: (id: number) => void
}

export function MomentCard({
  moment,
  index = 0,
  linkAuthor = true,
  liking = false,
  deleting = false,
  onToggleLike,
  onDelete,
}: MomentCardProps) {
  const authorKey = moment.author.student_id || moment.author.username
  const av = resolveAssetUrl(moment.author.avatar_url)
  const displayName = moment.author.nickname || moment.author.display_name

  const authorInner = (
    <div className="flex items-center gap-2.5">
      {av ? (
        <img src={av} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
          {displayName.slice(0, 1)}
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate text-sm font-bold hover:text-[hsl(var(--primary))]">
          {displayName}
        </p>
        <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
          {formatDateTime(moment.created_at)}
        </p>
      </div>
    </div>
  )

  return (
    <article
      className="koharu-surface motion-rise space-y-3 rounded-2xl p-4 sm:p-5"
      style={{ '--i': Math.min(index, 5) } as React.CSSProperties}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {linkAuthor ? (
          <Link to={`/u/${encodeURIComponent(authorKey)}`} className="min-w-0">
            {authorInner}
          </Link>
        ) : (
          <div className="min-w-0">{authorInner}</div>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {moment.mood && (
            <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 font-medium text-[hsl(var(--primary))]">
              {moment.mood}
            </span>
          )}
          {moment.visibility !== 'public' && (
            <span className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-xs">
              {moment.visibility === 'private' ? '仅自己可见' : '仅队内'}
            </span>
          )}
        </div>
      </div>

      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{moment.content}</p>

      {moment.images.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {moment.images.map((url, idx) => (
            <ImageLightbox
              key={`${url}-${idx}`}
              src={resolveAssetUrl(url) || url}
              alt=""
              className="h-32 w-full rounded-xl object-cover sm:h-36"
            />
          ))}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-[hsl(var(--border)/0.7)] pt-2.5 text-xs">
        <button
          type="button"
          disabled={liking}
          onClick={() => onToggleLike(moment)}
          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium transition disabled:opacity-50 ${
            moment.viewer_has_liked
              ? 'bg-[hsl(var(--primary)/0.14)] text-[hsl(var(--primary))]'
              : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${moment.viewer_has_liked ? 'fill-current' : ''}`} />
          {moment.like_count}
        </button>
        {moment.can_delete && (
          <button
            type="button"
            disabled={deleting}
            aria-label="删除杂谈"
            onClick={() => onDelete(moment.id)}
            className="rounded-lg p-1 text-[hsl(var(--muted-foreground))] hover:text-rose-500 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </article>
  )
}
