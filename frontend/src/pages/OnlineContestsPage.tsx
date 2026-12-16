import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType } from 'react-router-dom'
import {
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  ListChecks,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import type { OnlineContestSummary } from '../types'
import {
  classifyOnlineContest,
  createDefaultPracticeConfig,
  formatHalfNumber,
  formatTierStepsSummary,
  fromApiPracticeConfig,
  type PracticeRatingConfig,
} from '../utils/practiceRating'

type PlatformFilter = '' | 'codeforces' | 'atcoder' | 'nowcoder'
type PhaseFilter = 'all' | 'upcoming' | 'finished'

const LIST_STATE_KEY = 'online-contests:list-state'

interface ListState {
  platform: PlatformFilter
  phaseFilter: PhaseFilter
  searchText: string
  onlyScored: boolean
  onlyCurrentSeason: boolean
  showHidden: boolean
  scrollY: number
  contestKey?: string
  pendingRestore: boolean
}

function readListState(): ListState | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(LIST_STATE_KEY) ?? 'null')
    if (!saved || !['', 'codeforces', 'atcoder', 'nowcoder'].includes(saved.platform) ||
        !['all', 'upcoming', 'finished'].includes(saved.phaseFilter) ||
        typeof saved.searchText !== 'string') return null
    return saved
  } catch {
    return null
  }
}

function saveListState(state: ListState) {
  try {
    sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify(state))
  } catch {
    // Navigation still works when session storage is disabled.
  }
}

export const PLATFORM_META: Record<
  string,
  { name: string; short: string; pillCls: string; accentCls: string }
> = {
  codeforces: {
    name: 'Codeforces',
    short: 'CF',
    pillCls: 'bg-blue-50 text-[#0071E3] ring-1 ring-blue-200/80',
    accentCls: 'from-[#0071E3] to-[#2997FF]',
  },
  atcoder: {
    name: 'AtCoder',
    short: 'AtCoder',
    pillCls: 'bg-slate-100 text-[#1D1D1F] ring-1 ring-black/[0.1]',
    accentCls: 'from-slate-700 to-slate-900',
  },
  nowcoder: {
    name: '牛客',
    short: '牛客',
    pillCls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
    accentCls: 'from-emerald-500 to-teal-600',
  },
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(0, Math.round(seconds / 60))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h === 0) return `${m} 分钟`
  if (m === 0) return `${h} 小时`
  return `${h} 小时 ${m} 分`
}

export function formatCountdown(startTimeIso: string, nowMs: number): string {
  const diffSec = Math.floor((new Date(startTimeIso).getTime() - nowMs) / 1000)
  if (diffSec <= 0) return '即将开赛'
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时后`
  if (hours > 0) return `${hours} 小时 ${mins} 分后`
  return `${Math.max(1, mins)} 分钟后`
}

export function formatContestDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  })
}

function ContestRowCard({
  contest,
  nowMs,
  isAdmin,
  togglingId,
  onToggleHidden,
  onOpenDetail,
  practiceConfig,
}: {
  contest: OnlineContestSummary
  nowMs: number
  isAdmin: boolean
  togglingId: number | null
  onOpenDetail: (key: string) => void
  onToggleHidden: (contest: OnlineContestSummary) => void
  practiceConfig: PracticeRatingConfig
}) {
  const meta = PLATFORM_META[contest.platform] ?? {
    name: contest.platform,
    short: contest.platform,
    pillCls: 'bg-slate-100 text-slate-700 ring-1 ring-black/10',
    accentCls: 'from-slate-500 to-slate-700',
  }
  const isCoding = contest.phase === 'CODING'
  const isBefore = contest.phase === 'BEFORE'
  const isHidden = Boolean(contest.is_hidden)
  const contestKey = `${contest.platform}-${contest.external_id}`
  const handleDetailClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      onOpenDetail(contestKey)
    }
  }
  const detailPath = `/online-contests/${encodeURIComponent(contest.platform)}/${encodeURIComponent(contest.external_id)}`
  const tierKey =
    contest.practice_tier ?? classifyOnlineContest(contest.platform, contest.external_id, contest.title)
  const tierCfg = tierKey ? practiceConfig.tiers[tierKey as keyof typeof practiceConfig.tiers] : null
  const seasonStartMs = practiceConfig.seasonStartAt ? new Date(`${practiceConfig.seasonStartAt}:00+08:00`).getTime() : 0
  const inCurrentSeason = !seasonStartMs || new Date(contest.start_time).getTime() >= seasonStartMs
  const isPracticeScored =
    contest.is_practice_eligible !== undefined
      ? contest.is_practice_eligible
      : Boolean(practiceConfig.enabled && tierCfg?.enabled && inCurrentSeason && !isHidden)
  const effectiveSteps = contest.practice_effective_steps ?? tierCfg?.steps ?? []
  const tierShortLabel = contest.has_custom_steps
    ? `${tierCfg?.shortLabel ?? contest.practice_tier_label ?? '自定义'}·自定义`
    : (tierCfg?.shortLabel ?? contest.practice_tier_label ?? tierKey)
  const myProgress = !isBefore ? (contest.my_progress ?? null) : null
  const participationText =
    myProgress?.participation_type === 'official'
      ? '正式赛'
      : myProgress?.participation_type === 'virtual'
        ? 'VP'
        : myProgress?.participation_type === 'upsolve'
          ? '补题'
          : '未参与'

  return (
    <div
      data-contest-key={contestKey}
      className={`apple-card group flex flex-col justify-between gap-4 p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_30px_rgba(0,0,0,0.07)] sm:flex-row sm:items-center sm:p-6 ${
        isHidden ? 'border-dashed border-amber-300/80 bg-amber-50/30 opacity-75' : ''
      }`}
    >
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex shrink-0 items-center rounded-lg px-2.5 py-0.5 text-xs font-bold tracking-tight ${meta.pillCls}`}
          >
            {meta.name}
          </span>

          {isCoding ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              进行中
            </span>
          ) : isBefore ? (
            <span className="inline-flex shrink-0 items-center rounded-full bg-[#0071E3]/10 px-2.5 py-0.5 text-xs font-semibold text-[#0071E3]">
              {formatCountdown(contest.start_time, nowMs)}
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#6E6E73]">
              已结束
            </span>
          )}

          {isHidden && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              <EyeOff className="h-3 w-3" />
              已隐藏
            </span>
          )}

          {practiceConfig.enabled && (
            isPracticeScored ? (
              <span
                title={`${contest.practice_tier_label ?? tierCfg?.label ?? '自定义规则'}：${formatTierStepsSummary(effectiveSteps)}`}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${
                  contest.has_custom_steps
                    ? 'bg-violet-50 text-violet-700 ring-violet-200/80'
                    : 'bg-emerald-50 text-emerald-700 ring-emerald-200/80'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {tierShortLabel}
              </span>
            ) : (
              <span
                title={
                  !inCurrentSeason
                    ? '开赛时间早于当前赛季开始时间，补题不计入本赛季练习分'
                    : contest.practice_enabled === false
                      ? '管理员已将本场设为不计练习分'
                      : '该赛种不在练习分统计范围内（如 AGC / 牛客多校 / 寒暑假营等）'
                }
                className="inline-flex shrink-0 items-center rounded-full bg-black/[0.04] px-2.5 py-0.5 text-xs font-medium text-[#86868B]"
              >
                {!inCurrentSeason ? '往季不计分' : '不计练习分'}
              </span>
            )
          )}

          {isBefore ? (
            <a
              href={contest.url}
              target="_blank"
              rel="noreferrer"
              className="text-lg font-semibold text-[#1D1D1F] transition-colors group-hover:text-[#0071E3] sm:text-xl"
            >
              {contest.title}
            </a>
          ) : (
            <Link
              to={detailPath}
              state={{ fromOnlineContests: true }}
              onClick={handleDetailClick}
              className="text-lg font-semibold text-[#1D1D1F] transition-colors group-hover:text-[#0071E3] sm:text-xl"
            >
              {contest.title}
            </Link>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-[#6E6E73] sm:text-base">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Calendar className="h-4 w-4 text-[#86868B]" />
            {formatContestDateTime(contest.start_time)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-4 w-4 text-[#86868B]" />
            {formatDuration(contest.duration_seconds)}
          </span>
          {!isBefore && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-4 w-4 text-[#86868B]" />
                {contest.standings_synced_at
                  ? `队内参赛 ${contest.participants_count} 人`
                  : '点开查看赛况'}
              </span>
              {contest.problems_count > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <ListChecks className="h-4 w-4 text-[#86868B]" />
                  {contest.problems_count} 题
                </span>
              )}
              {myProgress && (
                <span
                  title={
                    myProgress.participation_type === 'none'
                      ? `我的记录：暂未参赛或补题（0 / ${myProgress.total_count}）`
                      : `我的过题（${participationText}）：已通过 ${myProgress.solved_count} / ${myProgress.total_count} 题${
                          myProgress.has_merged_subproblems
                            ? `（子题合并后 ${myProgress.merged_slots} / ${myProgress.total_slots} 槽）`
                            : ''
                        }${myProgress.matched_label ? ` · 命中 ${myProgress.matched_label}` : ''}`
                  }
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                    myProgress.earned_points > 0
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                      : myProgress.solved_count > 0
                        ? 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/80'
                        : 'bg-black/[0.04] text-[#86868B]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    我的过题{' '}
                    <strong className="font-mono">
                      {myProgress.has_merged_subproblems
                        ? `${myProgress.merged_slots}/${myProgress.total_slots}`
                        : `${myProgress.solved_count}/${myProgress.total_count}`}
                    </strong>
                    {myProgress.has_merged_subproblems ? ' 槽' : ''}
                  </span>
                  {myProgress.earned_points > 0 && (
                    <span className="rounded-full bg-emerald-600 px-1.5 py-0.2 font-mono text-[11px] font-bold text-white">
                      +{formatHalfNumber(myProgress.earned_points)}
                    </span>
                  )}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {isAdmin && (
          <button
            type="button"
            disabled={togglingId === contest.id}
            onClick={() => onToggleHidden(contest)}
            title={isHidden ? '恢复在列表与首页展示' : '隐藏此比赛（不再在列表与首页展示）'}
            className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors disabled:opacity-50 ${
              isHidden
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                : 'border-black/[0.08] bg-white text-[#6E6E73] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600'
            }`}
          >
            {isHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {isHidden ? '恢复显示' : '隐藏'}
          </button>
        )}

        {isBefore ? (
          <a
            href={contest.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3] px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#0077ED]"
          >
            直达赛场
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : (
          <>
            <a
              href={contest.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/[0.08] bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08]"
            >
              直达赛场
              <ExternalLink className="h-3.5 w-3.5 text-[#6E6E73]" />
            </a>
            <Link
              to={detailPath}
              state={{ fromOnlineContests: true }}
              onClick={handleDetailClick}
              className="inline-flex h-10 items-center gap-1 rounded-full bg-[#0071E3] px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#0077ED]"
            >
              赛况矩阵
              <ChevronRight className="h-4 w-4" />
            </Link>
          </>
        )}
      </div>
    </div>
  )
}

export function OnlineContestsPage() {
  const { user, loading: authLoading } = useAuth()
  const location = useLocation()
  const navigationType = useNavigationType()
  const [initial] = useState(() => {
    const saved = readListState()
    return navigationType === 'POP' || location.state?.restoreOnlineContests || saved?.pendingRestore === true
      ? saved
      : null
  })
  const restore = useRef(initial)
  const [configLoaded, setConfigLoaded] = useState(false)
  const isAdmin = user?.role === 'admin'
  const [platform, setPlatform] = useState<PlatformFilter>(initial?.platform ?? '')
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>(initial?.phaseFilter ?? 'all')
  const [searchText, setSearchText] = useState(initial?.searchText ?? '')
  const [onlyScored, setOnlyScored] = useState(initial?.onlyScored === true)
  const [onlyCurrentSeason, setOnlyCurrentSeason] = useState(initial?.onlyCurrentSeason === true)
  const [practiceConfig, setPracticeConfig] = useState<PracticeRatingConfig>(() =>
    createDefaultPracticeConfig()
  )
  const [showHidden, setShowHidden] = useState(initial?.showHidden === true)
  const [upcomingDays, setUpcomingDays] = useState<number | null>(null)
  const [savingWindow, setSavingWindow] = useState(false)
  const [contests, setContests] = useState<OnlineContestSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [togglingId, setTogglingId] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const listRef = useRef<HTMLDivElement>(null)
  const previousTop = useRef<number | undefined>(undefined)
  const leavingForDetail = useRef(false)
  const filters = useMemo(() => ({
    platform, phaseFilter, searchText, onlyScored, onlyCurrentSeason, showHidden,
  }), [platform, phaseFilter, searchText, onlyScored, onlyCurrentSeason, showHidden])

  const handleOpenDetail = (contestKey: string) => {
    leavingForDetail.current = true
    saveListState({ ...filters, scrollY: window.scrollY, contestKey, pendingRestore: true })
  }

  useLayoutEffect(() => {
    return () => {
      if (!loading && !restore.current && !leavingForDetail.current) {
        saveListState({ ...filters, scrollY: window.scrollY, pendingRestore: false })
      }
    }
  }, [filters, loading])

  useLayoutEffect(() => {
    const top = previousTop.current
    previousTop.current = undefined
    if (top !== undefined && listRef.current) {
      window.scrollBy(0, listRef.current.getBoundingClientRect().top - top)
    }
  })

  useEffect(() => {
    api
      .getPracticeRatingConfig()
      .then((cfg) => setPracticeConfig(fromApiPracticeConfig(cfg)))
      .catch(() => {})
      .finally(() => setConfigLoaded(true))
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const includeHidden = isAdmin && showHidden
  const requestId = useRef(0)
  const loadContests = useCallback(async ({ silent = false } = {}) => {
    const id = ++requestId.current
    if (!silent) setLoading(true)
    setError(null)
    try {
      const [list, settings] = await Promise.all([
        api.listOnlineContests({
          platform: platform || undefined,
          include_hidden: includeHidden,
          current_season_only: onlyCurrentSeason,
          limit: 300,
        }),
        api.getOnlineContestSettings().catch(() => ({ upcoming_days: null })),
      ])
      if (id !== requestId.current) return
      setContests(list)
      setUpcomingDays(settings.upcoming_days)
    } catch (e) {
      if (id !== requestId.current) return
      setError(e instanceof Error ? e.message : '加载在线比赛失败')
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [platform, includeHidden, onlyCurrentSeason])

  const waitingForRole = showHidden && authLoading
  const latestLoad = useRef(loadContests)
  useEffect(() => {
    latestLoad.current = loadContests
    if (!waitingForRole) void loadContests()
  }, [loadContests, waitingForRole])

  useEffect(() => {
    const saved = restore.current
    if (!saved || loading || waitingForRole || !configLoaded || error) return
    const frame = requestAnimationFrame(() => {
      if (Number.isFinite(saved.scrollY) && saved.scrollY >= 0) {
        window.scrollTo({ top: saved.scrollY, behavior: 'auto' })
      } else if (saved.contestKey) {
        document.querySelector(`[data-contest-key="${CSS.escape(saved.contestKey)}"]`)
          ?.scrollIntoView({ block: 'center', behavior: 'auto' })
      }
      restore.current = null
      saveListState({ ...saved, pendingRestore: false })
    })
    return () => cancelAnimationFrame(frame)
  }, [loading, waitingForRole, configLoaded, error])

  const handleSync = async () => {
    setSyncing(true)
    setNotice(null)
    setError(null)
    try {
      await api.adminSyncOnlineContests()
      setNotice('已触发 Codeforces、AtCoder 与牛客近期赛程同步！')
      await latestLoad.current({ silent: contests.length > 0 })
    } catch (e) {
      setError(e instanceof Error ? e.message : '同步赛程失败')
    } finally {
      setSyncing(false)
    }
  }

  const handleToggleHidden = async (contest: OnlineContestSummary) => {
    const nextHidden = !contest.is_hidden
    previousTop.current = listRef.current?.getBoundingClientRect().top
    setTogglingId(contest.id)
    setError(null)
    setNotice(null)
    try {
      await api.adminSetOnlineContestHidden(contest.id, nextHidden)
      previousTop.current = listRef.current?.getBoundingClientRect().top
      setContests((current) => !showHidden && nextHidden
        ? current.filter((item) => item.id !== contest.id)
        : current.map((item) => item.id === contest.id ? { ...item, is_hidden: nextHidden } : item)
      )
      setNotice(
        nextHidden
          ? `已隐藏「${contest.title}」，该比赛将不再展示在在线比赛列表与首页「近期比赛」中`
          : `已恢复显示「${contest.title}」`
      )
      await latestLoad.current({ silent: true })
    } catch (e) {
      previousTop.current = listRef.current?.getBoundingClientRect().top
      setError(e instanceof Error ? e.message : '更新比赛显示状态失败')
    } finally {
      setTogglingId(null)
    }
  }

  const handleUpdateUpcomingDays = async (days: number | null) => {
    setSavingWindow(true)
    setError(null)
    setNotice(null)
    try {
      const res = await api.adminUpdateOnlineContestSettings(days)
      setUpcomingDays(res.upcoming_days)
      setNotice(
        res.upcoming_days != null
          ? `已设置即将开始的比赛仅展示未来 ${res.upcoming_days} 天内`
          : '已取消天数限制，展示全部即将开始的比赛'
      )
      await latestLoad.current({ silent: contests.length > 0 })
    } catch (e) {
      setError(e instanceof Error ? e.message : '更新显示天数失败')
    } finally {
      setSavingWindow(false)
    }
  }

  const filteredContests = useMemo(() => {
    const kw = searchText.trim().toLowerCase()
    const seasonStartMs = practiceConfig.seasonStartAt
      ? new Date(`${practiceConfig.seasonStartAt}:00+08:00`).getTime()
      : 0
    return contests.filter((c) => {
      if (kw && !c.title.toLowerCase().includes(kw) && !c.external_id.toLowerCase().includes(kw)) {
        return false
      }
      const inSeason = !seasonStartMs || new Date(c.start_time).getTime() >= seasonStartMs
      if (onlyCurrentSeason && c.phase === 'FINISHED' && !inSeason) {
        return false
      }
      if (onlyScored) {
        const eligible =
          c.is_practice_eligible !== undefined
            ? c.is_practice_eligible
            : Boolean(
                inSeason &&
                  (() => {
                    const key = classifyOnlineContest(c.platform, c.external_id, c.title)
                    return key && practiceConfig.tiers[key]?.enabled
                  })()
              )
        if (!eligible) return false
      }
      return true
    })
  }, [contests, searchText, onlyScored, onlyCurrentSeason, practiceConfig])

  const upcomingList = useMemo(
    () =>
      filteredContests
        .filter((c) => c.phase === 'CODING' || c.phase === 'BEFORE')
        .sort((a, b) => {
          if (a.phase === 'CODING' && b.phase !== 'CODING') return -1
          if (b.phase === 'CODING' && a.phase !== 'CODING') return 1
          return new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
        }),
    [filteredContests]
  )

  const finishedList = useMemo(
    () =>
      filteredContests
        .filter((c) => c.phase === 'FINISHED')
        .sort((a, b) => new Date(b.start_time).getTime() - new Date(a.start_time).getTime()),
    [filteredContests]
  )

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">
            在线比赛
          </h1>
          <p className="mt-2 text-base text-[#6E6E73] sm:text-lg">
            聚合 Codeforces、AtCoder 与牛客近期线上赛；点击直达官方赛场，或查看队内每题过题详情与相对排名
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="即将开始比赛显示天数"
              disabled={savingWindow}
              value={upcomingDays != null ? String(upcomingDays) : ''}
              onChange={(e) => {
                const v = e.target.value
                void handleUpdateUpcomingDays(v ? Number(v) : null)
              }}
              className="h-11 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#1D1D1F] shadow-xs focus:border-[#0071E3] focus:outline-none disabled:opacity-50"
            >
              <option value="">未开始范围：不限</option>
              <option value="3">未开始范围：未来 3 天</option>
              <option value="7">未开始范围：未来 7 天</option>
              <option value="14">未开始范围：未来 14 天</option>
              <option value="30">未开始范围：未来 30 天</option>
              {upcomingDays != null && ![3, 7, 14, 30].includes(upcomingDays) && (
                <option value={String(upcomingDays)}>未开始范围：未来 {upcomingDays} 天</option>
              )}
            </select>
            <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#424245] shadow-xs transition-colors hover:bg-black/[0.02]">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-[#0071E3]"
              />
              显示已隐藏比赛
            </label>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-black/10 bg-white px-5 text-base font-medium text-[#1D1D1F] shadow-xs transition-colors hover:bg-black/[0.03] disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? '同步中...' : '同步最新赛程'}
            </button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-black/[0.06] bg-white/90 p-1.5 shadow-xs">
          {(
            [
              { id: '', label: '全部平台' },
              { id: 'codeforces', label: 'Codeforces' },
              { id: 'atcoder', label: 'AtCoder' },
              { id: 'nowcoder', label: '牛客' },
            ] as const
          ).map((item) => (
            <button
              key={item.id || 'all'}
              type="button"
              onClick={() => setPlatform(item.id)}
              className={`rounded-xl px-4 py-1.5 text-sm font-medium transition-all ${
                platform === item.id
                  ? 'bg-[#1D1D1F] text-white shadow-xs'
                  : 'text-[#424245] hover:bg-black/[0.05] hover:text-[#1D1D1F]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-full bg-black/[0.06] p-1">
          {(
            [
              { id: 'all', label: `全部 (${filteredContests.length})` },
              { id: 'upcoming', label: `即将开始 / 进行中 (${upcomingList.length})` },
              { id: 'finished', label: `已结束 (${finishedList.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPhaseFilter(tab.id)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                phaseFilter === tab.id
                  ? 'bg-white text-[#1D1D1F] shadow-xs'
                  : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Practice sync info & search bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-black/[0.06] bg-white/90 p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索比赛名或编号..."
              className="h-10 w-full rounded-xl border border-black/[0.08] bg-[#FAFAFC] pl-9 pr-8 text-sm text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-[#86868B] hover:bg-black/[0.06]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-black/[0.08] bg-[#FAFAFC] px-3.5 text-sm font-medium text-[#424245] hover:bg-black/[0.03]">
            <input
              type="checkbox"
              checked={onlyScored}
              onChange={(e) => setOnlyScored(e.target.checked)}
              className="h-4 w-4 accent-[#0071E3]"
            />
            仅看计练习分赛种
          </label>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-black/[0.08] bg-[#FAFAFC] px-3.5 text-sm font-medium text-[#424245] hover:bg-black/[0.03]">
            <input
              type="checkbox"
              checked={onlyCurrentSeason}
              onChange={(e) => setOnlyCurrentSeason(e.target.checked)}
              className="h-4 w-4 accent-[#0071E3]"
            />
            仅看本赛季开始后
          </label>
        </div>
      </div>

      {notice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-base text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-base text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="apple-card p-16 text-center text-base text-[#86868B]">
          正在加载在线比赛列表...
        </div>
      ) : contests.length === 0 ? (
        <div className="apple-card p-16 text-center text-base text-[#86868B]">
          暂无同步到的在线比赛记录{isAdmin ? '，可点击右上角「同步最新赛程」拉取' : ''}
        </div>
      ) : (
        <div ref={listRef} className="space-y-8">
          {(phaseFilter === 'all' || phaseFilter === 'upcoming') && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold text-[#1D1D1F]">
                  <span>即将开始与进行中</span>
                  <span className="text-base font-normal text-[#6E6E73]">
                    {upcomingList.length} 场
                  </span>
                  {upcomingDays != null && (
                    <span className="rounded-full bg-[#0071E3]/10 px-2.5 py-0.5 text-xs font-semibold text-[#0071E3]">
                      仅显示未来 {upcomingDays} 天内
                    </span>
                  )}
                </h2>
              </div>
              {upcomingList.length === 0 ? (
                <div className="apple-card p-8 text-center text-base text-[#86868B]">
                  当前筛选条件下暂无即将开始的比赛
                </div>
              ) : (
                <div className="grid gap-3.5">
                  {upcomingList.map((c) => (
                    <ContestRowCard
                      key={`${c.platform}-${c.external_id}`}
                      contest={c}
                      nowMs={nowMs}
                      isAdmin={isAdmin}
                      togglingId={togglingId}
                      onToggleHidden={handleToggleHidden}
                      onOpenDetail={handleOpenDetail}
                      practiceConfig={practiceConfig}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {(phaseFilter === 'all' || phaseFilter === 'finished') && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-semibold text-[#1D1D1F]">
                  近期已结束
                  <span className="ml-2 text-base font-normal text-[#6E6E73]">
                    {finishedList.length} 场
                  </span>
                </h2>
              </div>
              {finishedList.length === 0 ? (
                <div className="apple-card p-8 text-center text-base text-[#86868B]">
                  当前筛选条件下暂无已结束的比赛
                </div>
              ) : (
                <div className="grid gap-3.5">
                  {finishedList.map((c) => (
                    <ContestRowCard
                      key={`${c.platform}-${c.external_id}`}
                      contest={c}
                      nowMs={nowMs}
                      isAdmin={isAdmin}
                      togglingId={togglingId}
                      onToggleHidden={handleToggleHidden}
                      onOpenDetail={handleOpenDetail}
                      practiceConfig={practiceConfig}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}
