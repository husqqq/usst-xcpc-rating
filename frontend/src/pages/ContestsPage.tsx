import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Users } from 'lucide-react'
import { api } from '../api/client'
import type { ContestSummary, SeasonOut } from '../types'

export function ContestsPage() {
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [selectedSeasonId, setSelectedSeasonId] = useState<number | undefined>(undefined)
  const [contests, setContests] = useState<ContestSummary[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.listSeasons().then((list) => {
      setSeasons(list)
      const current = list.find((s) => s.is_current) || list[0]
      if (current) setSelectedSeasonId(current.id)
    })
  }, [])

  useEffect(() => {
    if (selectedSeasonId === undefined && seasons.length > 0) return
    setLoading(true)
    api
      .listContests(selectedSeasonId)
      .then(setContests)
      .finally(() => setLoading(false))
  }, [selectedSeasonId, seasons.length])

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">比赛列表</h1>
          <p className="mt-1 text-sm text-slate-500">点击单场比赛可查看完整排名、过题罚时与 Rating 变动明细</p>
        </div>
        {seasons.length > 0 && (
          <select
            value={selectedSeasonId ?? ''}
            onChange={(e) => setSelectedSeasonId(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-xs"
          >
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} {s.is_current ? '（当前）' : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-400">
          加载中...
        </div>
      ) : contests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white p-12 text-center text-sm text-slate-400">
          该赛季暂未录入比赛
        </div>
      ) : (
        <div className="grid gap-3">
          {contests.map((c) => (
            <Link
              key={c.id}
              to={`/contests/${encodeURIComponent(c.slug)}`}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition-all hover:border-indigo-300 hover:shadow-sm sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">{c.title}</span>
                  {c.is_rated ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      Rated · 权重 {c.weight}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
                      Unrated
                    </span>
                  )}
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500">
                    {c.source_type}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-4 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    {new Date(c.contest_time).toLocaleString('zh-CN')}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" />
                    {c.participants_count} 人参赛
                  </span>
                </div>
              </div>
              <span className="text-sm font-medium text-indigo-600">查看详情 →</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
