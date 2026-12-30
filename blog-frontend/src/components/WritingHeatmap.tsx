import { useCallback, useEffect, useRef } from 'react'
import { api } from '../api'
import { useRequest } from './Pagination'

const colors = ['hsl(var(--muted))', '#ffd1df', '#ffa5bf', '#f779a2', '#da4278']

export function WritingHeatmap({ author, title }: { author?: string; title?: string }) {
  const { data: activity } = useRequest(useCallback(() => api.activity(author), [author]))
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !activity) return
    el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth)
  }, [activity])

  if (!activity) return null
  const counts = new Map(activity.days.map(day => [day.date, day.count]))
  // Use UTC midnights as calendar labels after converting today to Shanghai time.
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  const start = Date.parse(today + 'T00:00:00Z') - 364 * 86400000
  const padding = new Date(start).getUTCDay()
  return (
    <section className="koharu-surface space-y-3 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{title || '写作足迹 · 近 365 天'}</h2>
        <span className="text-xs text-[hsl(var(--muted-foreground))] sm:hidden">左右滑动查看</span>
      </div>
      <div ref={scrollRef} className="overflow-x-auto">
        <div className="grid min-w-[38rem] grid-flow-col grid-rows-7 gap-[3px]" style={{ gridTemplateColumns: 'repeat(53, 1fr)' }}>
          {Array.from({ length: 53 * 7 }, (_, index) => {
            const i = index - padding
            if (i < 0 || i >= 365) return <span key={index} aria-hidden="true" />
            const date = new Date(start + i * 86400000).toISOString().slice(0, 10)
            const count = counts.get(date) ?? 0
            return <span key={date} title={date + ' · ' + count + ' 篇'} className="aspect-square rounded-[3px] hover:ring-2 hover:ring-pink-400"
              style={{ background: colors[Math.min(count, 4)] }} />
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs sm:text-sm">
        <span>近 365 天共 {activity.total} 篇</span>
        <span className="ml-auto">少</span>
        {colors.map(color => <span key={color} className="size-3 rounded-sm" style={{ background: color }} />)}多
      </div>
    </section>
  )
}
