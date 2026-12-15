import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Archive, ExternalLink, GraduationCap, RefreshCw, Search, X } from 'lucide-react'
import { api } from '../api/client'
import { RatingBadge } from '../components/RatingBadge'
import { TopThreePodium } from '../components/TopThreePodium'
import { UpcomingContestsWidget } from '../components/UpcomingContestsWidget'
import { UserAvatar } from '../components/UserAvatar'
import type { LeaderboardResponse, SeasonOut } from '../types'
import { formatDelta, getCfRatingTier, getExternalProfileUrl } from '../utils/colors'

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
      <RatingBadge rating={normalizedRating} platform={platform} />
      <div className="inline-flex items-center justify-center gap-1">
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex max-w-[124px] items-center gap-1 text-xs font-medium text-[#6E6E73] transition-colors hover:text-[#0071E3]"
        >
          <span className="truncate">{handle}</span>
          <ExternalLink className="h-3 w-3 shrink-0" />
        </a>
        {extraCount > 0 && (
          <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#6E6E73]">
            +{extraCount}
          </span>
        )}
      </div>
    </div>
  )
}

export function LeaderboardPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [selectedSeasonId, setSelectedSeasonId] = useState<number | undefined>(undefined)
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [availableGrades, setAvailableGrades] = useState<string[]>([])
  const [gradeCounts, setGradeCounts] = useState<Record<string, number>>({})
  const [totalCount, setTotalCount] = useState<number>(0)
  const [search, setSearch] = useState('')
  const [onlyPlayed, setOnlyPlayed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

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
  }, [selectedSeasonId, selectedGrade, search, onlyPlayed, seasons.length])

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
  }, [isReplaying, selectedSeasonId, selectedGrade, search, onlyPlayed])

  const isSearching = search.trim().length > 0
  const hasActiveFilter = Boolean(selectedGrade || isSearching || onlyPlayed)
  const showPodium = !loading && !isSearching && data !== null && data.rows.length > 0
  const topThree = showPodium ? data.rows.slice(0, 3) : []
  const tableRows = showPodium ? data.rows.slice(3) : (data?.rows ?? [])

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

      {/* Top 3 Podium (PSTU-inspired, Apple HIG styling) */}
      {showPodium && data && (
        <TopThreePodium
          topThree={topThree}
          seasonId={data.season.id}
          selectedGrade={selectedGrade || null}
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
            <table className="min-w-full divide-y divide-black/[0.06]">
              <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                <tr className="whitespace-nowrap">
                  <th className="w-16 py-3.5 pl-4 pr-2.5 text-center">{selectedGrade ? '年级排名' : '排名'}</th>
                  <th className="px-2.5 py-3.5 text-center xl:px-3.5">学号</th>
                  <th className="min-w-[128px] px-2.5 py-3.5 text-center xl:px-3.5">姓名</th>
                  <th className="min-w-[82px] px-2.5 py-3.5 text-center xl:px-3.5">年级</th>
                  <th className="min-w-[132px] px-2.5 py-3.5 text-center xl:px-3.5">Rating</th>
                  <th className="min-w-[72px] px-2.5 py-3.5 text-center xl:px-3.5">近期 Δ</th>
                  <th className="min-w-[72px] px-2.5 py-3.5 text-center xl:px-3.5">最高分</th>
                  <th className="min-w-[56px] px-2.5 py-3.5 text-center xl:px-3.5">场次</th>
                  <th className="min-w-[116px] px-2.5 py-3.5 text-center xl:px-3.5">Codeforces</th>
                  <th className="min-w-[108px] px-2.5 py-3.5 text-center xl:px-3.5">AtCoder</th>
                  <th className="min-w-[100px] py-3.5 pl-2.5 pr-4 text-center xl:pl-3.5">牛客</th>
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
                    const tier = getCfRatingTier(row.current_rating)
                    const deltaFmt = formatDelta(row.last_delta)
                    return (
                      <tr
                        key={row.student_id}
                        className="transition-colors duration-150 hover:bg-[#F5F5F7]/70"
                      >
                        <td className="py-3.5 pl-4 pr-2.5 text-center font-mono whitespace-nowrap tabular-nums">
                          <div className="text-base font-medium text-[#424245]">{row.rank}</div>
                          {selectedGrade && row.overall_rank != null && (
                            <div className="mt-0.5 text-xs text-[#86868B]">总 #{row.overall_rank}</div>
                          )}
                        </td>
                        <td className="px-2.5 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#6E6E73] tabular-nums xl:px-3.5">
                          {row.student_id}
                        </td>
                        <td className="min-w-[128px] px-2.5 py-3.5 text-center whitespace-nowrap xl:px-3.5">
                          <div className="mx-auto inline-flex min-w-[104px] items-center justify-start">
                            <Link
                              to={`/u/${encodeURIComponent(row.student_id)}?season=${data.season.id}`}
                              className="inline-flex items-center gap-2 text-base font-semibold whitespace-nowrap transition-opacity hover:underline hover:opacity-80"
                              style={{ color: tier.color }}
                            >
                              <UserAvatar
                                name={row.display_name}
                                avatarUrl={row.avatar_url}
                                rating={row.current_rating}
                                size="sm"
                              />
                              <span className="whitespace-nowrap">{row.display_name}</span>
                            </Link>
                          </div>
                        </td>
                        <td className="min-w-[82px] px-2.5 py-3.5 text-center text-sm whitespace-nowrap text-[#6E6E73] xl:px-3.5">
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
                        <td className="min-w-[132px] px-2.5 py-3.5 text-center whitespace-nowrap xl:px-3.5">
                          <RatingBadge rating={row.current_rating} showTitle />
                        </td>
                        <td className={`min-w-[72px] px-2.5 py-3.5 text-center font-mono text-sm whitespace-nowrap tabular-nums xl:px-3.5 ${deltaFmt.className}`}>
                          {deltaFmt.text}
                        </td>
                        <td className="min-w-[72px] px-2.5 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#424245] tabular-nums xl:px-3.5">
                          {row.max_rating}
                        </td>
                        <td className="min-w-[56px] px-2.5 py-3.5 text-center font-mono text-sm whitespace-nowrap text-[#424245] tabular-nums xl:px-3.5">
                          {row.contests_count}
                        </td>
                        <td className="min-w-[116px] px-2.5 py-3.5 text-center whitespace-nowrap xl:px-3.5">
                          <ExternalCell
                            platform="codeforces"
                            handle={row.cf_handle}
                            handles={row.cf_handles}
                            rating={row.cf_rating}
                            maxRating={row.cf_max_rating}
                            rankTitle={row.cf_rank_title}
                          />
                        </td>
                        <td className="min-w-[108px] px-2.5 py-3.5 text-center whitespace-nowrap xl:px-3.5">
                          <ExternalCell
                            platform="atcoder"
                            handle={row.atcoder_handle}
                            handles={row.atcoder_handles}
                            rating={row.atcoder_rating}
                            maxRating={row.atcoder_max_rating}
                            rankTitle={row.atcoder_rank_title}
                          />
                        </td>
                        <td className="min-w-[100px] py-3.5 pl-2.5 pr-4 text-center whitespace-nowrap xl:pl-3.5">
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
    </div>
  )
}
