import { useCallback, useEffect, useRef, useState } from 'react'
import { usePage, useRequest, Pagination, ErrorCard, useOverviewRequest } from '../components/Pagination'
import { ImageLightbox } from '../components/ImageLightbox'
import { Link } from 'react-router-dom'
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
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { formatDateTime } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import type { BlogMoment, MomentVisibility } from '../types'

const MOODS = ['✨ 元气满满', '🎯 补题中', '🎉 AC 开心', '🌙 深夜思考', '🍵 摸鱼喝茶']

export function MomentsPage() {
  const { sessionVersion } = useAuth()
  return <MomentsContent key={sessionVersion} />
}

function MomentsContent() {
  const { user, sessionVersion, getSessionVersion } = useAuth()
  const { data: overview, error: overviewError } = useOverviewRequest()
  const { page, go } = usePage()
  const [mineOnly, setMineOnly] = useState(false)

  const [content, setContent] = useState('')
  const [mood, setMood] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [visibility, setVisibility] = useState<MomentVisibility>('public')
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const uploadingCountRef = useRef(0)
  const [uploadingCount, setUploadingCount] = useState(0)
  const uploading = uploadingCount > 0
  const likingIdsRef = useRef(new Set<number>())
  const [likingIds, setLikingIds] = useState<Set<number>>(() => new Set())
  const deletingIdsRef = useRef(new Set<number>())
  const [deletingIds, setDeletingIds] = useState<Set<number>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const imagesCountRef = useRef(0)
  imagesCountRef.current = images.length

  const mine = mineOnly && !!user
  const activeContextRef = useRef(`${sessionVersion}:${mine}:${page}`)
  activeContextRef.current = `${sessionVersion}:${mine}:${page}`
  const { data, loading, error: listError, update, refresh } = useRequest(useCallback(
    () => api.listMoments({ mine, page, page_size: 30 }), [mine, page, sessionVersion]
  ))
  const moments = data?.items ?? []

  useEffect(() => {
    if (!data) return
    const maxPage = Math.max(1, Math.ceil(data.total / (data.page_size || 30)))
    if (page > maxPage) go(maxPage, true)
  }, [data, page, go])

  const uploadImg = async (file: File) => {
    if (busyRef.current) return
    if (imagesCountRef.current + uploadingCountRef.current >= 9) {
      setError('最多只能上传 9 张配图')
      return
    }
    const startSession = getSessionVersion()
    uploadingCountRef.current += 1
    setUploadingCount(uploadingCountRef.current)
    setError(null)
    try {
      const res = await api.uploadImage(file)
      if (mounted.current && startSession === getSessionVersion()) {
        setImages((prev) => (prev.length >= 9 ? prev : [...prev, res.url]))
      }
    } catch (err) {
      if (mounted.current && startSession === getSessionVersion()) {
        setError(err instanceof Error ? err.message : '图片上传失败')
      }
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1)
      if (mounted.current && startSession === getSessionVersion()) {
        setUploadingCount(uploadingCountRef.current)
      }
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyRef.current || !content.trim()) return
    if (uploadingCountRef.current > 0) {
      setError('图片仍在上传中，请稍候完成后再发布')
      return
    }
    const submittedContent = content
    const submittedMood = mood
    const submittedImages = images
    const startSession = getSessionVersion()
    const startContext = activeContextRef.current
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await api.createMoment({
        content: submittedContent.trim(),
        images: submittedImages,
        mood: submittedMood || null,
        visibility,
      })
      if (!mounted.current || startSession !== getSessionVersion()) return
      if (activeContextRef.current === startContext) {
        if (page === 1) refresh()
        else go(1, true)
      }
      setContent(prev => prev === submittedContent ? '' : prev)
      setImages(prev => prev === submittedImages ? [] : prev)
      setMood(prev => prev === submittedMood ? '' : prev)
    } catch (err) {
      if (mounted.current && startSession === getSessionVersion()) {
        setError(err instanceof Error ? err.message : '发布失败')
      }
    } finally {
      busyRef.current = false
      if (mounted.current && startSession === getSessionVersion()) setBusy(false)
    }
  }

  const toggleLike = async (m: BlogMoment) => {
    if (!user || likingIdsRef.current.has(m.id)) return
    const startSession = getSessionVersion()
    const startContext = activeContextRef.current
    likingIdsRef.current.add(m.id)
    setLikingIds(new Set(likingIdsRef.current))
    try {
      const res = await api.toggleMomentLike(m.id)
      if (!mounted.current || startSession !== getSessionVersion() || activeContextRef.current !== startContext) return
      update(prev => ({ ...prev, items: prev.items.map(x => x.id === m.id
        ? { ...x, viewer_has_liked: res.liked, like_count: res.like_count } : x) }))
    } catch (err) {
      if (mounted.current && startSession === getSessionVersion()) {
        setError(err instanceof Error ? err.message : '点赞操作失败')
      }
    } finally {
      likingIdsRef.current.delete(m.id)
      if (mounted.current && startSession === getSessionVersion()) {
        setLikingIds(new Set(likingIdsRef.current))
      }
    }
  }

  const del = async (id: number) => {
    if (deletingIdsRef.current.has(id) || !window.confirm('确定删除这条杂谈吗？')) return
    const startSession = getSessionVersion()
    const startContext = activeContextRef.current
    deletingIdsRef.current.add(id)
    setDeletingIds(new Set(deletingIdsRef.current))
    try {
      await api.deleteMoment(id)
      if (mounted.current && startSession === getSessionVersion() && activeContextRef.current === startContext) {
        refresh()
      }
    } catch (err) {
      if (mounted.current && startSession === getSessionVersion()) {
        setError(err instanceof Error ? err.message : '删除杂谈失败')
      }
    } finally {
      deletingIdsRef.current.delete(id)
      if (mounted.current && startSession === getSessionVersion()) {
        setDeletingIds(new Set(deletingIdsRef.current))
      }
    }
  }

  const cover = (
    <HeroCover presetKey="sunset-campus" compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
        杂谈 · 动态
      </h1>
      <p
        className="motion-rise shadow-text mt-3 text-sm tracking-wider text-white/90"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        = 随手记录训练瞬间、灵感碎片与日常吐槽 =
      </p>
    </HeroCover>
  )

  const sider = (
    <HomeSider
      mode="home"
      stats={{
        articles: overview?.total_posts ?? 0,
        categories: overview?.total_categories ?? 0,
        tags: overview?.total_tags ?? 0,
      }}
    />
  )

  return (
    <TwoColumnLayout cover={cover} sider={sider}>
      {user && (
        <form onSubmit={submit} className="koharu-surface rounded-2xl p-5 sm:p-6">
          <fieldset disabled={busy} className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="font-koharu-round flex items-center gap-1.5 text-sm font-bold">
              <MessageSquareHeart className="h-4 w-4 text-[hsl(var(--primary))]" />
              发一条新杂谈
            </span>
            <div className="flex items-center gap-1 text-xs">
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
                    onClick={() => { if (!busyRef.current) setVisibility(v.id) }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition ${
                      visibility === v.id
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
            value={content}
            onChange={(e) => { if (!busyRef.current) setContent(e.target.value) }}
            rows={3}
            maxLength={2000}
            placeholder="今天切了什么题、遇到了什么趣事？支持选择心情与配图..."
            className="w-full resize-y rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {MOODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => { if (!busyRef.current) setMood(mood === m ? '' : m) }}
                className={`rounded-full px-2.5 py-1 text-xs transition ${
                  mood === m
                    ? 'bg-[hsl(var(--primary)/0.16)] font-semibold text-[hsl(var(--primary))]'
                    : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          {images.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {images.map((url, idx) => (
                <div key={idx} className="relative h-20 w-20 overflow-hidden rounded-xl border border-[hsl(var(--border))]">
                  <ImageLightbox src={resolveAssetUrl(url) || url} alt="" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => { if (!busyRef.current) setImages((prev) => prev.filter((_, i) => i !== idx)) }}
                    className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && <p className="text-xs text-rose-500">{error}</p>}

          <div className="flex items-center justify-between">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3.5 py-1.5 text-xs font-medium text-[hsl(var(--foreground))] hover:text-[hsl(var(--primary))]">
              <ImageIcon className="h-3.5 w-3.5" />
              {uploading ? '上传中...' : '添加配图'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                disabled={busy || uploading || images.length >= 9}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void uploadImg(f)
                }}
              />
            </label>

            <button
              type="submit"
              disabled={busy || uploading || !content.trim()}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {uploading ? '配图上传中...' : '发布杂谈'}
            </button>
          </div>
          </fieldset>
        </form>
      )}

      {user && (
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => { setMineOnly(false); go(1) }}
            className={`rounded-full px-3.5 py-1.5 font-semibold ${!mineOnly ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'}`}
          >
            全站杂谈
          </button>
          <button
            type="button"
            onClick={() => { setMineOnly(true); go(1) }}
            className={`rounded-full px-3.5 py-1.5 font-semibold ${mineOnly ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'}`}
          >
            只看我的（含仅自己可见）
          </button>
        </div>
      )}

      <div className="space-y-4">
        <ErrorCard error={overviewError} />
        {listError ? <ErrorCard error={listError} /> : loading ? (
          <div className="koharu-surface h-40 animate-pulse rounded-2xl opacity-70" />
        ) : moments.length > 0 ? (
          moments.map((m, i) => {
            const key = m.author.student_id || m.author.username
            const av = resolveAssetUrl(m.author.avatar_url)
            return (
              <article
                key={m.id}
                className="koharu-surface motion-rise space-y-3 rounded-2xl p-5"
                style={{ '--i': Math.min(i, 5) } as React.CSSProperties}
              >
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/u/${encodeURIComponent(key)}`} className="flex items-center gap-2.5">
                    {av ? (
                      <img src={av} alt="" className="h-9 w-9 rounded-full object-cover" />
                    ) : (
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                        {(m.author.nickname || m.author.display_name).slice(0, 1)}
                      </span>
                    )}
                    <div>
                      <p className="text-sm font-bold hover:text-[hsl(var(--primary))]">
                        {m.author.nickname || m.author.display_name}
                      </p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                        {formatDateTime(m.created_at)}
                      </p>
                    </div>
                  </Link>
                  <div className="flex items-center gap-2 text-xs">
                    {m.mood && (
                      <span className="rounded-full bg-[hsl(var(--primary)/0.12)] px-2.5 py-0.5 font-medium text-[hsl(var(--primary))]">
                        {m.mood}
                      </span>
                    )}
                    {m.visibility !== 'public' && (
                      <span className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-xs">
                        {m.visibility === 'private' ? '仅自己可见' : '仅队内'}
                      </span>
                    )}
                  </div>
                </div>

                <p className="whitespace-pre-wrap text-sm leading-relaxed">{m.content}</p>

                {m.images.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {m.images.map((url, idx) => (
                      <ImageLightbox
                        key={idx}
                        src={resolveAssetUrl(url) || url}
                        alt=""
                        className="h-36 w-full rounded-xl object-cover"
                      />
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-[hsl(var(--border)/0.7)] pt-2.5 text-xs">
                  <button
                    type="button"
                    disabled={likingIds.has(m.id)}
                    onClick={() => void toggleLike(m)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium transition disabled:opacity-50 ${
                      m.viewer_has_liked
                        ? 'bg-[hsl(var(--primary)/0.14)] text-[hsl(var(--primary))]'
                        : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${m.viewer_has_liked ? 'fill-current' : ''}`} />
                    {m.like_count}
                  </button>
                  {m.can_delete && (
                    <button
                      type="button"
                      disabled={deletingIds.has(m.id)}
                      onClick={() => void del(m.id)}
                      className="rounded-lg p-1 text-[hsl(var(--muted-foreground))] hover:text-rose-500 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </article>
            )
          })
        ) : (
          <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
            还没有杂谈动态，快来发布第一条吧 ✨
          </div>
        )}
      </div>
      <Pagination data={data} />
    </TwoColumnLayout>
  )
}
