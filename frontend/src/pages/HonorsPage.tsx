import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Crown, Medal, RotateCcw, Search, Sparkles } from 'lucide-react'
import { api } from '../api/client'
import { UserAvatar } from '../components/UserAvatar'
import type { HonorContestOut, HonorsResponse } from '../types'
import { getMemberDisplayTier } from '../utils/colors'
import { formatXcpcMedals, getAwardBadgeClass, getCategoryTag } from '../utils/honors'

type CategoryFilter = '' | 'xcpc_regional' | 'xcpc_inv_city' | 'gplt' | 'lanqiao'

const CATEGORY_PILLS: { value: CategoryFilter; label: string }[] = [
  { value: '', label: '全部' },
  { value: 'xcpc_regional', label: 'XCPC 区域赛' },
  { value: 'xcpc_inv_city', label: '邀请赛 / 市赛' },
  { value: 'gplt', label: '天梯赛' },
  { value: 'lanqiao', label: '蓝桥杯' },
]

function awardLevelOptions(category: CategoryFilter): { value: string; label: string }[] {
  if (category === 'xcpc_regional' || category === 'xcpc_inv_city') {
    return [
      { value: 'gold', label: '金奖' },
      { value: 'silver', label: '银奖' },
      { value: 'bronze', label: '铜奖' },
    ]
  }
  if (category === 'gplt') {
    return [
      { value: 'nat1', label: '国一' },
      { value: 'nat2', label: '国二' },
      { value: 'nat3', label: '国三' },
    ]
  }
  if (category === 'lanqiao') {
    return [
      { value: 'nat1', label: '国一' },
      { value: 'nat2', label: '国二' },
      { value: 'nat3', label: '国三' },
      { value: 'prov1', label: '省一' },
      { value: 'prov2', label: '省二' },
      { value: 'prov3', label: '省三' },
    ]
  }
  return [
    { value: 'gold', label: '金奖' },
    { value: 'silver', label: '银奖' },
    { value: 'bronze', label: '铜奖' },
    { value: 'nat1', label: '国一' },
    { value: 'nat2', label: '国二' },
    { value: 'nat3', label: '国三' },
    { value: 'prov1', label: '省一' },
    { value: 'prov2', label: '省二' },
    { value: 'prov3', label: '省三' },
  ]
}

function ContestHonorCard({ contest }: { contest: HonorContestOut }) {
  const catTag = getCategoryTag(contest.category, contest.subtype, contest.subtype_label)

  return (
    <section className="apple-card overflow-hidden">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-black/[0.06] px-6 py-4.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`inline-flex rounded-md px-2.5 py-0.5 text-xs font-semibold ${catTag.cls}`}>
            {catTag.label}
          </span>
          <h2 className="text-lg font-semibold text-[#1D1D1F] sm:text-xl">{contest.title}</h2>
          <span className="font-mono text-sm text-[#86868B]">{contest.contest_month}</span>
        </div>
        <span className="self-start rounded-full bg-[#F5F5F7] px-3 py-1 font-mono text-xs font-semibold text-[#424245] sm:self-auto">
          {contest.awards.length} 项获奖
        </span>
      </div>

      {/* GPLT Cutoff Strip */}
      {contest.category === 'gplt' &&
        contest.gplt_cutoff_nat1 !== null &&
        contest.gplt_cutoff_nat2 !== null &&
        contest.gplt_cutoff_nat3 !== null && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-emerald-200/60 bg-emerald-50/70 px-6 py-2.5 text-sm text-emerald-900">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
              <Sparkles className="h-4 w-4" />
              个人国家级分数线
            </span>
            <span className="font-mono tabular-nums">
              国一 <strong className="font-bold">≥ {contest.gplt_cutoff_nat1}</strong>
            </span>
            <span className="font-mono tabular-nums">
              国二 <strong className="font-bold">≥ {contest.gplt_cutoff_nat2}</strong>
            </span>
            <span className="font-mono tabular-nums">
              国三 <strong className="font-bold">≥ {contest.gplt_cutoff_nat3}</strong>
            </span>
          </div>
        )}

      {/* XCPC Table */}
      {contest.category === 'xcpc' && (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-black/[0.06]">
            <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
              <tr>
                <th className="px-5 py-3.5 text-left">奖项</th>
                <th className="px-5 py-3.5 text-left">获奖队员</th>
                <th className="px-5 py-3.5 text-left">队名</th>
                <th className="px-5 py-3.5 text-right">过题 / 总题</th>
                <th className="px-5 py-3.5 text-right">排名 / 总队数</th>
                <th className="px-5 py-3.5 text-right">正式排名 / 正式队数</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] text-base">
              {contest.awards.map((award) => (
                <tr key={award.id} className="transition-colors hover:bg-[#F5F5F7]/70">
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex rounded-full px-3 py-0.5 text-sm font-semibold ${getAwardBadgeClass(
                          award.award_level
                        )}`}
                      >
                        {award.award_label}
                      </span>
                      {award.podium_title && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-2.5 py-0.5 text-xs font-bold text-white shadow-xs">
                          <Crown className="h-3 w-3" />
                          {award.podium_title}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      {award.members.map((m) => {
                        const active = m.is_active ?? true
                        const tier = getMemberDisplayTier(m.current_rating, active)
                        return (
                          <Link
                            key={m.student_id}
                            to={`/u/${encodeURIComponent(m.student_id)}`}
                            className="inline-flex items-center gap-1.5 font-semibold hover:underline"
                            style={{ color: tier.color }}
                            title={`学号 ${m.student_id}${m.grade ? ` · ${m.grade}` : ''}${active ? '' : ' · 不活跃'}`}
                          >
                            <UserAvatar
                              name={m.display_name}
                              avatarUrl={m.avatar_url}
                              rating={m.current_rating}
                              isActive={active}
                              size="xs"
                            />
                            <span>{m.display_name}</span>
                          </Link>
                        )
                      })}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 font-medium text-[#1D1D1F]">{award.team_name || '—'}</td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-[#1D1D1F]">
                    {award.solved_count !== null && award.total_problems !== null ? (
                      <>
                        <strong>{award.solved_count}</strong>
                        <span className="text-[#86868B]"> / {award.total_problems}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-[#1D1D1F]">
                    {award.overall_rank !== null && award.total_teams !== null ? (
                      <>
                        <strong>{award.overall_rank}</strong>
                        <span className="text-[#86868B]"> / {award.total_teams}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-[#1D1D1F]">
                    {award.official_rank !== null && award.official_teams !== null ? (
                      <>
                        <strong>{award.official_rank}</strong>
                        <span className="text-[#86868B]"> / {award.official_teams}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* GPLT Table — Score column intentionally positioned toward the center, not pushed to far right */}
      {contest.category === 'gplt' && (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-black/[0.06]">
            <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
              <tr>
                <th className="w-[180px] px-6 py-3.5 text-left">奖项</th>
                <th className="w-[260px] px-6 py-3.5 text-left">获奖人</th>
                <th className="w-[180px] px-6 py-3.5 text-center">分数</th>
                <th className="hidden sm:table-cell" aria-hidden="true" />
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] text-base">
              {contest.awards.map((award) => {
                const member = award.members[0]
                const active = member?.is_active ?? true
                const tier = member ? getMemberDisplayTier(member.current_rating, active) : null
                return (
                  <tr key={award.id} className="transition-colors hover:bg-[#F5F5F7]/70">
                    <td className="px-6 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-3 py-0.5 text-sm font-semibold ${getAwardBadgeClass(
                          award.award_level
                        )}`}
                      >
                        {award.award_label}
                      </span>
                    </td>
                    <td className="px-6 py-3.5">
                      {member ? (
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/u/${encodeURIComponent(member.student_id)}`}
                            className="inline-flex items-center gap-2 font-semibold hover:underline"
                            style={tier ? { color: tier.color } : undefined}
                            title={active ? undefined : '不活跃'}
                          >
                            <UserAvatar
                              name={member.display_name}
                              avatarUrl={member.avatar_url}
                              rating={member.current_rating}
                              isActive={active}
                              size="xs"
                            />
                            <span>{member.display_name}</span>
                          </Link>
                          {member.grade && (
                            <span className="text-xs text-[#86868B]">{member.grade}</span>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-6 py-3.5 text-center font-mono text-base font-bold text-[#1D1D1F] tabular-nums">
                      {award.score !== null ? award.score : '—'}
                    </td>
                    <td className="hidden sm:table-cell" />
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Lanqiao Table */}
      {contest.category === 'lanqiao' && (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-black/[0.06]">
            <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
              <tr>
                <th className="w-[180px] px-6 py-3.5 text-left">奖项</th>
                <th className="w-[260px] px-6 py-3.5 text-left">获奖人</th>
                <th className="w-[220px] px-6 py-3.5 text-left">组别</th>
                <th className="hidden sm:table-cell" aria-hidden="true" />
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] text-base">
              {contest.awards.map((award) => {
                const member = award.members[0]
                const active = member?.is_active ?? true
                const tier = member ? getMemberDisplayTier(member.current_rating, active) : null
                return (
                  <tr key={award.id} className="transition-colors hover:bg-[#F5F5F7]/70">
                    <td className="px-6 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-3 py-0.5 text-sm font-semibold ${getAwardBadgeClass(
                          award.award_level
                        )}`}
                      >
                        {award.award_label}
                      </span>
                    </td>
                    <td className="px-6 py-3.5">
                      {member ? (
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/u/${encodeURIComponent(member.student_id)}`}
                            className="inline-flex items-center gap-2 font-semibold hover:underline"
                            style={tier ? { color: tier.color } : undefined}
                            title={active ? undefined : '不活跃'}
                          >
                            <UserAvatar
                              name={member.display_name}
                              avatarUrl={member.avatar_url}
                              rating={member.current_rating}
                              isActive={active}
                              size="xs"
                            />
                            <span>{member.display_name}</span>
                          </Link>
                          {member.grade && (
                            <span className="text-xs text-[#86868B]">{member.grade}</span>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-6 py-3.5">
                      {award.division ? (
                        <span className="inline-flex rounded-lg bg-sky-50 px-2.5 py-1 text-sm font-medium text-sky-700 ring-1 ring-sky-200/70">
                          {award.division}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="hidden sm:table-cell" />
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function HonorsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [data, setData] = useState<HonorsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const category = (searchParams.get('category') || '') as CategoryFilter
  const contestIdParam = searchParams.get('contest_id')
  const contestId = contestIdParam ? Number(contestIdParam) : undefined
  const awardLevel = searchParams.get('award_level') || ''
  const yearParam = searchParams.get('year')
  const year = yearParam ? Number(yearParam) : undefined
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '')
  const [debouncedSearch, setDebouncedSearch] = useState(searchParams.get('search') || '')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getHonors({
        category: category || undefined,
        contest_id: contestId && !Number.isNaN(contestId) ? contestId : undefined,
        award_level: awardLevel || undefined,
        year: year && !Number.isNaN(year) ? year : undefined,
        search: debouncedSearch || undefined,
      })
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : '加载荣誉数据失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [category, contestId, awardLevel, year, debouncedSearch])

  const updateParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k)
      else next.set(k, v)
    }
    setSearchParams(next, { replace: true })
  }

  const handleCategoryChange = (nextCat: CategoryFilter) => {
    updateParam({ category: nextCat || null, contest_id: null, award_level: null })
  }

  const handleReset = () => {
    setSearchInput('')
    setDebouncedSearch('')
    setSearchParams({}, { replace: true })
  }

  const filteredContestOptions = useMemo(() => {
    if (!data) return []
    return data.available_contests.filter((c) => {
      if (!category) return true
      if (category === 'xcpc_regional') return c.category === 'xcpc' && c.subtype === 'regional'
      if (category === 'xcpc_inv_city') return c.category === 'xcpc' && c.subtype !== 'regional'
      return c.category === category
    })
  }, [data, category])

  const levelOptions = useMemo(() => awardLevelOptions(category), [category])
  const hasFilters = Boolean(category || contestId || awardLevel || year || debouncedSearch)

  const summary = data?.summary

  return (
    <div className="space-y-8">
      {/* Page Title */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3.5 py-1 text-sm font-semibold text-amber-700 ring-1 ring-amber-200/80">
            <Medal className="h-4 w-4" />
            USST XCPC 集训队荣誉墙
          </div>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">
            荣誉与获奖查询
          </h1>
          <p className="mt-2 text-base text-[#6E6E73]">
            按比赛、类别与年份查询集训队历届获奖记录；点击任意队员姓名可进入其个人主页
          </p>
        </div>
        {summary && (
          <div className="flex items-center gap-4 text-sm text-[#6E6E73]">
            <span>
              共 <strong className="font-mono text-base font-bold text-[#1D1D1F]">{summary.contests_count}</strong> 场赛事
            </span>
            <span>·</span>
            <span>
              <strong className="font-mono text-base font-bold text-[#1D1D1F]">{summary.total}</strong> 项获奖
            </span>
            <span>·</span>
            <span>
              <strong className="font-mono text-base font-bold text-[#1D1D1F]">{summary.members_count}</strong> 位队员
            </span>
          </div>
        )}
      </div>

      {/* 4 Summary Cards */}
      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => handleCategoryChange(category === 'xcpc_regional' ? '' : 'xcpc_regional')}
            className={`apple-card p-5 text-left transition-all duration-200 hover:-translate-y-0.5 ${
              category === 'xcpc_regional' ? 'ring-2 ring-amber-400' : ''
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="rounded-md bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200/80">
                XCPC 区域赛
              </span>
              <span className="font-mono text-2xl font-bold text-[#1D1D1F] tabular-nums">
                {summary.xcpc_regional.total}
              </span>
            </div>
            <p className="mt-3 font-mono text-sm font-semibold text-[#424245]">
              {formatXcpcMedals(summary.xcpc_regional) || '暂无记录'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleCategoryChange(category === 'xcpc_inv_city' ? '' : 'xcpc_inv_city')}
            className={`apple-card p-5 text-left transition-all duration-200 hover:-translate-y-0.5 ${
              category === 'xcpc_inv_city' ? 'ring-2 ring-violet-400' : ''
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="rounded-md bg-violet-50 px-2.5 py-0.5 text-xs font-semibold text-violet-700 ring-1 ring-violet-200/80">
                邀请赛 / 市赛
              </span>
              <span className="font-mono text-2xl font-bold text-[#1D1D1F] tabular-nums">
                {summary.xcpc_inv_city.total}
              </span>
            </div>
            <p className="mt-3 font-mono text-sm font-semibold text-[#424245]">
              {formatXcpcMedals(summary.xcpc_inv_city) || '暂无记录'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleCategoryChange(category === 'gplt' ? '' : 'gplt')}
            className={`apple-card p-5 text-left transition-all duration-200 hover:-translate-y-0.5 ${
              category === 'gplt' ? 'ring-2 ring-emerald-400' : ''
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="rounded-md bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                天梯赛 GPLT
              </span>
              <span className="font-mono text-2xl font-bold text-[#1D1D1F] tabular-nums">
                {summary.gplt.total}
              </span>
            </div>
            <p className="mt-3 font-mono text-sm font-semibold text-[#424245]">
              {summary.gplt.total > 0
                ? `国一 ${summary.gplt.nat1} · 国二 ${summary.gplt.nat2} · 国三 ${summary.gplt.nat3}`
                : '暂无记录'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleCategoryChange(category === 'lanqiao' ? '' : 'lanqiao')}
            className={`apple-card p-5 text-left transition-all duration-200 hover:-translate-y-0.5 ${
              category === 'lanqiao' ? 'ring-2 ring-sky-400' : ''
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="rounded-md bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700 ring-1 ring-sky-200/80">
                蓝桥杯
              </span>
              <span className="font-mono text-2xl font-bold text-[#1D1D1F] tabular-nums">
                {summary.lanqiao.total}
              </span>
            </div>
            {summary.lanqiao.total > 0 ? (
              <div className="mt-3 space-y-1 font-mono text-sm font-semibold text-[#424245] tabular-nums">
                <p>
                  国一 {summary.lanqiao.nat1} · 国二 {summary.lanqiao.nat2} · 国三 {summary.lanqiao.nat3}
                </p>
                <p className="text-[#6E6E73]">
                  省一 {summary.lanqiao.prov1} · 省二 {summary.lanqiao.prov2} · 省三 {summary.lanqiao.prov3}
                </p>
              </div>
            ) : (
              <p className="mt-3 font-mono text-sm font-semibold text-[#424245]">暂无记录</p>
            )}
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="apple-card space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORY_PILLS.map((pill) => {
              const active = category === pill.value
              return (
                <button
                  key={pill.value || 'all'}
                  type="button"
                  onClick={() => handleCategoryChange(pill.value)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                    active
                      ? 'bg-[#1D1D1F] text-white shadow-xs'
                      : 'bg-[#F5F5F7] text-[#424245] hover:bg-black/[0.08] hover:text-[#1D1D1F]'
                  }`}
                >
                  {pill.label}
                </button>
              )
            })}
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-[#6E6E73] hover:bg-black/[0.05] hover:text-[#1D1D1F]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置筛选
            </button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1.4fr]">
          {/* Select Specific Contest */}
          <select
            value={contestIdParam || ''}
            onChange={(e) => updateParam({ contest_id: e.target.value || null })}
            aria-label="按比赛筛选"
            className="h-11 rounded-2xl border border-black/[0.08] bg-[#FAFAFC] px-4 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          >
            <option value="">全部比赛（按比赛查询获奖人）</option>
            {filteredContestOptions.map((c) => (
              <option key={c.id} value={c.id}>
                [{c.contest_month}] {c.title} ({c.awards_count})
              </option>
            ))}
          </select>

          {/* Award Level */}
          <select
            value={awardLevel}
            onChange={(e) => updateParam({ award_level: e.target.value || null })}
            aria-label="按奖项等级筛选"
            className="h-11 rounded-2xl border border-black/[0.08] bg-[#FAFAFC] px-4 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          >
            <option value="">全部奖项</option>
            {levelOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {/* Year */}
          <select
            value={yearParam || ''}
            onChange={(e) => updateParam({ year: e.target.value || null })}
            aria-label="按年份筛选"
            className="h-11 rounded-2xl border border-black/[0.08] bg-[#FAFAFC] px-4 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          >
            <option value="">全部年份</option>
            {(data?.available_years ?? []).map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>

          {/* Search */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜比赛、姓名、学号、队名、组别..."
              className="h-11 w-full rounded-2xl border border-black/[0.08] bg-[#FAFAFC] pr-4 pl-10 text-sm text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Results */}
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-base text-rose-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="p-16 text-center text-base text-[#86868B]">正在加载荣誉记录...</div>
      ) : data && data.contests.length === 0 ? (
        <div className="apple-card px-6 py-16 text-center">
          <p className="text-lg font-medium text-[#1D1D1F]">暂无符合条件的获奖记录</p>
          <p className="mt-1.5 text-sm text-[#6E6E73]">
            {hasFilters ? '尝试切换赛事类别或重置筛选条件' : '管理员可在管理后台的「荣誉管理」中录入历届获奖记录'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {(data?.contests ?? []).map((contest) => (
            <ContestHonorCard key={contest.id} contest={contest} />
          ))}
        </div>
      )}
    </div>
  )
}
