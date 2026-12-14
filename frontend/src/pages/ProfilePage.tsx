import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { ExternalRatingCard } from '../components/ExternalRatingCard'
import { RatingBadge } from '../components/RatingBadge'
import { RatingChart } from '../components/RatingChart'
import type { SeasonOut, UserProfileResponse } from '../types'
import { formatDelta, getCfRatingTier } from '../utils/colors'

export function ProfilePage() {
  const { studentId } = useParams<{ studentId: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [profile, setProfile] = useState<UserProfileResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const seasonParam = searchParams.get('season')
  const selectedSeasonId = seasonParam ? Number(seasonParam) : undefined

  useEffect(() => {
    api.listSeasons().then(setSeasons).catch(() => {})
  }, [])

  useEffect(() => {
    if (!studentId) return
    setError(null)
    api
      .getUserProfile(studentId, selectedSeasonId)
      .then(setProfile)
      .catch((e) => setError(e.message))
  }, [studentId, selectedSeasonId])

  if (error) {
    return <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
  }
  if (!profile) {
    return <div className="p-12 text-center text-sm text-slate-400">加载中...</div>
  }

  const tier = getCfRatingTier(profile.current_rating)
  const cfExt = profile.external_ratings.find((e) => e.platform === 'codeforces')
  const acExt = profile.external_ratings.find((e) => e.platform === 'atcoder')

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold" style={{ color: tier.color }}>
              {profile.user.display_name}
            </h1>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
              学号 {profile.user.student_id}
            </span>
            {profile.user.grade && (
              <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                {profile.user.grade}
              </span>
            )}
            {!profile.user.is_active && (
              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                非活跃（总榜隐藏）
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            赛季：{profile.season.name} · 参赛场次：{profile.contests_count} 场 · 最高 Rating：{profile.max_rating}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {seasons.length > 0 && (
            <select
              value={profile.season.id}
              onChange={(e) => setSearchParams({ season: e.target.value })}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Three Rating Summary Cards: USST + Codeforces + AtCoder */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            校内 Rating (Elo-MMR)
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold" style={{ color: tier.color }}>
              {profile.current_rating}
            </span>
            <span className="text-xs font-semibold" style={{ color: tier.color }}>
              {tier.title}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            最高分：{profile.max_rating} · 初始分：{profile.season.initial_rating}
          </div>
        </div>

        <ExternalRatingCard platform="codeforces" handle={profile.user.cf_handle} data={cfExt} />
        <ExternalRatingCard platform="atcoder" handle={profile.user.atcoder_handle} data={acExt} />
      </div>

      {/* Rating Trend Chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-base font-semibold text-slate-900">校内 Rating 变化曲线</h2>
        <RatingChart history={profile.history} initialRating={profile.season.initial_rating} />
      </div>

      {/* Contest History Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">本赛季参赛记录</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left">比赛</th>
                <th className="px-4 py-3 text-left">日期</th>
                <th className="px-4 py-3 text-right">名次</th>
                <th className="px-4 py-3 text-right">表现分 Perf</th>
                <th className="px-4 py-3 text-right">赛前 → 赛后</th>
                <th className="px-4 py-3 text-right">Δ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {profile.history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    暂无参赛记录
                  </td>
                </tr>
              ) : (
                [...profile.history].reverse().map((h) => {
                  const d = formatDelta(h.delta)
                  return (
                    <tr key={h.contest_id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <Link
                          to={`/contests/${encodeURIComponent(h.contest_slug)}`}
                          className="font-medium text-indigo-600 hover:underline"
                        >
                          {h.contest_title}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {new Date(h.contest_time).toLocaleDateString('zh-CN')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{h.rank}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">{h.perf_rating}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs">
                        <span className="text-slate-400">{h.old_rating}</span>
                        <span className="mx-1.5 text-slate-300">→</span>
                        <RatingBadge rating={h.new_rating} />
                      </td>
                      <td className={`px-4 py-3 text-right font-mono ${d.className}`}>{d.text}</td>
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
