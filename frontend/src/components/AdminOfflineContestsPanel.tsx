import React, { useCallback, useEffect, useState } from 'react'
import { CalendarClock, ExternalLink, MapPin, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { api } from '../api/client'
import { safeHttpUrl } from '../utils/safeHttpUrl'
import type { OfflineContestOut } from '../types'

interface AdminOfflineContestsPanelProps {
  onFlash: (msg: string) => void
  onError: (msg: string) => void
}

function toLocalInputValue(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const inputCls =
  'h-11 w-full rounded-2xl border border-black/12 bg-[#FAFAFC] px-4 text-base text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none'

export function AdminOfflineContestsPanel({ onFlash, onError }: AdminOfflineContestsPanelProps) {
  const [items, setItems] = useState<OfflineContestOut[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [syncingOnline, setSyncingOnline] = useState(false)
  const [upcomingDays, setUpcomingDays] = useState<number | null>(null)
  const [upcomingDaysDraft, setUpcomingDaysDraft] = useState('')
  const [savingWindow, setSavingWindow] = useState(false)

  const [editingId, setEditingId] = useState<number | null>(null)
  const [title, setTitle] = useState('')
  const [startTime, setStartTime] = useState(() => {
    const next = new Date(Date.now() + 2 * 24 * 3600 * 1000)
    next.setHours(13, 30, 0, 0)
    return toLocalInputValue(next.toISOString())
  })
  const [durationMinutes, setDurationMinutes] = useState('180')
  const [location, setLocation] = useState('')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const [list, settings] = await Promise.all([
        api.adminListOfflineContests(),
        api.getOnlineContestSettings(),
      ])
      setItems(list)
      setUpcomingDays(settings.upcoming_days)
      setUpcomingDaysDraft(settings.upcoming_days != null ? String(settings.upcoming_days) : '')
    } catch (e) {
      onError(e instanceof Error ? e.message : '加载线下近期比赛失败')
    } finally {
      setLoading(false)
    }
  }, [onError])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const resetForm = () => {
    setEditingId(null)
    setTitle('')
    const next = new Date(Date.now() + 2 * 24 * 3600 * 1000)
    next.setHours(13, 30, 0, 0)
    setStartTime(toLocalInputValue(next.toISOString()))
    setDurationMinutes('180')
    setLocation('')
    setUrl('')
    setNote('')
  }

  const startEdit = (item: OfflineContestOut) => {
    setEditingId(item.id)
    setTitle(item.title)
    setStartTime(toLocalInputValue(item.start_time))
    setDurationMinutes(String(item.duration_minutes))
    setLocation(item.location ?? '')
    setUrl(item.url ?? '')
    setNote(item.note ?? '')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !startTime) return
    const mins = Math.max(10, Number(durationMinutes) || 180)
    const payload = {
      title: title.trim(),
      start_time: new Date(startTime).toISOString(),
      duration_minutes: mins,
      location: location.trim() || null,
      url: url.trim() || null,
      note: note.trim() || null,
    }

    setBusy(true)
    try {
      if (editingId !== null) {
        await api.adminUpdateOfflineContest(editingId, payload)
        onFlash(`已更新线下赛「${payload.title}」，首页「近期比赛」卡片将实时生效`)
      } else {
        await api.adminCreateOfflineContest(payload)
        onFlash(`已发布线下赛「${payload.title}」，将优先展示在首页「近期比赛」前 3 条中`)
      }
      resetForm()
      await loadList()
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存线下比赛失败')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (item: OfflineContestOut) => {
    if (!window.confirm(`确定删除线下近期比赛「${item.title}」吗？`)) return
    setBusy(true)
    try {
      await api.adminDeleteOfflineContest(item.id)
      if (editingId === item.id) resetForm()
      onFlash(`已删除线下赛「${item.title}」`)
      await loadList()
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  const handleSyncOnline = async () => {
    setSyncingOnline(true)
    try {
      await api.adminSyncOnlineContests()
      onFlash('已同步 Codeforces、AtCoder 与牛客近期线上赛赛程！')
    } catch (err) {
      onError(err instanceof Error ? err.message : '同步线上赛程失败')
    } finally {
      setSyncingOnline(false)
    }
  }

  const handleSaveUpcomingDays = async (days: number | null) => {
    setSavingWindow(true)
    try {
      const res = await api.adminUpdateOnlineContestSettings(days)
      setUpcomingDays(res.upcoming_days)
      setUpcomingDaysDraft(res.upcoming_days != null ? String(res.upcoming_days) : '')
      onFlash(
        res.upcoming_days != null
          ? `已设置即将开始的线上赛仅显示未来 ${res.upcoming_days} 天内（在线比赛列表与首页同步生效）`
          : '已取消天数限制，展示全部即将开始的线上赛'
      )
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存显示天数设置失败')
    } finally {
      setSavingWindow(false)
    }
  }

  return (
    <section className="apple-card space-y-5 p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-[#0071E3]" />
            <h2 className="text-xl font-semibold text-[#1D1D1F]">首页近期比赛与线下赛发布</h2>
          </div>
          <p className="mt-1 text-sm text-[#6E6E73]">
            首页右上角「近期比赛」最多展示 3 条：此处发布的未结束线下赛优先展示，剩余空位自动由 CF / AtCoder / 牛客最近线上赛补齐
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncOnline}
          disabled={syncingOnline}
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${syncingOnline ? 'animate-spin' : ''}`} />
          {syncingOnline ? '同步中...' : '同步线上赛程（CF/ATC/牛客）'}
        </button>
      </div>

      {/* Upcoming Online Contests Day Window Setting */}
      <div className="flex flex-col gap-3 rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-sm font-semibold text-[#1D1D1F]">
            即将开始的线上赛显示范围
            <span className="ml-2 rounded-full bg-[#0071E3]/10 px-2.5 py-0.5 text-xs font-semibold text-[#0071E3]">
              {upcomingDays != null ? `未来 ${upcomingDays} 天内` : '不限'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#6E6E73]">
            控制「在线比赛」列表与首页「近期比赛」只展示未来 X 天内开赛的线上赛（进行中与已结束不受影响）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {([null, 3, 7, 14, 30] as const).map((preset) => {
            const active = upcomingDays === preset
            return (
              <button
                key={preset ?? 'all'}
                type="button"
                disabled={savingWindow}
                onClick={() => void handleSaveUpcomingDays(preset)}
                className={`h-9 rounded-full px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
                  active
                    ? 'bg-[#1D1D1F] text-white shadow-xs'
                    : 'border border-black/10 bg-white text-[#424245] hover:bg-black/[0.05]'
                }`}
              >
                {preset === null ? '不限' : `${preset} 天内`}
              </button>
            )
          })}

          <form
            onSubmit={(e) => {
              e.preventDefault()
              const raw = upcomingDaysDraft.trim()
              if (!raw) {
                void handleSaveUpcomingDays(null)
                return
              }
              const parsed = Number(raw)
              if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) {
                onError('请输入 0–365 之间的整数天数（0 或留空表示不限）')
                return
              }
              void handleSaveUpcomingDays(parsed === 0 ? null : parsed)
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="number"
              min={0}
              max={365}
              value={upcomingDaysDraft}
              onChange={(e) => setUpcomingDaysDraft(e.target.value)}
              placeholder="自定义天数"
              aria-label="自定义显示天数"
              className="h-9 w-24 rounded-full border border-black/12 bg-white px-3 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none"
            />
            <button
              type="submit"
              disabled={savingWindow}
              className="h-9 rounded-full bg-[#0071E3] px-3.5 text-xs font-medium text-white hover:bg-[#0077ED] disabled:opacity-50"
            >
              保存
            </button>
          </form>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl bg-[#F5F5F7]/70 p-5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-[#1D1D1F]">
            {editingId !== null ? '编辑线下赛预告' : '发布新线下赛预告'}
          </span>
          {editingId !== null && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#6E6E73] hover:text-[#1D1D1F]"
            >
              <X className="h-3.5 w-3.5" />
              取消编辑
            </button>
          )}
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#6E6E73]">比赛名称 *</label>
            <input
              required
              type="text"
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如 2026 秋季线下模拟赛 #5"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#6E6E73]">开赛时间 *</label>
            <input
              required
              type="datetime-local"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#6E6E73]">时长（分钟）</label>
            <input
              type="number"
              min={10}
              max={1440}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#6E6E73]">比赛地点</label>
            <input
              type="text"
              maxLength={255}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="如 计算中心 302 机房"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#6E6E73]">直达链接（可选）</label>
            <input
              type="url"
              maxLength={512}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#6E6E73]">备注（可选）</label>
            <input
              type="text"
              maxLength={512}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="如 3 人组队 / 携带纸质模板"
              className={inputCls}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || !title.trim() || !startTime}
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3] px-5 text-sm font-medium text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          {editingId !== null ? '保存修改' : '发布线下赛'}
        </button>
      </form>

      {loading ? (
        <div className="py-4 text-center text-sm text-[#86868B]">正在加载线下赛列表...</div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/10 py-6 text-center text-sm text-[#86868B]">
          暂未发布线下近期比赛（首页「近期比赛」当前将自动展示最近 3 场线上赛）
        </div>
      ) : (
        <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.08]">
          {items.map((item) => {
            const link = safeHttpUrl(item.url)
            const endMs = new Date(item.start_time).getTime() + item.duration_minutes * 60000
            const isPast = endMs < Date.now()
            return (
              <div
                key={item.id}
                className={`flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center ${
                  isPast ? 'bg-slate-50/70 opacity-70' : 'bg-white'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-700">
                      线下赛
                    </span>
                    <span className="font-semibold text-[#1D1D1F]">{item.title}</span>
                    {isPast && (
                      <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-xs text-[#6E6E73]">
                        已结束（首页不展示）
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#6E6E73]">
                    <span className="tabular-nums">
                      {new Date(item.start_time).toLocaleString('zh-CN')} · {item.duration_minutes} 分钟
                    </span>
                    {item.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-[#86868B]" />
                        {item.location}
                      </span>
                    )}
                    {link && (
                      <a
                        href={link}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#0071E3] hover:underline"
                      >
                        链接
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {item.note && <span className="text-[#86868B]">{item.note}</span>}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startEdit(item)}
                    className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-xs font-medium text-[#0071E3] hover:bg-[#0071E3]/10"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(item)}
                    className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
