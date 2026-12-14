import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { api } from '../api/client'
import type { ContestSummary, SeasonOut } from '../types'

interface Props {
  seasons: SeasonOut[]
  busy: boolean
  onDelete: (contest: ContestSummary) => void
  onReplayQueued?: () => void
}

export function AdminContestList({ seasons, busy, onDelete, onReplayQueued }: Props) {
  const [seasonId, setSeasonId] = useState<number>()
  const season = seasons.find((s) => s.id === seasonId) ?? seasons.find((s) => s.is_current)
  const [contests, setContests] = useState<ContestSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<ContestSummary | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const weight = Number(draft)
  const valid = Number.isFinite(weight) && weight >= 0.1 && weight <= 5

  useEffect(() => {
    if (!season) return
    let cancelled = false
    setLoading(true)
    setLoadError('')
    setNotice('')
    api.listContests(season.id)
      .then((list) => { if (!cancelled) setContests(list) })
      .catch((e) => { if (!cancelled) setLoadError(e instanceof Error ? e.message : '加载比赛失败') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [season])

  function edit(contest: ContestSummary) {
    setNotice('')
    setSaveError('')
    setDraft(String(contest.weight))
    setEditing(contest)
  }

  useEffect(() => {
    if (editing) dialog.current?.showModal()
  }, [editing])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!editing || saving || busy || !valid || weight === editing.weight) return
    setSaving(true)
    setSaveError('')
    try {
      const updated = await api.adminUpdateContestWeight(editing.id, weight)
      setContests((list) => list.map((c) => c.id === updated.id ? updated : c))
      setNotice(`「${updated.title}」权重已从 ${editing.weight} 改为 ${updated.weight}，所属赛季 Rating 已提交后台重算。`)
      onReplayQueued?.()
      dialog.current?.close()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="apple-card overflow-hidden" aria-label="已录入比赛">
      <div className="flex flex-col gap-3 border-b border-black/[0.06] p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <h2 className="text-xl font-semibold">已录入比赛</h2>
          <p className="mt-1 text-sm text-[#6E6E73]">修改权重会按时间顺序重算本赛季的 Rating。</p>
        </div>
        <select
          aria-label="查看赛季"
          value={season?.id ?? ''}
          disabled={busy || saving}
          onChange={(e) => setSeasonId(Number(e.target.value))}
          className="h-11 min-w-0 rounded-2xl border border-black/10 bg-[#FAFAFC] px-3 text-base focus:border-[#0071E3] focus:outline-none sm:max-w-[50%]"
        >
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>{s.name}（{s.is_current ? '当前' : '已归档'}）</option>
          ))}
        </select>
      </div>
      {notice && <p role="status" className="bg-emerald-50 px-6 py-3 text-base text-emerald-800">{notice}</p>}
      {loadError ? (
        <p role="alert" className="p-6 text-rose-700">{loadError}</p>
      ) : loading || !contests.length ? (
        <p className="p-8 text-center text-[#6E6E73]">{loading ? '正在加载比赛…' : '该赛季暂未录入比赛'}</p>
      ) : (
        <ul className="divide-y divide-black/[0.06]">
          {contests.map((c) => (
            <li key={c.id} className="flex flex-col gap-3 px-5 py-4 hover:bg-[#FAFAFC] md:flex-row md:items-center md:gap-6 md:px-6">
              <div className="min-w-0 flex-1">
                <Link to={`/contests/${encodeURIComponent(c.slug)}`} className="text-lg font-semibold break-words hover:text-[#0071E3]">
                  {c.title}
                </Link>
                <p className="mt-1 text-sm text-[#6E6E73]">
                  {new Date(c.contest_time).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
                  {' · '}{c.participants_count} 人{!c.is_rated && ' · 不计分'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base font-medium">
                <span className="mr-auto text-[#6E6E73] md:mr-3">权重 <strong className="text-lg text-[#1D1D1F] tabular-nums">{c.weight}</strong></span>
                <button
                  disabled={busy || saving}
                  onClick={() => edit(c)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3]/[0.08] px-3.5 text-[#0071E3] hover:bg-[#0071E3]/15 disabled:opacity-50"
                >
                  <Pencil size={16} />修改权重
                </button>
                {season?.is_current && (
                  <button
                    disabled={busy || saving}
                    onClick={() => onDelete(c)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full text-rose-600 hover:bg-rose-50 disabled:opacity-50 sm:px-3.5"
                  >
                    <Trash2 size={16} />删除并重算
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <dialog
        ref={dialog}
        onClose={() => setEditing(null)}
        onCancel={(e) => { if (saving) e.preventDefault() }}
        aria-labelledby="weight-title"
        className="m-auto w-[min(450px,92vw)] rounded-3xl p-6 text-[#1D1D1F] shadow-xl backdrop:bg-black/30"
      >
        {editing && (
          <form onSubmit={save} className="space-y-5">
            <div>
              <h3 id="weight-title" className="text-xl font-semibold">修改比赛权重</h3>
              <p className="mt-2 break-words">{editing.title}</p>
              <p className="mt-1 text-sm text-[#6E6E73]">{season?.name} · 当前权重 {editing.weight}</p>
            </div>
            <div>
              <label className="text-base font-medium" htmlFor="weight-value">新权重（0.1 至 5）</label>
              <input
                id="weight-value" type="number" inputMode="decimal" min="0.1" max="5" step="any"
                required disabled={saving} value={draft} onFocus={(e) => e.target.select()}
                onChange={(e) => { setDraft(e.target.value); setSaveError('') }}
                aria-invalid={!valid}
                className="mt-2 h-11 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 tabular-nums focus:border-[#0071E3] focus:outline-none"
              />
              {!valid && <p role="alert" className="mt-2 text-sm text-rose-700">请输入 0.1 到 5 之间的数值。</p>}
            </div>
            <p className="text-base leading-relaxed text-[#6E6E73]">
              {editing.is_rated
                ? '保存后将提交后台任务重算该赛季的 Rating，接口会立即返回，不阻塞操作；原始成绩和名次保持不变。'
                : '本场不计分。保存后会提交后台任务刷新该赛季，本场仍不参与 Rating 计算。'}
            </p>
            {saveError && <p role="alert" className="text-base text-rose-700">{saveError}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" disabled={saving} onClick={() => dialog.current?.close()} className="h-11 rounded-full bg-[#F5F5F7] px-5">取消</button>
              <button
                disabled={busy || saving || !valid || weight === editing.weight}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 font-medium text-white disabled:opacity-50"
              >
                <RefreshCw size={16} className={saving ? 'animate-spin' : ''} />
                {saving ? '正在保存…' : '保存并后台重算'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  )
}
