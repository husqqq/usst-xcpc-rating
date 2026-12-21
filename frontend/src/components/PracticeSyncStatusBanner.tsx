import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { api } from '../api/client'
import type { PracticeSyncJobOut } from '../types'
import { formatHalfNumber } from '../utils/practiceRating'

const PLATFORM_LABELS: Record<string, { label: string; cls: string }> = {
  codeforces: { label: 'CF', cls: 'bg-blue-50 text-[#0071E3] ring-1 ring-blue-200/80' },
  atcoder: { label: 'AtCoder', cls: 'bg-slate-100 text-[#1D1D1F] ring-1 ring-black/[0.08]' },
  hydro: {label:'USSTOJ',cls:'bg-amber-50 text-amber-800'},
  nowcoder: { label: '牛客', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80' },
}

export function isPracticeSyncActive(job: PracticeSyncJobOut | null): boolean {
  return job?.status === 'queued' || job?.status === 'running'
}

export function usePracticeSyncJob(options: {
  enabled: boolean
  onCompleted?: (job: PracticeSyncJobOut) => void
}) {
  const { enabled, onCompleted } = options
  const [job, setJob] = useState<PracticeSyncJobOut | null>(null)
  const [triggering, setTriggering] = useState(false)
  const [triggerError, setTriggerError] = useState<string | null>(null)
  const onCompletedRef = useRef(onCompleted)
  onCompletedRef.current = onCompleted
  const prevStatusRef = useRef<PracticeSyncJobOut['status'] | null>(null)

  const applyJob = useCallback((next: PracticeSyncJobOut) => {
    const prevStatus = prevStatusRef.current
    prevStatusRef.current = next.status
    setJob(next)
    if (
      (prevStatus === 'queued' || prevStatus === 'running') &&
      next.status === 'completed'
    ) {
      onCompletedRef.current?.(next)
    }
  }, [])

  const fetchStatus = useCallback(async () => {
    if (!enabled) return null
    try {
      const status = await api.getPracticeSyncStatus()
      applyJob(status)
      return status
    } catch {
      return null
    }
  }, [enabled, applyJob])

  useEffect(() => {
    if (!enabled) return
    void fetchStatus()
  }, [enabled, fetchStatus])

  const active = isPracticeSyncActive(job)

  useEffect(() => {
    if (!enabled || !active) return
    const timer = window.setInterval(() => {
      void fetchStatus()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [enabled, active, fetchStatus])

  const triggerSync = useCallback(
    async (platforms?: string[]) => {
      setTriggerError(null)
      setTriggering(true)
      try {
        const next = await api.triggerPracticeSync(platforms)
        applyJob(next)
        return next
      } catch (err) {
        setTriggerError(err instanceof Error ? err.message : '触发本赛季练习分同步失败')
        return null
      } finally {
        setTriggering(false)
      }
    },
    [applyJob]
  )

  return {
    job,
    active,
    triggering,
    triggerError,
    setTriggerError,
    fetchStatus,
    triggerSync,
  }
}

export function PracticeSyncStatusBanner({
  job,
  triggerError,
  onRetry,
  retrying = false,
  profileLink,
}: {
  job: PracticeSyncJobOut | null
  triggerError?: string | null
  onRetry?: () => void
  retrying?: boolean
  profileLink?: string
}) {
  if (triggerError) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{triggerError}</span>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100/60 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
            重试
          </button>
        )}
      </div>
    )
  }

  if (!job || job.status === 'idle') return null

  const platforms = job.platforms ?? []
  const total = Math.max(0, job.total_contests ?? 0)
  const processed = Math.min(total, Math.max(0, job.processed_contests ?? 0))
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0

  if (job.status === 'queued' || job.status === 'running') {
    const currentBadge = job.current_platform ? PLATFORM_LABELS[job.current_platform] : null
    return (
      <div className="space-y-3 rounded-2xl border border-[#0071E3]/20 bg-[#0071E3]/[0.04] px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-[#0071E3]" />
            <span className="text-sm font-semibold text-[#1D1D1F]">
              {job.status === 'queued'
                ? '已加入队列，准备回溯本赛季在线比赛记录…'
                : '正在同步本赛季历史比赛过题数并重算练习分…'}
            </span>
            {platforms.map((p) => {
              const badge = PLATFORM_LABELS[p]
              return badge ? (
                <span
                  key={p}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                >
                  {badge.label}
                </span>
              ) : null
            })}
          </div>
          <span className="font-mono text-xs font-semibold text-[#0071E3] tabular-nums">
            {total > 0 ? `${processed} / ${total} 场 (${pct}%)` : '拉取提交记录中…'}
          </span>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.07]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#0071E3] to-[#2997FF] transition-all duration-300"
            style={{ width: `${total > 0 ? Math.max(4, pct) : 15}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
          <div className="flex min-w-0 items-center gap-1.5">
            {currentBadge && (
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${currentBadge.cls}`}>
                {currentBadge.label}
              </span>
            )}
            <span className="truncate">
              {job.current_contest_title
                ? `正在检查：${job.current_contest_title}`
                : job.message || '后台慢速防限流同步中，可放心离开本页面'}
            </span>
          </div>
          <span className="shrink-0 tabular-nums">
            已匹配 <strong className="text-[#1D1D1F]">{job.matched_contests}</strong> 场
            {job.failed_contests > 0 ? ` · 跳过 ${job.failed_contests} 场` : ''}
          </span>
        </div>
      </div>
    )
  }

  if (job.status === 'completed') {
    const before = job.practice_rating_before
    const after = job.practice_rating_after
    const delta =
      before !== null && after !== null ? Math.round((after - before) * 10) / 10 : null

    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-800">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span className="font-medium">
            本赛季练习分同步完成：共检查 {total} 场，匹配 {job.matched_contests} 场
            {job.failed_contests > 0 ? `（${job.failed_contests} 场因网络跳过）` : ''}
          </span>
          {before !== null && after !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200/80 tabular-nums">
              <Sparkles className="h-3 w-3" />
              练习分 {formatHalfNumber(before)} → {formatHalfNumber(after)}
              {delta !== null && delta !== 0 && (
                <span>({delta > 0 ? `+${formatHalfNumber(delta)}` : formatHalfNumber(delta)})</span>
              )}
            </span>
          )}
        </div>
        {profileLink && (
          <Link
            to={profileLink}
            className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 transition-colors hover:bg-emerald-100/60"
          >
            查看练习分明细 →
          </Link>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{job.error || job.message || '本赛季练习分同步失败，请稍后重试'}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100/60 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
          重新同步
        </button>
      )}
    </div>
  )
}
