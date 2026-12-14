import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, ChevronRight, Users } from 'lucide-react'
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
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">比赛列表</h1>
          <p className="mt-2 text-base text-[#6E6E73] sm:text-[17px]">
            点击任意场次查看完整排名、过题罚时与 Rating 变动明细
          </p>
        </div>
        {seasons.length > 0 && (
          <select
            value={selectedSeasonId ?? ''}
            onChange={(e) => setSelectedSeasonId(Number(e.target.value))}
            className="h-11 rounded-2xl border border-black/[0.08] bg-white px-4 text-[15px] font-medium text-[#1D1D1F] shadow-xs focus:border-[#0071E3] focus:outline-none"
          >
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} {s.is_current ? '（当前赛季）' : '（历史归档）'}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div className="apple-card p-16 text-center text-base text-[#86868B]">正在加载比赛...</div>
      ) : contests.length === 0 ? (
        <div className="apple-card p-16 text-center text-base text-[#86868B]">该赛季暂未录入比赛</div>
      ) : (
        <div className="grid gap-4">
          {contests.map((c) => (
            <Link
              key={c.id}
              to={`/contests/${encodeURIComponent(c.slug)}`}
              className="apple-card group flex flex-col justify-between gap-4 p-6 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_30px_rgba(0,0,0,0.07)] sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xl font-semibold text-[#1D1D1F] group-hover:text-[#0071E3]">
                    {c.title}
                  </span>
                  {c.scoring_mode === 'ioi' && (
                    <span className="rounded-full bg-indigo-50 px-3 py-0.5 text-sm font-semibold text-indigo-700">
                      IOI
                    </span>
                  )}
                  {c.scoring_mode === 'award' && (
                    <span className="rounded-full bg-amber-50 px-3 py-0.5 text-sm font-semibold text-amber-700">
                      奖项分档
                    </span>
                  )}
                  {c.is_rated ? (
                    <span className="rounded-full bg-emerald-50 px-3 py-0.5 text-sm font-semibold text-emerald-700">
                      Rated · 权重 {c.weight}
                    </span>
                  ) : (
                    <span className="rounded-full bg-black/[0.05] px-3 py-0.5 text-sm font-medium text-[#6E6E73]">
                      Unrated
                    </span>
                  )}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-5 text-[15px] text-[#6E6E73]">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-4 w-4 text-[#86868B]" />
                    {new Date(c.contest_time).toLocaleString('zh-CN')}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-4 w-4 text-[#86868B]" />
                    {c.participants_count} 人参赛
                  </span>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-base font-medium text-[#0071E3]">
                查看详情
                <ChevronRight className="h-5 w-5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
