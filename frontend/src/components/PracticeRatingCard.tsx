import { useState } from 'react'
import { api } from '../api/client'
import type { AtCoderVerifyResponse } from '../types'
import { Link } from 'react-router-dom'
import {
  Archive,
  Calendar,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flame,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { PracticeSyncStatusBanner, usePracticeSyncJob } from './PracticeSyncStatusBanner'
import { formatDeciNumber, type MemberPracticeSummary, type PracticeRatingConfig } from '../utils/practiceRating'

interface PracticeRatingCardProps {
  summary: MemberPracticeSummary
  config: PracticeRatingConfig
  seasonName: string
  isCurrentSeason: boolean
  isFrozen?: boolean
  isOwnProfile?: boolean
  isPrivateInactive?: boolean
  hasAtCoderHandle?: boolean
  hasExternalHandles?: boolean
  onPracticeSynced?: () => void
}

const PLATFORM_BADGE: Record<string, { label: string; cls: string }> = {
  codeforces: { label: 'CF', cls: 'bg-blue-50 text-[#0071E3] ring-1 ring-blue-200/80' },
  atcoder: { label: 'AtCoder', cls: 'bg-slate-100 text-[#1D1D1F] ring-1 ring-black/[0.08]' },
  hydro: { label: 'USSTOJ', cls: 'bg-amber-50 text-amber-800' },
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
  isPrivateInactive = false,
  hasAtCoderHandle = false,
  hasExternalHandles = false,
  onPracticeSynced,
}: PracticeRatingCardProps) {
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [quickBusy, setQuickBusy] = useState<'today' | 'sheets' | null>(null)
  const [quickMsg, setQuickMsg] = useState<string | null>(null)
  const [quickErr, setQuickErr] = useState<string | null>(null)
  const [source, filter] = useState('all')
  const contributions = summary.contributions.filter((c) => source === 'all' || (c.source ?? 'contest') === source)
  const [innerTab, setInnerTab] = useState<'contests' | 'ledger'>('contests')
  const [contestsExpanded, setContestsExpanded] = useState(false)
  const [dailyExpanded, setDailyExpanded] = useState(false)
  const [weeklyExpanded, setWeeklyExpanded] = useState(false)
  const practiceSync = usePracticeSyncJob({
    enabled: Boolean(isOwnProfile && isCurrentSeason && !isFrozen && config.enabled),
    onCompleted: () => {
      onPracticeSynced?.()
    },
  })

  const archived = !isCurrentSeason || isFrozen
  if (archived && !summary.contributions.length) {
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

  if (!config.enabled && !archived) {
    return null
  }

  const startDateDisplay = config.seasonStartAt ? config.seasonStartAt.replace('T', ' ') : '未设置'

  const runQuickSync = async (mode: 'today' | 'sheets') => {
    setQuickBusy(mode)
    setQuickErr(null)
    setQuickMsg(null)
    try {
      const res = mode === 'today' ? await api.syncTodaySolves() : await api.syncSheetSolves()
      const label = mode === 'today' ? '今日过题' : '题单过题'
      const warnSuffix = res.warnings.length ? `（提示：${res.warnings.join('；')}）` : ''
      setQuickMsg(
        `${label}同步完成：新增 ${res.new_solves_count} 题，今日已获 +${formatDeciNumber(res.today_points)}，本赛季累计 +${formatDeciNumber(res.practice_rating_after)}${warnSuffix}`
      )
      onPracticeSynced?.()
    } catch (e) {
      setQuickErr(e instanceof Error ? e.message : '同步失败')
    } finally {
      setQuickBusy(null)
    }
  }

  return (
    <section className="apple-card space-y-6 p-6 sm:p-7">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            <h2 className="text-xl font-semibold text-[#1D1D1F]">{archived ? seasonName : '本赛季'}训练分</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#6E6E73]">
              <Calendar className="h-3 w-3" />
              {archived ? '历史赛季已定格' : startDateDisplay + ' ~ 进行中'}
            </span>
          </div>
          <p className="text-sm text-[#6E6E73]">
            {isPrivateInactive
              ? '不活跃账号不展示于总榜，绑定外部账号后仍正常计算训练分。'
              : '线上赛与单题训练分计入综合分。同一题只按一种规则计分。'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!archived && isOwnProfile && hasExternalHandles && (
            <>
              <button
                type="button"
                title="快速拉取今日各平台最新 AC（约 1~3 秒），不回溯历史比赛"
                onClick={() => void runQuickSync('today')}
                disabled={quickBusy !== null}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-100/80 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${quickBusy === 'today' ? 'animate-spin' : ''}`} />
                {quickBusy === 'today' ? '同步今日中...' : '同步今日过题'}
              </button>
              <button
                type="button"
                title="快速同步所有已发布题单涉及平台的最新过题记录"
                onClick={() => void runQuickSync('sheets')}
                disabled={quickBusy !== null}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-4 text-sm font-medium text-[#0071E3] transition-colors hover:bg-blue-100/80 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${quickBusy === 'sheets' ? 'animate-spin' : ''}`} />
                {quickBusy === 'sheets' ? '同步题单中...' : '同步题单过题'}
              </button>
              <button
                type="button"
                title="全量同步四平台历史过题记录与本赛季全部线上赛（耗时较长）"
                onClick={() => void practiceSync.triggerSync()}
                disabled={practiceSync.triggering || practiceSync.active}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#6E6E73] ${practiceSync.active || practiceSync.triggering ? 'animate-spin' : ''}`}
                />
                {practiceSync.active ? '全量同步中...' : '全量同步本赛季'}
              </button>
            </>
          )}
          {!archived && isOwnProfile && hasAtCoderHandle && (
            <button
              type="button"
              aria-expanded={verifyOpen}
              className="h-10 rounded-full bg-[#F5F5F7] px-4 text-sm font-medium text-[#0071E3] hover:bg-blue-50"
              onClick={() => setVerifyOpen((v) => !v)}
            >
              登记 AtCoder 补题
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

      {!archived && isOwnProfile && quickMsg && (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {quickMsg}
        </div>
      )}
      {!archived && isOwnProfile && quickErr && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {quickErr}
        </div>
      )}

      {!archived && isOwnProfile && (
        <PracticeSyncStatusBanner
          job={practiceSync.job}
          triggerError={practiceSync.triggerError}
          onRetry={() => void practiceSync.triggerSync()}
          retrying={practiceSync.triggering}
        />
      )}

      {!archived && isOwnProfile && hasAtCoderHandle && verifyOpen && (
        <AtCoderVerification onSynced={onPracticeSynced} />
      )}

      {/* Three Cap Quota Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/45 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>赛季累计练习分</span>
            <span className="font-mono">上限 {formatDeciNumber(summary.seasonCap)}</span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-emerald-700">
              +{formatDeciNumber(summary.totalPoints)}
            </span>
            <span className="text-sm text-emerald-700/70">/ {formatDeciNumber(summary.seasonCap)}</span>
          </div>
          <ProgressBar value={summary.totalPoints} max={summary.seasonCap} tone="emerald" />
          <div className="mt-2 text-xs text-[#6E6E73]">
            累计达标 {summary.contestsScoredCount} 场线上比赛 · 单题计分 {summary.problemsScoredCount} 题
            {summary.problemDailyCap != null && ` · 单题日上限 ${formatDeciNumber(summary.problemDailyCap)} 分`}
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
              <span className="font-mono">上限 {formatDeciNumber(summary.dailyCap)}</span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-[#1D1D1F]">
              {formatDeciNumber(summary.todayPoints)}
            </span>
            <span className="text-sm text-[#86868B]">/ {formatDeciNumber(summary.dailyCap)}</span>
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
              <span className="font-mono">上限 {formatDeciNumber(summary.weeklyCap)}</span>
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-[#1D1D1F]">
              {formatDeciNumber(summary.thisWeekPoints)}
            </span>
            <span className="text-sm text-[#86868B]">/ {formatDeciNumber(summary.weeklyCap)}</span>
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
              { id: 'contests', label: `计分明细 (${summary.contributions.length})` },
              { id: 'ledger', label: '日 / 周上限流水' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setInnerTab(t.id)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                innerTab === t.id ? 'bg-white text-[#1D1D1F] shadow-xs' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-[#86868B]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          A1/A2、D1/D2 自动合并为 1 槽 · 最小分单位 0.1
        </span>
      </div>

      {/* TAB 1: Contest Contributions */}
      {innerTab === 'contests' &&
        (() => {
          const hasMore = contributions.length > COLLAPSED_PREVIEW_COUNT
          const visibleContributions =
            contestsExpanded || !hasMore ? contributions : contributions.slice(0, COLLAPSED_PREVIEW_COUNT)
          return (
            <div className="space-y-3">
              <div className="flex gap-2">
                {[
                  ['all', '全部'],
                  ['contest', '线上赛'],
                  ['problem', '单题刷题'],
                ].map(([k, v]) => (
                  <button
                    key={k}
                    className={
                      'rounded-full px-4 py-2 text-sm ' + (source === k ? 'bg-[#0071E3] text-white' : 'bg-black/5')
                    }
                    onClick={() => {
                      filter(k)
                      setContestsExpanded(false)
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-black/[0.06] text-sm">
                  <thead className="bg-[#FAFAFC] text-xs font-semibold text-[#6E6E73]">
                    <tr className="whitespace-nowrap">
                      <th className="px-4 py-3 text-left">比赛 / 题目</th>
                      <th className="px-3 py-3 text-center">赛种 / 难度</th>
                      <th className="px-3 py-3 text-center">方式</th>
                      <th className="px-3 py-3 text-center">有效过题槽位</th>
                      <th className="px-3 py-3 text-center">达标日期</th>
                      <th className="px-4 py-3 text-right">档位得分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {contributions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-6 py-10 text-center text-sm text-[#86868B]">
                          暂无符合条件的计分记录
                        </td>
                      </tr>
                    ) : (
                      visibleContributions.map((c) => {
                        const pBadge = PLATFORM_BADGE[c.platform] ?? PLATFORM_BADGE.codeforces
                        if (c.source === 'problem')
                          return (
                            <tr key={c.id} className="text-center">
                              <td className="px-4 py-4 text-left">
                                <span className={'mr-2 rounded-lg px-2 py-1 text-xs ' + pBadge.cls}>
                                  {pBadge.label}
                                </span>
                                <a
                                  className="text-[#0071E3]"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  href={c.url}
                                >
                                  {c.problem_key} {c.title}
                                </a>
                              </td>
                              <td>
                                <span className="rounded-full bg-black/5 px-3 py-1">
                                  {c.is_manual_difficulty
                                    ? '*' + c.effective_difficulty
                                    : c.official_score != null
                                      ? 'Score ' + c.official_score
                                      : (c.effective_difficulty ?? '未定级')}
                                </span>
                              </td>
                              <td colSpan={2}>单题 AC</td>
                              <td>{c.ac_date}</td>
                              <td className="px-4 text-right font-bold text-emerald-700">
                                +{formatDeciNumber(c.raw_points)}
                              </td>
                            </tr>
                          )
                        const modeBadge = PARTICIPATION_BADGE[c.participationType] ?? PARTICIPATION_BADGE.official
                        const tierCfg = c.tierKey ? config.tiers[c.tierKey as keyof typeof config.tiers] : null
                        const detailHref = `/online-contests/${encodeURIComponent(c.platform)}/${encodeURIComponent(c.externalId)}`
                        return (
                          <tr key={c.id} className="transition-colors hover:bg-[#F5F5F7]/65">
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-bold ${pBadge.cls}`}
                                >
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
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${modeBadge.cls}`}
                              >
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
                                    +{formatDeciNumber(c.rawPoints)}
                                  </span>
                                  <div className="mt-0.5 text-[11px] text-[#86868B]">{c.matchedLabel}</div>
                                </div>
                              ) : (
                                <span className="text-xs text-[#86868B]">未达起评档 (0)</span>
                              )}
                            </td>
                          </tr>
                        )
                      })
                    )}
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
                        展开剩余 {contributions.length - COLLAPSED_PREVIEW_COUNT} 条（共 {contributions.length}{' '}
                        条）
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )
        })()}

      {/* TAB 2: Daily & Weekly Cap Ledger */}
      {innerTab === 'ledger' &&
        (() => {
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
                  近期每日结算（日上限 {formatDeciNumber(summary.dailyCap)}）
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
                          <div className="mt-0.5 truncate text-xs text-[#86868B]">{d.contests.join(' · ')}</div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="font-bold text-emerald-700">+{formatDeciNumber(d.afterDailyCap)}</div>
                          {d.dailyCapped && (
                            <div className="text-[11px] text-[#86868B]">原始 +{formatDeciNumber(d.rawPoints)}</div>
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
                  按周累计结算（周上限 {formatDeciNumber(summary.weeklyCap)}）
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
                          <div className="font-bold text-violet-700">+{formatDeciNumber(w.afterWeeklyCap)}</div>
                          {w.weeklyCapped && (
                            <div className="text-[11px] text-[#86868B]">
                              日汇总 +{formatDeciNumber(w.sumDailyPoints)}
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
    </section>
  )
}

function AtCoderVerification({ onSynced }: { onSynced?: () => void }) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<AtCoderVerifyResponse>()
  const [error, setError] = useState('')

  async function verify() {
    setPending(true)
    setError('')
    setResult(undefined)
    try {
      setResult(await api.verifyAtCoderProblems(text.trim()))
      onSynced?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : '校验失败，请稍后重试')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-3 rounded-2xl bg-[#F5F5F7] p-4 text-sm">
      <p>将校验所填比赛中的全部 AC 记录，重复提交只保留首次通过时间。</p>
      <textarea
        className="w-full resize-y rounded-xl bg-white p-3 leading-6 ring-1 ring-black/5 focus:ring-2 focus:ring-[#0071E3] focus:outline-none"
        aria-label="AtCoder 题号、比赛号或链接"
        rows={4}
        maxLength={4000}
        placeholder={'输入 AtCoder 题号、比赛号或链接（每行或空格分隔，最多 10 场），例如：\nabc290_e\nhttps://atcoder.jp/contests/arc178/tasks/arc178_c\nabc350'}
        value={text}
        disabled={pending}
        onChange={(event) => setText(event.target.value)}
      />
      <button
        type="button"
        disabled={pending || !text.trim()}
        onClick={() => void verify()}
        className="rounded-full bg-[#0071E3] px-4 py-2 font-medium text-white hover:bg-[#0077ED] disabled:opacity-50"
      >
        {pending ? '正在校验…' : '官方直连验题并计分'}
      </button>
      <div aria-live="polite">
        {error && <p className="text-rose-700">{error}</p>}
        {result && (result.matched_count === 0 ? (
          <p>未找到已绑定账号在这些比赛中的 AC 记录。</p>
        ) : (
          <>
            <p className="font-medium">
              已核验 {result.matched_count} 题 · 本赛季训练分 {result.practice_rating_after.toFixed(1)}
            </p>
            <ul className="mt-2 divide-y divide-black/5">
              {result.verified_problems.map((p) => (
                <li key={p.problem_key} className="flex flex-wrap items-center gap-3 py-2 tabular-nums">
                  <a className="mr-auto break-all text-[#0071E3]" href={p.url} target="_blank" rel="noreferrer">
                    {p.problem_key}
                  </a>
                  {p.official_score != null && <span>Score {p.official_score}</span>}
                  {p.effective_points > 0 && <span className="text-emerald-700">+{p.effective_points.toFixed(1)}</span>}
                </li>
              ))}
            </ul>
            <p className="text-xs text-[#6E6E73]">单题分值为上限扣减前的分值，已登记的题目不会重复加分。</p>
          </>
        ))}
      </div>
    </div>
  )
}
