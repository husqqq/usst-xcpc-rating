import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Archive, Calendar, ExternalLink, GraduationCap, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import { api } from '../api/client'
import { PracticeRulesSection } from '../components/PracticeRulesSection'
import { RatingBadge } from '../components/RatingBadge'
import { TopThreePodium } from '../components/TopThreePodium'
import { UpcomingContestsWidget } from '../components/UpcomingContestsWidget'
import { UserAvatar } from '../components/UserAvatar'
import { useAuth } from '../context/AuthContext'
import type { LeaderboardResponse, SeasonOut, UserProfileResponse } from '../types'
import { formatDelta, getCfRatingTier, getExternalProfileUrl } from '../utils/colors'
import {
  createDefaultPracticeConfig,
  formatDeciNumber,
  formatHalfNumber,
  fromApiPracticeConfig,
  fromApiPracticeSummary,
  type PracticeRatingConfig,
} from '../utils/practiceRating'

function ExternalCell({
  platform,
  handle,
  handles,
  rating,
  maxRating,
  rankTitle,
}: {
  platform: 'codeforces' | 'atcoder' | 'nowcoder'
  handle: string | null | undefined
  handles?: string[]
  rating: number | null | undefined
  maxRating?: number | null
  rankTitle?: string | null
}) {
  if (!handle) {
    return <span className="text-[#C7C7CC]">-</span>
  }
  const label = platform === 'codeforces' ? 'Codeforces' : platform === 'atcoder' ? 'AtCoder' : '牛客'
  const allHandles = handles && handles.length > 0 ? handles : [handle]
  const extraCount = Math.max(0, allHandles.length - 1)
  const url = getExternalProfileUrl(platform, handle)
  const normalizedRating = rating ?? null
  const tooltip = [
    `${label}: ${allHandles.join('、')}`,
    normalizedRating !== null ? `当前 ${normalizedRating}${rankTitle ? ` (${rankTitle})` : ''}` : 'Unrated',
    maxRating !== null && maxRating !== undefined ? `最高 ${maxRating}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="inline-flex flex-col items-center gap-1 whitespace-nowrap" title={tooltip}>
      <RatingBadge rating={normalizedRating} platform={platform} size="sm" />
      <div className="inline-flex max-w-[104px] items-center justify-center gap-1">
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-1 text-[13px] font-medium text-[#6E6E73] transition-colors hover:text-[#0071E3]"
        >
          <span className="truncate">{handle}</span>
          <ExternalLink className="h-3 w-3 shrink-0" />
        </a>
        {extraCount > 0 && (
          <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#6E6E73]">
            +{extraCount}
          </span>
        )}
      </div>
    </div>
  )
}

export function LeaderboardPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [selectedSeasonId, setSelectedSeasonId] = useState<number | undefined>(undefined)
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [myInactiveProfile, setMyInactiveProfile] = useState<UserProfileResponse | null>(null)
  const [availableGrades, setAvailableGrades] = useState<string[]>([])
  const [gradeCounts, setGradeCounts] = useState<Record<string, number>>({})
  const [totalCount, setTotalCount] = useState<number>(0)
  const [search, setSearch] = useState('')
  const [onlyPlayed, setOnlyPlayed] = useState(false)
  const [ratingMode, setRatingMode] = useState<'total' | 'contest' | 'practice'>('total')
  const [practicePeriod, setPracticePeriod] = useState<'all' | 'month' | 'week' | 'day'>('all')
  const [practiceConfig, setPracticeConfig] = useState<PracticeRatingConfig>(() =>
    createDefaultPracticeConfig()
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .getPracticeRatingConfig()
      .then((cfg) => setPracticeConfig(fromApiPracticeConfig(cfg)))
      .catch(() => {})
  }, [])

  const selectedGrade = searchParams.get('grade')?.trim() || ''

  const handleSelectGrade = (grade: string) => {
    const next = new URLSearchParams(searchParams)
    if (grade) {
      next.set('grade', grade)
    } else {
      next.delete('grade')
    }
    setSearchParams(next, { replace: true })
  }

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
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getLeaderboard({
        season_id: selectedSeasonId,
        grade: selectedGrade || undefined,
        search: search.trim() || undefined,
        only_played: onlyPlayed,
        sort_by: ratingMode,
        practice_period: ratingMode === 'practice' ? practicePeriod : undefined,
      })
      .then((res) => {
        if (cancelled) return
        setData(res)
        if (res.available_grades) setAvailableGrades(res.available_grades)
        if (res.grade_counts) setGradeCounts(res.grade_counts)
        if (typeof res.total_count === 'number') setTotalCount(res.total_count)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedSeasonId, selectedGrade, search, onlyPlayed, ratingMode, practicePeriod, seasons.length])

  useEffect(() => {
    if (!user || user.role !== 'member' || user.is_active || !user.student_id) {
      setMyInactiveProfile(null)
      return
    }
    let cancelled = false
    api
      .getUserProfile(user.student_id, selectedSeasonId)
      .then((res) => {
        if (!cancelled) setMyInactiveProfile(res)
      })
      .catch(() => {
        if (!cancelled) setMyInactiveProfile(null)
      })
    return () => {
      cancelled = true
    }
  }, [user?.student_id, user?.role, user?.is_active, selectedSeasonId])

  const isReplaying =
    data?.season.replay_status === 'queued' || data?.season.replay_status === 'running'

  useEffect(() => {
    if (!isReplaying) return
    const timer = window.setInterval(() => {
      api
        .getLeaderboard({
          season_id: selectedSeasonId,
          grade: selectedGrade || undefined,
          search: search.trim() || undefined,
          only_played: onlyPlayed,
          sort_by: ratingMode,
          practice_period: ratingMode === 'practice' ? practicePeriod : undefined,
        })
        .then((res) => {
          setData(res)
          if (res.available_grades) setAvailableGrades(res.available_grades)
          if (res.grade_counts) setGradeCounts(res.grade_counts)
          if (typeof res.total_count === 'number') setTotalCount(res.total_count)
        })
        .catch(() => {})
    }, 2000)
    return () => window.clearInterval(timer)
  }, [isReplaying, selectedSeasonId, selectedGrade, search, onlyPlayed, ratingMode, practicePeriod])

  const isPracticeActive = Boolean(
    data && data.season.is_current && !data.is_frozen && practiceConfig.enabled
  )
  const effectiveRatingMode: 'total' | 'contest' | 'practice' = isPracticeActive ? ratingMode : 'contest'
  const displayRows = data?.rows ?? []

  const isSearching = search.trim().length > 0
  const hasActiveFilter = Boolean(selectedGrade || isSearching || onlyPlayed)
  const showPodium = !loading && !isSearching && data !== null && displayRows.length > 0
  const topThree = showPodium ? displayRows.slice(0, 3) : []
  const tableRows = showPodium ? displayRows.slice(3) : displayRows

  return (
    <div className="space-y-7">
      {/* Apple-style Hero Header, Controls & Recent Contests Widget */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_370px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-4">
          <h1 className="whitespace-nowrap text-2xl font-semibold tracking-tight text-[#1D1D1F] sm:text-3xl xl:text-4xl">
            USST XCPC Rating 总榜
          </h1>

          <div className="flex flex-wrap items-center gap-3">
            {seasons.length > 0 && (
              <select
                value={selectedSeasonId ?? ''}
                onChange={(e) => setSelectedSeasonId(Number(e.target.value))}
                className="h-11 rounded-2xl border border-black/[0.08] bg-white px-4 text-base font-medium text-[#1D1D1F] shadow-xs transition-colors focus:border-[#0071E3] focus:outline-none"
              >
                {seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}{' '}
                    {s.is_current ? '（当前赛季）' : s.is_frozen ? '（已定格）' : '（历史归档）'}
                  </option>
                ))}
              </select>
            )}

            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索学号、姓名、CF / ATC / 牛客"
                className={`h-11 w-full rounded-2xl border border-black/[0.08] bg-white pl-10 text-base text-[#1D1D1F] placeholder:text-[#86868B] shadow-xs focus:border-[#0071E3] focus:outline-none sm:w-80 ${
                  search ? 'pr-9' : 'pr-4'
                }`}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="清空搜索"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-[#86868B] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-2xl border border-black/[0.08] bg-white px-4 text-base font-medium text-[#424245] shadow-xs transition-colors hover:bg-black/[0.02]">
              <input
                type="checkbox"
                checked={onlyPlayed}
                onChange={(e) => setOnlyPlayed(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-[#0071E3]"
              />
              仅看已参赛
            </label>

            {isPracticeActive && (
              <div
                role="tablist"
                aria-label="榜单类型切换"
                className="inline-flex h-11 items-center rounded-2xl border border-black/[0.08] bg-white p-1 shadow-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={ratingMode === 'total'}
                  onClick={() => setRatingMode('total')}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-all ${
                    ratingMode === 'total'
                      ? 'bg-[#0071E3] text-white shadow-xs'
                      : 'text-[#424245] hover:text-[#1D1D1F]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  综合总榜
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={ratingMode === 'contest'}
                  onClick={() => setRatingMode('contest')}
                  className={`inline-flex h-9 items-center rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-all ${
                    ratingMode === 'contest'
                      ? 'bg-[#1D1D1F] text-white shadow-xs'
                      : 'text-[#424245] hover:text-[#1D1D1F]'
                  }`}
                >
                  竞赛分榜
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={ratingMode === 'practice'}
                  onClick={() => setRatingMode('practice')}
                  className={`inline-flex h-9 items-center rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-all ${
                    ratingMode === 'practice'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-[#424245] hover:text-[#1D1D1F]'
                  }`}
                >
                  练习分榜
                </button>
              </div>
            )}
          </div>

          {/* Grade Segmented Filter Bar */}
          {availableGrades.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="按年级筛选排行榜"
                className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-black/[0.06] bg-white/90 p-1.5 shadow-xs"
              >
                <span className="inline-flex items-center gap-1.5 px-2.5 text-sm font-medium text-[#6E6E73]">
                  <GraduationCap className="h-4 w-4 text-[#86868B]" />
                  年级
                </span>

                <button
                  type="button"
                  role="tab"
                  aria-selected={!selectedGrade}
                  onClick={() => handleSelectGrade('')}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-sm font-medium transition-all duration-150 ${
                    !selectedGrade
                      ? 'bg-[#1D1D1F] text-white shadow-xs'
                      : 'text-[#424245] hover:bg-black/[0.05] hover:text-[#1D1D1F]'
                  }`}
                >
                  <span>全部年级</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-xs tabular-nums ${
                      !selectedGrade ? 'bg-white/20 text-white' : 'bg-black/[0.06] text-[#6E6E73]'
                    }`}
                  >
                    {totalCount}
                  </span>
                </button>

                {availableGrades.map((g) => {
                  const active = selectedGrade === g
                  const count = gradeCounts[g] ?? 0
                  return (
                    <button
                      key={g}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleSelectGrade(active ? '' : g)}
                      className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-sm font-medium transition-all duration-150 ${
                        active
                          ? 'bg-[#1D1D1F] text-white shadow-xs'
                          : 'text-[#424245] hover:bg-black/[0.05] hover:text-[#1D1D1F]'
                      }`}
                    >
                      <span>{g}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-xs tabular-nums ${
                          active ? 'bg-white/20 text-white' : 'bg-black/[0.06] text-[#6E6E73]'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>

              {selectedGrade && (
                <div className="flex items-center gap-2 text-sm text-[#6E6E73]">
                  <span>
                    当前仅看 <strong className="font-semibold text-[#1D1D1F]">{selectedGrade}</strong>（共{' '}
                    {data?.rows.length ?? 0} 人，同时标注全队总榜名次）
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectGrade('')}
                    className="font-medium text-[#0071E3] hover:underline"
                  >
                    查看全部
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Practice Sub-Period Bar (shown inside 练习分榜) */}
          {effectiveRatingMode === 'practice' && (
            <div className="flex flex-wrap items-center gap-3">
              <div
                role="tablist"
                aria-label="练习分榜统计周期"
                className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-emerald-200/80 bg-white/95 p-1.5 shadow-xs"
              >
                <span className="inline-flex items-center gap-1.5 px-2.5 text-sm font-medium text-emerald-800">
                  <Calendar className="h-4 w-4 text-emerald-600" />
                  练习周期
                </span>
                {(
                  [
                    { id: 'all', label: '总榜', hint: '本赛季' },
                    { id: 'month', label: '月榜', hint: '本月' },
                    { id: 'week', label: '周榜', hint: '本周' },
                    { id: 'day', label: '日榜', hint: '今日' },
                  ] as const
                ).map((item) => {
                  const active = practicePeriod === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPracticePeriod(item.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-medium transition-all ${
                        active
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-[#424245] hover:bg-emerald-50 hover:text-emerald-800'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span
                        className={`text-xs ${
                          active ? 'text-emerald-100' : 'text-[#86868B]'
                        }`}
                      >
                        {item.hint}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right: Upcoming Contests (Max 3: Offline first + Online auto-fill) */}
        <UpcomingContestsWidget />
      </div>

      {data?.is_frozen && !data.season.is_current && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-black/[0.08] bg-white px-5 py-3 text-sm text-[#424245] shadow-xs">
          <Archive className="h-4 w-4 shrink-0 text-[#6E6E73]" />
          <span>
            <strong className="font-semibold text-[#1D1D1F]">历史赛季定格榜单</strong>
            {data.frozen_at
              ? `（定格于 ${new Date(data.frozen_at).toLocaleDateString('zh-CN')}）`
              : ''}
            · 完整保留该赛季结束时所有活跃队员的排名与战绩，不受后续退队或不活跃状态影响
          </span>
        </div>
      )}

      {isReplaying && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2xl border border-[#0071E3]/20 bg-[#0071E3]/[0.06] px-5 py-3 text-sm font-medium text-[#0051A8]"
        >
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
          <span>当前赛季 Rating 正在后台重算中，完成后将自动刷新榜单…</span>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-base text-rose-700">
          {error}
        </div>
      )}

      {isPracticeActive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200/70 bg-emerald-50/60 px-5 py-2.5 text-sm text-emerald-900">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-semibold text-white">
              练习分已启用
            </span>
            <span>
              综合分 = 竞赛分 + 本赛季线上练习分（独立于竞赛分算法，日上限{' '}
              <strong className="font-mono">{formatHalfNumber(practiceConfig.dailyCap)}</strong> · 周上限{' '}
              <strong className="font-mono">{formatHalfNumber(practiceConfig.weeklyCap)}</strong> · 总上限{' '}
              <strong className="font-mono">{formatHalfNumber(practiceConfig.seasonCap)}</strong>）
            </span>
          </div>
          <div className="flex items-center gap-3">
            <a href="#practice-rules" className="font-medium text-[#0071E3] hover:underline">
              查看详细加分规则 ↓
            </a>
            <Link to="/online-contests" className="font-medium text-emerald-700 hover:underline">
              前往在线比赛手动同步 →
            </Link>
          </div>
        </div>
      )}

      {isPracticeActive &&
        user?.role === 'member' &&
        !user.is_active &&
        user.student_id &&
        myInactiveProfile?.practice_rating_visible && (() => {
          const myPractice = fromApiPracticeSummary(myInactiveProfile.practice_summary, practiceConfig)
          return (
            <div className="apple-card flex flex-wrap items-center justify-between gap-4 border border-emerald-200/80 bg-gradient-to-r from-emerald-50/60 via-white to-white px-5 py-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-[#8E4A65]">
                    不活跃 · 仅本人可见
                  </span>
                  <span className="text-sm font-semibold text-[#1D1D1F]">
                    {user.display_name}（{user.student_id}）本赛季训练分
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-sm font-bold text-emerald-800 tabular-nums">
                    +{formatDeciNumber(myPractice.totalPoints)} / {formatDeciNumber(myPractice.seasonCap)}
                  </span>
                </div>
                <p className="text-xs text-[#6E6E73] tabular-nums">
                  今日 {formatDeciNumber(myPractice.todayPoints)} / {formatDeciNumber(myPractice.dailyCap)} · 本周{' '}
                  {formatDeciNumber(myPractice.thisWeekPoints)} / {formatDeciNumber(myPractice.weeklyCap)} · 达标比赛{' '}
                  {myPractice.contestsScoredCount} 场 · 单题计分 {myPractice.problemsScoredCount} 题（账号当前不在公开总榜展示）
                </p>
              </div>
              <Link
                to={`/u/${encodeURIComponent(user.student_id)}${data ? `?season=${data.season.id}` : ''}`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-emerald-700"
              >
                查看我的训练分明细 →
              </Link>
            </div>
          )
        })()}

      {/* Top 3 Podium (PSTU-inspired, Apple HIG styling) */}
      {showPodium && data && (
        <TopThreePodium
          topThree={topThree}
          seasonId={data.season.id}
          selectedGrade={selectedGrade || null}
          ratingMode={effectiveRatingMode}
          practicePeriod={practicePeriod}
          practiceCap={practiceConfig.seasonCap}
          dailyCap={practiceConfig.dailyCap}
          weeklyCap={practiceConfig.weeklyCap}
        />
      )}

      {/* Remaining / Searchable Standings Table */}
      {(loading || !data || data.rows.length === 0 || tableRows.length > 0) && (
        <section className="apple-card overflow-hidden">
          {showPodium && tableRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-6 py-4">
              <h2 className="text-lg font-semibold text-[#1D1D1F]">
                {selectedGrade ? `${selectedGrade} 其他队员排名` : '其他活跃队员排名'}
              </h2>
              <span className="text-sm text-[#6E6E73]">
                第 4 – {data.rows.length} 名
              </span>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full divide-y divide-black/[0.06]">
              <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                <tr className="whitespace-nowrap">
                  <th className="min-w-[82px] py-3.5 pl-4 pr-2 text-center">{selectedGrade ? '年级排名' : '排名'}</th>
                  <th className="px-2 py-3.5 text-center">学号</th>
                  <th className="min-w-[116px] px-2 py-3.5 text-center">姓名</th>
                  <th className="min-w-[74px] px-2 py-3.5 text-center">年级</th>
                  {effectiveRatingMode === 'practice' ? (
                    <>
                      <th className="min-w-[132px] px-2 py-3.5 text-center">
                        {practicePeriod === 'day'
                          ? '今日练习分'
                          : practicePeriod === 'week'
                            ? '本周练习分'
                            : practicePeriod === 'month'
                              ? '本月练习分'
                              : '本赛季练习分'}
                      </th>
                      <th className="min-w-[112px] px-2 py-3.5 text-center">
                        {practicePeriod === 'all' ? '本月 / 周 / 日' : '赛季总练习分'}
                      </th>
                      <th className="min-w-[68px] px-2 py-3.5 text-center">达标场次</th>
                      <th className="min-w-[64px] px-2 py-3.5 text-center">竞赛分</th>
                    </>
                  ) : (
                    <>
                      <th className="min-w-[144px] px-2 py-3.5 text-center">
                        {effectiveRatingMode === 'total' ? '综合 Rating' : '竞赛分'}
                      </th>
                      <th className="min-w-[60px] px-2 py-3.5 text-center">近期 Δ</th>
                      <th className="min-w-[80px] px-2 py-3.5 text-center">最高竞赛分</th>
                      <th className="min-w-[48px] px-2 py-3.5 text-center">场次</th>
                    </>
                  )}
                  <th className="min-w-[104px] px-2 py-3.5 text-center">Codeforces</th>
                  <th className="min-w-[104px] px-2 py-3.5 text-center">AtCoder</th>
                  <th className="min-w-[112px] py-3.5 pl-2 pr-4 text-center">牛客</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] text-base">
                {loading ? (
                  <tr>
                    <td colSpan={11} className="px-6 py-16 text-center text-base text-[#86868B]">
                      正在加载排行榜...
                    </td>
                  </tr>
                ) : !data || data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-6 py-16 text-center text-base text-[#86868B]">
                      <div>
                        {hasActiveFilter
                          ? '当前筛选条件下暂无匹配的队员'
                          : '暂无活跃队员数据，请联系管理员建号并导入比赛成绩'}
                      </div>
                      {hasActiveFilter && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearch('')
                            setOnlyPlayed(false)
                            handleSelectGrade('')
                          }}
                          className="mt-3 inline-flex items-center rounded-full bg-[#0071E3] px-4 py-1.5 text-sm font-medium text-white hover:bg-[#0077ED]"
                        >
                          重置全部筛选
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  tableRows.map((row) => {
                    const eloVal = row.elo_rating ?? row.current_rating
                    const practiceVal = row.practice_rating
                    const displayScore =
                      effectiveRatingMode === 'total' && practiceVal !== undefined
                        ? (row.total_rating ?? eloVal + practiceVal)
                        : eloVal
                    const tier = getCfRatingTier(displayScore)
                    const deltaFmt = formatDelta(row.last_delta)
                    return (
                      <tr
                        key={row.student_id}
                        className="transition-colors duration-150 hover:bg-[#F5F5F7]/70"
                      >
                        <td className="min-w-[82px] py-3.5 pl-4 pr-2 text-center font-mono whitespace-nowrap tabular-nums">
                          <div className="text-base font-medium text-[#424245]">{row.rank}</div>
                          {selectedGrade && row.overall_rank != null && (
                            <div className="mt-0.5 text-[12px] text-[#86868B]">总 #{row.overall_rank}</div>
                          )}
                        </td>
                        <td className="px-2 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#6E6E73] tabular-nums">
                          {row.student_id}
                        </td>
                        <td className="min-w-[116px] px-2 py-3.5 text-center whitespace-nowrap">
                          <div className="mx-auto inline-flex min-w-[96px] items-center justify-start">
                            <Link
                              to={`/u/${encodeURIComponent(row.student_id)}?season=${data.season.id}`}
                              className="inline-flex items-center gap-2 text-base font-semibold whitespace-nowrap transition-opacity hover:underline hover:opacity-80"
                              style={{ color: tier.color }}
                            >
                              <UserAvatar
                                name={row.display_name}
                                avatarUrl={row.avatar_url}
                                rating={displayScore}
                                size="sm"
                              />
                              <span className="whitespace-nowrap">{row.display_name}</span>
                            </Link>
                          </div>
                        </td>
                        <td className="min-w-[74px] px-2 py-3.5 text-center text-sm whitespace-nowrap text-[#6E6E73]">
                          {row.grade ? (
                            <button
                              type="button"
                              onClick={() => handleSelectGrade(selectedGrade === row.grade ? '' : row.grade!)}
                              title={selectedGrade === row.grade ? '点击取消年级筛选' : `点击仅看 ${row.grade}`}
                              className={`inline-flex items-center justify-center rounded-full px-2.5 py-0.5 text-sm font-medium whitespace-nowrap transition-colors ${
                                selectedGrade === row.grade
                                  ? 'bg-[#0071E3]/10 text-[#0071E3]'
                                  : 'text-[#6E6E73] hover:bg-black/[0.06] hover:text-[#1D1D1F]'
                              }`}
                            >
                              {row.grade}
                            </button>
                          ) : (
                            '-'
                          )}
                        </td>
                        {effectiveRatingMode === 'practice' ? (() => {
                          const periodScore =
                            practicePeriod === 'day'
                              ? (row.practice_today ?? 0)
                              : practicePeriod === 'week'
                                ? (row.practice_week ?? 0)
                                : practicePeriod === 'month'
                                  ? (row.practice_month ?? 0)
                                  : (practiceVal ?? 0)
                          const periodCap =
                            practicePeriod === 'day'
                              ? practiceConfig.dailyCap
                              : practicePeriod === 'week'
                                ? practiceConfig.weeklyCap
                                : practicePeriod === 'all'
                                  ? practiceConfig.seasonCap
                                  : null
                          return (
                          <>
                            <td className="min-w-[132px] px-2 py-3.5 text-center whitespace-nowrap">
                              <div className="mx-auto inline-flex w-28 flex-col items-center gap-1">
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-sm font-bold text-emerald-700 ring-1 ring-emerald-200/80 tabular-nums">
                                  +{formatHalfNumber(periodScore)}
                                  {periodCap !== null && (
                                    <span className="text-[12px] font-normal text-emerald-700/70">
                                      / {formatHalfNumber(periodCap)}
                                    </span>
                                  )}
                                </span>
                                {periodCap !== null && (
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06]">
                                    <div
                                      className="h-full rounded-full bg-emerald-500"
                                      style={{
                                        width: `${Math.min(
                                          100,
                                          Math.round((periodScore / Math.max(1, periodCap)) * 100)
                                        )}%`,
                                      }}
                                    />
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="min-w-[112px] px-2 py-3.5 text-center font-mono text-[13px] whitespace-nowrap text-[#424245] tabular-nums">
                              {practicePeriod === 'all' ? (
                                <>
                                  <div>月 {formatHalfNumber(row.practice_month ?? 0)} · 周 {formatHalfNumber(row.practice_week ?? 0)}</div>
                                  <div className="mt-0.5 text-[#6E6E73]">
                                    日 {formatHalfNumber(row.practice_today ?? 0)}/{formatHalfNumber(practiceConfig.dailyCap)}
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div className="font-semibold text-emerald-700">
                                    +{formatHalfNumber(practiceVal ?? 0)}/{formatHalfNumber(practiceConfig.seasonCap)}
                                  </div>
                                  <div className="mt-0.5 text-[#6E6E73]">
                                    月 {formatHalfNumber(row.practice_month ?? 0)} · 周 {formatHalfNumber(row.practice_week ?? 0)}
                                  </div>
                                </>
                              )}
                            </td>
                            <td className="min-w-[68px] px-2 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#424245] tabular-nums">
                              {row.practice_contests_count ?? 0}
                            </td>
                            <td className="min-w-[64px] px-2 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#6E6E73] tabular-nums">
                              {eloVal}
                            </td>
                          </>
                          )
                        })() : (
                          <>
                            <td className="min-w-[144px] px-2 py-3.5 text-center whitespace-nowrap">
                              <div className="inline-flex flex-col items-center gap-1">
                                <RatingBadge rating={displayScore} showTitle />
                                {practiceVal !== undefined && (
                                  <span className="font-mono text-[13px] text-[#6E6E73] tabular-nums">
                                    {effectiveRatingMode === 'total' ? (
                                      <>
                                        竞赛分 {eloVal}{' '}
                                        <span className="font-semibold text-emerald-700">
                                          +{formatHalfNumber(practiceVal)}
                                        </span>
                                      </>
                                    ) : (
                                      <span className="text-emerald-700">
                                        练习 +{formatHalfNumber(practiceVal)}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className={`min-w-[60px] px-2 py-3.5 text-center font-mono text-sm whitespace-nowrap tabular-nums ${deltaFmt.className}`}>
                              {deltaFmt.text}
                            </td>
                            <td className="min-w-[80px] px-2 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#424245] tabular-nums">
                              {row.max_rating}
                            </td>
                            <td className="min-w-[48px] px-2 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#424245] tabular-nums">
                              {row.contests_count}
                            </td>
                          </>
                        )}
                        <td className="min-w-[104px] px-2 py-3.5 text-center whitespace-nowrap">
                          <ExternalCell
                            platform="codeforces"
                            handle={row.cf_handle}
                            handles={row.cf_handles}
                            rating={row.cf_rating}
                            maxRating={row.cf_max_rating}
                            rankTitle={row.cf_rank_title}
                          />
                        </td>
                        <td className="min-w-[104px] px-2 py-3.5 text-center whitespace-nowrap">
                          <ExternalCell
                            platform="atcoder"
                            handle={row.atcoder_handle}
                            handles={row.atcoder_handles}
                            rating={row.atcoder_rating}
                            maxRating={row.atcoder_max_rating}
                            rankTitle={row.atcoder_rank_title}
                          />
                        </td>
                        <td className="min-w-[112px] py-3.5 pl-2 pr-4 text-center whitespace-nowrap">
                          <ExternalCell
                            platform="nowcoder"
                            handle={row.nowcoder_handle}
                            handles={row.nowcoder_handles}
                            rating={row.nowcoder_rating}
                            maxRating={row.nowcoder_max_rating}
                            rankTitle={row.nowcoder_rank_title}
                          />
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

      {/* Detailed Practice Scoring Rules Section (always visible below active season leaderboard) */}
      {isPracticeActive && <PracticeRulesSection config={practiceConfig} />}
    </div>
  )
}
