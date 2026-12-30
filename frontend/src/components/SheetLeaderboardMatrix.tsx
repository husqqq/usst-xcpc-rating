import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import type { Item } from '../types'
import { rankSolvers } from '../utils/sheetLeaderboard'
import { bar, field, points, SheetSearch } from './SheetControls'
import { SolverButton, SolverMember } from './SheetSolversModal'

const sticky = 'px-2 py-3 md:sticky md:z-10 '
const rankCol = sticky + 'left-0 w-16 '
const memberCol = sticky + 'left-16 w-44 text-left '
const progressCol = sticky + 'left-60 w-28 border-r border-black/[0.06] '
const medals = ['', 'text-amber-600', 'text-slate-500', 'text-orange-700']

export function SheetLeaderboardMatrix({ items, open }: { items: Item[]; open: (item: Item) => void }) {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const isInactiveSelf = Boolean(user && user.role === 'member' && !user.is_active && user.student_id)
  const [section, setSection] = useState('')
  const [grade, setGrade] = useState('')
  const [includeInactive, setIncludeInactive] = useState(false)
  const [includeInactiveSelf, setIncludeInactiveSelf] = useState(true)
  const [query, setQuery] = useState('')
  const chapters = [...new Set(items.map((p) => p.section_name).filter(Boolean))]
  const hasInactive = useMemo(
    () => isAdmin && items.some((p) => (p.inactive_solvers?.length ?? 0) > 0),
    [isAdmin, items]
  )
  const hasInactiveSelfSolves = useMemo(
    () => isInactiveSelf && items.some((p) => p.solved),
    [isInactiveSelf, items]
  )
  const scoped = useMemo(() => {
    const filtered = section ? items.filter((p) => p.section_name === section) : items
    if (isAdmin && includeInactive) {
      return filtered.map((p) => ({
        ...p,
        solvers: [...(p.solvers ?? []), ...(p.inactive_solvers ?? [])],
      }))
    }
    if (isInactiveSelf && includeInactiveSelf && user?.student_id) {
      const selfSid = user.student_id
      return filtered.map((p) => {
        if (!p.solved) return p
        const existing = p.solvers ?? []
        if (existing.some((s) => s.student_id === selfSid)) return p
        return {
          ...p,
          solvers: [
            ...existing,
            {
              student_id: selfSid,
              display_name: user.display_name,
              grade: user.grade ?? null,
              is_active: false,
              avatar_url: user.avatar_url ?? null,
              first_ac_at: p.first_ac_at ?? '',
            },
          ],
        }
      })
    }
    return filtered
  }, [items, section, isAdmin, includeInactive, isInactiveSelf, includeInactiveSelf, user])
  const rows = useMemo(() => rankSolvers(scoped), [scoped])
  const grades = [...new Set(rows.map((row) => row.grade).filter(Boolean))].sort()
  const visible = rows.filter(
    (row) =>
      (!grade || grade === row.grade) &&
      (row.display_name + ' ' + row.student_id).toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <section className="apple-card min-w-0 overflow-hidden">
      <div className={bar + ' p-4 sm:p-5'}>
        {chapters.length > 0 && (
          <select
            className={field + ' max-w-full'}
            aria-label="章节"
            value={section}
            onChange={(e) => {
              setSection(e.target.value)
              setGrade('')
            }}
          >
            <option value="">全部章节</option>
            {chapters.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        <select className={field} aria-label="年级" value={grade} onChange={(e) => setGrade(e.target.value)}>
          <option value="">全部年级</option>
          {grades.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <SheetSearch placeholder="搜索姓名或学号" value={query} change={setQuery} />
        {hasInactive && (
          <label className="flex items-center gap-2 text-sm text-[#424245]">
            <input
              type="checkbox"
              className="accent-[#0071E3]"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            包含不活跃队员
          </label>
        )}
        {hasInactiveSelfSolves && (
          <label className="flex items-center gap-2 text-sm text-[#424245]">
            <input
              type="checkbox"
              className="accent-[#0071E3]"
              checked={includeInactiveSelf}
              onChange={(e) => setIncludeInactiveSelf(e.target.checked)}
            />
            在榜单中显示自己（仅本人可见）
          </label>
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-2 px-5 pb-4 text-xs text-[#6E6E73] tabular-nums">
        <span>
          显示 {visible.length} / {rows.length} 人 · {scoped.length} 题
        </span>
      </div>
      {visible.length === 0 ? (
        <p className="border-t border-black/[0.06] py-14 text-center text-sm text-[#6E6E73]">
          {rows.length ? '暂无匹配的队员' : '暂无队员通过题目'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table
            aria-label="题单榜单"
            className="min-w-full table-fixed border-separate border-spacing-0 text-center text-sm tabular-nums"
            style={{ width: 352 + scoped.length * 76 }}
          >
            <thead className="text-xs text-[#6E6E73]">
              <tr className="bg-[#F5F5F7]">
                <th className={rankCol + 'bg-inherit'}>排名</th>
                <th className={memberCol + 'bg-inherit'}>队员</th>
                <th className={progressCol + 'bg-inherit'}>进度</th>
                {scoped.map((p, i) => (
                  <th key={p.id} className="px-1 py-2">
                    <a
                      className="block truncate font-mono text-[#0071E3] hover:underline"
                      title={[p.section_name, p.problem_key, p.title].filter(Boolean).join(' · ')}
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {p.problem_key.length > 10 ? '#' + (i + 1) : p.problem_key}
                    </a>
                    <SolverButton item={p} open={open} compact />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const base = 'bg-inherit border-t border-black/[0.06] '
                return (
                  <tr
                    key={row.student_id}
                    className={
                      user?.student_id === row.student_id ? 'bg-[#EFF6FF]' : 'bg-white hover:bg-[#FAFAFC]'
                    }
                  >
                    <td className={rankCol + base + 'font-bold ' + (medals[row.rank] || 'text-[#6E6E73]')}>
                      #{row.rank}
                    </td>
                    <th scope="row" className={memberCol + base}>
                      <SolverMember member={row} />
                    </th>
                    <td className={progressCol + base}>
                      <strong>
                        {row.solvedCount} / {row.totalCount}
                      </strong>
                      <div className="my-1.5 h-1 rounded-full bg-black/5">
                        <div
                          className="h-full rounded-full bg-[#0071E3]"
                          style={{ width: row.completionPct + '%' }}
                        />
                      </div>
                      <div className="text-[11px] text-[#6E6E73]">
                        {points(row.earnedPoints)} 分
                      </div>
                    </td>
                    {scoped.map((p) => {
                      const ac = row.acByItemId[p.id]
                      return (
                        <td key={p.id} className="border-t border-black/[0.06] text-[#D2D2D7]">
                          {ac ? (
                            <span
                              title="已通过"
                              aria-label="已通过"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/80"
                            >
                              <Check size={15} strokeWidth={2.5} />
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
