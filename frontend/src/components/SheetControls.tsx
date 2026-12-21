import { useState } from 'react'
import { Pencil, Search } from 'lucide-react'
import { api } from '../api/client'
import type { Sheet, ProblemData, ExternalPlatform } from '../types'
import { formatDeciNumber } from '../utils/practiceRating'
export const field =
  'min-w-0 rounded-xl border border-black/10 bg-white px-3 py-2 text-sm focus:outline-[#0071E3]'
export const btn =
  'inline-flex items-center justify-center gap-2 rounded-full bg-[#0071E3] px-4 py-2 text-sm font-medium text-white disabled:opacity-40 hover:bg-[#0077ED]'
export const link = 'text-sm font-medium text-[#0071E3] hover:underline disabled:opacity-40'
export const bar = 'flex flex-wrap items-center gap-3'
export const card = 'apple-card space-y-4 p-5 sm:p-6'
export const labels = { hydro: 'USSTOJ', codeforces: 'CF', atcoder: 'AtCoder', nowcoder: '牛客' }
const colors = {
  hydro: 'bg-amber-50 text-amber-800',
  codeforces: 'bg-blue-50 text-blue-700',
  atcoder: 'bg-slate-100 text-slate-700',
  nowcoder: 'bg-emerald-50 text-emerald-700',
}
export function Badge({ platform }: { platform: ExternalPlatform }) {
  return (
    <span className={'rounded-lg px-2 py-1 text-xs font-semibold ' + colors[platform]}>
      {labels[platform]}
    </span>
  )
}
export function PlatformSelect({
  value,
  change,
}: {
  value: string
  change: (p: ExternalPlatform | '') => void
}) {
  return (
    <select
      aria-label="平台"
      className={field}
      value={value}
      onChange={(e) => change(e.target.value as ExternalPlatform | '')}
    >
      <option value="">全部平台</option>
      {Object.entries(labels).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  )
}
export function Tags({ sheet }: { sheet: Sheet }) {
  if (sheet.is_published && !sheet.tags.length) return null
  return (
    <div className="flex flex-wrap gap-2 text-xs text-[#6E6E73]">
      {!sheet.is_published && <span className="rounded-full bg-amber-50 px-3 py-1 text-amber-800">草稿</span>}
      {sheet.tags.map((t) => (
        <span key={t} className="rounded-full bg-[#F5F5F7] px-3 py-1">
          {t}
        </span>
      ))}
    </div>
  )
}
export function Progress({ sheet: s }: { sheet: Sheet }) {
  const pct = s.total_count ? Math.round((100 * s.solved_count) / s.total_count) : 0
  const totalPts = s.total_points ?? 0
  const earnedPts = s.earned_points ?? 0
  return (
    <div className="space-y-2 border-t border-black/[0.06] pt-4 text-sm font-medium tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          已通过 {s.solved_count} / {s.total_count}
        </span>
        <span className="flex items-center gap-2">
          {totalPts > 0 && (
            <span className="text-emerald-700">
              {formatDeciNumber(earnedPts)}分 / {formatDeciNumber(totalPts)}分
            </span>
          )}
          <span className="text-[#0071E3]">{pct}%</span>
        </span>
      </div>
      <div className="h-2 rounded-full bg-black/5">
        <div className="h-full rounded-full bg-[#0071E3]" style={{ width: pct + '%' }} />
      </div>
    </div>
  )
}
export function official(
  p: Pick<ProblemData, 'official_score' | 'official_difficulty'> & { platform: ExternalPlatform | null }
) {
  return p.platform === 'atcoder'
    ? p.official_score == null
      ? '未定级'
      : 'Score ' + p.official_score
    : (p.official_difficulty ?? '未定级')
}
export function points(n: number) {
  return n > 0 ? '+' + formatDeciNumber(n) : '0'
}
export function Difficulty({ p, updated }: { p: ProblemData; updated?: (n: number) => void }) {
  const [editing, set] = useState(false),
    [busy, wait] = useState(false)
  async function save(value: number | null) {
    wait(true)
    try {
      const r = await api.adminUpdateProblemDifficulty(p.problem_id, {
        manual_difficulty: value,
        recalculate: true,
      })
      set(false)
      updated?.(r.recalculated_users)
    } catch (e) {
      alert(String(e))
    } finally {
      wait(false)
    }
  }
  return editing ? (
    <form
      className={bar}
      onSubmit={(e) => {
        e.preventDefault()
        void save(Number(new FormData(e.currentTarget).get('rating')))
      }}
    >
      <input
        aria-label="全局手动难度"
        autoFocus
        required
        name="rating"
        type="number"
        min={100}
        max={4000}
        defaultValue={p.manual_difficulty ?? ''}
        className={field + ' w-28'}
      />
      <button className={link} disabled={busy}>
        全局保存
      </button>
      <button type="button" className={link} disabled={busy} onClick={() => save(null)}>
        清除
      </button>
      <button type="button" disabled={busy} onClick={() => set(false)}>
        取消
      </button>
    </form>
  ) : (
    <button
      disabled={!updated}
      title={p.manual_difficulty != null ? '手动标定难度' : undefined}
      onClick={() => set(true)}
      className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F5F7] px-2.5 py-1 text-xs font-medium tabular-nums enabled:hover:text-[#0071E3]"
    >
      {p.manual_difficulty != null ? '*' + p.manual_difficulty : official(p)}
      {updated && <Pencil size={13} />}
    </button>
  )
}

export function SheetSearch({
  value,
  change,
  placeholder,
}: {
  value: string
  change: (value: string) => void
  placeholder: string
}) {
  return (
    <label className="flex min-w-0 flex-[1_1_15rem] items-center gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-[#0071E3]">
      <Search size={16} className="shrink-0 text-[#86868B]" />
      <input
        className="min-w-0 flex-1 outline-none"
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}

export function PointsBadge({ value }: { value: number }) {
  return (
    <span
      className={
        'rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ' +
        (value ? 'bg-blue-50 text-[#0071E3]' : 'bg-[#F5F5F7] text-[#86868B]')
      }
    >
      {points(value)}
    </span>
  )
}

export function filterPill(active: boolean) {
  return (
    'rounded-full px-3.5 py-2 text-sm font-medium transition-colors ' +
    (active ? 'bg-[#0071E3] text-white' : 'bg-white text-[#424245] hover:bg-blue-50 hover:text-[#0071E3]')
  )
}
