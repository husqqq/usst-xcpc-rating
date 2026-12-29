import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Download, Printer } from 'lucide-react'
import { api } from '../api'
import type { BlogPostDetail, BlogPostSummary } from '../types'

export function ArticleTools({ post }: { post: BlogPostDetail }) {
  const [feedback, setFeedback] = useState('')
  const series = post.series_posts ?? []
  const index = series.findIndex(item => item.slug === post.slug)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(post.content_md)
      setFeedback('已复制')
    } catch {
      setFeedback('复制失败，请检查剪贴板权限')
    }
    window.setTimeout(() => setFeedback(''), 2200)
  }
  const download = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([post.content_md], { type: 'text/markdown;charset=utf-8' }))
    link.download = post.slug + '.md'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  const button = 'flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-3 py-2 hover:text-[hsl(var(--primary))]'
  return (
    <div className="mb-6 space-y-4 text-sm print:hidden">
      {post.series_name && index >= 0 && (
        <nav aria-label="系列文章" className="rounded-xl bg-pink-300/10 px-4 pt-3 pb-1">
          <strong>{post.series_name} · 第 {index + 1} / {series.length} 篇</strong>
          <div className="flex gap-1 overflow-x-auto">
            {series.map((item, i) => (
              <Link key={item.slug} to={'/post/' + encodeURIComponent(item.slug)} title={item.title}
                aria-label={item.title} aria-current={i === index ? 'page' : undefined}
                className="min-w-5 flex-1 py-3 hover:opacity-60">
                <span className={'block h-1.5 rounded-full ' + (i <= index ? 'bg-[hsl(var(--primary))]' : 'bg-pink-200')} />
              </Link>
            ))}
          </div>
        </nav>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={copy}><Copy size={16} /><span aria-live="polite">{feedback || '复制 Markdown'}</span></button>
        <button type="button" className={button} onClick={download}><Download size={16} />下载 .md</button>
        <button type="button" className={button} onClick={() => window.print()}><Printer size={16} />打印 / 导出</button>
      </div>
    </div>
  )
}

export function Discovery({ post }: { post: BlogPostDetail }) {
  const [random, setRandom] = useState<BlogPostSummary[]>([])
  useEffect(() => {
    let alive = true
    api.randomPosts(post.slug).then(res => { if (alive) setRandom(res.items) }).catch(() => {})
    return () => { alive = false }
  }, [post.slug])
  return <>
    {([['相关推荐', post.related_posts], ['随机漫步', random]] as const).map(([title, items]) =>
      items?.length ? (
        <section key={title} className="koharu-surface rounded-2xl p-6">
          <h2 className="mb-4 font-bold">{title}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {items.map(item => (
              <Link key={item.slug} to={'/post/' + encodeURIComponent(item.slug)}
                className="rounded-xl bg-[hsl(var(--muted))] p-4 hover:text-[hsl(var(--primary))]">
                <span className="block text-sm text-[hsl(var(--muted-foreground))]">{item.category}</span>
                <strong className="line-clamp-2">{item.title}</strong>
              </Link>
            ))}
          </div>
        </section>
      ) : null
    )}
  </>
}
