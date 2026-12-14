import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api } from '../api/client'
import { RatingBadge } from '../components/RatingBadge'
import { TopThreePodium } from '../components/TopThreePodium'
import type { LeaderboardResponse, SeasonOut } from '../types'
import { formatDelta, getCfRatingTier } from '../utils/colors'

export function LeaderboardPage() {
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [selectedSeasonId, setSelectedSeasonId] = useState<number | undefined>(undefined)
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [search, setSearch] = useState('')
  const [onlyPlayed, setOnlyPlayed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .listSeasons()
      .then((list) => {
        setSeasons(list)
        const current = list.find((s) => s.is_current) || list[0]
        if (current) setSelectedSeasonId(current.id)
      })
      .catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (selectedSeasonId === undefined && seasons.length > 0) return
    setLoading(true)
    setError(null)
    api
      .getLeaderboard({
        season_id: selectedSeasonId,
        search: search.trim() || undefined,
        only_played: onlyPlayed,
      })
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [selectedSeasonId, search, onlyPlayed, seasons.length])

  const isFiltering = search.trim().length > 0
  const showPodium = !loading && !isFiltering && data !== null && data.rows.length > 0
  const topThree = showPodium ? data.rows.slice(0, 3) : []
  const tableRows = showPodium ? data.rows.slice(3) : (data?.rows ?? [])

  return (
    <div className="space-y-8">
      {/* Apple-style Hero Header & Controls */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">
            USST XCPC Rating 总榜
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {seasons.length > 0 && (
            <select
              value={selectedSeasonId ?? ''}
              onChange={(e) => setSelectedSeasonId(Number(e.target.value))}
              className="h-11 rounded-2xl border border-black/[0.08] bg-white px-4 text-[15px] font-medium text-[#1D1D1F] shadow-xs transition-colors focus:border-[#0071E3] focus:outline-none"
            >
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.is_current ? '（当前赛季）' : '（历史归档）'}
                </option>
              ))}
            </select>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索学号、姓名或 CF..."
              className="h-11 w-56 rounded-2xl border border-black/[0.08] bg-white pr-4 pl-10 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] shadow-xs focus:border-[#0071E3] focus:outline-none sm:w-64"
            />
          </div>

          <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-2xl border border-black/[0.08] bg-white px-4 text-[15px] font-medium text-[#424245] shadow-xs transition-colors hover:bg-black/[0.02]">
            <input
              type="checkbox"
              checked={onlyPlayed}
              onChange={(e) => setOnlyPlayed(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-[#0071E3]"
            />
            仅看已参赛
          </label>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-base text-rose-700">
          {error}
        </div>
      )}

      {/* Top 3 Podium (PSTU-inspired, Apple HIG styling) */}
      {showPodium && data && <TopThreePodium topThree={topThree} seasonId={data.season.id} />}

      {/* Remaining / Searchable Standings Table */}
      {(loading || !data || data.rows.length === 0 || tableRows.length > 0) && (
        <section className="apple-card overflow-hidden">
          {showPodium && tableRows.length > 0 && (
            <div className="border-b border-black/[0.06] px-6 py-4">
              <h2 className="text-lg font-semibold text-[#1D1D1F]">其他活跃队员排名</h2>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-black/[0.06]">
              <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                <tr>
                  <th className="w-20 px-5 py-4 text-center">排名</th>
                  <th className="px-5 py-4 text-left">学号</th>
                  <th className="px-5 py-4 text-left">姓名</th>
                  <th className="px-5 py-4 text-left">年级</th>
                  <th className="px-5 py-4 text-right">Rating</th>
                  <th className="px-5 py-4 text-right">近期 Δ</th>
                  <th className="px-5 py-4 text-right">最高分</th>
                  <th className="px-5 py-4 text-right">场次</th>
                  <th className="px-5 py-4 text-right">Codeforces</th>
                  <th className="px-5 py-4 text-right">AtCoder</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] text-base">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-16 text-center text-base text-[#86868B]">
                      正在加载排行榜...
                    </td>
                  </tr>
                ) : !data || data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-16 text-center text-base text-[#86868B]">
                      暂无活跃队员数据，请联系管理员建号并导入比赛成绩
                    </td>
                  </tr>
                ) : (
                  tableRows.map((row) => {
                    const tier = getCfRatingTier(row.current_rating)
                    const deltaFmt = formatDelta(row.last_delta)
                    return (
                      <tr
                        key={row.student_id}
                        className="transition-colors duration-150 hover:bg-[#F5F5F7]/70"
                      >
                        <td className="px-5 py-4 text-center font-mono text-base font-medium text-[#6E6E73] tabular-nums">
                          {row.rank}
                        </td>
                        <td className="px-5 py-4 font-mono text-[15px] text-[#6E6E73] tabular-nums">
                          {row.student_id}
                        </td>
                        <td className="px-5 py-4">
                          <Link
                            to={`/u/${encodeURIComponent(row.student_id)}?season=${data.season.id}`}
                            className="text-[17px] font-semibold transition-opacity hover:underline hover:opacity-80"
                            style={{ color: tier.color }}
                          >
                            {row.display_name}
                          </Link>
                        </td>
                        <td className="px-5 py-4 text-[15px] text-[#6E6E73]">{row.grade || '-'}</td>
                        <td className="px-5 py-4 text-right">
                          <RatingBadge rating={row.current_rating} showTitle />
                        </td>
                        <td className={`px-5 py-4 text-right font-mono text-[15px] tabular-nums ${deltaFmt.className}`}>
                          {deltaFmt.text}
                        </td>
                        <td className="px-5 py-4 text-right font-mono text-[15px] text-[#424245] tabular-nums">
                          {row.max_rating}
                        </td>
                        <td className="px-5 py-4 text-right font-mono text-[15px] text-[#424245] tabular-nums">
                          {row.contests_count}
                        </td>
                        <td className="px-5 py-4 text-right">
                          {row.cf_handle ? (
                            <RatingBadge rating={row.cf_rating} platform="codeforces" />
                          ) : (
                            <span className="text-[#C7C7CC]">-</span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-right">
                          {row.atcoder_handle ? (
                            <RatingBadge rating={row.atcoder_rating} platform="atcoder" />
                          ) : (
                            <span className="text-[#C7C7CC]">-</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
