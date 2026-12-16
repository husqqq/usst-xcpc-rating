import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Archive,
  Calendar,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flame,
  Info,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { PracticeSyncStatusBanner, usePracticeSyncJob } from './PracticeSyncStatusBanner'
import {
  formatHalfNumber,
  formatTierStepsSummary,
  TIER_ORDER,
  type MemberPracticeSummary,
  type PracticeRatingConfig,
} from '../utils/practiceRating'

interface PracticeRatingCardProps {
  summary: MemberPracticeSummary
  config: PracticeRatingConfig
  seasonName: string
  isCurrentSeason: boolean
  isFrozen?: boolean
  isOwnProfile?: boolean
  hasExternalHandles?: boolean
  onPracticeSynced?: () => void
}

const PLATFORM_BADGE: Record<string, { label: string; cls: string }> = {
  codeforces: { label: 'CF', cls: 'bg-blue-50 text-[#0071E3] ring-1 ring-blue-200/80' },
  atcoder: { label: 'AtCoder', cls: 'bg-slate-100 text-[#1D1D1F] ring-1 ring-black/[0.08]' },
  nowcoder: { label: '牛客', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80' },
}

const PARTICIPATION_BADGE: Record<string, { label: string; cls: string }> = {
  official: { label: '正式赛', cls: 'bg-[#0071E3]/10 text-[#0071E3]' },
  virtual: { label: 'VP', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/70' },
  upsolve: { label: '补题', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/70' },
}

function ProgressBar({ value, max, tone }: { value: number; max: number; tone: 'emerald' | 'blue' | 'violet' }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  const fill =
    tone === 'emerald'
      ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
      : tone === 'blue'
        ? 'bg-gradient-to-r from-[#0071E3] to-[#2997FF]'
        : 'bg-gradient-to-r from-violet-500 to-indigo-500'
  return (
    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-black/[0.06]">
      <div className={`h-full rounded-full transition-all duration-300 ${fill}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

const COLLAPSED_PREVIEW_COUNT = 3

export function PracticeRatingCard({
  summary,
  config,
  seasonName,
  isCurrentSeason,
  isFrozen = false,
  isOwnProfile = false,
  hasExternalHandles = false,
  onPracticeSynced,
}: PracticeRatingCardProps) {
  const [innerTab, setInnerTab] = useState<'contests' | 'ledger' | 'rules'>('contests')
  const [contestsExpanded, setContestsExpanded] = useState(false)
  const [dailyExpanded, setDailyExpanded] = useState(false)
  const [weeklyExpanded, setWeeklyExpanded] = useState(false)
  const practiceSync = usePracticeSyncJob({
    enabled: Boolean(isOwnProfile && isCurrentSeason && !isFrozen && config.enabled),
    onCompleted: () => {
      onPracticeSynced?.()
    },
  })

  if (!isCurrentSeason || isFrozen) {
    return (
      <section className="apple-card p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Archive className="h-5 w-5 text-[#6E6E73]" />
            <h2 className="text-xl font-semibold text-[#1D1D1F]">线上练习 Rating</h2>
            <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#6E6E73]">
              历史赛季已定格
            </span>
          </div>
          <span className="text-sm text-[#86868B]">{seasonName}</span>
        </div>
        <p className="mt-3 text-sm text-[#6E6E73]">
          历史归档赛季榜单已定格，不再参与线上比赛自动同步或练习分重算。切换至当前活跃赛季可查看实时练习分与补题明细。
        </p>
      </section>
    )
  }

  if (!config.enabled) {
    return null
  }

  const startDateDisplay = config.seasonStartAt ? config.seasonStartAt.replace('T', ' ') : '未设置'

  return (
    <section className="apple-card space-y-6 p-6 sm:p-7">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            <h2 className="text-xl font-semibold text-[#1D1D1F]">本赛季线上练习 Rating</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#6E6E73]">
              <Calendar className="h-3 w-3" />
              {startDateDisplay} ~ 进行中
            </span>
          </div>
          <p className="text-sm text-[#6E6E73]">
            完全独立于队内竞赛分算法，仅统计本赛季开始后开赛的在线比赛（正式 / VP / 补题），直接叠加至综合分
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwnProfile && hasExternalHandles && (
            <button
              type="button"
              onClick={() => void practiceSync.triggerSync()}
              disabled={practiceSync.triggering || practiceSync.active}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-100/80 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${practiceSync.active || practiceSync.triggering ? 'animate-spin' : ''}`} />
              {practiceSync.active ? '同步本赛季中...' : '同步本赛季练习分'}
            </button>
          )}
          <Link
            to="/online-contests"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08]"
          >
            去在线比赛手动同步
            <ExternalLink className="h-3.5 w-3.5 text-[#6E6E73]" />
          </Link>
        </div>
      </div>

      {isOwnProfile && (
        <PracticeSyncStatusBanner
          job={practiceSync.job}
          triggerError={practiceSync.triggerError}
          onRetry={() => void practiceSync.triggerSync()}
          retrying={practiceSync.triggering}
        />
      )}

      {/* Three Cap Quota Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/45 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>赛季累计练习分</span>
            <span className="font-mono">上限 {formatHalfNumber(summary.seasonCap)}</span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-emerald-700">
              +{formatHalfNumber(summary.totalPoints)}
            </span>
            <span className="text-sm text-emerald-700/70">/ {formatHalfNumber(summary.seasonCap)}</span>
          </div>
          <ProgressBar value={summary.totalPoints} max={summary.seasonCap} tone="emerald" />
          <div className="mt-2 text-xs text-[#6E6E73]">
            累计达标 {summary.contestsScoredCount} 场线上比赛
          </div>
        </div>

        <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E6E73]">
            <span>今日已获额度（UTC+8）</span>
            {summary.todayPoints >= summary.dailyCap ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                已达日上限
              </span>
            ) : (
              <span className="font-mono">上限 {formatHalfNumber(summary.dailyCap)}</span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-[#1D1D1F]">
              {formatHalfNumber(summary.todayPoints)}
            </span>
            <span className="text-sm text-[#86868B]">/ {formatHalfNumber(summary.dailyCap)}</span>
          </div>
          <ProgressBar value={summary.todayPoints} max={summary.dailyCap} tone="blue" />
          <div className="mt-2 text-xs text-[#86868B]">超额部分当日截断，不结转至次日</div>
        </div>

        <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E6E73]">
            <span>本周已获额度（周一~周日）</span>
            {summary.thisWeekPoints >= summary.weeklyCap ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                已达周上限
              </span>
            ) : (
              <span className="font-mono">上限 {formatHalfNumber(summary.weeklyCap)}</span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-[#1D1D1F]">
              {formatHalfNumber(summary.thisWeekPoints)}
            </span>
            <span className="text-sm text-[#86868B]">/ {formatHalfNumber(summary.weeklyCap)}</span>
          </div>
          <ProgressBar value={summary.thisWeekPoints} max={summary.weeklyCap} tone="violet" />
          <div className="mt-2 text-xs text-[#86868B]">自然周截断，防止单周集中突击</div>
        </div>
      </div>

      {/* Inner Segmented Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-3">
        <div className="inline-flex rounded-full bg-black/[0.06] p-1">
          {(
            [
              { id: 'contests', label: `近期场次明细 (${summary.contributions.length})` },
              { id: 'ledger', label: '日 / 周上限流水' },
              { id: 'rules', label: '分档规则速查' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setInnerTab(t.id)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                innerTab === t.id
                  ? 'bg-white text-[#1D1D1F] shadow-xs'
                  : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-[#86868B]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          A1/A2、D1/D2 自动合并为 1 槽 · 最小分单位 0.5
        </span>
      </div>

      {/* TAB 1: Contest Contributions */}
      {innerTab === 'contests' && (() => {
        const hasMore = summary.contributions.length > COLLAPSED_PREVIEW_COUNT
        const visibleContributions =
          contestsExpanded || !hasMore
            ? summary.contributions
            : summary.contributions.slice(0, COLLAPSED_PREVIEW_COUNT)
        return (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-black/[0.06] text-sm">
              <thead className="bg-[#FAFAFC] text-xs font-semibold text-[#6E6E73]">
                <tr className="whitespace-nowrap">
                  <th className="px-4 py-3 text-left">线上比赛</th>
                  <th className="px-3 py-3 text-center">识别赛种</th>
                  <th className="px-3 py-3 text-center">方式</th>
                  <th className="px-3 py-3 text-center">有效过题槽位</th>
                  <th className="px-3 py-3 text-center">达标日期</th>
                  <th className="px-4 py-3 text-right">档位得分</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {summary.contributions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-sm text-[#86868B]">
                      本赛季暂无线场比赛练习分入账，前往「在线比赛」参赛或补题并刷新榜单后即可计分
                    </td>
                  </tr>
                ) : visibleContributions.map((c) => {
                  const pBadge = PLATFORM_BADGE[c.platform] ?? PLATFORM_BADGE.codeforces
                  const modeBadge = PARTICIPATION_BADGE[c.participationType] ?? PARTICIPATION_BADGE.official
                  const tierCfg = c.tierKey ? config.tiers[c.tierKey as keyof typeof config.tiers] : null
                  const detailHref = `/online-contests/${encodeURIComponent(c.platform)}/${encodeURIComponent(c.externalId)}`
                  return (
                    <tr key={c.id} className="transition-colors hover:bg-[#F5F5F7]/65">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-bold ${pBadge.cls}`}>
                            {pBadge.label}
                          </span>
                          <Link
                            to={detailHref}
                            className="font-medium text-[#1D1D1F] transition-colors hover:text-[#0071E3] hover:underline"
                          >
                            {c.title}
                          </Link>
                        </div>
                        {c.mergedNote && (
                          <div className="mt-1 inline-flex items-center gap-1 text-xs text-[#86868B]">
                            <Layers className="h-3 w-3" />
                            {c.mergedNote}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <span className="inline-flex rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-semibold text-[#424245]">
                          {tierCfg?.shortLabel ?? c.tierKey}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${modeBadge.cls}`}>
                          {modeBadge.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap font-mono tabular-nums">
                        <div className="font-semibold text-[#1D1D1F]">
                          {c.solvedSlots} / {c.totalSlots}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#86868B]">{c.slotLabels.join(' ')}</div>
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap font-mono text-xs text-[#6E6E73] tabular-nums">
                        {c.acDate}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        {c.rawPoints > 0 ? (
                          <div>
                            <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-sm font-bold text-emerald-700 ring-1 ring-emerald-200/80">
                              +{formatHalfNumber(c.rawPoints)}
                            </span>
                            <div className="mt-0.5 text-[11px] text-[#86868B]">{c.matchedLabel}</div>
                          </div>
                        ) : (
                          <span className="text-xs text-[#86868B]">未达起评档 (0)</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {hasMore && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setContestsExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-[#FAFAFC] px-4 py-1.5 text-xs font-medium text-[#424245] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F]"
              >
                {contestsExpanded ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    收起加分记录（仅显示前 {COLLAPSED_PREVIEW_COUNT} 条）
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    展开剩余 {summary.contributions.length - COLLAPSED_PREVIEW_COUNT} 条（共 {summary.contributions.length} 条）
                  </>
                )}
              </button>
            </div>
          )}
        </div>
        )
      })()}

      {/* TAB 2: Daily & Weekly Cap Ledger */}
      {innerTab === 'ledger' && (() => {
        const dailyHasMore = summary.dailyLedger.length > COLLAPSED_PREVIEW_COUNT
        const visibleDaily =
          dailyExpanded || !dailyHasMore
            ? summary.dailyLedger
            : summary.dailyLedger.slice(0, COLLAPSED_PREVIEW_COUNT)
        const weeklyHasMore = summary.weeklyLedger.length > COLLAPSED_PREVIEW_COUNT
        const visibleWeekly =
          weeklyExpanded || !weeklyHasMore
            ? summary.weeklyLedger
            : summary.weeklyLedger.slice(0, COLLAPSED_PREVIEW_COUNT)
        return (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
              <Flame className="h-4 w-4 text-[#0071E3]" />
              近期每日结算（日上限 {formatHalfNumber(summary.dailyCap)}）
            </h3>
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06] bg-[#FAFAFC]">
              {summary.dailyLedger.length === 0 ? (
                <div className="p-6 text-center text-sm text-[#86868B]">暂无每日入账记录</div>
              ) : (
                visibleDaily.map((d) => (
                  <div key={d.date} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#1D1D1F] tabular-nums">{d.date}</span>
                        {d.dailyCapped && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            触发日上限截断
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[#86868B]">
                        {d.contests.join(' · ')}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="font-bold text-emerald-700">+{formatHalfNumber(d.afterDailyCap)}</div>
                      {d.dailyCapped && (
                        <div className="text-[11px] text-[#86868B]">
                          原始 +{formatHalfNumber(d.rawPoints)}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            {dailyHasMore && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setDailyExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-3.5 py-1 text-xs font-medium text-[#424245] hover:bg-black/[0.04]"
                >
                  {dailyExpanded ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      收起每日记录
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      展开全部 {summary.dailyLedger.length} 天
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
              <Calendar className="h-4 w-4 text-violet-600" />
              按周累计结算（周上限 {formatHalfNumber(summary.weeklyCap)}）
            </h3>
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06] bg-[#FAFAFC]">
              {summary.weeklyLedger.length === 0 ? (
                <div className="p-6 text-center text-sm text-[#86868B]">暂无每周入账记录</div>
              ) : (
                visibleWeekly.map((w) => (
                  <div key={w.weekKey} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-[#1D1D1F]">{w.weekLabel}</span>
                        {w.weeklyCapped && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            触发周上限截断
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-[#86868B]">有效练习 {w.daysCount} 天</div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="font-bold text-violet-700">+{formatHalfNumber(w.afterWeeklyCap)}</div>
                      {w.weeklyCapped && (
                        <div className="text-[11px] text-[#86868B]">
                          日汇总 +{formatHalfNumber(w.sumDailyPoints)}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            {weeklyHasMore && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setWeeklyExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white px-3.5 py-1 text-xs font-medium text-[#424245] hover:bg-black/[0.04]"
                >
                  {weeklyExpanded ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      收起按周记录
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      展开全部 {summary.weeklyLedger.length} 周
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
        )
      })()}

      {/* TAB 3: Tier Rules Reference */}
      {innerTab === 'rules' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start gap-2 rounded-2xl border border-[#0071E3]/15 bg-[#0071E3]/[0.04] px-4 py-3 text-xs text-[#424245]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0071E3]" />
            <span>
              仅统计本赛季开始时间（<strong className="font-mono">{startDateDisplay}</strong>）之后开赛的在线常规赛；
              <strong>AtCoder AGC、牛客多校、牛客寒暑假训练营</strong>与往季老比赛补题均不计分；同字母拆分子题（如{' '}
              <code className="rounded bg-black/[0.06] px-1">A1/A2</code>、
              <code className="rounded bg-black/[0.06] px-1">D1/D2</code>）合并为 1 个槽位。
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TIER_ORDER.map((key) => {
              const t = config.tiers[key]
              if (!t || !t.enabled) return null
              const pBadge = PLATFORM_BADGE[t.platform]
              return (
                <div
                  key={key}
                  className="rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#1D1D1F]">{t.label}</span>
                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${pBadge.cls}`}>
                      {pBadge.label}
                    </span>
                  </div>
                  <div className="mt-2 font-mono text-xs font-medium text-emerald-700">
                    {formatTierStepsSummary(t.steps)}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
