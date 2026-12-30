import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, MessageSquare, Reply, Send, Trash2, X } from 'lucide-react'
import { api, resolveAssetUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import type { BlogComment } from '../types'
import { formatDateTime } from './PostCard'

export function CommentsSection({
  postId,
  postAuthorId,
  comments,
  isDraft,
  unlockToken,
  commentsDisabled = false,
  disabledReason,
  onChange,
}: {
  postId: number
  postAuthorId: number
  comments: BlogComment[]
  isDraft: boolean
  unlockToken?: string | null
  commentsDisabled?: boolean
  disabledReason?: string
  onChange: (update: (items: BlogComment[]) => BlogComment[]) => void
}) {
  const { user, getSessionVersion } = useAuth()
  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const requestSeq = useRef(0)
  const busyRef = useRef(false)
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<BlogComment | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { roots, replies, byId } = useMemo(() => {
    const map = new Map<number, BlogComment>()
    comments.forEach((c) => map.set(c.id, c))
    const r: BlogComment[] = []
    const rep = new Map<number, BlogComment[]>()
    for (const c of comments) {
      if (c.parent_id && map.has(c.parent_id)) {
        let rootId = c.parent_id
        const seen = new Set([c.id])
        while (map.get(rootId)?.parent_id && !seen.has(rootId)) {
          seen.add(rootId)
          const p = map.get(rootId)!.parent_id!
          if (map.has(p)) rootId = p
          else break
        }
        const arr = rep.get(rootId) ?? []
        arr.push(c)
        rep.set(rootId, arr)
      } else {
        r.push(c)
      }
    }
    return { roots: r, replies: rep, byId: map }
  }, [comments])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyRef.current || !text.trim()) return
    const submittedText = text
    const submittedReply = replyTo
    const startSession = getSessionVersion()
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const created = await api.createComment(postId, submittedText.trim(), submittedReply?.id ?? null, unlockToken)
      if (!mountedRef.current || startSession !== getSessionVersion()) return
      ++requestSeq.current
      onChange(prev => prev.some(item => item.id === created.id) ? prev : [...prev, created])
      setText(prev => prev === submittedText ? '' : prev)
      setReplyTo(prev => prev === submittedReply ? null : prev)
    } catch (err) {
      if (mountedRef.current && startSession === getSessionVersion()) {
        setError(err instanceof Error ? err.message : '发表评论失败')
      }
    } finally {
      busyRef.current = false
      if (mountedRef.current && startSession === getSessionVersion()) setBusy(false)
    }
  }

  const remove = async (id: number) => {
    if (!window.confirm('确定删除这条评论吗？')) return
    const startSession = getSessionVersion()
    try {
      await api.deleteComment(id)
      if (!mountedRef.current || startSession !== getSessionVersion()) return
      const seq = ++requestSeq.current
      onChange(prev => prev.filter(item => item.id !== id))
      const refreshed = await api.listComments(postId, unlockToken)
      if (mountedRef.current && startSession === getSessionVersion() && seq === requestSeq.current) {
        onChange(() => refreshed.items)
      }
    } catch (err) {
      if (mountedRef.current && startSession === getSessionVersion()) {
        setError(err instanceof Error ? err.message : '删除失败')
      }
    }
  }

  const renderItem = (c: BlogComment, isReply = false) => {
    const key = c.author.student_id || c.author.username
    const avatar = resolveAssetUrl(c.author.avatar_url)
    const parent = c.parent_id ? byId.get(c.parent_id) : null
    return (
      <div
        key={c.id}
        className={`rounded-xl border border-[hsl(var(--border))] p-4 ${
          isReply ? 'bg-[hsl(var(--muted)/0.45)]' : 'bg-[hsl(var(--card))]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Link to={`/u/${encodeURIComponent(key)}`}>
              {avatar ? (
                <img src={avatar} alt="" className="h-8 w-8 rounded-full object-cover" />
              ) : (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xs font-bold text-white">
                  {(c.author.nickname || c.author.display_name).slice(0, 1)}
                </span>
              )}
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <Link
                  to={`/u/${encodeURIComponent(key)}`}
                  className="font-semibold hover:text-[hsl(var(--primary))]"
                >
                  {c.author.nickname || c.author.display_name}
                </Link>
                {c.author.id === postAuthorId && (
                  <span className="rounded-full bg-[hsl(var(--primary)/0.14)] px-2 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
                    博主
                  </span>
                )}
                {parent && (
                  <span className="text-xs text-[hsl(var(--muted-foreground))]">
                    回复 @{parent.author.nickname || parent.author.display_name}
                  </span>
                )}
              </div>
              <p className="text-xs text-[hsl(var(--muted-foreground))] tabular-nums">
                {formatDateTime(c.created_at)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {user && !isDraft && !commentsDisabled && (
              <button
                type="button"
                onClick={() => setReplyTo(c)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--primary)/0.1)] hover:text-[hsl(var(--primary))]"
              >
                <Reply className="h-3.5 w-3.5" /> 回复
              </button>
            )}
            {c.can_delete && (
              <button
                type="button"
                onClick={() => void remove(c.id)}
                className="rounded-lg p-1 text-[hsl(var(--muted-foreground))] hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed">{c.content}</p>
      </div>
    )
  }

  return (
    <section id="blog-comments" className="koharu-surface space-y-5 rounded-2xl p-6">
      <h2 className="font-koharu-round flex items-center gap-2 text-lg font-bold">
        <MessageSquare className="h-5 w-5 text-[hsl(var(--primary))]" />
        评论交流
        <span className="rounded-full bg-[hsl(var(--primary)/0.14)] px-2.5 py-0.5 text-xs font-semibold text-[hsl(var(--primary))]">
          {comments.length}
        </span>
      </h2>

      {isDraft ? (
        <p className="rounded-xl bg-[hsl(var(--muted))] py-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
          草稿状态暂不开放评论
        </p>
      ) : commentsDisabled ? (
        <div className="flex items-center justify-center gap-2 rounded-xl bg-[hsl(var(--muted))] px-4 py-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>{disabledReason || '本文或全站已关闭评论'}</span>
        </div>
      ) : user ? (
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="space-y-3">
          {replyTo && (
            <div className="flex items-center justify-between rounded-xl bg-[hsl(var(--primary)/0.12)] px-3.5 py-2 text-xs text-[hsl(var(--primary))]">
              <span>正在回复 @{replyTo.author.nickname || replyTo.author.display_name}</span>
              <button type="button" onClick={() => { if (!busyRef.current) setReplyTo(null) }}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <textarea
            value={text}
            onChange={(e) => { if (!busyRef.current) setText(e.target.value) }}
            rows={3}
            placeholder="留下一句想法、提问或鼓励吧 ✨"
            className="w-full resize-y rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-3 text-sm focus:border-[hsl(var(--primary))] focus:outline-none"
          />
          {error && <p className="text-xs text-rose-500">{error}</p>}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || !text.trim()}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {busy ? '发送中...' : '发表评论'}
            </button>
          </div>
          </fieldset>
        </form>
      ) : (
        <div className="rounded-xl bg-[hsl(var(--muted))] py-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
          <Link to="/login" className="font-semibold text-[hsl(var(--primary))] hover:underline">
            登录集训队账号
          </Link>{' '}
          后即可参与讨论与点赞
        </div>
      )}

      {roots.length > 0 ? (
        <div className="space-y-3">
          {roots.map((r) => (
            <div key={r.id} className="space-y-2">
              {renderItem(r, false)}
              {(replies.get(r.id) ?? []).length > 0 && (
                <div className="ml-5 space-y-2 border-l-2 border-[hsl(var(--primary)/0.2)] pl-3.5 sm:ml-8">
                  {(replies.get(r.id) ?? []).map((rep) => renderItem(rep, true))}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-[hsl(var(--muted-foreground))]">
          还没有评论，快来抢占沙发吧 ✨
        </p>
      )}
    </section>
  )
}
