import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Calendar,
  Clock,
  ExternalLink,
  Flame,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react'
import { api } from '../api/client'
import {
  ContestPracticeOverrideModal,
  type ContestPracticeOverridePayload,
} from '../components/ContestPracticeOverrideModal'
import { UserAvatar } from '../components/UserAvatar'
import { useAuth } from '../context/AuthContext'
import type {
  OnlineContestDetailResponse,
  OnlineParticipationType,
  OnlineProblemCell,
} from '../types'
import {
  formatDelta,
  getCfRatingTier,
  getExternalProfileUrl,
} from '../utils/colors'
import {
  classifyOnlineContest,
  createDefaultPracticeConfig,
  formatHalfNumber,
  formatTierStepsSummary,
  fromApiPracticeConfig,
  getAutoSyncBadge,
  normalizeProblemSlot,
  type PracticeRatingConfig,
} from '../utils/practiceRating'
import {
  formatContestDateTime,
  formatCountdown,
  formatDuration,
  PLATFORM_META,
} from './OnlineContestsPage'

function formatSolveTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds < 0) return ''
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatPenalty(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds < 0) return '-'
  const mins = Math.round(seconds / 60)
  return `${mins} 分`
}

function ProblemMatrixCell({
  cell,
  problemUrl,
  participationType = 'official',
}: {
  cell?: OnlineProblemCell
  problemUrl?: string | null
  participationType?: OnlineParticipationType
}) {
  if (!cell || cell.status === 'none') {
    return (
      <td className="border-l border-black/[0.04] px-2 py-2.5 text-center text-sm text-[#D2D2D7]">
        -
      </td>
    )
  }

  const wrongText = cell.wrong_count && cell.wrong_count > 0 ? String(cell.wrong_count) : ''

  if (cell.status === 'ac') {
    const isVirtual = participationType === 'virtual'
    const isFb = !isVirtual && Boolean(cell.first_blood)
    const timeStr = formatSolveTime(cell.time_seconds)
    const inner = (
      <div
        className={`mx-auto flex h-[44px] w-[72px] flex-col items-center justify-center rounded-xl px-1.5 leading-tight ${
          isFb
            ? 'bg-emerald-500 text-white shadow-xs'
            : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
        }`}
        title={
          isFb
            ? `队内一血 AC${timeStr ? ` · ${timeStr}` : ''}${wrongText ? ` · 罚时错误 ${wrongText} 次` : ''}`
            : isVirtual
              ? `赛后 VP AC${timeStr ? ` · ${timeStr}` : ''}${wrongText ? ` · 错误 ${wrongText} 次` : ''}`
              : `赛中 AC${timeStr ? ` · ${timeStr}` : ''}${wrongText ? ` · 错误 ${wrongText} 次` : ''}`
        }
      >
        <span className="inline-flex items-center gap-0.5 font-mono text-sm font-bold">
          {isFb && <Flame className="h-3 w-3 shrink-0" />}
          +{wrongText}
        </span>
        {timeStr && (
          <span
            className={`mt-0.5 font-mono text-[11px] whitespace-nowrap tabular-nums ${
              isFb ? 'text-emerald-50' : 'text-emerald-600/90'
            }`}
          >
            {timeStr}
          </span>
        )}
      </div>
    )
    return (
      <td className="border-l border-black/[0.04] px-1.5 py-2 text-center">
        {problemUrl ? (
          <a href={problemUrl} target="_blank" rel="noreferrer" className="block hover:opacity-85">
            {inner}
          </a>
        ) : (
          inner
        )}
      </td>
    )
  }

  if (cell.status === 'upsolved') {
    const inner = (
      <div
        className="mx-auto flex h-[44px] w-[72px] items-center justify-center rounded-xl bg-sky-50 px-1.5 text-sky-600 ring-1 ring-sky-200/80"
        title={`赛后补题通过${wrongText ? `（含 ${wrongText} 次未通过）` : ''}`}
      >
        <span className="font-mono text-base font-bold">+{wrongText}</span>
      </div>
    )
    return (
      <td className="border-l border-black/[0.04] px-1.5 py-2 text-center">
        {problemUrl ? (
          <a href={problemUrl} target="_blank" rel="noreferrer" className="block hover:opacity-85">
            {inner}
          </a>
        ) : (
          inner
        )}
      </td>
    )
  }

  // status === 'wa'
  return (
    <td className="border-l border-black/[0.04] px-1.5 py-2 text-center">
      <div
        className="mx-auto flex h-[44px] w-[72px] items-center justify-center rounded-xl bg-rose-50/90 px-1.5 font-mono text-sm font-semibold text-rose-500 ring-1 ring-rose-200/70"
        title={`${participationType === 'virtual' ? '赛后 VP' : '赛中'}尝试 ${cell.wrong_count || 1} 次未通过`}
      >
        -{cell.wrong_count || 1}
      </div>
    </td>
  )
}

export function OnlineContestDetailPage() {
  const { platform = '', externalId = '' } = useParams<{ platform: string; externalId: string }>()
  const { user } = useAuth()
  const [data, setData] = useState<OnlineContestDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [overrideModalOpen, setOverrideModalOpen] = useState(false)
  const [savingOverride, setSavingOverride] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [practiceConfig, setPracticeConfig] = useState<PracticeRatingConfig>(() =>
    createDefaultPracticeConfig()
  )

  useEffect(() => {
    api
      .getPracticeRatingConfig()
      .then((cfg) => setPracticeConfig(fromApiPracticeConfig(cfg)))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!platform || !externalId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getOnlineContestDetail(platform, externalId)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : '加载比赛详情失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [platform, externalId])

  const handleRefresh = async () => {
    if (!platform || !externalId) return
    setRefreshing(true)
    setError(null)
    setNotice(null)
    try {
      const updated = await api.refreshOnlineContest(platform, externalId)
      setData(updated)
      setNotice('已刷新本场最新赛况与过题数据，本赛季练习分已同步重算！')
    } catch (e) {
      setError(e instanceof Error ? e.message : '刷新失败')
    } finally {
      setRefreshing(false)
    }
  }

  const handleSaveOverride = async (payload: ContestPracticeOverridePayload) => {
    if (!data || !platform || !externalId) return
    setSavingOverride(true)
    setError(null)
    setNotice(null)
    try {
      await api.adminUpdateOnlineContest(data.contest.id, payload)
      const updated = await api.getOnlineContestDetail(platform, externalId)
      setData(updated)
      setOverrideModalOpen(false)
      setNotice('已保存本场练习分规则并立即重算本赛季全队练习分！')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存单场计分规则失败')
    } finally {
      setSavingOverride(false)
    }
  }

  if (loading) {
    return (
      <div className="apple-card p-16 text-center text-base text-[#86868B]">
        正在加载在线比赛详情与过题矩阵...
      </div>
    )
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <Link
          to="/online-contests"
          className="inline-flex items-center gap-1.5 text-base font-medium text-[#0071E3] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          返回在线比赛
        </Link>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-base text-rose-700">
          {error}
        </div>
      </div>
    )
  }

  if (!data) return null

  const { contest, results } = data
  const meta = PLATFORM_META[contest.platform] ?? {
    name: contest.platform,
    short: contest.platform,
    pillCls: 'bg-slate-100 text-slate-700 ring-1 ring-black/10',
    accentCls: 'from-slate-500 to-slate-700',
  }
  const isBefore = contest.phase === 'BEFORE'
  const isCoding = contest.phase === 'CODING'
  const officialResults = results.filter((r) => (r.participation_type ?? 'official') === 'official')
  const virtualCount = results.filter((r) => r.participation_type === 'virtual').length
  const upsolveOnlyCount = results.filter((r) => r.participation_type === 'upsolve').length
  const extraParts: string[] = []
  if (virtualCount > 0) extraParts.push(`${virtualCount} 人 VP`)
  if (upsolveOnlyCount > 0) extraParts.push(`${upsolveOnlyCount} 人仅补题`)
  const hasPoints = results.some((r) => r.points !== null && r.points !== undefined)
  const hasRatingChange = results.some(
    (r) =>
      (r.rating_delta !== null && r.rating_delta !== undefined) ||
      (r.performance !== null && r.performance !== undefined)
  )
  const totalSolvedInContest = officialResults.reduce((sum, r) => sum + r.solved_count, 0)
  const avgSolved =
    officialResults.length > 0 ? (totalSolvedInContest / officialResults.length).toFixed(1) : '0.0'

  const autoTierKey = classifyOnlineContest(contest.platform, contest.external_id, contest.title)
  const autoTierCfg = autoTierKey ? practiceConfig.tiers[autoTierKey] : null
  const tierKey = contest.practice_tier ?? autoTierKey
  const tierCfg = tierKey ? practiceConfig.tiers[tierKey as keyof typeof practiceConfig.tiers] : null
  const effectiveLabel = contest.practice_tier_label ?? tierCfg?.label ?? '单场自定义规则'
  const effectiveSteps = contest.practice_effective_steps ?? tierCfg?.steps ?? []
  const seasonStartMs = practiceConfig.seasonStartAt
    ? new Date(`${practiceConfig.seasonStartAt}:00+08:00`).getTime()
    : 0
  const inCurrentSeason = !seasonStartMs || new Date(contest.start_time).getTime() >= seasonStartMs
  const isPracticeEligible =
    contest.is_practice_eligible !== undefined
      ? contest.is_practice_eligible
      : Boolean(practiceConfig.enabled && tierCfg?.enabled && inCurrentSeason && !contest.is_hidden)
  const mergedProblemSlots = new Set(
    contest.problems.map((p) => normalizeProblemSlot(p.index, practiceConfig.mergeSubproblems))
  )
  const totalMergedSlots = mergedProblemSlots.size
  const hasMergedSubproblems = contest.problems.length > totalMergedSlots
  const syncBadge =
    contest.phase === 'FINISHED'
      ? getAutoSyncBadge(contest.start_time, contest.duration_seconds, practiceConfig.syncSchedule)
      : null
  const isAdmin = user?.role === 'admin'

  return (
    <div className="space-y-6">
      <Link
        to="/online-contests"
        className="inline-flex items-center gap-1.5 text-base font-medium text-[#0071E3] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        返回在线比赛
      </Link>

      {/* Contest Header Card */}
      <div className="apple-card flex flex-col justify-between gap-5 p-6 sm:flex-row sm:items-center sm:p-7">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className={`inline-flex rounded-lg px-2.5 py-0.5 text-xs font-bold ${meta.pillCls}`}>
              {meta.name}
            </span>
            {isCoding ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                比赛进行中
              </span>
            ) : isBefore ? (
              <span className="inline-flex rounded-full bg-[#0071E3]/10 px-3 py-0.5 text-xs font-semibold text-[#0071E3]">
                尚未开始 · {formatCountdown(contest.start_time, Date.now())}
              </span>
            ) : (
              <span className="inline-flex rounded-full bg-black/[0.05] px-3 py-0.5 text-xs font-medium text-[#6E6E73]">
                已结束
              </span>
            )}
            {practiceConfig.enabled && (
              isPracticeEligible ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-semibold ring-1 ${
                    contest.has_custom_steps
                      ? 'bg-violet-50 text-violet-700 ring-violet-200/80'
                      : 'bg-emerald-50 text-emerald-700 ring-emerald-200/80'
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  计练习分 · {effectiveLabel}
                  {contest.has_custom_steps ? '（单场自定义）' : ''}
                </span>
              ) : (
                <span className="inline-flex rounded-full bg-black/[0.04] px-3 py-0.5 text-xs font-medium text-[#86868B]">
                  {!inCurrentSeason ? '往季比赛 · 不计练习分' : '不计练习分'}
                </span>
              )
            )}
            {syncBadge && inCurrentSeason && (
              <span
                title={syncBadge.detail}
                className={`inline-flex rounded-full px-3 py-0.5 text-xs font-medium ${syncBadge.toneClass}`}
              >
                {syncBadge.label}
              </span>
            )}
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-[#1D1D1F] sm:text-3xl">
            {contest.title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-[#6E6E73] sm:text-base">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Calendar className="h-4 w-4 text-[#86868B]" />
              {formatContestDateTime(contest.start_time)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-[#86868B]" />
              时长 {formatDuration(contest.duration_seconds)}
            </span>
            {!isBefore && (
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-4 w-4 text-[#86868B]" />
                队内参赛 {officialResults.length} 人
                {extraParts.length > 0 && (
                  <span className="text-[#86868B]">（另有 {extraParts.join(' · ')}）</span>
                )}
              </span>
            )}
            {contest.standings_synced_at && !isBefore && (
              <span className="text-xs text-[#86868B]">
                赛况更新于 {new Date(contest.standings_synced_at).toLocaleString('zh-CN')}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setOverrideModalOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-violet-200 bg-violet-50 px-4 text-sm font-semibold text-violet-700 transition-colors hover:bg-violet-100"
            >
              <SlidersHorizontal className="h-4 w-4" />
              设置本场计分
            </button>
          )}
          {user && !isBefore && (
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-black/10 bg-[#F5F5F7] px-5 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? '刷新中...' : '刷新本场数据'}
            </button>
          )}
          <a
            href={contest.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#0077ED]"
          >
            直达官方赛场
            <ExternalLink className="h-4 w-4" />
          </a>
        </div>
      </div>

      {notice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {practiceConfig.enabled && !isBefore && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-5 py-3 text-sm ${
            isPracticeEligible
              ? 'border-emerald-200/80 bg-emerald-50/55 text-emerald-900'
              : 'border-black/[0.06] bg-[#FAFAFC] text-[#6E6E73]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                isPracticeEligible ? 'bg-emerald-600 text-white' : 'bg-black/[0.08] text-[#424245]'
              }`}
            >
              练习分规则
            </span>
            {isPracticeEligible ? (
              <span>
                <strong>{effectiveLabel}</strong>
                {contest.has_custom_steps && (
                  <span className="ml-1.5 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800">
                    单场自定义分档
                  </span>
                )}
                ：
                <span className="font-mono font-semibold text-emerald-800">
                  {formatTierStepsSummary(effectiveSteps)}
                </span>
                {hasMergedSubproblems && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-xs text-emerald-800">
                    <Layers className="h-3 w-3" />
                    子题合并：{contest.problems.length} 题 → {totalMergedSlots} 槽位
                  </span>
                )}
              </span>
            ) : (
              <span>
                {!inCurrentSeason
                  ? `本场开赛早于当前赛季起始时间（${practiceConfig.seasonStartAt.replace('T', ' ')}），补题不计入本赛季练习分。`
                  : contest.practice_enabled === false
                    ? '管理员已单独将本场设为不计入练习分。'
                    : '本场赛种不在当前练习分统计范围内（AGC / 牛客多校 / 寒暑假营等默认不计分；管理员可点击右上角「设置本场计分」单独开启）。'}
              </span>
            )}
          </div>
          {isPracticeEligible && (
            <span className="text-xs text-emerald-800/80">
              正式 / VP / 补题合并计算 · 补完题可随时点右上角「刷新本场数据」即时入账
            </span>
          )}
        </div>
      )}

      {isBefore ? (
        <section className="apple-card flex flex-col items-center gap-4 p-10 text-center">
          <div className="text-lg font-semibold text-[#1D1D1F]">比赛尚未开始</div>
          <p className="max-w-xl text-base text-[#6E6E73]">
            请点击下方按钮直达 {meta.name} 官方赛场报名与参赛，开赛或结束后将自动展示队内逐题赛况与相对排名。
          </p>
          <a
            href={contest.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-6 text-base font-medium text-white shadow-xs transition-colors hover:bg-[#0077ED]"
          >
            前往 {meta.name} 官方赛场
            <ExternalLink className="h-4 w-4" />
          </a>
        </section>
      ) : (
        /* Ongoing / Finished contest view: Full per-problem matrix & team relative rank */
        <>
          {/* Summary Metrics */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="apple-card p-5">
              <div className="text-sm font-medium text-[#6E6E73]">队内参赛人数</div>
              <div className="mt-1.5 text-3xl font-bold tracking-tight text-[#1D1D1F] tabular-nums">
                {officialResults.length}
                <span className="ml-1.5 text-base font-normal text-[#86868B]">人</span>
              </div>
              {extraParts.length > 0 && (
                <div className="mt-1 text-xs text-[#86868B]">另有 {extraParts.join(' · ')}</div>
              )}
            </div>
            <div className="apple-card p-5">
              <div className="text-sm font-medium text-[#6E6E73]">队内人均赛中过题</div>
              <div className="mt-1.5 text-3xl font-bold tracking-tight text-[#0071E3] tabular-nums">
                {avgSolved}
                {contest.problems.length > 0 && (
                  <span className="ml-1.5 text-base font-normal text-[#86868B]">
                    / {contest.problems.length} 题
                  </span>
                )}
              </div>
            </div>
            <div className="apple-card p-5">
              <div className="text-sm font-medium text-[#6E6E73]">队内榜首</div>
              <div className="mt-1.5 truncate text-2xl font-bold tracking-tight text-[#1D1D1F]">
                {officialResults[0] ? (
                  <Link
                    to={`/u/${encodeURIComponent(officialResults[0].student_id)}`}
                    className="hover:text-[#0071E3] hover:underline"
                  >
                    {officialResults[0].display_name}
                    <span className="ml-2 font-mono text-base font-semibold text-emerald-600">
                      {officialResults[0].solved_count} 题
                    </span>
                  </Link>
                ) : (
                  <span className="text-base font-normal text-[#86868B]">暂无记录</span>
                )}
              </div>
            </div>
          </div>

          {/* Per-Problem Matrix Table */}
          <section className="apple-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-6 py-4">
              <h2 className="text-xl font-semibold text-[#1D1D1F]">队内赛况与逐题明细</h2>
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#6E6E73]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-3 rounded bg-emerald-500" />
                  队内一血
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-3 rounded bg-emerald-100 ring-1 ring-emerald-300" />
                  赛中 AC
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-3 rounded bg-sky-100 ring-1 ring-sky-300" />
                  赛后补题
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-3 rounded bg-rose-100 ring-1 ring-rose-300" />
                  未通过
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center rounded bg-violet-100 px-1 py-0.5 font-mono text-[10px] font-bold leading-none text-violet-700 ring-1 ring-violet-200/80">
                    VP
                  </span>
                  赛后虚拟参赛
                </span>
              </div>
            </div>

            {results.length === 0 ? (
              <div className="p-14 text-center text-base text-[#86868B]">
                暂未在本场榜单中匹配到已绑定 {meta.name} 账号的队员成绩
                {user ? '，可点击右上角「刷新本场数据」重新拉取' : ''}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-black/[0.06]">
                  <thead className="bg-[#FAFAFC] text-xs font-semibold text-[#6E6E73]">
                    <tr>
                      <th className="w-16 px-3.5 py-3.5 text-center">队排</th>
                      <th className="min-w-[180px] px-4 py-3.5 text-left">队员 / 账号</th>
                      <th className="px-3 py-3.5 text-right whitespace-nowrap">全站排名</th>
                      <th className="px-3 py-3.5 text-right whitespace-nowrap">
                        {hasPoints ? '过题 / 得分' : '过题 / 罚时'}
                      </th>
                      {hasRatingChange && (
                        <th className="px-3 py-3.5 text-right whitespace-nowrap">Rating / Perf</th>
                      )}
                      {isPracticeEligible && (
                        <th className="px-3 py-3.5 text-center whitespace-nowrap">练习分</th>
                      )}
                      {contest.problems.map((p) => {
                        const probTier = p.rating ? getCfRatingTier(p.rating) : null
                        return (
                          <th
                            key={p.index}
                            className="min-w-[82px] border-l border-black/[0.04] px-2 py-2.5 text-center"
                          >
                            <a
                              href={p.url || contest.url}
                              target="_blank"
                              rel="noreferrer"
                              title={`${p.index}${p.title ? `. ${p.title}` : ''}${p.rating ? ` (*${p.rating})` : ''}`}
                              className="group/prob inline-flex flex-col items-center gap-0.5 hover:text-[#0071E3]"
                            >
                              <span className="text-sm font-bold text-[#1D1D1F] group-hover/prob:text-[#0071E3]">
                                {p.index}
                              </span>
                              {p.rating ? (
                                <span
                                  className="font-mono text-[10px] font-semibold"
                                  style={{ color: probTier?.color }}
                                >
                                  *{p.rating}
                                </span>
                              ) : p.points ? (
                                <span className="font-mono text-[10px] text-[#86868B]">
                                  {p.points}pt
                                </span>
                              ) : null}
                            </a>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] text-sm">
                    {results.map((r, idx) => {
                      const pType: OnlineParticipationType = r.participation_type ?? 'official'
                      const isVirtual = pType === 'virtual'
                      const isUpsolveOnly = pType === 'upsolve'
                      const prevType: OnlineParticipationType | null =
                        idx > 0 ? (results[idx - 1].participation_type ?? 'official') : null
                      const isFirstUpsolveRow = isUpsolveOnly && prevType !== null && prevType !== 'upsolve'
                      const upsolvedCount = Object.values(r.problems || {}).filter(
                        (c) => c.status === 'upsolved'
                      ).length
                      const solvedSlotsCount = r.merged_solved_slots ?? r.solved_count
                      const earnedPracticePoints = r.practice_points ?? 0
                      const deltaFmt = formatDelta(r.rating_delta ?? null)
                      const rankBadge =
                        r.team_rank === 1
                          ? 'bg-amber-100 text-amber-800'
                          : r.team_rank === 2
                            ? 'bg-slate-200 text-slate-700'
                            : r.team_rank === 3
                              ? 'bg-orange-100 text-orange-800'
                              : 'text-[#424245]'
                      return (
                        <tr
                          key={`${r.student_id}-${r.handle}`}
                          className={`transition-colors hover:bg-[#F5F5F7]/70 ${
                            isFirstUpsolveRow ? 'border-t-2 border-black/[0.08]' : ''
                          } ${isUpsolveOnly ? 'bg-[#FAFAFC]/60' : ''}`}
                        >
                          <td className="px-3.5 py-3 text-center whitespace-nowrap tabular-nums">
                            {isVirtual || isUpsolveOnly ? (
                              <span
                                className="font-mono text-sm text-[#B0B0B8]"
                                title={isVirtual ? '赛后虚拟参赛，不计入正式队排' : '未参加正赛，仅赛后补题'}
                              >
                                -
                              </span>
                            ) : r.team_rank != null ? (
                              <span
                                className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-full px-2 font-mono text-sm font-bold ${rankBadge}`}
                              >
                                {r.team_rank}
                              </span>
                            ) : (
                              <span className="font-mono text-sm text-[#B0B0B8]">-</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <UserAvatar
                                name={r.display_name}
                                avatarUrl={r.avatar_url}
                                rating={r.new_rating ?? undefined}
                                isActive={r.is_active}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 whitespace-nowrap">
                                  <Link
                                    to={`/u/${encodeURIComponent(r.student_id)}`}
                                    className="truncate text-base font-semibold text-[#1D1D1F] hover:text-[#0071E3] hover:underline"
                                  >
                                    {r.display_name}
                                  </Link>
                                  {r.grade && (
                                    <span className="shrink-0 text-xs text-[#86868B]">{r.grade}</span>
                                  )}
                                  {isVirtual && (
                                    <span
                                      className="inline-flex shrink-0 items-center rounded-md bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-violet-700 ring-1 ring-violet-200/90 whitespace-nowrap"
                                      title="赛后虚拟参赛 (Virtual Participation)"
                                    >
                                      VP
                                    </span>
                                  )}
                                  {isUpsolveOnly && (
                                    <span
                                      className="inline-flex shrink-0 items-center rounded-md bg-sky-50 px-1.5 py-0.5 font-sans text-[11px] font-medium text-sky-700 ring-1 ring-sky-200/90 whitespace-nowrap"
                                      title="未参加正赛，赛后补题"
                                    >
                                      补题
                                    </span>
                                  )}
                                </div>
                                <a
                                  href={getExternalProfileUrl(contest.platform, r.handle)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex max-w-[160px] items-center gap-1 font-mono text-xs text-[#6E6E73] hover:text-[#0071E3]"
                                >
                                  <span className="truncate">{r.handle_display || r.handle}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-sm text-[#424245] tabular-nums">
                            {r.global_rank != null ? `#${r.global_rank}` : '-'}
                          </td>
                          <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                            {isUpsolveOnly ? (
                              <>
                                <div className="text-base font-bold text-sky-700">
                                  <span className="font-mono">{upsolvedCount}</span> 题
                                </div>
                                <div className="text-xs text-[#86868B]">赛后补题</div>
                              </>
                            ) : (
                              <>
                                <div className="text-base font-bold text-[#1D1D1F]">
                                  <span className="font-mono">{r.solved_count}</span> 题
                                  {hasPoints && r.points != null && (
                                    <span className="ml-1 font-mono text-xs font-semibold text-[#0071E3]">
                                      ({r.points})
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-[#86868B]">
                                  {isVirtual && (!r.penalty_seconds || r.penalty_seconds <= 0)
                                    ? '赛后 VP'
                                    : formatPenalty(r.penalty_seconds)}
                                </div>
                              </>
                            )}
                          </td>
                          {hasRatingChange && (
                            <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className={`text-sm ${deltaFmt.className}`}>
                                {r.rating_delta != null ? deltaFmt.text : '-'}
                                {r.new_rating != null && (
                                  <span className="ml-1.5 text-xs font-normal text-[#6E6E73]">
                                    → {r.new_rating}
                                  </span>
                                )}
                              </div>
                              {r.performance != null && (
                                <div className="text-[11px] text-[#86868B]">
                                  Perf {r.performance}
                                </div>
                              )}
                            </td>
                          )}
                          {isPracticeEligible && (
                            <td className="px-3 py-3 text-center font-mono whitespace-nowrap tabular-nums">
                              {earnedPracticePoints > 0 ? (
                                <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200/80">
                                  +{formatHalfNumber(earnedPracticePoints)}
                                </span>
                              ) : (
                                <span className="text-xs text-[#B0B0B8]">0</span>
                              )}
                              <div className="mt-0.5 text-[10px] text-[#86868B]">
                                {solvedSlotsCount}/{totalMergedSlots || contest.problems.length} 槽
                              </div>
                            </td>
                          )}
                          {contest.problems.map((p) => (
                            <ProblemMatrixCell
                              key={p.index}
                              cell={r.problems?.[p.index]}
                              problemUrl={p.url || contest.url}
                              participationType={pType}
                            />
                          ))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {isAdmin && (
        <ContestPracticeOverrideModal
          open={overrideModalOpen}
          contestTitle={contest.title}
          config={practiceConfig}
          autoTierLabel={autoTierCfg?.label ?? null}
          defaultSteps={tierCfg?.steps ?? autoTierCfg?.steps ?? []}
          initialEnabled={contest.practice_enabled ?? null}
          initialTierOverride={contest.practice_tier_override ?? null}
          initialStepsOverride={contest.practice_steps_override ?? null}
          busy={savingOverride}
          onClose={() => setOverrideModalOpen(false)}
          onSave={handleSaveOverride}
        />
      )}
    </div>
  )
}
