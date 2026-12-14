import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { api } from '../api/client'
import { RatingBadge } from '../components/RatingBadge'
import type { ContestDetailResponse } from '../types'
import { formatDelta, getCfRatingTier } from '../utils/colors'

export function ContestDetailPage() {
  const { slug } = useParams<{ slug: string }>()
  const [data, setData] = useState<ContestDetailResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!slug) return
    api
      .getContestDetail(slug)
      .then(setData)
      .catch((e) => setError(e.message))
  }, [slug])

  if (error) {
    return <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
  }
  if (!data) {
    return <div className="p-12 text-center text-sm text-slate-400">加载中...</div>
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/contests" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="h-4 w-4" />
          返回比赛列表
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">{data.contest.title}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {new Date(data.contest.contest_time).toLocaleString('zh-CN')} · 共 {data.contest.participants_count} 人 ·
          来源：{data.contest.source_type} · 权重：{data.contest.weight}
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-16 px-4 py-3 text-center">名次</th>
                <th className="px-4 py-3 text-left">学号</th>
                <th className="px-4 py-3 text-left">姓名</th>
                <th className="px-4 py-3 text-right">过题</th>
                <th className="px-4 py-3 text-right">罚时</th>
                <th className="px-4 py-3 text-right">表现分 Perf</th>
                <th className="px-4 py-3 text-right">赛前 → 赛后</th>
                <th className="px-4 py-3 text-right">Δ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.standings.map((row) => {
                const d = formatDelta(row.delta)
                const tier = getCfRatingTier(row.new_rating ?? row.old_rating)
                return (
                  <tr key={row.student_id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 text-center font-mono text-slate-600">
                      {row.is_rated ? row.rank : '*'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{row.student_id}</td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/u/${encodeURIComponent(row.student_id)}?season=${data.contest.season_id}`}
                        className="font-semibold hover:underline"
                        style={{ color: tier.color }}
                      >
                        {row.display_name}
                      </Link>
                      {!row.is_rated && (
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                          不计分
                        </span>
                      )}
                      {!row.is_active && (
                        <span className="ml-1.5 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                          非活跃
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800">{row.solved}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-500">{row.penalty}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {row.perf_rating !== null ? row.perf_rating : '-'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {row.new_rating !== null ? (
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                          <span className="text-slate-400">{row.old_rating}</span>
                          <span className="text-slate-300">→</span>
                          <RatingBadge rating={row.new_rating} />
                        </span>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono ${d.className}`}>{d.text}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
