import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Crown, Medal, Users } from 'lucide-react'
import type { UserHonorOut } from '../types'
import { getMemberDisplayTier } from '../utils/colors'
import { getAwardBadgeClass, getAwardOrbStyle, getCategoryTag } from '../utils/honors'
import { UserAvatar } from './UserAvatar'

interface ProfileHonorsSectionProps {
  honors: UserHonorOut[]
  currentStudentId: string
}

type HonorFilterKey = 'all' | 'xcpc_regional' | 'xcpc_inv_city' | 'gplt' | 'lanqiao'

function matchesFilter(award: UserHonorOut, filter: HonorFilterKey): boolean {
  if (filter === 'all') return true
  if (filter === 'xcpc_regional') return award.category === 'xcpc' && award.subtype === 'regional'
  if (filter === 'xcpc_inv_city') return award.category === 'xcpc' && award.subtype !== 'regional'
  return award.category === filter
}

export function ProfileHonorsSection({ honors, currentStudentId }: ProfileHonorsSectionProps) {
  const [filter, setFilter] = useState<HonorFilterKey>('all')

  const counts = useMemo(() => {
    const c = { all: honors.length, xcpc_regional: 0, xcpc_inv_city: 0, gplt: 0, lanqiao: 0 }
    for (const h of honors) {
      if (h.category === 'xcpc' && h.subtype === 'regional') c.xcpc_regional += 1
      else if (h.category === 'xcpc') c.xcpc_inv_city += 1
      else if (h.category === 'gplt') c.gplt += 1
      else if (h.category === 'lanqiao') c.lanqiao += 1
    }
    return c
  }, [honors])

  const filtered = useMemo(
    () => honors.filter((h) => matchesFilter(h, filter)),
    [honors, filter]
  )

  const groupedByYear = useMemo(() => {
    const map = new Map<number, UserHonorOut[]>()
    for (const h of filtered) {
      const list = map.get(h.year)
      if (list) list.push(h)
      else map.set(h.year, [h])
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0])
  }, [filtered])

  const tabs: { key: HonorFilterKey; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: counts.all },
    { key: 'xcpc_regional', label: 'XCPC 区域赛', count: counts.xcpc_regional },
    { key: 'xcpc_inv_city', label: '邀请赛/市赛', count: counts.xcpc_inv_city },
    { key: 'gplt', label: '天梯赛', count: counts.gplt },
    { key: 'lanqiao', label: '蓝桥杯', count: counts.lanqiao },
  ]

  return (
    <section id="profile-honors" className="apple-card scroll-mt-24 overflow-hidden">
      <div className="flex flex-col gap-4 border-b border-black/[0.06] px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200/70">
            <Medal className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-[#1D1D1F]">
              获奖经历
              {honors.length > 0 && (
                <span className="ml-2 font-mono text-base font-medium text-[#6E6E73]">
                  ({honors.length})
                </span>
              )}
            </h2>
          </div>
        </div>

        <Link
          to="/honors"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0071E3] hover:underline"
        >
          查看集训队荣誉墙
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {honors.length === 0 ? (
        <div className="px-6 py-12 text-center text-base text-[#86868B]">
          暂无公开获奖记录
        </div>
      ) : (
        <div className="p-6">
          {/* Category Filter Pills */}
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {tabs.map((t) => {
              const active = filter === t.key
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilter(t.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                    active
                      ? 'bg-[#1D1D1F] text-white shadow-xs'
                      : 'bg-[#F5F5F7] text-[#424245] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      active ? 'text-white/75' : 'text-[#86868B]'
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              )
            })}
          </div>

          {groupedByYear.length === 0 ? (
            <div className="rounded-2xl bg-[#FAFAFC] py-10 text-center text-base text-[#86868B]">
              该类别下暂无获奖记录
            </div>
          ) : (
            <div className="space-y-7">
              {groupedByYear.map(([year, list]) => (
                <div key={year} className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-base font-bold tracking-tight text-[#1D1D1F]">
                      {year}
                    </span>
                    <div className="h-px flex-1 bg-black/[0.06]" />
                    <span className="text-xs font-medium text-[#86868B]">{list.length} 项</span>
                  </div>

                  <div className="space-y-3">
                    {list.map((award) => {
                      const orb = getAwardOrbStyle(award.award_level)
                      const catTag = getCategoryTag(award.category, award.subtype, award.subtype_label)
                      const badgeCls = getAwardBadgeClass(award.award_level)

                      return (
                        <div
                          key={award.award_id}
                          className="flex flex-col gap-3.5 rounded-2xl border border-black/[0.06] bg-[#FAFAFC]/80 p-4 transition-colors hover:border-black/[0.11] hover:bg-white sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex min-w-0 items-start gap-3.5">
                            <div
                              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xs font-bold shadow-xs ${orb.cls}`}
                            >
                              {orb.text}
                            </div>

                            <div className="min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${catTag.cls}`}>
                                  {catTag.label}
                                </span>
                                <Link
                                  to={`/honors?contest_id=${award.contest_id}`}
                                  className="text-base font-semibold text-[#1D1D1F] hover:text-[#0071E3] hover:underline"
                                >
                                  {award.title}
                                </Link>
                                <span className="font-mono text-xs text-[#86868B]">
                                  {award.contest_month}
                                </span>
                              </div>

                              {/* Category-specific fields */}
                              {award.category === 'xcpc' && (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[#424245]">
                                  {award.team_name && (
                                    <span>
                                      队名：<strong className="font-semibold text-[#1D1D1F]">{award.team_name}</strong>
                                    </span>
                                  )}
                                  {award.solved_count !== null && award.total_problems !== null && (
                                    <span className="font-mono tabular-nums">
                                      过题：<strong className="font-semibold text-[#1D1D1F]">{award.solved_count}</strong>/{award.total_problems}
                                    </span>
                                  )}
                                  {award.overall_rank !== null && award.total_teams !== null && (
                                    <span className="font-mono tabular-nums">
                                      排名：<strong className="font-semibold text-[#1D1D1F]">{award.overall_rank}</strong>/{award.total_teams}
                                    </span>
                                  )}
                                  {award.official_rank !== null && award.official_teams !== null && (
                                    <span className="font-mono tabular-nums">
                                      正式：<strong className="font-semibold text-[#1D1D1F]">{award.official_rank}</strong>/{award.official_teams}
                                    </span>
                                  )}
                                  {award.members.length > 0 && (
                                    <span className="inline-flex flex-wrap items-center gap-1.5">
                                      <Users className="h-3.5 w-3.5 text-[#86868B]" />
                                      {award.members.map((m, idx) => {
                                        const isSelf = m.student_id === currentStudentId
                                        const active = m.is_active ?? true
                                        const mTier = getMemberDisplayTier(m.current_rating, active)
                                        return (
                                          <span key={m.student_id} className="inline-flex items-center gap-1">
                                            {idx > 0 && <span className="mr-0.5 text-[#C7C7CC]">/</span>}
                                            <UserAvatar
                                              name={m.display_name}
                                              avatarUrl={m.avatar_url}
                                              rating={m.current_rating}
                                              isActive={active}
                                              size="xs"
                                            />
                                            {isSelf ? (
                                              <span className="font-semibold text-[#1D1D1F]">
                                                {m.display_name}
                                              </span>
                                            ) : (
                                              <Link
                                                to={`/u/${encodeURIComponent(m.student_id)}`}
                                                className="font-medium hover:underline"
                                                style={{ color: mTier.color }}
                                                title={active ? undefined : '不活跃'}
                                              >
                                                {m.display_name}
                                              </Link>
                                            )}
                                          </span>
                                        )
                                      })}
                                    </span>
                                  )}
                                </div>
                              )}

                              {award.category === 'gplt' && (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[#424245]">
                                  {award.score !== null && (
                                    <span className="font-mono tabular-nums">
                                      个人分数：<strong className="font-semibold text-[#1D1D1F]">{award.score}</strong>
                                    </span>
                                  )}
                                  {award.gplt_cutoff_nat1 !== null && (
                                    <span className="font-mono text-xs text-[#6E6E73] tabular-nums">
                                      国一 ≥ {award.gplt_cutoff_nat1} · 国二 ≥ {award.gplt_cutoff_nat2} · 国三 ≥{' '}
                                      {award.gplt_cutoff_nat3}
                                    </span>
                                  )}
                                </div>
                              )}

                              {award.category === 'lanqiao' && (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[#424245]">
                                  {award.division && (
                                    <span>
                                      组别：
                                      <span className="ml-1 inline-flex rounded-md bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700">
                                        {award.division}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2 self-start sm:self-center">
                            {award.podium_title && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-1 text-xs font-bold text-white shadow-xs">
                                <Crown className="h-3.5 w-3.5" />
                                {award.podium_title}
                              </span>
                            )}
                            <span className={`inline-flex rounded-full px-3 py-1 text-sm font-semibold ${badgeCls}`}>
                              {award.award_label}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
