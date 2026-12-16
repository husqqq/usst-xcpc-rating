import { Link } from 'react-router-dom'
import { ChevronRight, ExternalLink } from 'lucide-react'
import { UserAvatar } from './UserAvatar'
import type { LeaderboardRow } from '../types'
import { formatDelta, getCfRatingTier, getExternalProfileUrl, getExternalRatingTier } from '../utils/colors'
import { formatHalfNumber } from '../utils/practiceRating'

interface TopThreePodiumProps {
  topThree: LeaderboardRow[]
  seasonId: number
  selectedGrade?: string | null
  ratingMode?: 'total' | 'contest' | 'practice'
  practicePeriod?: 'all' | 'month' | 'week' | 'day'
  practiceCap?: number
  dailyCap?: number
  weeklyCap?: number
}

function MedalEmblem({ place }: { place: 1 | 2 | 3 }) {
  const palette = {
    1: {
      outerFrom: '#FDE047',
      outerTo: '#D97706',
      innerFrom: '#FEF08A',
      innerTo: '#F59E0B',
      ring: 'ring-amber-200/80',
      shadow: 'shadow-[0_10px_28px_rgba(245,158,11,0.32)]',
      ribbonLeft: '#EF4444',
      ribbonRight: '#DC2626',
    },
    2: {
      outerFrom: '#E2E8F0',
      outerTo: '#64748B',
      innerFrom: '#F8FAFC',
      innerTo: '#94A3B8',
      ring: 'ring-slate-200/90',
      shadow: 'shadow-[0_10px_24px_rgba(100,116,139,0.24)]',
      ribbonLeft: '#3B82F6',
      ribbonRight: '#2563EB',
    },
    3: {
      outerFrom: '#FDBA74',
      outerTo: '#9A3412',
      innerFrom: '#FED7AA',
      innerTo: '#C2410C',
      ring: 'ring-orange-200/80',
      shadow: 'shadow-[0_10px_24px_rgba(194,65,12,0.24)]',
      ribbonLeft: '#0EA5E9',
      ribbonRight: '#0284C7',
    },
  }[place]

  const size = place === 1 ? 'h-20 w-20' : 'h-16 w-16'

  return (
    <div
      className={`relative flex ${size} items-center justify-center rounded-full ring-4 ${palette.ring} ${palette.shadow}`}
    >
      <svg viewBox="0 0 80 80" className="h-full w-full" aria-label={`Rank ${place} Medal`}>
        <defs>
          <linearGradient id={`medal-outer-${place}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.outerFrom} />
            <stop offset="100%" stopColor={palette.outerTo} />
          </linearGradient>
          <linearGradient id={`medal-inner-${place}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={palette.innerFrom} />
            <stop offset="100%" stopColor={palette.innerTo} />
          </linearGradient>
        </defs>
        <circle cx="40" cy="40" r="39" fill={`url(#medal-outer-${place})`} />
        <circle cx="40" cy="40" r="31" fill={`url(#medal-inner-${place})`} />
        <circle cx="40" cy="40" r="31" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" />
        <text
          x="40"
          y="50"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="30"
          fontWeight="700"
          style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif' }}
        >
          {place}
        </text>
      </svg>
    </div>
  )
}

function ExternalPlatformRow({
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
  const shortLabel = platform === 'codeforces' ? 'CF' : platform === 'atcoder' ? 'ATC' : '牛客'
  const fullLabel = platform === 'codeforces' ? 'Codeforces' : platform === 'atcoder' ? 'AtCoder' : '牛客'
  const badgeTone =
    platform === 'codeforces'
      ? 'bg-blue-50/90 text-[#0071E3] ring-blue-200/70'
      : platform === 'atcoder'
        ? 'bg-slate-100/90 text-[#1D1D1F] ring-black/[0.08]'
        : 'bg-emerald-50/90 text-emerald-700 ring-emerald-200/70'
  const allHandles = handles && handles.length > 0 ? handles : handle ? [handle] : []
  const extraCount = Math.max(0, allHandles.length - 1)
  const profileUrl = handle ? getExternalProfileUrl(platform, handle) : null
  const normalizedRating = rating ?? null
  const tier = getExternalRatingTier(platform, normalizedRating)

  const tooltip = handle
    ? [
        `${fullLabel}: ${allHandles.join('、')}`,
        normalizedRating !== null ? `当前 ${normalizedRating}${rankTitle ? ` (${rankTitle})` : ''}` : 'Unrated',
        maxRating !== null && maxRating !== undefined ? `最高 ${maxRating}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : `暂未绑定 ${fullLabel}`

  return (
    <div className="flex items-center justify-between gap-2 py-2" title={tooltip}>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`inline-flex w-10 shrink-0 items-center justify-center rounded-lg px-1.5 py-0.5 text-xs font-bold tracking-tight ring-1 ${badgeTone}`}
        >
          {shortLabel}
        </span>

        {handle && profileUrl ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <a
              href={profileUrl}
              target="_blank"
              rel="noreferrer"
              className="group/ext inline-flex min-w-0 items-center gap-1 text-sm font-medium text-[#1D1D1F] transition-colors hover:text-[#0071E3]"
            >
              <span className="truncate">{handle}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#86868B] transition-colors group-hover/ext:text-[#0071E3]" />
            </a>
            {extraCount > 0 && (
              <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#6E6E73]">
                +{extraCount}
              </span>
            )}
          </div>
        ) : (
          <span className="text-sm text-[#86868B]">未绑定</span>
        )}
      </div>

      <div className="shrink-0">
        {handle ? (
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-sm font-semibold tabular-nums ${tier.bgClass}`}
            style={{ color: tier.color }}
          >
            {normalizedRating ?? 'Unrated'}
          </span>
        ) : (
          <span className="px-1 font-mono text-sm text-[#C7C7CC]">-</span>
        )}
      </div>
    </div>
  )
}

function PodiumCard({
  row,
  place,
  seasonId,
  selectedGrade,
  ratingMode = 'total',
  practicePeriod = 'all',
  practiceCap = 200,
  dailyCap = 6,
  weeklyCap = 18,
}: {
  row: LeaderboardRow
  place: 1 | 2 | 3
  seasonId: number
  selectedGrade?: string | null
  ratingMode?: 'total' | 'contest' | 'practice'
  practicePeriod?: 'all' | 'month' | 'week' | 'day'
  practiceCap?: number
  dailyCap?: number
  weeklyCap?: number
}) {
  const hasPractice = row.practice_rating !== undefined
  const contestRating = row.elo_rating ?? row.current_rating
  const practiceRating = row.practice_rating ?? 0
  const isPracticeBoard = ratingMode === 'practice' && hasPractice
  const practiceDisplayValue =
    practicePeriod === 'day'
      ? (row.practice_today ?? 0)
      : practicePeriod === 'week'
        ? (row.practice_week ?? 0)
        : practicePeriod === 'month'
          ? (row.practice_month ?? 0)
          : practiceRating
  const practiceDisplayCap =
    practicePeriod === 'day'
      ? dailyCap
      : practicePeriod === 'week'
        ? weeklyCap
        : practicePeriod === 'all'
          ? practiceCap
          : null
  const practicePeriodTitle =
    practicePeriod === 'day'
      ? '今日线上练习分'
      : practicePeriod === 'week'
        ? '本周线上练习分'
        : practicePeriod === 'month'
          ? '本月线上练习分'
          : '本赛季线上练习分'
  const displayRating =
    ratingMode === 'total' && hasPractice ? (row.total_rating ?? contestRating + practiceRating) : contestRating
  const tier = getCfRatingTier(displayRating)
  const deltaFmt = formatDelta(row.last_delta)

  const styleByPlace = {
    1: {
      wrapper: 'md:order-2 md:-mt-2',
      card: 'border-amber-300/80 bg-gradient-to-b from-amber-50/55 via-white to-white shadow-[0_12px_40px_rgba(245,158,11,0.12)] pt-14 pb-7',
      rankLabel: selectedGrade ? `${selectedGrade} · 第 1 名` : '第 1 名 · Champion',
      rankLabelColor: 'text-amber-700 bg-amber-100/80',
      pedestalBar: 'from-amber-400 via-yellow-400 to-amber-500',
      nameSize: 'text-2xl sm:text-3xl',
      ratingSize: 'text-5xl sm:text-[58px]',
    },
    2: {
      wrapper: 'md:order-1 md:mt-10',
      card: 'border-slate-200/90 bg-gradient-to-b from-slate-50/70 via-white to-white shadow-[0_8px_30px_rgba(15,23,42,0.06)] pt-12 pb-6',
      rankLabel: selectedGrade ? `${selectedGrade} · 第 2 名` : '第 2 名 · Runner-Up',
      rankLabelColor: 'text-slate-600 bg-slate-100',
      pedestalBar: 'from-slate-300 via-slate-400 to-slate-300',
      nameSize: 'text-2xl',
      ratingSize: 'text-4xl sm:text-[48px]',
    },
    3: {
      wrapper: 'md:order-3 md:mt-14',
      card: 'border-orange-200/80 bg-gradient-to-b from-orange-50/50 via-white to-white shadow-[0_8px_30px_rgba(194,65,12,0.06)] pt-12 pb-6',
      rankLabel: selectedGrade ? `${selectedGrade} · 第 3 名` : '第 3 名 · Third Place',
      rankLabelColor: 'text-orange-800 bg-orange-100/80',
      pedestalBar: 'from-orange-300 via-amber-500 to-orange-400',
      nameSize: 'text-2xl',
      ratingSize: 'text-4xl sm:text-[48px]',
    },
  }[place]

  return (
    <div className={`relative flex flex-col ${styleByPlace.wrapper}`}>
      <div
        className={`relative flex flex-1 flex-col items-center rounded-[28px] border px-6 text-center transition-all duration-300 hover:-translate-y-1 ${styleByPlace.card}`}
      >
        {/* Floating Medal Emblem */}
        <div className="absolute -top-9 left-1/2 -translate-x-1/2">
          <MedalEmblem place={place} />
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          <span
            className={`inline-flex rounded-full px-3.5 py-1 text-xs font-semibold tracking-wide ${styleByPlace.rankLabelColor}`}
          >
            {styleByPlace.rankLabel}
          </span>
          {selectedGrade && row.overall_rank != null && (
            <span className="inline-flex rounded-full bg-black/[0.05] px-2.5 py-1 font-mono text-xs font-semibold text-[#424245] tabular-nums">
              总榜 #{row.overall_rank}
            </span>
          )}
        </div>

        <Link
          to={`/u/${encodeURIComponent(row.student_id)}?season=${seasonId}`}
          className={`mt-3 inline-flex items-center gap-2.5 font-semibold tracking-tight transition-opacity hover:opacity-75 ${styleByPlace.nameSize}`}
          style={{ color: tier.color }}
        >
          <UserAvatar
            name={row.display_name}
            avatarUrl={row.avatar_url}
            rating={row.current_rating}
            size={place === 1 ? 'md' : 'sm'}
          />
          <span>{row.display_name}</span>
        </Link>

        <div className="mt-1 flex items-center gap-2 text-base text-[#6E6E73]">
          <span className="font-mono">{row.student_id}</span>
          {row.grade && (
            <>
              <span className="text-black/20">·</span>
              <span>{row.grade}</span>
            </>
          )}
        </div>

        {/* Big Rating Number */}
        {isPracticeBoard ? (
          <>
            <div className="mt-5 flex items-baseline justify-center gap-1.5">
              <span className={`font-bold tracking-tight text-emerald-600 tabular-nums ${styleByPlace.ratingSize}`}>
                +{formatHalfNumber(practiceDisplayValue)}
              </span>
              {practiceDisplayCap !== null && (
                <span className="font-mono text-base font-medium text-[#86868B]">
                  / {formatHalfNumber(practiceDisplayCap)}
                </span>
              )}
            </div>

            <div className="mt-1.5 text-base font-medium text-emerald-700">
              {practicePeriodTitle}
            </div>

            <div className="mt-2 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-black/[0.06] bg-[#F5F5F7] px-3 py-1 font-mono text-xs font-medium text-[#424245] tabular-nums">
              {practicePeriod === 'all' ? (
                <>
                  <span>本月 {formatHalfNumber(row.practice_month ?? 0)}</span>
                  <span className="text-black/25">·</span>
                  <span>本周 {formatHalfNumber(row.practice_week ?? 0)}/{formatHalfNumber(weeklyCap)}</span>
                  <span className="text-black/25">·</span>
                  <span>今日 {formatHalfNumber(row.practice_today ?? 0)}/{formatHalfNumber(dailyCap)}</span>
                </>
              ) : (
                <>
                  <span>赛季总练习 {formatHalfNumber(practiceRating)}/{formatHalfNumber(practiceCap)}</span>
                  <span className="text-black/25">·</span>
                  <span>本月 {formatHalfNumber(row.practice_month ?? 0)}</span>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="mt-5 flex items-baseline justify-center gap-2.5">
              <span
                className={`font-bold tracking-tight tabular-nums ${styleByPlace.ratingSize}`}
                style={{ color: tier.color }}
              >
                {formatHalfNumber(displayRating)}
              </span>
              {row.last_delta !== null && (
                <span className={`font-mono text-lg ${deltaFmt.className}`}>{deltaFmt.text}</span>
              )}
            </div>

            <div className="mt-1.5 text-base font-medium" style={{ color: tier.color }}>
              {tier.title}
            </div>

            {hasPractice && (
              <div
                className="mt-2 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-3 py-1 text-xs font-medium text-[#424245] tabular-nums"
                title={`综合 Rating = 竞赛分 (${contestRating}) + 赛季练习分 (${formatHalfNumber(practiceRating)} / ${formatHalfNumber(practiceCap)})`}
              >
                <span>竞赛分 {contestRating}</span>
                <span className="text-black/25">+</span>
                <span className="font-semibold text-emerald-700">
                  练习 {formatHalfNumber(practiceRating)}
                </span>
              </div>
            )}
          </>
        )}

        {/* Stats row */}
        <div className="mt-5 grid w-full grid-cols-2 gap-2 rounded-2xl bg-[#F5F5F7]/90 px-4 py-3 text-sm">
          {isPracticeBoard ? (
            <>
              <div>
                <div className="text-[#6E6E73]">达标线上赛</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                  {row.practice_contests_count ?? 0} 场
                </div>
              </div>
              <div className="border-l border-black/[0.06]">
                <div className="text-[#6E6E73]">竞赛分 / 综合分</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                  {contestRating} / {formatHalfNumber(contestRating + practiceRating)}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="text-[#6E6E73]">最高竞赛分</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                  {row.max_rating}
                </div>
              </div>
              <div className="border-l border-black/[0.06]">
                <div className="text-[#6E6E73]">参赛场次</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                  {row.contests_count} 场
                </div>
              </div>
            </>
          )}
        </div>

        {/* Codeforces, AtCoder & NowCoder profile details */}
        <div className="mt-3 w-full divide-y divide-black/[0.06] rounded-2xl border border-black/[0.05] bg-[#F5F5F7]/70 px-3.5 text-left">
          <ExternalPlatformRow
            platform="codeforces"
            handle={row.cf_handle}
            handles={row.cf_handles}
            rating={row.cf_rating}
            maxRating={row.cf_max_rating}
            rankTitle={row.cf_rank_title}
          />
          <ExternalPlatformRow
            platform="atcoder"
            handle={row.atcoder_handle}
            handles={row.atcoder_handles}
            rating={row.atcoder_rating}
            maxRating={row.atcoder_max_rating}
            rankTitle={row.atcoder_rank_title}
          />
          <ExternalPlatformRow
            platform="nowcoder"
            handle={row.nowcoder_handle}
            handles={row.nowcoder_handles}
            rating={row.nowcoder_rating}
            maxRating={row.nowcoder_max_rating}
            rankTitle={row.nowcoder_rank_title}
          />
        </div>

        <Link
          to={`/u/${encodeURIComponent(row.student_id)}?season=${seasonId}`}
          className="mt-5 inline-flex items-center gap-1 rounded-full bg-[#0071E3] px-5 py-2.5 text-base font-medium text-white shadow-xs transition-all hover:bg-[#0077ED] active:scale-[0.98]"
        >
          查看主页
          <ChevronRight className="h-4 w-4" />
        </Link>

        {/* Bottom pedestal metallic bar */}
        <div
          className={`absolute right-8 bottom-0 left-8 h-1.5 rounded-t-full bg-gradient-to-r ${styleByPlace.pedestalBar}`}
        />
      </div>
    </div>
  )
}

export function TopThreePodium({
  topThree,
  seasonId,
  selectedGrade,
  ratingMode = 'total',
  practicePeriod = 'all',
  practiceCap = 200,
  dailyCap = 6,
  weeklyCap = 18,
}: TopThreePodiumProps) {
  if (topThree.length === 0) return null

  return (
    <section aria-label={selectedGrade ? `${selectedGrade} 前三领奖台` : '前三领奖台'} className="pt-10 pb-2">
      <div className="grid grid-cols-1 gap-12 md:grid-cols-3 md:items-end md:gap-6">
        {topThree[0] && (
          <PodiumCard
            row={topThree[0]}
            place={1}
            seasonId={seasonId}
            selectedGrade={selectedGrade}
            ratingMode={ratingMode}
            practicePeriod={practicePeriod}
            practiceCap={practiceCap}
            dailyCap={dailyCap}
            weeklyCap={weeklyCap}
          />
        )}
        {topThree[1] && (
          <PodiumCard
            row={topThree[1]}
            place={2}
            seasonId={seasonId}
            selectedGrade={selectedGrade}
            ratingMode={ratingMode}
            practicePeriod={practicePeriod}
            practiceCap={practiceCap}
            dailyCap={dailyCap}
            weeklyCap={weeklyCap}
          />
        )}
        {topThree[2] && (
          <PodiumCard
            row={topThree[2]}
            place={3}
            seasonId={seasonId}
            selectedGrade={selectedGrade}
            ratingMode={ratingMode}
            practicePeriod={practicePeriod}
            practiceCap={practiceCap}
            dailyCap={dailyCap}
            weeklyCap={weeklyCap}
          />
        )}
      </div>
    </section>
  )
}
