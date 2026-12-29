import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePage, useRequest, Pagination, ErrorCard, useOverviewRequest } from '../components/Pagination'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Bold,
  Bookmark,
  BookOpen,
  ChevronDown,
  Code,
  Columns2,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FilePenLine,
  GitBranch,
  Globe,
  Heading2,
  Heart,
  HelpCircle,
  Image as ImageIcon,
  Italic,
  KeyRound,
  Languages,
  Layers,
  Link2,
  Lock,
  MessageCircle,
  PenSquare,
  Quote,
  RotateCcw,
  Save,
  Send,
  Sigma,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { api, COVER_PRESETS } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { MarkdownRenderer } from '../components/MarkdownRenderer'
import { formatDate, visibilityLabel } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import type { BlogPostPayload, BlogPostSummary, BlogVisibility } from '../types'

interface LocalDraftSnapshot {
  title: string
  summary: string
  contentMd: string
  coverUrl: string
  category: string
  seriesName: string
  tags: string[]
  visibility: BlogVisibility
  relatedUrl: string
  commentsEnabled: boolean
  savedAt: string
}

function formatHms(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function formatDraftDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const y = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${mo}-${day} ${formatHms(iso)}`
}

function draftsDiffer(a: Omit<LocalDraftSnapshot, 'savedAt'>, b: Omit<LocalDraftSnapshot, 'savedAt'>): boolean {
  return (
    a.title !== b.title ||
    a.summary !== b.summary ||
    a.contentMd !== b.contentMd ||
    a.coverUrl !== b.coverUrl ||
    a.category !== b.category ||
    a.seriesName !== b.seriesName ||
    a.visibility !== b.visibility ||
    a.relatedUrl !== b.relatedUrl ||
    a.commentsEnabled !== b.commentsEnabled ||
    a.tags.length !== b.tags.length ||
    a.tags.some((t, i) => t !== b.tags[i])
  )
}

const DEFAULT_CATEGORIES = ['题解', '算法笔记', '比赛游记', '模板整理', '学习随笔', '经验分享']

const VISIBILITY_CARDS: {
  id: BlogVisibility
  label: string
  desc: string
  icon: typeof Globe
}[] = [
  { id: 'public', label: '公开可见', desc: '所有人可见，展示在博客园广场', icon: Globe },
  { id: 'team', label: '仅队内可见', desc: '仅登录后的集训队成员可见', icon: Users },
  { id: 'private', label: '仅自己可见', desc: '严格私密，他人与管理员均不可见', icon: Lock },
  { id: 'draft', label: '保存草稿', desc: '未发布草稿，仅自己在写作室可见', icon: FilePenLine },
]

export function StudioPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (searchParams.get('tab') || 'all') as 'all' | BlogVisibility | 'bookmarked'
  const { page } = usePage()
  const { data: overview, error: overviewError } = useOverviewRequest()
  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionError, setActionError] = useState('')
  const { data, error, loading, refresh } = useRequest(useCallback(() => api.listPosts(
    tab === 'bookmarked' ? { bookmarked: true, page, page_size: 40 } : {
      mine: true, visibility: tab === 'all' ? undefined : tab, sort: 'updated', page, page_size: 40,
    }
  ), [tab, page]), !!user)

  const changeVis = async (post: BlogPostSummary, v: BlogVisibility) => {
    setActionError('')
    setBusyId(post.id)
    try {
      await api.updatePost(post.id, { visibility: v })
      refresh()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusyId(null)
    }
  }

  const del = async (post: BlogPostSummary) => {
    if (!window.confirm(`确定删除《${post.title}》吗？`)) return
    setActionError('')
    setBusyId(post.id)
    try {
      await api.deletePost(post.id)
      refresh()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusyId(null)
    }
  }

  const cover = (
    <HeroCover presetKey="sakura-spring" compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-4xl font-extrabold tracking-widest">
        写作室 · Studio
      </h1>
      <p className="motion-rise shadow-text mt-3 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
        = 管理你的公开文章、队内分享、仅自己可见私密笔记与草稿箱 =
      </p>
      {user && (
        <div className="motion-rise mt-5 flex flex-wrap items-center justify-center gap-3" style={{ '--i': 2 } as React.CSSProperties}>
          <Link to="/write" className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold shadow-md">
            <PenSquare className="h-4 w-4" /> 新建文章
          </Link>
          <Link
            to="/media"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/40 bg-white/18 px-5 py-2 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-white/28"
          >
            <ImageIcon className="h-4 w-4" /> 媒体库
          </Link>
        </div>
      )}
    </HeroCover>
  )

  if (!user) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-10 text-center">
          <Lock className="mx-auto h-10 w-10 text-[hsl(var(--primary))]" />
          <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">登录集训队账号后即可进入写作室</p>
          <Link to="/login" className="btn-shoka mt-5 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            立即登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  const tabs = [
    { id: 'all', label: '全部我的', icon: BookOpen },
    { id: 'public', label: '公开', icon: Globe },
    { id: 'team', label: '仅队内', icon: Users },
    { id: 'private', label: '仅自己可见', icon: Lock },
    { id: 'draft', label: '草稿箱', icon: FilePenLine },
    { id: 'bookmarked', label: '我的收藏', icon: Bookmark },
  ] as const

  return (
    <TwoColumnLayout
      cover={cover}
      sider={
        <HomeSider
          stats={{
            articles: overview?.total_posts ?? 0,
            categories: overview?.total_categories ?? 0,
            tags: overview?.total_tags ?? 0,
          }}
        />
      }
    >
      <div className="koharu-surface flex flex-wrap gap-2 rounded-2xl p-3.5">
        {tabs.map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSearchParams(t.id === 'all' ? {} : { tab: t.id })}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === t.id ? 'btn-shoka shadow-xs' : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          )
        })}
      </div>

      <ErrorCard error={overviewError || actionError} />
      {error ? <ErrorCard error={error} /> : loading ? (
        <div className="koharu-surface h-40 animate-pulse rounded-2xl opacity-70" />
      ) : data && data.items.length > 0 ? (
        <div className="space-y-3.5">
          {data.items.map((p) => {
            const vis = visibilityLabel(p.visibility)
            return (
              <div
                key={p.id}
                className="koharu-surface flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${vis.cls}`}>
                      {vis.label}
                    </span>
                    <span className="rounded-full bg-[hsl(var(--muted))] px-2.5 py-0.5 text-xs">
                      {p.category}
                    </span>
                  </div>
                  <Link
                    to={`/post/${encodeURIComponent(p.slug)}`}
                    className="block truncate font-koharu-round text-lg font-bold text-[hsl(var(--primary))] hover:text-[var(--color-blue)]"
                  >
                    {p.title}
                  </Link>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                    <span>更新于 {formatDate(p.updated_at)}</span>
                    <span>{p.word_count} 字</span>
                    <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> {p.view_count}</span>
                    <span className="inline-flex items-center gap-1"><Heart className="h-3.5 w-3.5 text-[var(--color-pink)]" /> {p.like_count}</span>
                    <span className="inline-flex items-center gap-1"><MessageCircle className="h-3.5 w-3.5 text-[var(--color-blue)]" /> {p.comment_count}</span>
                  </div>
                </div>

                {tab !== 'bookmarked' && p.author.id === user.id && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={p.visibility}
                      disabled={busyId === p.id}
                      onChange={(e) => void changeVis(p, e.target.value as BlogVisibility)}
                      className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2.5 py-1.5 text-xs font-medium"
                    >
                      <option value="public">公开可见</option>
                      <option value="team">仅队内可见</option>
                      <option value="private">仅自己可见</option>
                      <option value="draft">草稿</option>
                    </select>
                    <Link
                      to={`/write/${p.id}`}
                      className="inline-flex items-center gap-1 rounded-xl border border-[hsl(var(--border))] px-3 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> 编辑
                    </Link>
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => void del(p)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 删除
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
          这里暂时空空如也 ✨
        </div>
      )}
      <Pagination data={data} />
    </TwoColumnLayout>
  )
}

export function WritePostPage() {
  const { id } = useParams()
  const { user, loading } = useAuth()
  if (loading) return <TwoColumnLayout cover={null}><p className="pt-24">加载中…</p></TwoColumnLayout>
  return <PostEditor key={JSON.stringify([id, user?.id])} />
}

function PostEditor() {
  const { id } = useParams<{ id: string }>()
  const isEdit = Boolean(id)
  const { user } = useAuth()
  const { categories: siteCategories, categoriesLoaded, loading: siteConfigLoading } = useSiteConfig()
  const navigate = useNavigate()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const enabledCategoryNames = useMemo(
    () => siteCategories.filter((c) => c.is_enabled).map((c) => c.name),
    [siteCategories]
  )
  const defaultNewCategory = useMemo(() => {
    if (categoriesLoaded) return enabledCategoryNames[0] ?? ''
    if (!siteConfigLoading) return DEFAULT_CATEGORIES[0]
    return ''
  }, [categoriesLoaded, enabledCategoryNames, siteConfigLoading])
  const allCategoriesDisabled =
    !isEdit && categoriesLoaded && enabledCategoryNames.length === 0

  const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>('split')
  const [ready, setReady] = useState(!isEdit)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [contentMd, setContentMd] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [category, setCategory] = useState(() => (isEdit ? DEFAULT_CATEGORIES[0] : defaultNewCategory))
  const [seriesName, setSeriesName] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  const [visibility, setVisibility] = useState<BlogVisibility>('public')
  const [relatedUrl, setRelatedUrl] = useState('')
  const [commentsEnabled, setCommentsEnabled] = useState(true)
  const [isPasswordProtected, setIsPasswordProtected] = useState(false)
  const [postPassword, setPostPassword] = useState('')
  const [clearPassword, setClearPassword] = useState(false)

  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const initialPostRef = useRef<(BlogPostPayload & { slug: string }) | null>(null)
  const baselineDraftRef = useRef<Omit<LocalDraftSnapshot, 'savedAt'>>({
    title: '',
    summary: '',
    contentMd: '',
    coverUrl: '',
    category: isEdit ? DEFAULT_CATEGORIES[0] : defaultNewCategory,
    seriesName: '',
    tags: [],
    visibility: 'public',
    relatedUrl: '',
    commentsEnabled: true,
  })
  const categoryTouchedRef = useRef(false)
  const [draftChecked, setDraftChecked] = useState(false)
  const skipBeforeUnloadRef = useRef(false)
  const [pendingDraft, setPendingDraft] = useState<LocalDraftSnapshot | null>(null)
  const [localSavedAt, setLocalSavedAt] = useState<string | null>(null)

  const uploadingCountRef = useRef(0)
  const [uploadingCount, setUploadingCount] = useState(0)
  const coverSelectionSeqRef = useRef(0)
  const [error, setError] = useState<string | null>(null)

  const draftKey = user ? `koharu_draft_${user.id}_${id ?? 'new'}` : null

  const categoryOptions = useMemo(() => {
    if (!isEdit) {
      if (categoriesLoaded) return enabledCategoryNames
      return siteConfigLoading ? [] : DEFAULT_CATEGORIES
    }
    const base =
      categoriesLoaded
        ? enabledCategoryNames
        : siteConfigLoading
          ? []
          : DEFAULT_CATEGORIES
    const initialCat = initialPostRef.current?.category?.trim()
    if (initialCat && !base.includes(initialCat)) {
      return [...base, initialCat]
    }
    return base
  }, [isEdit, categoriesLoaded, enabledCategoryNames, siteConfigLoading])

  // Auto-sync initial category for new posts before user manually picks one or restores a draft
  useEffect(() => {
    if (isEdit || categoryTouchedRef.current || pendingDraft !== null) return
    baselineDraftRef.current = {
      ...baselineDraftRef.current,
      category: defaultNewCategory,
    }
    setCategory((prev) => (prev === defaultNewCategory ? prev : defaultNewCategory))
  }, [isEdit, defaultNewCategory, pendingDraft])

  useEffect(() => {
    if (!isEdit || !id || !user) return
    let alive = true
    api
      .getPost(id, false)
      .then((p) => {
        if (!alive) return
        if (!p.can_edit) return setError('你没有权限编辑这篇文章')
        const loadedCategory = p.category || DEFAULT_CATEGORIES[0]
        const loadedCommentsEnabled = p.comments_enabled ?? true
        initialPostRef.current = {
          slug: p.slug,
          title: p.title.trim(),
          summary: p.summary?.trim() || '',
          content_md: p.content_md || '',
          cover_url: p.cover_url?.trim() || null,
          category: p.category?.trim() || DEFAULT_CATEGORIES[0],
          series_name: p.series_name?.trim() || null,
          tags: p.tags || [],
          visibility: p.visibility,
          related_problem_url: p.related_problem_url?.trim() || null,
          comments_enabled: loadedCommentsEnabled,
        }
        baselineDraftRef.current = {
          title: p.title,
          summary: p.summary || '',
          contentMd: p.content_md || '',
          coverUrl: p.cover_url || '',
          category: loadedCategory,
          seriesName: p.series_name || '',
          tags: p.tags || [],
          visibility: p.visibility,
          relatedUrl: p.related_problem_url || '',
          commentsEnabled: loadedCommentsEnabled,
        }
        setReady(true)
        setTitle(p.title)
        setSummary(p.summary || '')
        setContentMd(p.content_md || '')
        setCoverUrl(p.cover_url || '')
        setCategory(loadedCategory)
        setSeriesName(p.series_name || '')
        setTags(p.tags || [])
        setVisibility(p.visibility)
        setRelatedUrl(p.related_problem_url || '')
        setCommentsEnabled(loadedCommentsEnabled)
        setIsPasswordProtected(Boolean(p.is_password_protected))
        setPostPassword('')
        setClearPassword(false)
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : '加载失败'))
    return () => { alive = false }
  }, [id, isEdit, user?.id])

  // Check for existing local draft once ready (and after site categories settle for new posts)
  useEffect(() => {
    if (!ready || (!isEdit && siteConfigLoading) || !draftKey || draftChecked) return
    setDraftChecked(true)
    try {
      const raw = localStorage.getItem(draftKey)
      if (!raw) return
      const parsed = JSON.parse(raw) as Partial<LocalDraftSnapshot>
      if (!parsed || typeof parsed !== 'object') return
      const normalized: LocalDraftSnapshot = {
        title: typeof parsed.title === 'string' ? parsed.title : '',
        summary: typeof parsed.summary === 'string' ? parsed.summary : '',
        contentMd: typeof parsed.contentMd === 'string' ? parsed.contentMd : '',
        coverUrl: typeof parsed.coverUrl === 'string' ? parsed.coverUrl : '',
        category: typeof parsed.category === 'string' ? parsed.category : baselineDraftRef.current.category,
        seriesName: typeof parsed.seriesName === 'string' ? parsed.seriesName : '',
        tags: Array.isArray(parsed.tags) ? parsed.tags.filter((x): x is string => typeof x === 'string') : [],
        visibility: parsed.visibility === 'public' || parsed.visibility === 'team' || parsed.visibility === 'private' || parsed.visibility === 'draft'
          ? parsed.visibility
          : 'public',
        relatedUrl: typeof parsed.relatedUrl === 'string' ? parsed.relatedUrl : '',
        commentsEnabled: typeof parsed.commentsEnabled === 'boolean' ? parsed.commentsEnabled : true,
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      }
      if (draftsDiffer(normalized, baselineDraftRef.current)) {
        setPendingDraft(normalized)
      }
    } catch {
      // ignore corrupted draft
    }
  }, [ready, isEdit, siteConfigLoading, draftKey, draftChecked])

  const currentSnapshot = useMemo<Omit<LocalDraftSnapshot, 'savedAt'>>(
    () => ({
      title,
      summary,
      contentMd,
      coverUrl,
      category,
      seriesName,
      tags,
      visibility,
      relatedUrl,
      commentsEnabled,
    }),
    [title, summary, contentMd, coverUrl, category, seriesName, tags, visibility, relatedUrl, commentsEnabled]
  )

  const hasUnsavedFieldEdits = useMemo(
    () => ready && draftsDiffer(currentSnapshot, baselineDraftRef.current),
    [ready, currentSnapshot]
  )
  const hasUnsavedChanges = hasUnsavedFieldEdits || Boolean(postPassword.trim()) || clearPassword

  // Debounced auto-save to localStorage (1500ms); suspended while pendingDraft awaits user choice,
  // and clears stale local draft when edits are reverted back to baseline.
  useEffect(() => {
    if (!ready || !draftChecked || !draftKey || saving || pendingDraft !== null) return
    if (!hasUnsavedFieldEdits) {
      try {
        localStorage.removeItem(draftKey)
      } catch {
        // ignore storage errors
      }
      setLocalSavedAt(null)
      return
    }
    const timer = window.setTimeout(() => {
      if (savingRef.current) return
      const savedAt = new Date().toISOString()
      const payload: LocalDraftSnapshot = { ...currentSnapshot, savedAt }
      try {
        localStorage.setItem(draftKey, JSON.stringify(payload))
        setLocalSavedAt(savedAt)
      } catch {
        // ignore storage quota errors
      }
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [ready, draftChecked, draftKey, saving, pendingDraft, hasUnsavedFieldEdits, currentSnapshot])

  // Leave guard when there are unsaved local edits
  useEffect(() => {
    if (!hasUnsavedChanges) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (skipBeforeUnloadRef.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hasUnsavedChanges])

  const restoreDraft = () => {
    if (!pendingDraft) return
    categoryTouchedRef.current = true
    setTitle(pendingDraft.title)
    setSummary(pendingDraft.summary)
    setContentMd(pendingDraft.contentMd)
    setCoverUrl(pendingDraft.coverUrl)
    setCategory(pendingDraft.category)
    setSeriesName(pendingDraft.seriesName)
    setTags(pendingDraft.tags)
    setVisibility(pendingDraft.visibility)
    setRelatedUrl(pendingDraft.relatedUrl)
    setCommentsEnabled(pendingDraft.commentsEnabled)
    setLocalSavedAt(pendingDraft.savedAt)
    setPendingDraft(null)
  }

  const discardDraft = () => {
    if (draftKey) {
      try {
        localStorage.removeItem(draftKey)
      } catch {
        // ignore
      }
    }
    setPendingDraft(null)
    setLocalSavedAt(null)
  }

  const insert = (before: string, after = '', ph = '') => {
    const el = textareaRef.current
    if (!el) return setContentMd((s) => `${s}${before}${ph}${after}`)
    const s = el.selectionStart
    const e = el.selectionEnd
    const sel = el.value.slice(s, e) || ph
    setContentMd(prev => prev.slice(0, s) + before + (prev.slice(s, e) || ph) + after + prev.slice(e))
    window.requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(s + before.length, s + before.length + sel.length)
    })
  }

  const upload = async (file: File, target: 'body' | 'cover') => {
    if (savingRef.current) return
    const coverSeq = target === 'cover' ? ++coverSelectionSeqRef.current : 0
    setUploadingCount(++uploadingCountRef.current)
    setError(null)
    try {
      const res = await api.uploadImage(file)
      if (!mounted.current) return
      if (target === 'cover') {
        if (coverSeq !== coverSelectionSeqRef.current) return
        setCoverUrl(res.url)
      } else {
        insert(`![image](${res.url})\n`)
      }
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : '上传图片失败')
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1)
      if (mounted.current) setUploadingCount(uploadingCountRef.current)
    }
  }

  const save = async (overrideVis?: BlogVisibility) => {
    if (!ready || savingRef.current) return
    if (allCategoriesDisabled) return setError('管理员已停用所有分类，请先启用分类后再发布')
    if (uploadingCountRef.current > 0) return setError('图片正在上传中，请稍候完成后再保存')
    if (!title.trim()) return setError('请先填写标题')
    savingRef.current = true
    setSaving(true)
    setError(null)
    const effectiveVis = overrideVis ?? visibility
    const supportsPassword = effectiveVis === 'public' || effectiveVis === 'team'
    const trimmedPassword = postPassword.trim()
    const payload = {
      title: title.trim(),
      summary: summary.trim(),
      content_md: contentMd,
      cover_url: coverUrl.trim() || null,
      category:
        category.trim() ||
        defaultNewCategory ||
        (isEdit ? initialPostRef.current?.category || DEFAULT_CATEGORIES[0] : DEFAULT_CATEGORIES[0]),
      series_name: seriesName.trim() || null,
      tags,
      visibility: effectiveVis,
      related_problem_url: relatedUrl.trim() || null,
      comments_enabled: commentsEnabled,
    }
    const clearDraftAndLeave = (slug: string) => {
      skipBeforeUnloadRef.current = true
      if (draftKey) {
        try {
          localStorage.removeItem(draftKey)
        } catch {
          // ignore
        }
      }
      if (mounted.current) navigate(`/post/${encodeURIComponent(slug)}`)
    }
    try {
      let saved
      if (isEdit && id) {
        const initial = initialPostRef.current
        if (!initial) throw new Error('文章尚未加载完成')
        const patch: Partial<BlogPostPayload> = {}
        for (const field of Object.keys(payload) as (keyof typeof payload)[]) {
          const changed = field === 'tags'
            ? tags.length !== initial.tags.length || tags.some((tag, i) => tag !== initial.tags[i])
            : payload[field] !== initial[field]
          if (changed) Object.assign(patch, { [field]: payload[field] })
        }
        if (supportsPassword) {
          if (clearPassword && isPasswordProtected) {
            patch.clear_password = true
          } else if (trimmedPassword) {
            patch.password = trimmedPassword
          }
        }
        if (!Object.keys(patch).length) {
          clearDraftAndLeave(initial.slug)
          return
        }
        saved = await api.updatePost(Number(id), patch)
      } else {
        const createPayload: BlogPostPayload = { ...payload }
        if (supportsPassword && trimmedPassword) {
          createPayload.password = trimmedPassword
        }
        saved = await api.createPost(createPayload)
      }
      clearDraftAndLeave(saved.slug)
    } catch (err) {
      skipBeforeUnloadRef.current = false
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const cover = (
    <HeroCover coverUrl={coverUrl || null} compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-3xl font-extrabold sm:text-4xl">
        {isEdit ? '编辑文章' : '创作新文章'}
      </h1>
      <p className="motion-rise shadow-text mt-2 text-xs text-white/90 sm:text-sm" style={{ '--i': 1 } as React.CSSProperties}>
        Markdown · KaTeX 数学公式 · Mac 代码高亮 · 粘贴传图 · 四级可见性
      </p>
    </HeroCover>
  )

  if (!user) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-10 text-center">
          <p className="text-sm text-[hsl(var(--muted-foreground))]">请先登录后再写作</p>
          <Link to="/login" className="btn-shoka mt-4 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  if (!ready) return <TwoColumnLayout cover={cover}>
    {error ? <ErrorCard error={error} /> : <p role="status" className="py-10 text-center">正在加载文章…</p>}
  </TwoColumnLayout>

  return (
    <TwoColumnLayout cover={cover} fullWidth>
      <fieldset disabled={saving} className="min-w-0 space-y-5">
        <div className="koharu-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3">
          <Link to="/studio" className="inline-flex items-center gap-1.5 text-sm font-medium text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]">
            <ArrowLeft className="h-4 w-4" /> 返回写作室
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {localSavedAt && (
              <span className="rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-300 tabular-nums">
                已本地暂存 {formatHms(localSavedAt)}
              </span>
            )}
            <div className="flex rounded-full bg-[hsl(var(--muted))] p-0.5 text-xs">
              {(
                [
                  { id: 'edit', label: '纯编辑', icon: FilePenLine },
                  { id: 'split', label: '分栏预览', icon: Columns2 },
                  { id: 'preview', label: '纯预览', icon: Eye },
                ] as const
              ).map((m) => {
                const Icon = m.icon
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setViewMode(m.id)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium ${
                      viewMode === m.id ? 'bg-[hsl(var(--card))] text-[hsl(var(--primary))] shadow-xs' : 'text-[hsl(var(--muted-foreground))]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" /> {m.label}
                  </button>
                )
              })}
            </div>
            {uploadingCount > 0 && <span role="status" className="text-sm">正在上传 {uploadingCount} 张图片…</span>}
            <button
              type="button"
              disabled={saving || uploadingCount > 0 || allCategoriesDisabled}
              onClick={() => void save('draft')}
              className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] px-4 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> 存草稿
            </button>
            <button
              type="button"
              disabled={saving || uploadingCount > 0 || allCategoriesDisabled}
              onClick={() => void save()}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-5 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" /> {saving ? '保存中...' : isEdit ? '保存更新' : '发布文章'}
            </button>
          </div>
        </div>

        {pendingDraft && (
          <div className="koharu-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[hsl(var(--primary)/0.35)] bg-[hsl(var(--primary)/0.08)] px-5 py-3 text-xs">
            <div className="flex items-center gap-2 font-medium text-[hsl(var(--foreground))]">
              <RotateCcw className="h-4 w-4 text-[hsl(var(--primary))]" />
              <span>检测到本地未保存草稿（保存于 {formatDraftDateTime(pendingDraft.savedAt)}）</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={restoreDraft}
                className="btn-shoka rounded-full px-3.5 py-1 text-xs font-semibold"
              >
                恢复草稿
              </button>
              <button
                type="button"
                onClick={discardDraft}
                className="rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3.5 py-1 text-xs font-semibold text-[hsl(var(--muted-foreground))] hover:text-rose-500"
              >
                丢弃
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
            {error}
          </div>
        )}

        {/* Metadata */}
        <div className="koharu-surface space-y-5 rounded-2xl p-6">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="输入一个响亮的标题..."
            className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 font-koharu-round text-lg font-bold focus:border-[hsl(var(--primary))] focus:outline-none"
          />

          <div className="text-sm">摘要 {Array.from(summary).length}/600</div>
          <input value={summary} onChange={e => setSummary(e.target.value)} aria-label="摘要（选填）"
            placeholder="留空将自动从正文提取摘要"
            className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm" />

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {VISIBILITY_CARDS.map((v) => {
              const Icon = v.icon
              const active = visibility === v.id
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVisibility(v.id)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                    active
                      ? 'border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)]'
                      : 'border-[hsl(var(--border))] bg-[hsl(var(--background))] hover:border-[hsl(var(--primary)/0.4)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-bold">
                    <Icon className="h-4 w-4 text-[hsl(var(--primary))]" /> {v.label}
                  </span>
                  <span className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">{v.desc}</span>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">分类</label>
              <input
                type="text"
                value={category}
                disabled={allCategoriesDisabled}
                onChange={(e) => {
                  categoryTouchedRef.current = true
                  setCategory(e.target.value)
                }}
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm disabled:opacity-50"
              />
              {allCategoriesDisabled ? (
                <p className="mt-2 text-xs font-medium text-rose-500">
                  管理员已停用所有分类，请先启用分类后再发布
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {categoryOptions.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        categoryTouchedRef.current = true
                        setCategory(c)
                      }}
                      className={`rounded-full px-2.5 py-0.5 text-xs ${
                        category === c ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">专栏 / 系列（可选）</label>
              <input
                type="text"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
                placeholder="如：动态规划专题"
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm"
              />
              <input
                type="url"
                value={relatedUrl}
                onChange={(e) => setRelatedUrl(e.target.value)}
                placeholder="关联原题链接 https://...（可选）"
                className="mt-2 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">标签 {tags.length}/10（每个最多 32 字，回车添加）</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault()
                      const clean = tagInput.trim().replace(/^#/, '')
                      if (Array.from(clean).length > 32) return setError('每个标签最多 32 字')
                      if (clean && !tags.includes(clean) && tags.length < 10) setTags([...tags, clean])
                      setTagInput('')
                    }
                  }}
                  placeholder="DP、图论、CF..."
                  className="min-w-0 flex-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary)/0.14)] px-2.5 py-0.5 text-xs font-medium text-[hsl(var(--primary))]"
                  >
                    #{t}
                    <button type="button" onClick={() => setTags(tags.filter((x) => x !== t))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Comments Toggle & Optional Post Password Protection */}
          <div className="grid grid-cols-1 gap-4 border-t border-[hsl(var(--border))] pt-4 md:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm">
              <span className="flex items-center gap-2 font-semibold">
                <MessageCircle className="h-4 w-4 text-[hsl(var(--primary))]" />
                允许读者评论
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={commentsEnabled}
                onChange={(e) => setCommentsEnabled(e.target.checked)}
                className="h-6 w-11 shrink-0 appearance-none rounded-full bg-slate-400 p-1 transition before:block before:size-4 before:rounded-full before:bg-white before:transition checked:bg-[hsl(var(--primary))] checked:before:translate-x-5"
              />
            </label>

            {(visibility === 'public' || visibility === 'team') && (
              <div className="space-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <KeyRound className="h-4 w-4 text-[hsl(var(--primary))]" />
                    访问密码保护（选填）
                  </span>
                  {isEdit && isPasswordProtected && (
                    <span className="rounded-full bg-[hsl(var(--primary)/0.14)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
                      已开启密码保护
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={clearPassword}
                  value={postPassword}
                  onChange={(e) => setPostPassword(e.target.value)}
                  placeholder="留空则不设置 / 保持原密码"
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-xs focus:border-[hsl(var(--primary))] focus:outline-none disabled:opacity-50"
                />
                {isEdit && isPasswordProtected && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setClearPassword(checked)
                        if (checked) setPostPassword('')
                      }}
                      className="rounded accent-[#e9546b]"
                    />
                    清除访问密码
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Cover picker */}
          <div className="flex flex-wrap items-center gap-2 border-t border-[hsl(var(--border))] pt-4 text-xs">
            <span className="font-semibold text-[hsl(var(--muted-foreground))]">文章封面：</span>
            {COVER_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                disabled={saving}
                onClick={() => {
                  ++coverSelectionSeqRef.current
                  setCoverUrl(`preset:${p.key}`)
                }}
                className={`overflow-hidden rounded-lg border-2 transition ${
                  coverUrl === `preset:${p.key}` ? 'border-[hsl(var(--primary))] scale-105' : 'border-transparent opacity-80 hover:opacity-100'
                }`}
                title={p.name}
              >
                <img src={p.url} alt={p.name} className="h-9 w-16 object-cover" />
              </button>
            ))}
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 font-semibold hover:text-[hsl(var(--primary))]">
              <Upload className="h-3.5 w-3.5" /> 上传自定义封面
              <input
                type="file"
                disabled={saving}
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  if (savingRef.current) return
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void upload(f, 'cover')
                }}
              />
            </label>
            {coverUrl && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  ++coverSelectionSeqRef.current
                  setCoverUrl('')
                }}
                className="text-rose-500 hover:underline"
              >
                清除封面
              </button>
            )}
          </div>
        </div>

        <div className="text-sm">正文 {Array.from(contentMd).length.toLocaleString('en-US')}/200,000</div>
        {/* Split Editor */}
        <div className="koharu-surface overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.45)] px-4 py-2">
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" onClick={() => insert('## ', '', '小节标题')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Heading2 className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('**', '**', '加粗')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Bold className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('*', '*', '斜体')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Italic className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('`', '`', 'code')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Code className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('\n```cpp\n', '\n```\n', '#include <bits/stdc++.h>')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><FileCode2 className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('\n$$\n', '\n$$\n', 'dp[i] = \\min_{j<i}(dp[j] + w(j,i))')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Sigma className="h-4 w-4" /></button>
              <button type="button" onClick={() => insert('\n> ', '\n', '引用说明')} className="rounded-lg p-2 hover:bg-[hsl(var(--primary)/0.12)]"><Quote className="h-4 w-4" /></button>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary)/0.12)]">
                <ImageIcon className="h-4 w-4" /> 插图
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    if (savingRef.current) return
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void upload(f, 'body')
                  }}
                />
              </label>
            </div>
            <span className="text-xs text-[hsl(var(--muted-foreground))]">支持直接 Ctrl/Cmd+V 粘贴截图</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.25)] px-4 py-2 text-xs">
            <span className="mr-1 inline-flex items-center gap-1 font-semibold text-[hsl(var(--muted-foreground))]">
              <Sparkles className="h-3.5 w-3.5 text-[hsl(var(--primary))]" /> Koharu 扩展语法：
            </span>
            <button type="button" onClick={() => insert('\n:::note 提示\n', '\n:::\n', '内容...')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              提示块
            </button>
            <button type="button" onClick={() => insert('\n:::details 点击展开详情\n', '\n:::\n', '内容...')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <ChevronDown className="h-3.5 w-3.5" /> 折叠块
            </button>
            <button type="button" onClick={() => insert('\n:::tabs\n@tab C++\n```cpp\n// code\n```\n@tab Python\n```python\n# code\n```\n:::\n')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <Layers className="h-3.5 w-3.5" /> 标签卡
            </button>
            <button type="button" onClick={() => insert('\n```mermaid\ngraph LR\n  A[Start] --> B[AC]\n```\n')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <GitBranch className="h-3.5 w-3.5" /> Mermaid
            </button>
            <button type="button" onClick={() => insert('\n```quiz\nQ: 快速排序的平均时间复杂度是？\n- [ ] O(n)\n- [x] O(n log n)\n- [ ] O(n^2)\n> 平均情况下为 O(n log n)。\n```\n')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <HelpCircle className="h-3.5 w-3.5" /> Quiz
            </button>
            <button type="button" onClick={() => insert('||', '||', '隐藏内容')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <EyeOff className="h-3.5 w-3.5" /> 剧透
            </button>
            <button type="button" onClick={() => insert('{', '}(zhù yīn)', '汉字')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <Languages className="h-3.5 w-3.5" /> 注音
            </button>
            <button type="button" onClick={() => insert('\n:::card\ntitle: USST XCPC\nurl: https://example.com\ndesc: 算法竞赛学习资料\n:::\n')} className="inline-flex items-center gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 font-medium hover:border-[hsl(var(--primary)/0.5)] hover:text-[hsl(var(--primary))]">
              <Link2 className="h-3.5 w-3.5" /> 链接卡
            </button>
          </div>

          <div className={`grid min-h-[540px] ${viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2 lg:divide-x lg:divide-[hsl(var(--border))]' : 'grid-cols-1'}`}>
            {viewMode !== 'preview' && (
              <textarea
                ref={textareaRef}
                value={contentMd}
                onChange={(e) => setContentMd(e.target.value)}
                onPaste={(e) => {
                  if (savingRef.current) return
                  const img = Array.from(e.clipboardData.items).find((i) => i.type.startsWith('image/'))
                  const f = img?.getAsFile()
                  if (f) {
                    e.preventDefault()
                    void upload(f, 'body')
                  }
                }}
                placeholder="## 思路分析\n\n支持 LaTeX 公式 $O(n\\log n)$ 与 Mac 代码块..."
                className="min-h-[540px] w-full resize-y bg-[hsl(var(--card))] p-5 font-mono text-sm leading-7 focus:outline-none"
              />
            )}
            {viewMode !== 'edit' && (
              <div className="max-h-[760px] overflow-y-auto bg-[hsl(var(--card))] p-6">
                {contentMd.trim() ? (
                  <MarkdownRenderer content={contentMd} />
                ) : (
                  <p className="py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
                    左侧输入 Markdown，这里将实时呈现 Koharu 排版效果 ✨
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </fieldset>
    </TwoColumnLayout>
  )
}
