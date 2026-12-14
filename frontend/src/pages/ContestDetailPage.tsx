import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { api } from '../api/client'
import { RatingBadge } from '../components/RatingBadge'
import { UserAvatar } from '../components/UserAvatar'
import type { ContestDetailResponse } from '../types'
import { formatDelta, getMemberDisplayTier, INACTIVE_TIER } from '../utils/colors'

function awardBadgeClass(award: string | null | undefined): string {
  const s = (award || '').toLowerCase()
  if (s.includes('特') || s.includes('金') || s.includes('国一') || s.includes('一等') || s.includes('gold')) {
    return 'bg-amber-100 text-amber-800 border border-amber-200'
  }
  if (s.includes('银') || s.includes('国二') || s.includes('二等') || s.includes('silver') || s.includes('省一')) {
    return 'bg-slate-100 text-slate-700 border border-slate-200'
  }
  if (s.includes('铜') || s.includes('国三') || s.includes('三等') || s.includes('bronze') || s.includes('省二') || s.includes('省三')) {
    return 'bg-orange-100 text-orange-800 border border-orange-200'
  }
  return 'bg-black/[0.05] text-[#6E6E73]'
}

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
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-base text-rose-700">
        {error}
      </div>
    )
  }
  if (!data) {
    return <div className="p-16 text-center text-base text-[#86868B]">正在加载比赛详情...</div>
  }

  const mode = data.contest.scoring_mode || 'icpc'

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/contests"
          className="inline-flex items-center gap-1.5 text-base font-medium text-[#0071E3] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          返回比赛列表
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">
            {data.contest.title}
          </h1>
          {mode === 'ioi' && (
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-sm font-semibold text-indigo-700">
              IOI 赛制
            </span>
          )}
          {mode === 'award' && (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-sm font-semibold text-amber-700">
              奖项分档结算
            </span>
          )}
        </div>
        <p className="mt-2 text-base text-[#6E6E73]">
          {new Date(data.contest.contest_time).toLocaleString('zh-CN')} · 共 {data.contest.participants_count}{' '}
          人 · 权重：{data.contest.weight}
        </p>
      </div>

      <div className="apple-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-black/[0.06]">
            <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
              <tr>
                <th className="w-20 px-5 py-4 text-center">{mode === 'award' ? '档位' : '名次'}</th>
                <th className="px-5 py-4 text-left">学号</th>
                <th className="px-5 py-4 text-left">姓名</th>
                {mode === 'award' ? (
                  <th className="px-5 py-4 text-center">奖项</th>
                ) : mode === 'ioi' ? (
                  <>
                    <th className="px-5 py-4 text-right">总分</th>
                    <th className="px-5 py-4 text-right">耗时</th>
                  </>
                ) : (
                  <>
                    <th className="px-5 py-4 text-right">过题</th>
                    <th className="px-5 py-4 text-right">罚时</th>
                  </>
                )}
                <th className="px-5 py-4 text-right">表现分 Perf</th>
                <th className="px-5 py-4 text-right">赛前 → 赛后</th>
                <th className="px-5 py-4 text-right">Δ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] text-base">
              {data.standings.map((row) => {
                const d = formatDelta(row.delta)
                const showRating = row.rating_visible ?? row.is_active
                const tier = getMemberDisplayTier(row.new_rating ?? row.old_rating, row.is_active)
                return (
                  <tr key={row.student_id} className="transition-colors hover:bg-[#F5F5F7]/70">
                    <td className="px-5 py-4 text-center font-mono font-medium text-[#424245] tabular-nums">
                      {row.is_rated ? row.rank : '*'}
                    </td>
                    <td className="px-5 py-4 font-mono text-base text-[#6E6E73] tabular-nums">
                      {row.student_id}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <Link
                          to={`/u/${encodeURIComponent(row.student_id)}?season=${data.contest.season_id}`}
                          className="inline-flex items-center gap-2.5 text-lg font-semibold hover:underline"
                          style={{ color: tier.color }}
                        >
                          <UserAvatar
                            name={row.display_name}
                            avatarUrl={row.avatar_url}
                            rating={row.new_rating ?? row.old_rating}
                            isActive={row.is_active}
                            size="sm"
                          />
                          <span>{row.display_name}</span>
                        </Link>
                        {!row.is_rated && (
                          <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#6E6E73]">
                            不计分
                          </span>
                        )}
                        {!row.is_active && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${INACTIVE_TIER.bgClass}`}
                            style={{ color: INACTIVE_TIER.color }}
                          >
                            不活跃
                          </span>
                        )}
                      </div>
                    </td>
                    {mode === 'award' ? (
                      <td className="px-5 py-4 text-center">
                        <span
                          className={`inline-flex rounded-full px-3 py-0.5 text-sm font-semibold ${awardBadgeClass(row.award)}`}
                        >
                          {row.award || '-'}
                        </span>
                      </td>
                    ) : mode === 'ioi' ? (
                      <>
                        <td className="px-5 py-4 text-right font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                          {row.score ?? row.solved}
                        </td>
                        <td className="px-5 py-4 text-right font-mono text-base text-[#6E6E73] tabular-nums">
                          {row.penalty > 0 ? row.penalty : '-'}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-5 py-4 text-right font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                          {row.solved}
                        </td>
                        <td className="px-5 py-4 text-right font-mono text-base text-[#6E6E73] tabular-nums">
                          {row.penalty}
                        </td>
                      </>
                    )}
                    <td className="px-5 py-4 text-right font-mono text-base text-[#424245] tabular-nums">
                      {showRating && row.perf_rating !== null ? row.perf_rating : '-'}
                    </td>
                    <td className="px-5 py-4 text-right">
                      {!showRating ? (
                        <span
                          className={`inline-flex rounded-full px-3 py-0.5 text-sm font-semibold ${INACTIVE_TIER.bgClass}`}
                          style={{ color: INACTIVE_TIER.color }}
                        >
                          不活跃
                        </span>
                      ) : row.new_rating !== null ? (
                        <span className="inline-flex items-center gap-2 font-mono text-base">
                          <span className="text-[#86868B]">{row.old_rating}</span>
                          <span className="text-[#C7C7CC]">→</span>
                          <RatingBadge rating={row.new_rating} />
                        </span>
                      ) : (
                        <span className="text-[#C7C7CC]">-</span>
                      )}
                    </td>
                    <td className={`px-5 py-4 text-right font-mono text-base tabular-nums ${showRating ? d.className : 'text-[#86868B]'}`}>
                      {showRating ? d.text : '-'}
                    </td>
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
