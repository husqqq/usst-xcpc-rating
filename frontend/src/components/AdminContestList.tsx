import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { CheckSquare, Pencil, RefreshCw, Trash2, UserPlus, Users } from 'lucide-react'
import { api } from '../api/client'
import type {
  AdminContestRosterResponse,
  AdminMember,
  AdminSeasonBackfillsResponse,
  ContestSummary,
  SeasonOut,
} from '../types'

interface Props {
  seasons: SeasonOut[]
  users: AdminMember[]
  busy: boolean
  refreshKey?: number
  onDelete: (contest: ContestSummary) => void
  onReplayQueued?: () => void
}

export function AdminContestList({
  seasons,
  users,
  busy,
  refreshKey = 0,
  onDelete,
  onReplayQueued,
}: Props) {
  const [seasonId, setSeasonId] = useState<number>()
  const season = seasons.find((s) => s.id === seasonId) ?? seasons.find((s) => s.is_current)
  const [contests, setContests] = useState<ContestSummary[]>([])
  const [backfills, setBackfills] = useState<AdminSeasonBackfillsResponse | null>(null)
  const [selectedBackfillSids, setSelectedBackfillSids] = useState<string[]>([])
  const [backfillSaving, setBackfillSaving] = useState(false)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')

  // Edit contest settings (weight & rated/unrated) dialog state
  const [editing, setEditing] = useState<ContestSummary | null>(null)
  const [draft, setDraft] = useState('')
  const [draftIsRated, setDraftIsRated] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const weight = Number(draft)
  const valid = Number.isFinite(weight) && weight >= 0.1 && weight <= 5
  const hasSettingsChange =
    editing !== null && (weight !== editing.weight || draftIsRated !== editing.is_rated)

  // Per-contest roster management dialog state (keyed by row_key)
  const [rosterContest, setRosterContest] = useState<ContestSummary | null>(null)
  const [rosterData, setRosterData] = useState<AdminContestRosterResponse | null>(null)
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterError, setRosterError] = useState('')
  const [rosterSaving, setRosterSaving] = useState(false)
  const [rosterIncluded, setRosterIncluded] = useState<Record<string, boolean>>({})
  const [rosterBoundSid, setRosterBoundSid] = useState<Record<string, string>>({})
  const [rosterRated, setRosterRated] = useState<Record<string, boolean>>({})
  const rosterDialog = useRef<HTMLDialogElement>(null)

  const userBySid = useMemo(() => new Map(users.map((u) => [u.student_id, u])), [users])

  const fetchSeasonData = useCallback(async (targetSeasonId: number) => {
    setLoading(true)
    setLoadError('')
    try {
      const [list, pending] = await Promise.all([
        api.listContests(targetSeasonId),
        api.adminGetSeasonPendingBackfills(targetSeasonId).catch(() => null),
      ])
      setContests(list)
      setBackfills(pending)
      setSelectedBackfillSids((prev) => {
        if (!pending) return []
        const validSet = new Set(pending.members.map((m) => m.student_id))
        const kept = prev.filter((sid) => validSet.has(sid))
        return kept.length > 0 ? kept : pending.members.map((m) => m.student_id)
      })
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载比赛失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!season) return
    setNotice('')
    void fetchSeasonData(season.id)
  }, [season?.id, refreshKey, fetchSeasonData])

  function edit(contest: ContestSummary) {
    setNotice('')
    setSaveError('')
    setDraft(String(contest.weight))
    setDraftIsRated(contest.is_rated)
    setEditing(contest)
  }

  useEffect(() => {
    if (editing) dialog.current?.showModal()
  }, [editing])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!editing || saving || busy || !valid || !hasSettingsChange) return
    setSaving(true)
    setSaveError('')
    try {
      const updated = await api.adminUpdateContest(editing.id, {
        weight,
        is_rated: draftIsRated,
      })
      setContests((list) => list.map((c) => (c.id === updated.id ? updated : c)))
      const changes: string[] = []
      if (updated.is_rated !== editing.is_rated) {
        changes.push(updated.is_rated ? '已改为计分（Rated）' : '已设为 Unrated（不计分）')
      }
      if (updated.weight !== editing.weight) {
        changes.push(`权重从 ${editing.weight} 改为 ${updated.weight}`)
      }
      setNotice(`「${updated.title}」${changes.join('，')}，所属赛季 Rating 已提交后台重算。`)
      onReplayQueued?.()
      dialog.current?.close()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  async function openRoster(contest: ContestSummary) {
    setNotice('')
    setRosterError('')
    setRosterData(null)
    setRosterContest(contest)
    setRosterLoading(true)
    try {
      const data = await api.adminGetContestRoster(contest.id)
      setRosterData(data)
      const inc: Record<string, boolean> = {}
      const bound: Record<string, string> = {}
      const rated: Record<string, boolean> = {}
      for (const row of data.rows) {
        const sid = row.bound_student_id ?? (row.matched_user ? row.student_id : null) ?? ''
        inc[row.row_key] = row.included
        bound[row.row_key] = sid
        rated[row.row_key] = row.is_rated
      }
      setRosterIncluded(inc)
      setRosterBoundSid(bound)
      setRosterRated(rated)
    } catch (e) {
      setRosterError(e instanceof Error ? e.message : '加载比赛原始名单失败')
    } finally {
      setRosterLoading(false)
    }
  }

  useEffect(() => {
    if (rosterContest) rosterDialog.current?.showModal()
  }, [rosterContest])

  async function saveRoster(e: FormEvent) {
    e.preventDefault()
    if (!rosterContest || !rosterData || rosterSaving || busy) return
    setRosterSaving(true)
    setRosterError('')
    try {
      const assignments = rosterData.rows
        .filter((r) => Boolean(rosterIncluded[r.row_key]) && Boolean(rosterBoundSid[r.row_key]))
        .map((r) => ({
          row_key: r.row_key,
          student_id: rosterBoundSid[r.row_key],
          is_rated: Boolean(rosterRated[r.row_key]),
        }))

      const seenSids = new Set<string>()
      for (const a of assignments) {
        if (seenSids.has(a.student_id)) {
          throw new Error(`同一场比赛不能将多行绑定到同一学号 ${a.student_id}`)
        }
        seenSids.add(a.student_id)
      }

      const updated = await api.adminUpdateContestRoster(rosterContest.id, { assignments })
      setContests((list) => list.map((c) => (c.id === updated.id ? updated : c)))
      setNotice(
        `已更新「${updated.title}」参赛名单（当前 ${updated.participants_count} 人），所属赛季 Rating 已提交后台全量重算。`
      )
      rosterDialog.current?.close()
      if (season) {
        await fetchSeasonData(season.id)
      }
      onReplayQueued?.()
    } catch (e) {
      setRosterError(e instanceof Error ? e.message : '保存名单失败')
    } finally {
      setRosterSaving(false)
    }
  }

  const toggleBackfillSid = (sid: string) => {
    setSelectedBackfillSids((prev) =>
      prev.includes(sid) ? prev.filter((id) => id !== sid) : [...prev, sid]
    )
  }

  const handleBackfillSelected = async () => {
    if (!season || backfillSaving || busy || selectedBackfillSids.length === 0) return
    setBackfillSaving(true)
    setNotice('')
    setLoadError('')
    try {
      const res = await api.adminBackfillSeasonMembers(season.id, selectedBackfillSids)
      setNotice(
        `已为 ${selectedBackfillSids.length} 名队员补录 ${res.added_entries_count} 条历史参赛记录（涉及 ${res.updated_contests_count} 场比赛）` +
          (res.replay_queued ? '，本赛季 Rating 已提交后台全量重算。' : '。')
      )
      await fetchSeasonData(season.id)
      onReplayQueued?.()
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '补录失败，请重试')
    } finally {
      setBackfillSaving(false)
    }
  }

  const pendingMembers = backfills?.members ?? []
  const pendingCounts = backfills?.contest_pending_counts ?? {}
  const ambiguousCounts = backfills?.contest_ambiguous_counts ?? {}

  const rosterUsedSids = useMemo(() => {
    const map = new Map<string, string>()
    for (const [rk, sid] of Object.entries(rosterBoundSid)) {
      if (sid && rosterIncluded[rk]) map.set(sid, rk)
    }
    return map
  }, [rosterBoundSid, rosterIncluded])

  const rosterPendingCount =
    rosterData?.rows.filter((r) => Boolean(rosterBoundSid[r.row_key]) && !rosterIncluded[r.row_key])
      .length ?? 0

  const rosterInactiveIncluded = useMemo(() => {
    if (!rosterData) return []
    return rosterData.rows
      .filter((r) => rosterIncluded[r.row_key] && rosterBoundSid[r.row_key])
      .map((r) => {
        const sid = rosterBoundSid[r.row_key]
        const u = userBySid.get(sid)
        if (u) return u.is_active ? null : u
        return r.user_is_active === false
          ? { student_id: sid, display_name: r.matched_display_name || sid, is_active: false }
          : null
      })
      .filter((x): x is { student_id: string; display_name: string; is_active: boolean } => x !== null)
  }, [rosterData, rosterIncluded, rosterBoundSid, userBySid])

  return (
    <section className="apple-card overflow-hidden" aria-label="已录入比赛">
      <div className="flex flex-col gap-3 border-b border-black/[0.06] p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <h2 className="text-xl font-semibold">已录入比赛</h2>
          <p className="mt-1 text-sm text-[#6E6E73]">
            完整原始榜单已自动留档；后续新增队员、处理重名或调整对应关系后，均可一键勾选重算本赛季 Rating。
          </p>
        </div>
        <select
          aria-label="查看赛季"
          value={season?.id ?? ''}
          disabled={busy || saving || backfillSaving}
          onChange={(e) => setSeasonId(Number(e.target.value))}
          className="h-11 min-w-0 rounded-2xl border border-black/10 bg-[#FAFAFC] px-3 text-base focus:border-[#0071E3] focus:outline-none sm:max-w-[50%]"
        >
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}（{s.is_current ? '当前' : '已归档'}）
            </option>
          ))}
        </select>
      </div>

      {/* Season-level Pending Backfills Banner */}
      {pendingMembers.length > 0 && (
        <div className="border-b border-[#0071E3]/15 bg-[#0071E3]/[0.04] px-5 py-5 sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-base font-semibold text-[#0051A8]">
                <UserPlus className="h-4 w-4" />
                发现 {pendingMembers.length} 位已建号队员出现在历史原始榜单中（可勾选补录）
              </h3>
              <p className="mt-1 text-sm text-[#424245]">
                支持按学号及无学号唯一姓名自动识别；勾选需要纳入统计的队员并点击补录，系统将自动重算本赛季 Rating。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={backfillSaving || busy}
                onClick={() =>
                  setSelectedBackfillSids(
                    selectedBackfillSids.length === pendingMembers.length
                      ? []
                      : pendingMembers.map((m) => m.student_id)
                  )
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#1D1D1F] hover:bg-black/[0.03] disabled:opacity-50"
              >
                <CheckSquare className="h-4 w-4" />
                {selectedBackfillSids.length === pendingMembers.length ? '取消全选' : '全选'}
              </button>
              <button
                type="button"
                disabled={backfillSaving || busy || selectedBackfillSids.length === 0}
                onClick={handleBackfillSelected}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#0071E3] px-5 text-sm font-semibold text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${backfillSaving ? 'animate-spin' : ''}`} />
                {backfillSaving
                  ? '补录中…'
                  : `补录所选 ${selectedBackfillSids.length} 人并重算赛季分`}
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {pendingMembers.map((m) => {
              const checked = selectedBackfillSids.includes(m.student_id)
              return (
                <label
                  key={m.student_id}
                  className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition-colors ${
                    checked
                      ? 'border-[#0071E3]/40 bg-white shadow-2xs'
                      : 'border-black/[0.08] bg-white/70 hover:bg-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={backfillSaving || busy}
                    onChange={() => toggleBackfillSid(m.student_id)}
                    className="mt-1 h-4 w-4 shrink-0 accent-[#0071E3]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#1D1D1F]">{m.display_name}</span>
                      <span className="font-mono text-xs text-[#6E6E73]">{m.student_id}</span>
                      {m.grade && (
                        <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-xs text-[#424245]">
                          {m.grade}
                        </span>
                      )}
                      {!m.is_active && (
                        <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white">
                          不活跃
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#6E6E73]">
                      涉及 {m.contests.length} 场：{m.contests.map((c) => c.title).join('、')}
                    </p>
                  </div>
                </label>
              )
            })}
          </div>
        </div>
      )}

      {notice && <p role="status" className="bg-emerald-50 px-6 py-3 text-base text-emerald-800">{notice}</p>}
      {loadError ? (
        <p role="alert" className="p-6 text-rose-700">{loadError}</p>
      ) : loading || !contests.length ? (
        <p className="p-8 text-center text-[#6E6E73]">{loading ? '正在加载比赛…' : '该赛季暂未录入比赛'}</p>
      ) : (
        <ul className="divide-y divide-black/[0.06]">
          {contests.map((c) => {
            const pendingCount = Number(pendingCounts[String(c.id)] ?? 0)
            const ambiguousCount = Number(ambiguousCounts[String(c.id)] ?? 0)
            const needsAttention = pendingCount > 0 || ambiguousCount > 0
            return (
              <li
                key={c.id}
                className="flex flex-col gap-3 px-5 py-4 hover:bg-[#FAFAFC] md:flex-row md:items-center md:gap-6 md:px-6"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/contests/${encodeURIComponent(c.slug)}`}
                      className="text-lg font-semibold break-words hover:text-[#0071E3]"
                    >
                      {c.title}
                    </Link>
                    {pendingCount > 0 && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        可补录 {pendingCount} 人
                      </span>
                    )}
                    {ambiguousCount > 0 && (
                      <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-800">
                        重名待确认 {ambiguousCount} 人
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-[#6E6E73]">
                    {new Date(c.contest_time).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
                    {' · '}
                    {c.participants_count} 人{!c.is_rated && ' · Unrated 不计分'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-base font-medium">
                  <span className="mr-auto text-[#6E6E73] md:mr-2">
                    权重 <strong className="text-lg text-[#1D1D1F] tabular-nums">{c.weight}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={busy || saving || rosterSaving}
                    onClick={() => void openRoster(c)}
                    className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors disabled:opacity-50 ${
                      needsAttention
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-black/[0.05] text-[#1D1D1F] hover:bg-black/[0.1]'
                    }`}
                  >
                    <Users size={15} />
                    参赛名单
                  </button>
                  <button
                    type="button"
                    disabled={busy || saving}
                    onClick={() => edit(c)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3]/[0.08] px-3.5 text-sm font-medium text-[#0071E3] hover:bg-[#0071E3]/15 disabled:opacity-50"
                  >
                    <Pencil size={15} />
                    计分/权重
                  </button>
                  {season?.is_current && (
                    <button
                      type="button"
                      disabled={busy || saving}
                      onClick={() => onDelete(c)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 size={15} />
                      删除并重算
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {/* Edit Contest Settings (Rated/Unrated & Weight) Dialog */}
      <dialog
        ref={dialog}
        onClose={() => setEditing(null)}
        onCancel={(e) => {
          if (saving) e.preventDefault()
        }}
        aria-labelledby="weight-title"
        className="m-auto w-[min(460px,92vw)] rounded-3xl p-6 text-[#1D1D1F] shadow-xl backdrop:bg-black/30"
      >
        {editing && (
          <form onSubmit={save} className="space-y-5">
            <div>
              <h3 id="weight-title" className="text-xl font-semibold">比赛计分与权重设置</h3>
              <p className="mt-2 break-words">{editing.title}</p>
              <p className="mt-1 text-sm text-[#6E6E73]">
                {season?.name} · 当前：{editing.is_rated ? `计分（权重 ${editing.weight}）` : 'Unrated（不计分）'}
              </p>
            </div>
            <div>
              <label className="text-base font-medium" htmlFor="contest-rated-mode">计分模式</label>
              <select
                id="contest-rated-mode"
                disabled={saving}
                value={draftIsRated ? 'rated' : 'unrated'}
                onChange={(e) => {
                  setDraftIsRated(e.target.value === 'rated')
                  setSaveError('')
                }}
                className="mt-2 h-11 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:outline-none"
              >
                <option value="rated">计分比赛（Rated · 参与 Rating 计算）</option>
                <option value="unrated">不计分比赛（Unrated · 仅保留榜单）</option>
              </select>
            </div>
            <div>
              <label className="text-base font-medium" htmlFor="weight-value">
                权重（0.1 至 5）{!draftIsRated && '（Unrated 时不生效）'}
              </label>
              <input
                id="weight-value"
                type="number"
                inputMode="decimal"
                min="0.1"
                max="5"
                step="any"
                required
                disabled={saving || !draftIsRated}
                value={draft}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setSaveError('')
                }}
                aria-invalid={!valid}
                className="mt-2 h-11 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 tabular-nums focus:border-[#0071E3] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              {!valid && <p role="alert" className="mt-2 text-sm text-rose-700">请输入 0.1 到 5 之间的数值。</p>}
            </div>
            <p className="text-sm leading-relaxed text-[#6E6E73]">
              {draftIsRated
                ? '保存后将提交后台任务全量重算该赛季的 Rating，不阻塞操作；原始成绩和名次保持不变。'
                : '设为 Unrated（不计分）后，本场比赛成绩仍保留在榜单中，但将退出 Rating 计算并自动重算整个赛季。'}
            </p>
            {saveError && <p role="alert" className="text-base text-rose-700">{saveError}</p>}
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => dialog.current?.close()}
                className="h-11 rounded-full bg-[#F5F5F7] px-5"
              >
                取消
              </button>
              <button
                disabled={busy || saving || !valid || !hasSettingsChange}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 font-medium text-white disabled:opacity-50"
              >
                <RefreshCw size={16} className={saving ? 'animate-spin' : ''} />
                {saving ? '正在保存…' : '保存并后台重算'}
              </button>
            </div>
          </form>
        )}
      </dialog>

      {/* Contest Roster / Manual Mapping & Backfill Dialog */}
      <dialog
        ref={rosterDialog}
        onClose={() => {
          setRosterContest(null)
          setRosterData(null)
          setRosterError('')
        }}
        onCancel={(e) => {
          if (rosterSaving) e.preventDefault()
        }}
        aria-labelledby="roster-title"
        className="m-auto w-[min(940px,95vw)] rounded-3xl p-6 text-[#1D1D1F] shadow-xl backdrop:bg-black/30"
      >
        {rosterContest && (
          <form onSubmit={saveRoster} className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="roster-title" className="text-xl font-semibold">
                  管理参赛名单与人员对应 · {rosterContest.title}
                </h3>
                <p className="mt-1 text-sm text-[#6E6E73]">
                  可勾选补录已匹配队员，或对无学号 / 重名 / 别名行直接下拉指定对应队员，保存后自动全量重算赛季分。
                </p>
              </div>
              {rosterData && rosterPendingCount > 0 && (
                <button
                  type="button"
                  disabled={rosterSaving}
                  onClick={() => {
                    setRosterIncluded((prev) => {
                      const next = { ...prev }
                      for (const row of rosterData.rows) {
                        if (rosterBoundSid[row.row_key]) next[row.row_key] = true
                      }
                      return next
                    })
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-amber-500 px-4 text-xs font-semibold text-white hover:bg-amber-600"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  一键勾选全部已匹配未纳入（{rosterPendingCount}）
                </button>
              )}
            </div>

            {rosterInactiveIncluded.length > 0 && (
              <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                ⚠ 提醒：当前已勾选包含 {rosterInactiveIncluded.length} 名「不活跃」队员（
                {rosterInactiveIncluded
                  .slice(0, 5)
                  .map((u) => `${u.display_name} ${u.student_id}`)
                  .join('、')}
                {rosterInactiveIncluded.length > 5 ? ' 等' : ''}
                ），如不需要纳入本场可取消左侧勾选。
              </div>
            )}

            {rosterLoading ? (
              <div className="py-12 text-center text-base text-[#86868B]">正在读取比赛原始榜单…</div>
            ) : rosterData ? (
              <>
                {!rosterData.has_raw_import && (
                  <p className="rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                    该比赛未保存原始导入快照，当前仅展示已入库成员。
                  </p>
                )}

                <div className="max-h-[54vh] overflow-y-auto rounded-2xl border border-black/[0.08]">
                  <table className="min-w-full divide-y divide-black/[0.06] text-sm">
                    <thead className="sticky top-0 bg-[#FAFAFC] text-left text-xs font-semibold text-[#6E6E73]">
                      <tr>
                        <th className="px-3 py-2.5 text-center">纳入</th>
                        <th className="px-3 py-2.5 text-center">原名次</th>
                        <th className="px-3 py-2.5">原表信息</th>
                        <th className="px-3 py-2.5">对应系统队员</th>
                        <th className="px-3 py-2.5 text-right">原始成绩</th>
                        <th className="px-3 py-2.5 text-center">个人计分</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {rosterData.rows.map((row) => {
                        const boundSid = rosterBoundSid[row.row_key] ?? ''
                        const checked = Boolean(rosterIncluded[row.row_key]) && Boolean(boundSid)
                        const boundUser = boundSid ? userBySid.get(boundSid) : undefined
                        const isInactive = boundUser
                          ? !boundUser.is_active
                          : Boolean(boundSid && row.user_is_active === false)
                        const isAmbiguous = row.match_status === 'ambiguous_name' && !boundSid
                        const isNewlyAvailable = Boolean(boundSid) && !row.included
                        const candIds = new Set((row.candidates ?? []).map((c) => c.student_id))

                        return (
                          <tr
                            key={row.row_key}
                            className={
                              isAmbiguous
                                ? 'bg-violet-50/60'
                                : isInactive && checked
                                  ? 'bg-amber-50/70'
                                  : isNewlyAvailable
                                    ? 'bg-amber-50/40'
                                    : !boundSid
                                      ? 'bg-slate-50/70 text-[#86868B]'
                                      : ''
                            }
                          >
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                aria-label={`纳入 ${row.raw_name || row.student_id || row.row_key}`}
                                disabled={!boundSid || rosterSaving}
                                checked={checked}
                                onChange={(e) =>
                                  setRosterIncluded((prev) => ({
                                    ...prev,
                                    [row.row_key]: e.target.checked,
                                  }))
                                }
                                className="h-4 w-4 accent-[#0071E3] disabled:cursor-not-allowed disabled:opacity-40"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center font-mono">{row.raw_rank}</td>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-[#1D1D1F]">{row.raw_name || '-'}</div>
                              <div className="font-mono text-xs text-[#86868B]">
                                {row.student_id || '（无学号）'}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {isAmbiguous && (
                                    <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800">
                                      重名待选（{row.candidates?.length ?? 0} 位）
                                    </span>
                                  )}
                                  {isNewlyAvailable && (
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                                      可补录
                                    </span>
                                  )}
                                  {isInactive && (
                                    <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">
                                      不活跃
                                    </span>
                                  )}
                                </div>
                                <select
                                  aria-label={`绑定队员 ${row.raw_name || row.student_id || row.row_key}`}
                                  disabled={rosterSaving}
                                  value={boundSid}
                                  onChange={(e) => {
                                    const nextSid = e.target.value
                                    setRosterBoundSid((prev) => ({ ...prev, [row.row_key]: nextSid }))
                                    setRosterIncluded((prev) => ({
                                      ...prev,
                                      [row.row_key]: Boolean(nextSid),
                                    }))
                                  }}
                                  className="h-9 max-w-[290px] rounded-xl border border-black/12 bg-white px-2.5 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none disabled:opacity-50"
                                >
                                  <option value="">暂不绑定（保留原表）</option>
                                  {(row.candidates?.length ?? 0) > 0 && (
                                    <optgroup label="同名候选队员">
                                      {(row.candidates ?? []).map((c) => {
                                        const takenBy = rosterUsedSids.get(c.student_id)
                                        const taken = Boolean(takenBy && takenBy !== row.row_key)
                                        return (
                                          <option key={c.student_id} value={c.student_id} disabled={taken}>
                                            {c.display_name} · {c.student_id}
                                            {c.grade ? ` · ${c.grade}` : ''}
                                            {!c.is_active ? ' [不活跃]' : ''}
                                            {taken ? ' (已绑定)' : ''}
                                          </option>
                                        )
                                      })}
                                    </optgroup>
                                  )}
                                  <optgroup label={(row.candidates?.length ?? 0) > 0 ? '其他全部队员' : '选择系统队员'}>
                                    {users
                                      .filter((u) => !candIds.has(u.student_id))
                                      .map((u) => {
                                        const takenBy = rosterUsedSids.get(u.student_id)
                                        const taken = Boolean(takenBy && takenBy !== row.row_key)
                                        return (
                                          <option key={u.student_id} value={u.student_id} disabled={taken}>
                                            {u.display_name} · {u.student_id}
                                            {u.grade ? ` · ${u.grade}` : ''}
                                            {!u.is_active ? ' [不活跃]' : ''}
                                            {taken ? ' (已绑定)' : ''}
                                          </option>
                                        )
                                      })}
                                  </optgroup>
                                </select>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs text-[#424245]">
                              {rosterData.scoring_mode === 'award'
                                ? row.award || '-'
                                : rosterData.scoring_mode === 'ioi'
                                  ? `${row.score ?? row.solved} 分`
                                  : `${row.solved} 题 / ${row.penalty}`}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {checked ? (
                                <input
                                  type="checkbox"
                                  aria-label={`计分 ${row.raw_name || row.student_id || row.row_key}`}
                                  disabled={rosterSaving}
                                  checked={Boolean(rosterRated[row.row_key])}
                                  onChange={(e) =>
                                    setRosterRated((prev) => ({
                                      ...prev,
                                      [row.row_key]: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 accent-emerald-600"
                                />
                              ) : (
                                <span className="text-xs text-[#86868B]">
                                  {row.is_rated ? '计分' : '打星'}
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}

            {rosterError && <p role="alert" className="text-sm text-rose-700">{rosterError}</p>}

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-sm text-[#6E6E73]">
                {rosterData &&
                  `原始 ${rosterData.rows.length} 行 · 当前已纳入 ${
                    rosterData.rows.filter(
                      (r) => Boolean(rosterIncluded[r.row_key]) && Boolean(rosterBoundSid[r.row_key])
                    ).length
                  } 人`}
              </span>
              <div className="flex gap-3">
                <button
                  type="button"
                  disabled={rosterSaving}
                  onClick={() => rosterDialog.current?.close()}
                  className="h-11 rounded-full bg-[#F5F5F7] px-5 text-sm font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={busy || rosterSaving || rosterLoading || !rosterData}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:opacity-50"
                >
                  <RefreshCw size={15} className={rosterSaving ? 'animate-spin' : ''} />
                  {rosterSaving ? '正在保存…' : '保存名单并重算赛季分'}
                </button>
              </div>
            </div>
          </form>
        )}
      </dialog>
    </section>
  )
}
