import { useKoharu } from '../context/KoharuContext'
import { ArticleTools, Discovery } from '../components/ArticleTools'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Calendar,
  Check,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  Heart,
  Home,
  Link2,
  Lock,
  PenTool,
  Pin,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react'
import { api, resolveAssetUrl, rssUrl } from '../api'
import { copyTextToClipboard } from '../utils/clipboard'
import { CommentsSection } from '../components/CommentsSection'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { extractTocHeadings, MarkdownRenderer } from '../components/MarkdownRenderer'
import { formatDateTime, visibilityLabel } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { usePageMeta } from '../hooks/usePageMeta'
import type { BlogAuthorSpaceResponse, BlogComment, BlogPostDetail } from '../types'
import {
  authorSpaceBasePath,
  canVisitAuthorArchives,
  categoryHref,
  tagHref,
} from '../utils/blogLinks'

function unlockKeyPrefix(viewerScope: string): string {
  return `koharu_unlock_${viewerScope}_`
}

function collectStoredUnlockTokens(viewerScope: string, slug?: string, postId?: number): string[] {
  const seen = new Set<string>()
  const tokens: string[] = []
  const prefix = unlockKeyPrefix(viewerScope)
  try {
    const keys: string[] = []
    if (postId !== undefined) keys.push(`${prefix}id_${postId}`)
    if (slug) keys.push(`${prefix}${slug}`)
    for (const k of keys) {
      const val = sessionStorage.getItem(k)
      if (val && !seen.has(val)) {
        seen.add(val)
        tokens.push(val)
      }
    }
  } catch {
    // ignore
  }
  return tokens
}

function getStoredUnlockToken(viewerScope: string, slug?: string, postId?: number): string | null {
  return collectStoredUnlockTokens(viewerScope, slug, postId)[0] ?? null
}

function storeUnlockToken(viewerScope: string, token: string, slug?: string, postId?: number): void {
  const prefix = unlockKeyPrefix(viewerScope)
  try {
    if (slug) sessionStorage.setItem(`${prefix}${slug}`, token)
    if (postId !== undefined) sessionStorage.setItem(`${prefix}id_${postId}`, token)
  } catch {
    // ignore
  }
}

function clearStoredUnlockToken(viewerScope: string, slug?: string, postId?: number): void {
  const prefix = unlockKeyPrefix(viewerScope)
  try {
    if (slug) sessionStorage.removeItem(`${prefix}${slug}`)
    if (postId !== undefined) sessionStorage.removeItem(`${prefix}id_${postId}`)
  } catch {
    // ignore
  }
}

function mergePostStatusFields(prev: BlogPostDetail | null, updated: BlogPostDetail): BlogPostDetail {
  if (!prev || prev.id !== updated.id) return updated
  return {
    ...prev,
    is_pinned: updated.is_pinned,
    is_featured: updated.is_featured,
    plaza_hidden: updated.plaza_hidden,
    author_pinned: updated.author_pinned,
    show_in_plaza: updated.show_in_plaza,
    updated_at: updated.updated_at,
  }
}

export function PostDetailPage() {
  const { slug } = useParams<{ slug: string }>()
  const { sessionVersion, loading: authLoading } = useAuth()
  const viewedRef = useRef(new Set<string>())
  return (
    <PostContent
      key={JSON.stringify([slug, sessionVersion])}
      viewedRef={viewedRef}
      authLoading={authLoading}
    />
  )
}

function PostContent({
  viewedRef,
  authLoading,
}: {
  viewedRef: React.RefObject<Set<string>>
  authLoading: boolean
}) {
  const { slug } = useParams()
  const { user, sessionVersion, getSessionVersion, refreshMySpaceStats } = useAuth()
  const viewerScope = user ? `u_${user.id}` : 'anon'
  const { siteConfig } = useSiteConfig()
  const currentPostIdRef = useRef<number | null>(null)
  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const { setSpaceThemeEntry, clearSpaceThemeEntry } = useKoharu()
  const navigate = useNavigate()
  const location = useLocation()
  const initialConflictNotice =
    (location.state as { conflictNotice?: string } | null)?.conflictNotice ?? null

  const [post, setPost] = useState<BlogPostDetail | null>(null)
  const [unlockToken, setUnlockToken] = useState<string | null>(() => {
    const numericId = slug && /^\d+$/.test(slug) ? Number(slug) : undefined
    return getStoredUnlockToken(viewerScope, slug, numericId)
  })
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [unlockError, setUnlockError] = useState<string | null>(null)

  const isLocked = Boolean(post?.is_password_protected && !post?.is_unlocked)

  usePageMeta({
    title: post ? `${post.title} · ${siteConfig.site_title}` : undefined,
    description: isLocked
      ? post?.summary || '该文章已开启密码保护'
      : post?.summary || undefined,
    image: post ? resolveAssetUrl(post.cover_url) : undefined,
    type: 'article',
  })

  const authorKey = post?.author.student_id || post?.author.username || ''
  const [spaceState, setSpaceState] = useState<{
    authorKey: string
    data?: BlogAuthorSpaceResponse
    loading: boolean
    error: boolean
  }>({ authorKey: '', loading: false, error: false })

  useEffect(() => {
    if (!authorKey) {
      setSpaceState({ authorKey: '', loading: false, error: false })
      return
    }
    let alive = true
    setSpaceState({ authorKey, loading: true, error: false })
    api
      .getAuthorSpace(authorKey)
      .then((data) => {
        if (alive) setSpaceState({ authorKey, data, loading: false, error: false })
      })
      .catch(() => {
        if (alive) setSpaceState({ authorKey, loading: false, error: true })
      })
    return () => {
      alive = false
    }
  }, [authorKey])

  const spaceLoading = Boolean(authorKey && (spaceState.authorKey !== authorKey || spaceState.loading))
  const spaceError = Boolean(authorKey && spaceState.authorKey === authorKey && spaceState.error)
  const authorSpace =
    spaceState.authorKey === authorKey && spaceState.data?.author.id === post?.author.id
      ? spaceState.data
      : undefined

  const postThemeKey = slug ? `post:${slug}` : undefined
  useLayoutEffect(() => {
    if (!postThemeKey) return
    if (authorSpace) {
      setSpaceThemeEntry({
        key: postThemeKey,
        sessionVersion,
        theme: authorSpace.profile.theme_config,
      })
    } else {
      clearSpaceThemeEntry(postThemeKey, sessionVersion)
    }
    return () => {
      clearSpaceThemeEntry(postThemeKey, sessionVersion)
    }
  }, [authorSpace, postThemeKey, sessionVersion, setSpaceThemeEntry, clearSpaceThemeEntry])

  const [comments, setComments] = useState<BlogComment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(initialConflictNotice)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!slug || authLoading) return
    window.scrollTo({ top: 0, behavior: 'instant' })
    let alive = true
    const startSession = getSessionVersion()
    const numericId = /^\d+$/.test(slug) ? Number(slug) : undefined
    const initialCandidates = collectStoredUnlockTokens(viewerScope, slug, numericId)
    const initialToken = initialCandidates[0] ?? null
    setUnlockToken(initialToken)
    setUnlockPassword('')
    setUnlockError(null)
    setLoading(true)
    setError(null)
    api
      .getPost(slug, false, initialToken)
      .then(async (initialDetail) => {
        if (!alive || startSession !== getSessionVersion()) return
        let detail = initialDetail
        let resolvedToken: string | null = initialToken
        const tried = new Set<string>(initialToken ? [initialToken] : [])
        if (detail.is_password_protected && !detail.is_unlocked) {
          const allCandidates = [
            ...collectStoredUnlockTokens(viewerScope, detail.slug, detail.id),
            ...collectStoredUnlockTokens(viewerScope, slug, detail.id),
          ]
          for (const candidate of allCandidates) {
            if (tried.has(candidate)) continue
            tried.add(candidate)
            const retried = await api.getPost(slug, false, candidate)
            if (!alive || startSession !== getSessionVersion()) return
            detail = retried
            resolvedToken = candidate
            if (detail.is_unlocked) break
          }
        }
        if (!alive || startSession !== getSessionVersion()) return
        if (detail.is_password_protected && !detail.is_unlocked) {
          if (tried.size > 0) {
            clearStoredUnlockToken(viewerScope, slug, detail.id)
            clearStoredUnlockToken(viewerScope, detail.slug, detail.id)
          }
          resolvedToken = null
          setUnlockToken(null)
        } else if (resolvedToken) {
          storeUnlockToken(viewerScope, resolvedToken, slug, detail.id)
          storeUnlockToken(viewerScope, resolvedToken, detail.slug, detail.id)
          setUnlockToken(resolvedToken)
        }
        currentPostIdRef.current = detail.id
        setPost(detail)
        const key = slug + ':' + detail.id
        if (!viewedRef.current.has(key)) {
          viewedRef.current.add(key)
          void api
            .trackPostView(detail.id)
            .then(({ view_count }) => {
              if (
                alive &&
                startSession === getSessionVersion() &&
                currentPostIdRef.current === detail.id
              ) {
                setPost((prev) => prev && { ...prev, view_count })
              }
            })
            .catch(() => {
              /* Reading remains available if counting fails. */
            })
        }
        if (detail.is_password_protected && !detail.is_unlocked) {
          setComments([])
          return
        }
        try {
          const c = await api.listComments(detail.id, resolvedToken)
          if (
            alive &&
            startSession === getSessionVersion() &&
            currentPostIdRef.current === detail.id
          ) {
            setComments(c.items)
          }
        } catch {
          if (
            alive &&
            startSession === getSessionVersion() &&
            currentPostIdRef.current === detail.id
          ) {
            setComments([])
          }
        }
      })
      .catch((err) => {
        if (alive && startSession === getSessionVersion()) {
          setError(err instanceof Error ? err.message : '文章不存在或无权查看')
        }
      })
      .finally(() => {
        if (alive && startSession === getSessionVersion()) setLoading(false)
      })
    return () => {
      alive = false
      currentPostIdRef.current = null
    }
  }, [slug, viewerScope, authLoading, viewedRef, getSessionVersion])

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!slug || !post || unlocking) return
    if (!unlockPassword.trim()) {
      setUnlockError('请输入访问密码')
      return
    }
    const startSession = getSessionVersion()
    const targetPostId = post.id
    const targetPostSlug = post.slug
    setUnlocking(true)
    setUnlockError(null)
    try {
      const res = await api.unlockPost(slug, unlockPassword)
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      if (!res.unlocked) {
        setUnlockError('解锁失败，请重试')
        return
      }
      const tokenToUse = res.unlock_token || null
      if (tokenToUse) {
        storeUnlockToken(viewerScope, tokenToUse, slug, targetPostId)
        if (targetPostSlug !== slug) storeUnlockToken(viewerScope, tokenToUse, targetPostSlug, targetPostId)
      } else {
        clearStoredUnlockToken(viewerScope, slug, targetPostId)
        clearStoredUnlockToken(viewerScope, targetPostSlug, targetPostId)
      }
      setUnlockToken(tokenToUse)
      const [detail, c] = await Promise.all([
        api.getPost(slug, false, tokenToUse),
        api
          .listComments(targetPostId, tokenToUse)
          .catch(() => ({ items: [] as BlogComment[], total: 0 })),
      ])
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== detail.id
      ) {
        return
      }
      setPost(detail)
      setComments(c.items)
      setUnlockPassword('')
    } catch (err) {
      if (mountedRef.current && startSession === getSessionVersion()) {
        setUnlockError(err instanceof Error ? err.message : '密码错误，请重试')
      }
    } finally {
      if (mountedRef.current && startSession === getSessionVersion()) setUnlocking(false)
    }
  }

  const headings = useMemo(() => (post ? extractTocHeadings(post.content_md) : []), [post])
  const isOwner = Boolean(user && post && user.id === post.author.id)
  const authorBasePath = authorKey ? authorSpaceBasePath(authorKey) : ''
  const canVisitArchives = canVisitAuthorArchives(isOwner, authorSpace)
  const archiveLinkBase = canVisitArchives && authorBasePath ? authorBasePath : undefined

  const refreshAfterConflict = async (
    targetPostId: number,
    startSession: number,
    conflictMsg: string,
    refreshFailMsg: string
  ) => {
    let refreshed = false
    try {
      const latest = await api.getPost(targetPostId, false, unlockToken)
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      refreshed = true
      if (latest.slug !== slug) {
        if (unlockToken) {
          storeUnlockToken(viewerScope, unlockToken, latest.slug, latest.id)
        }
        navigate(`/post/${encodeURIComponent(latest.slug)}`, {
          replace: true,
          state: { conflictNotice: conflictMsg },
        })
        return
      }
      setPost(latest)
      if (latest.is_password_protected && !latest.is_unlocked) {
        setComments([])
      } else {
        const c = await api.listComments(latest.id, unlockToken).catch(() => null)
        if (
          c &&
          mountedRef.current &&
          startSession === getSessionVersion() &&
          currentPostIdRef.current === latest.id
        ) {
          setComments(c.items)
        }
      }
    } catch {
      refreshed = false
    }
    if (
      mountedRef.current &&
      startSession === getSessionVersion() &&
      currentPostIdRef.current === targetPostId
    ) {
      setActionError(refreshed ? conflictMsg : refreshFailMsg)
    }
  }

  const toggleLike = async () => {
    if (!post || busy) return
    if (!user) return navigate('/login')
    setBusy(true)
    setActionError(null)
    try {
      const res = await api.toggleLike(post.id)
      if (currentPostIdRef.current !== post.id) return
      setPost((p) => (p ? { ...p, viewer_has_liked: res.liked, like_count: res.like_count } : p))
    } catch (err) {
      if (currentPostIdRef.current === post.id) {
        setActionError(err instanceof Error ? err.message : '点赞操作失败')
      }
    } finally {
      if (currentPostIdRef.current === post.id) setBusy(false)
    }
  }

  const toggleBookmark = async () => {
    if (!post || busy) return
    if (!user) return navigate('/login')
    setBusy(true)
    setActionError(null)
    try {
      const res = await api.toggleBookmark(post.id)
      if (currentPostIdRef.current !== post.id) return
      setPost((p) =>
        p ? { ...p, viewer_has_bookmarked: res.bookmarked, bookmark_count: res.bookmark_count } : p
      )
    } catch (err) {
      if (currentPostIdRef.current === post.id) {
        setActionError(err instanceof Error ? err.message : '收藏操作失败')
      }
    } finally {
      if (currentPostIdRef.current === post.id) setBusy(false)
    }
  }

  const quickUpdate = async (patch: { author_pinned?: boolean; show_in_plaza?: boolean }) => {
    if (!post || busy) return
    const startSession = getSessionVersion()
    const targetPostId = post.id
    const ownerAtStart = isOwner
    setBusy(true)
    setActionError(null)
    try {
      const updated = await api.updatePost(targetPostId, {
        ...patch,
        expected_updated_at: post.updated_at,
      })
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      setPost((prev) => mergePostStatusFields(prev, updated))
      if (ownerAtStart) void refreshMySpaceStats()
    } catch (err) {
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      if ((err as { status?: number })?.status === 409) {
        await refreshAfterConflict(
          targetPostId,
          startSession,
          '文章已在其他标签页或设备被更新，已为您加载最新状态，请核对后再操作',
          '文章已在其他标签页或设备被更新，但自动刷新最新版本失败，请手动刷新页面后再操作'
        )
      } else {
        setActionError(err instanceof Error ? err.message : '更新文章状态失败')
      }
    } finally {
      if (
        mountedRef.current &&
        startSession === getSessionVersion() &&
        currentPostIdRef.current === targetPostId
      ) {
        setBusy(false)
      }
    }
  }

  const moderate = async (patch: {
    is_pinned?: boolean
    is_featured?: boolean
    plaza_hidden?: boolean
  }) => {
    if (!post || busy) return
    const startSession = getSessionVersion()
    const targetPostId = post.id
    const ownerAtStart = isOwner
    setBusy(true)
    setActionError(null)
    try {
      const updated = await api.moderatePost(
        targetPostId,
        { ...patch, expected_updated_at: post.updated_at },
        unlockToken
      )
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      setPost((prev) => mergePostStatusFields(prev, updated))
      if (ownerAtStart) void refreshMySpaceStats()
    } catch (err) {
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      if ((err as { status?: number })?.status === 409) {
        await refreshAfterConflict(
          targetPostId,
          startSession,
          '文章已在其他标签页或设备被更新，已为您加载最新状态，请核对后再操作',
          '文章已在其他标签页或设备被更新，但自动刷新最新版本失败，请手动刷新页面后再操作'
        )
      } else {
        setActionError(err instanceof Error ? err.message : '管理操作失败')
      }
    } finally {
      if (
        mountedRef.current &&
        startSession === getSessionVersion() &&
        currentPostIdRef.current === targetPostId
      ) {
        setBusy(false)
      }
    }
  }

  const del = async () => {
    if (!post || busy || !window.confirm(`确定要删除《${post.title}》吗？`)) return
    const startSession = getSessionVersion()
    const targetPostId = post.id
    const ownerAtStart = isOwner
    setBusy(true)
    setActionError(null)
    try {
      await api.deletePost(targetPostId, post.updated_at)
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      if (ownerAtStart) void refreshMySpaceStats()
      navigate('/')
    } catch (err) {
      if (
        !mountedRef.current ||
        startSession !== getSessionVersion() ||
        currentPostIdRef.current !== targetPostId
      ) {
        return
      }
      const status = (err as { status?: number })?.status
      if (status === 409) {
        await refreshAfterConflict(
          targetPostId,
          startSession,
          '文章已在其他标签页或设备被更新，页面已刷新为最新版本，请重新核对后再决定是否删除',
          '文章已在其他标签页或设备被更新，但自动刷新最新版本失败，请手动刷新页面核对后再决定是否删除'
        )
      } else {
        setActionError(err instanceof Error ? err.message : '删除文章失败')
      }
    } finally {
      if (
        mountedRef.current &&
        startSession === getSessionVersion() &&
        currentPostIdRef.current === targetPostId
      ) {
        setBusy(false)
      }
    }
  }

  const copyLink = async () => {
    const ok = await copyTextToClipboard(window.location.href)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }
  }

  if (loading) {
    return (
      <TwoColumnLayout
        drawerMode="post"
        cover={
          <HeroCover scope="post" compact>
            <p className="shadow-text text-lg font-medium">正在展开文章...</p>
          </HeroCover>
        }
      >
        <div className="koharu-surface h-96 animate-pulse rounded-2xl opacity-70" />
      </TwoColumnLayout>
    )
  }

  if (error || !post) {
    return (
      <TwoColumnLayout
        drawerMode="post"
        cover={
          <HeroCover scope="post" compact>
            <h1 className="cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-bold sm:text-3xl">
              无法访问该文章
            </h1>
          </HeroCover>
        }
      >
        <div className="koharu-surface mx-auto max-w-lg rounded-2xl p-6 text-center sm:p-10">
          <Lock className="mx-auto h-10 w-10 text-[hsl(var(--primary))]" />
          <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">
            {error || '文章不存在、已删除，或作者设为仅队内 / 仅自己可见'}
          </p>
          <Link
            to="/"
            className="btn-shoka mt-5 inline-flex rounded-full px-5 py-2 text-xs font-semibold"
          >
            返回博客园首页
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  const authorAvatar = resolveAssetUrl(post.author.avatar_url)
  const vis = visibilityLabel(post.visibility)
  const isCommunityVis = post.visibility === 'public' || post.visibility === 'team'
  const effectiveInPlaza = post.show_in_plaza && !post.plaza_hidden
  const plazaDisabledTooltip = post.plaza_hidden
    ? '已被管理员撤出广场的文章不能设为全站置顶或精华'
    : '仅个人主页展示的文章不能设为全站置顶或精华'
  const commentsDisabled = !siteConfig.comments_enabled || post.comments_enabled === false || isLocked
  const commentsDisabledReason = isLocked
    ? '解锁文章后即可查看与发表评论'
    : !siteConfig.comments_enabled
      ? '全站评论功能已关闭'
      : post.comments_enabled === false
        ? '作者已关闭本文评论'
        : undefined

  const cover = (
    <HeroCover
      scope="post"
      coverUrl={post.cover_url}
      fallbackCoverUrl={authorSpace?.profile.hero_cover_url}
    >
      <div className="motion-rise mb-3 flex flex-wrap items-center justify-center gap-2">
        <Link
          to={categoryHref(post.category, archiveLinkBase)}
          className="inline-flex items-center gap-1 rounded-full border border-white/30 bg-white/18 px-3 py-1 text-xs font-semibold backdrop-blur-sm"
        >
          <Flag className="h-3 w-3" /> {post.category}
        </Link>
        {post.visibility !== 'public' && (
          <span className="rounded-full bg-black/45 px-3 py-1 text-xs font-semibold backdrop-blur-sm">
            {vis.label}
          </span>
        )}
        {post.is_pinned && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#e9546b]/90 px-3 py-1 text-xs font-semibold">
            <Pin className="h-3 w-3" /> 置顶
          </span>
        )}
        {post.author_pinned && (
          <span className="inline-flex items-center gap-1 rounded-full bg-pink-500/85 px-3 py-1 text-xs font-semibold">
            <Pin className="h-3 w-3" /> 个人置顶
          </span>
        )}
        {post.is_featured && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-3 py-1 text-xs font-semibold">
            <Sparkles className="h-3 w-3" /> 精华
          </span>
        )}
      </div>

      <h1
        className="motion-rise cover-title-shadow font-koharu-round max-w-4xl break-words text-2xl font-extrabold leading-snug sm:text-4xl"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        {post.title}
      </h1>

      <div
        className="motion-rise shadow-text mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-white/92 sm:text-sm"
        style={{ '--i': 2 } as React.CSSProperties}
      >
        <Link
          to={authorBasePath || `/u/${encodeURIComponent(authorKey)}`}
          className="inline-flex items-center gap-2 rounded-full bg-white/16 py-1 pr-3 pl-1.5 font-semibold backdrop-blur-sm transition hover:bg-white/26"
        >
          {authorAvatar ? (
            <img src={authorAvatar} alt="" className="h-5 w-5 rounded-full object-cover" />
          ) : (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#ed6ea0] text-xs font-bold">
              {(post.author.nickname || post.author.display_name).slice(0, 1)}
            </span>
          )}
          {post.author.nickname || post.author.display_name}
        </Link>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Calendar className="h-3.5 w-3.5" /> {formatDateTime(post.published_at || post.created_at)}
        </span>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <PenTool className="h-3.5 w-3.5" /> {post.word_count} 字
        </span>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Clock className="h-3.5 w-3.5" /> {post.reading_minutes} 分钟
        </span>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Eye className="h-3.5 w-3.5" /> {post.view_count} 阅读
        </span>
      </div>
    </HeroCover>
  )

  const sider = (
    <HomeSider
      variant="post"
      author={post.author}
      profile={authorSpace?.profile}
      spaceBase={authorBasePath}
      spaceLoading={spaceLoading}
      statsStatus={spaceLoading ? 'loading' : spaceError ? 'error' : authorSpace ? 'ready' : 'idle'}
      stats={{
        articles: authorSpace?.post_count ?? 0,
        categories: authorSpace?.categories.length ?? 0,
        tags: authorSpace?.tags.length ?? 0,
      }}
      headings={headings}
      seriesName={post.series_name}
      seriesPosts={post.series_posts}
      currentSlug={post.slug}
    />
  )

  return (
    <TwoColumnLayout
      cover={cover}
      sider={sider}
      drawerMode="post"
      isSpaceOwner={isOwner}
      authorRssHref={authorKey ? rssUrl(authorKey) : undefined}
    >
      <article className="koharu-surface rounded-2xl p-4 sm:p-10">
        <h1 className="print-title hidden text-3xl font-bold print:block">{post.title}</h1>
        {isLocked ? (
          <div className="mx-auto my-6 max-w-md rounded-2xl border border-[hsl(var(--primary)/0.25)] bg-[hsl(var(--card)/0.72)] p-6 text-center shadow-lg backdrop-blur-md sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[hsl(var(--primary)/0.14)] text-[hsl(var(--primary))]">
              <Lock className="h-7 w-7" />
            </div>
            <h2 className="mt-4 font-koharu-round text-xl font-bold">本文受访问密码保护</h2>
            <p className="mt-2 text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
              作者为《{post.title}》设置了阅读密码，输入正确密码后即可解锁完整正文与评论区。
            </p>
            <form onSubmit={(e) => void handleUnlock(e)} className="mt-6 space-y-3 text-left">
              <input
                type="password"
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                disabled={unlocking}
                placeholder="请输入文章访问密码"
                autoFocus
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-2.5 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
              />
              {unlockError && (
                <p className="text-xs font-medium text-rose-500">{unlockError}</p>
              )}
              <button
                type="submit"
                disabled={unlocking || !unlockPassword.trim()}
                className="btn-shoka w-full rounded-full py-2.5 text-sm font-semibold shadow-sm disabled:opacity-50"
              >
                {unlocking ? '验证解锁中...' : '解锁阅读'}
              </button>
            </form>
          </div>
        ) : (
          <>
            <ArticleTools key={post.slug} post={post} />
            {post.related_problem_url && (
              <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[hsl(var(--primary)/0.2)] bg-[hsl(var(--primary)/0.07)] px-4 py-2.5 text-xs">
                <span className="font-semibold text-[hsl(var(--primary))]">关联题目 / 比赛链接</span>
                <a
                  href={post.related_problem_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--color-blue)] hover:underline"
                >
                  打开原题 <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}

            <MarkdownRenderer content={post.content_md || '*（正文为空）*'} />
          </>
        )}

        {post.tags.length > 0 && (
          <div className="mt-8 flex flex-wrap gap-2 border-t border-[hsl(var(--border))] pt-5">
            {post.tags.map((t) => (
              <Link
                key={t}
                to={tagHref(t, archiveLinkBase)}
                className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-3 py-1 text-xs font-medium text-[hsl(var(--muted-foreground))] transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
              >
                <Tag className="h-3 w-3 text-[hsl(var(--primary))]" /> {t}
              </Link>
            ))}
          </div>
        )}

        {/* Plaza Status Notices for Author / Moderator */}
        {(post.can_edit || post.can_moderate) &&
          (post.plaza_hidden || (post.can_moderate && !post.plaza_hidden && !post.show_in_plaza)) && (
            <div className="mt-6 space-y-2">
              {post.plaza_hidden && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600 dark:text-rose-300">
                  <EyeOff className="h-4 w-4 shrink-0" />
                  <span>已被管理员撤出广场（个人主页仍可访问）</span>
                </div>
              )}
              {post.can_moderate && !post.plaza_hidden && !post.show_in_plaza && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <Home className="h-4 w-4 shrink-0" />
                  <span>已解除广场撤下，但作者当前设为仅个人主页展示</span>
                </div>
              )}
            </div>
          )}

        {/* Action Bar */}
        {actionError && (
          <div className="mt-6 rounded-xl border border-rose-400/50 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
            {actionError}
          </div>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[hsl(var(--border))] pt-5">
          <div className="flex flex-wrap items-center gap-2">
            {post.visibility !== 'draft' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void toggleLike()}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition ${
                  post.viewer_has_liked
                    ? 'btn-shoka shadow-sm'
                    : 'border border-[hsl(var(--border))] hover:border-[hsl(var(--primary)/0.45)] hover:text-[hsl(var(--primary))]'
                }`}
              >
                <Heart className={`h-4 w-4 ${post.viewer_has_liked ? 'fill-current' : ''}`} />
                点赞 · {post.like_count}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggleBookmark()}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition ${
                post.viewer_has_bookmarked
                  ? 'bg-amber-500 text-white'
                  : 'border border-[hsl(var(--border))] hover:border-amber-400 hover:text-amber-500'
              }`}
            >
              <Bookmark className={`h-4 w-4 ${post.viewer_has_bookmarked ? 'fill-current' : ''}`} />
              收藏 · {post.bookmark_count}
            </button>
            <button
              type="button"
              onClick={() => void copyLink()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-4 py-2 text-xs font-semibold transition hover:border-[var(--color-blue)] hover:text-[var(--color-blue)]"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Link2 className="h-4 w-4" />}
              {copied ? '已复制' : '分享链接'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {post.can_edit && post.visibility !== 'draft' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void quickUpdate({ author_pinned: !post.author_pinned })}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                  post.author_pinned
                    ? 'border-[hsl(var(--primary)/0.5)] bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]'
                    : 'border-[hsl(var(--border))] hover:text-[hsl(var(--primary))]'
                }`}
              >
                <Pin className="h-3.5 w-3.5" />
                {post.author_pinned ? '取消个人置顶' : '个人置顶'}
              </button>
            )}
            {post.can_edit && isCommunityVis && !post.plaza_hidden && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void quickUpdate({ show_in_plaza: !post.show_in_plaza })}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                  post.show_in_plaza
                    ? 'border-[hsl(var(--border))] hover:text-[hsl(var(--primary))]'
                    : 'border-slate-500/35 bg-slate-500/12 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Home className="h-3.5 w-3.5" />
                {post.show_in_plaza ? '设为仅个人主页' : '恢复全站广场展示'}
              </button>
            )}
            {post.can_moderate && (
              <>
                <button
                  type="button"
                  disabled={busy || !effectiveInPlaza}
                  title={!effectiveInPlaza ? plazaDisabledTooltip : undefined}
                  onClick={() => void moderate({ is_pinned: !post.is_pinned })}
                  className="rounded-full border border-[hsl(var(--border))] px-3 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {post.is_pinned ? '取消置顶' : '置顶'}
                </button>
                <button
                  type="button"
                  disabled={busy || !effectiveInPlaza}
                  title={!effectiveInPlaza ? plazaDisabledTooltip : undefined}
                  onClick={() => void moderate({ is_featured: !post.is_featured })}
                  className="rounded-full border border-[hsl(var(--border))] px-3 py-1.5 text-xs font-semibold hover:text-amber-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {post.is_featured ? '取消精华' : '设为精华'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void moderate({ plaza_hidden: !post.plaza_hidden })}
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    post.plaza_hidden
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                      : 'border-[hsl(var(--border))] hover:text-rose-500'
                  }`}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  {post.plaza_hidden ? '解除广场撤下' : '撤出广场'}
                </button>
              </>
            )}
            {post.can_edit && (
              <Link
                to={`/write/${post.id}`}
                className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] px-3.5 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
              >
                <Edit3 className="h-3.5 w-3.5" /> 编辑
              </Link>
            )}
            {post.can_delete && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void del()}
                className="inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/10 px-3.5 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/20 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除
              </button>
            )}
          </div>
        </div>

        {/* Silk-Thread Prev / Next Pagination */}
        {(post.prev_post || post.next_post) && (
          <div className="post-pagination">
            {post.prev_post ? (
              <Link
                to={`/post/${encodeURIComponent(post.prev_post.slug)}`}
                className="flex flex-col gap-1 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] p-4 transition hover:border-[hsl(var(--primary)/0.38)] hover:bg-[hsl(var(--primary)/0.07)]"
              >
                <span className="inline-flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
                  <ArrowLeft className="h-3.5 w-3.5 text-[hsl(var(--primary))]" /> 上一篇
                </span>
                <span className="line-clamp-2 text-sm font-semibold">{post.prev_post.title}</span>
              </Link>
            ) : (
              <span />
            )}
            {post.next_post ? (
              <Link
                to={`/post/${encodeURIComponent(post.next_post.slug)}`}
                className="flex flex-col items-end gap-1 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] p-4 text-right transition hover:border-[hsl(var(--primary)/0.38)] hover:bg-[hsl(var(--primary)/0.07)]"
              >
                <span className="inline-flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
                  下一篇 <ArrowRight className="h-3.5 w-3.5 text-[hsl(var(--primary))]" />
                </span>
                <span className="line-clamp-2 text-sm font-semibold">{post.next_post.title}</span>
              </Link>
            ) : (
              <span />
            )}
          </div>
        )}
      </article>
      {!isLocked && <Discovery key={post.slug} post={post} />}

      <CommentsSection
        postId={post.id}
        postAuthorId={post.author.id}
        comments={comments}
        isDraft={post.visibility === 'draft'}
        unlockToken={unlockToken}
        commentsDisabled={commentsDisabled}
        disabledReason={commentsDisabledReason}
        onChange={(update) => {
          if (currentPostIdRef.current === post.id) setComments(update)
        }}
      />
    </TwoColumnLayout>
  )
}
