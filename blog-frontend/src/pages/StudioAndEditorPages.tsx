import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Bold,
  Bookmark,
  BookOpen,
  Code,
  Columns2,
  Edit3,
  Eye,
  FileCode2,
  FilePenLine,
  Globe,
  Heading2,
  Heart,
  Image as ImageIcon,
  Italic,
  Lock,
  MessageCircle,
  PenSquare,
  Quote,
  Save,
  Send,
  Sigma,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { api, COVER_PRESETS, resolveAssetUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { MarkdownRenderer } from '../components/MarkdownRenderer'
import { formatDate, visibilityLabel } from '../components/PostCard'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'
import type { BlogListResponse, BlogOverviewResponse, BlogPostSummary, BlogVisibility } from '../types'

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
  const [overview, setOverview] = useState<BlogOverviewResponse | null>(null)
  const [data, setData] = useState<BlogListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)

  useEffect(() => {
    api.getOverview().then(setOverview).catch(() => {})
  }, [])

  const load = () => {
    if (!user) return
    setLoading(true)
    const params =
      tab === 'bookmarked'
        ? { bookmarked: true, page_size: 40 }
        : {
            mine: true,
            visibility: tab === 'all' ? undefined : (tab as BlogVisibility),
            sort: 'updated' as const,
            page_size: 40,
          }
    api
      .listPosts(params)
      .then(setData)
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [user?.id, tab])

  const changeVis = async (post: BlogPostSummary, v: BlogVisibility) => {
    setBusyId(post.id)
    try {
      await api.updatePost(post.id, { visibility: v })
      load()
    } finally {
      setBusyId(null)
    }
  }

  const del = async (post: BlogPostSummary) => {
    if (!window.confirm(`确定删除《${post.title}》吗？`)) return
    setBusyId(post.id)
    try {
      await api.deletePost(post.id)
      load()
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
        <div className="motion-rise mt-5" style={{ '--i': 2 } as React.CSSProperties}>
          <Link to="/write" className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold shadow-md">
            <PenSquare className="h-4 w-4" /> 新建文章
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

      {loading ? (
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
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${vis.cls}`}>
                      {vis.label}
                    </span>
                    <span className="rounded-full bg-[hsl(var(--muted))] px-2.5 py-0.5 text-[11px]">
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
    </TwoColumnLayout>
  )
}

export function WritePostPage() {
  const { id } = useParams<{ id: string }>()
  const isEdit = Boolean(id)
  const { user } = useAuth()
  const navigate = useNavigate()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>('split')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [contentMd, setContentMd] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [category, setCategory] = useState(DEFAULT_CATEGORIES[0])
  const [seriesName, setSeriesName] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  const [visibility, setVisibility] = useState<BlogVisibility>('public')
  const [relatedUrl, setRelatedUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isEdit || !id) return
    api
      .getPost(id, false)
      .then((p) => {
        setTitle(p.title)
        setSummary(p.summary || '')
        setContentMd(p.content_md || '')
        setCoverUrl(p.cover_url || '')
        setCategory(p.category || DEFAULT_CATEGORIES[0])
        setSeriesName(p.series_name || '')
        setTags(p.tags || [])
        setVisibility(p.visibility)
        setRelatedUrl(p.related_problem_url || '')
      })
      .catch((err) => setError(err instanceof Error ? err.message : '加载失败'))
  }, [id, isEdit])

  const insert = (before: string, after = '', ph = '') => {
    const el = textareaRef.current
    if (!el) return setContentMd((s) => `${s}${before}${ph}${after}`)
    const s = el.selectionStart
    const e = el.selectionEnd
    const sel = contentMd.slice(s, e) || ph
    setContentMd(contentMd.slice(0, s) + before + sel + after + contentMd.slice(e))
    window.requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(s + before.length, s + before.length + sel.length)
    })
  }

  const upload = async (file: File, target: 'body' | 'cover') => {
    setUploading(true)
    setError(null)
    try {
      const res = await api.uploadImage(file)
      if (target === 'cover') setCoverUrl(res.url)
      else insert(`![image](${res.url})\n`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传图片失败')
    } finally {
      setUploading(false)
    }
  }

  const save = async (overrideVis?: BlogVisibility) => {
    if (!title.trim()) return setError('请先填写标题')
    setSaving(true)
    setError(null)
    const payload = {
      title: title.trim(),
      summary: summary.trim() || null,
      content_md: contentMd,
      cover_url: coverUrl.trim() || null,
      category: category.trim() || DEFAULT_CATEGORIES[0],
      series_name: seriesName.trim() || null,
      tags,
      visibility: overrideVis ?? visibility,
      related_problem_url: relatedUrl.trim() || null,
    }
    try {
      const saved = isEdit && id ? await api.updatePost(Number(id), payload) : await api.createPost(payload)
      navigate(`/post/${encodeURIComponent(saved.slug)}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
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

  return (
    <TwoColumnLayout cover={cover} fullWidth>
      <div className="space-y-5">
        <div className="koharu-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3">
          <Link to="/studio" className="inline-flex items-center gap-1.5 text-sm font-medium text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]">
            <ArrowLeft className="h-4 w-4" /> 返回写作室
          </Link>
          <div className="flex flex-wrap items-center gap-2">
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
            <button
              type="button"
              disabled={saving}
              onClick={() => void save('draft')}
              className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] px-4 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
            >
              <Save className="h-3.5 w-3.5" /> 存草稿
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-5 py-1.5 text-xs font-semibold"
            >
              <Send className="h-3.5 w-3.5" /> {saving ? '保存中...' : isEdit ? '保存更新' : '发布文章'}
            </button>
          </div>
        </div>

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
                  <span className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">{v.desc}</span>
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
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {DEFAULT_CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                      category === c ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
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
              <label className="mb-1 block text-xs font-semibold text-[hsl(var(--muted-foreground))]">标签（回车添加）</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault()
                      const clean = tagInput.trim().replace(/^#/, '')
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

          {/* Cover picker */}
          <div className="flex flex-wrap items-center gap-2 border-t border-[hsl(var(--border))] pt-4 text-xs">
            <span className="font-semibold text-[hsl(var(--muted-foreground))]">文章封面：</span>
            {COVER_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setCoverUrl(`preset:${p.key}`)}
                className={`overflow-hidden rounded-lg border-2 transition ${
                  coverUrl === `preset:${p.key}` ? 'border-[hsl(var(--primary))] scale-105' : 'border-transparent opacity-80 hover:opacity-100'
                }`}
                title={p.name}
              >
                <img src={p.url} alt={p.name} className="h-9 w-16 object-cover" />
              </button>
            ))}
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 font-semibold hover:text-[hsl(var(--primary))]">
              <Upload className="h-3.5 w-3.5" /> {uploading ? '上传中' : '上传自定义封面'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void upload(f, 'cover')
                }}
              />
            </label>
            {coverUrl && (
              <button type="button" onClick={() => setCoverUrl('')} className="text-rose-500 hover:underline">
                清除封面
              </button>
            )}
          </div>
        </div>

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
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void upload(f, 'body')
                  }}
                />
              </label>
            </div>
            <span className="text-xs text-[hsl(var(--muted-foreground))]">支持直接 Ctrl/Cmd+V 粘贴截图</span>
          </div>

          <div className={`grid min-h-[540px] ${viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2 lg:divide-x lg:divide-[hsl(var(--border))]' : 'grid-cols-1'}`}>
            {viewMode !== 'preview' && (
              <textarea
                ref={textareaRef}
                value={contentMd}
                onChange={(e) => setContentMd(e.target.value)}
                onPaste={(e) => {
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
      </div>
    </TwoColumnLayout>
  )
}
