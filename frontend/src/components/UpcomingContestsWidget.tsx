import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock, ChevronRight, ExternalLink, MapPin } from 'lucide-react'
import { api } from '../api/client'
import { safeHttpUrl } from '../utils/safeHttpUrl'
import type { UpcomingContestCard } from '../types'
import { formatCountdown, PLATFORM_META } from '../pages/OnlineContestsPage'

function formatShortTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${min}`
}

export function UpcomingContestsWidget() {
  const [items, setItems] = useState<UpcomingContestCard[]>([])
  const [loading, setLoading] = useState(true)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    api
      .getUpcomingContests()
      .then((res) => {
        if (!cancelled) setItems(res.slice(0, 3))
      })
      .catch(() => {
        if (!cancelled) setItems([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <aside
      aria-label="近期比赛"
      className="apple-card flex flex-col justify-between p-4 sm:p-5"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0071E3]/10 text-[#0071E3]">
            <CalendarClock className="h-4 w-4" />
          </span>
          <h2 className="text-base font-semibold tracking-tight text-[#1D1D1F]">近期比赛</h2>
        </div>
        <Link
          to="/online-contests"
          className="inline-flex items-center gap-0.5 text-xs font-medium text-[#0071E3] transition-opacity hover:opacity-80"
        >
          全部在线赛
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {loading ? (
        <div className="py-5 text-center text-xs text-[#86868B]">正在加载近期赛程...</div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl bg-[#F5F5F7]/80 px-4 py-5 text-center text-xs text-[#86868B]">
          暂无即将开始的比赛
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const link = safeHttpUrl(item.url)
            const isOffline = item.kind === 'offline'
            const isCoding = item.phase === 'CODING'
            const meta = !isOffline && item.platform ? PLATFORM_META[item.platform] : null
            const detailPath =
              !isOffline && isCoding && item.platform && item.external_id
                ? `/online-contests/${encodeURIComponent(item.platform)}/${encodeURIComponent(item.external_id)}`
                : null

            return (
              <div
                key={`${item.kind}-${item.id}`}
                className="group flex items-start justify-between gap-2.5 rounded-2xl border border-black/[0.05] bg-[#FAFAFC] px-3.5 py-2.5 transition-colors hover:bg-white"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isOffline ? (
                      <span className="inline-flex shrink-0 items-center rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200/80">
                        线下赛
                      </span>
                    ) : (
                      <span
                        className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                          meta?.pillCls ?? 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {meta?.short ?? item.platform}
                      </span>
                    )}

                    {detailPath ? (
                      <Link
                        to={detailPath}
                        title={item.title}
                        className="truncate text-sm font-semibold text-[#1D1D1F] transition-colors group-hover:text-[#0071E3]"
                      >
                        {item.title}
                      </Link>
                    ) : link ? (
                      <a
                        href={link}
                        target="_blank"
                        rel="noreferrer"
                        title={item.title}
                        className="truncate text-sm font-semibold text-[#1D1D1F] transition-colors hover:text-[#0071E3]"
                      >
                        {item.title}
                      </a>
                    ) : (
                      <span title={item.title} className="truncate text-sm font-semibold text-[#1D1D1F]">
                        {item.title}
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#6E6E73] tabular-nums">
                    <span>{formatShortTime(item.start_time)}</span>
                    {isCoding ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-600">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                        进行中
                      </span>
                    ) : (
                      <span className="font-medium text-[#0071E3]">
                        {formatCountdown(item.start_time, nowMs)}
                      </span>
                    )}
                    {isOffline && item.location && (
                      <span className="inline-flex max-w-[140px] items-center gap-0.5 truncate text-[#86868B]">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{item.location}</span>
                      </span>
                    )}
                  </div>
                </div>

                {link && (
                  <a
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                    title="直达比赛链接"
                    aria-label={`直达 ${item.title}`}
                    className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/[0.04] text-[#6E6E73] transition-colors hover:bg-[#0071E3]/10 hover:text-[#0071E3]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )
          })}
        </div>
      )}
    </aside>
  )
}
