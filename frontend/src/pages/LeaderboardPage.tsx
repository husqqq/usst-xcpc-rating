import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api } from '../api/client'
import { RatingBadge } from '../components/RatingBadge'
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">USST XCPC Rating 总榜</h1>
          <p className="mt-1 text-sm text-slate-500">
            基于 Elo-MMR 全量回放算法 · 初始分 {data?.season.initial_rating ?? 1400} · 仅展示活跃队员
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {seasons.length > 0 && (
            <select
              value={selectedSeasonId ?? ''}
              onChange={(e) => setSelectedSeasonId(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-xs focus:border-indigo-500 focus:outline-none"
            >
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.is_current ? '（当前赛季）' : '（历史归档）'}
                </option>
              ))}
            </select>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索学号 / 姓名 / CF..."
              className="w-48 rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-8 text-sm focus:border-indigo-500 focus:outline-none sm:w-56"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={onlyPlayed}
              onChange={(e) => setOnlyPlayed(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            仅看已参赛
          </label>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-16 px-4 py-3 text-center">#</th>
                <th className="px-4 py-3 text-left">学号</th>
                <th className="px-4 py-3 text-left">姓名</th>
                <th className="px-4 py-3 text-left">年级</th>
                <th className="px-4 py-3 text-right">Rating</th>
                <th className="px-4 py-3 text-right">近期 Δ</th>
                <th className="px-4 py-3 text-right">最高分</th>
                <th className="px-4 py-3 text-right">场次</th>
                <th className="px-4 py-3 text-right">Codeforces</th>
                <th className="px-4 py-3 text-right">AtCoder</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-slate-400">
                    加载中...
                  </td>
                </tr>
              ) : !data || data.rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-slate-400">
                    暂无活跃队员数据，请联系管理员建号并导入比赛成绩
                  </td>
                </tr>
              ) : (
                data.rows.map((row) => {
                  const tier = getCfRatingTier(row.current_rating)
                  const deltaFmt = formatDelta(row.last_delta)
                  return (
                    <tr key={row.student_id} className="transition-colors hover:bg-slate-50/80">
                      <td className="px-4 py-3 text-center font-mono text-slate-500">{row.rank}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{row.student_id}</td>
                      <td className="px-4 py-3">
                        <Link
                          to={`/u/${encodeURIComponent(row.student_id)}?season=${data.season.id}`}
                          className="font-semibold hover:underline"
                          style={{ color: tier.color }}
                        >
                          {row.display_name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-slate-500">{row.grade || '-'}</td>
                      <td className="px-4 py-3 text-right">
                        <RatingBadge rating={row.current_rating} showTitle />
                      </td>
                      <td className={`px-4 py-3 text-right font-mono ${deltaFmt.className}`}>
                        {deltaFmt.text}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">{row.max_rating}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">{row.contests_count}</td>
                      <td className="px-4 py-3 text-right">
                        {row.cf_handle ? (
                          <RatingBadge rating={row.cf_rating} platform="codeforces" />
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {row.atcoder_handle ? (
                          <RatingBadge rating={row.atcoder_rating} platform="atcoder" />
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
