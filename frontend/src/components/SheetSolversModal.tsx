import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import type { Item, SheetSolver } from '../types'
import { Badge, Difficulty, PointsBadge, SheetSearch } from './SheetControls'
import { UserAvatar } from './UserAvatar'

export function SolverButton({
  item,
  open,
  compact = false,
}: {
  item: Item
  open: (item: Item) => void
  compact?: boolean
}) {
  const { user } = useAuth()
  const solvers = item.solvers ?? []
  const count = item.solvers?.length ?? item.team_solved_count
  const isInactiveSelfSolved = Boolean(user && user.role === 'member' && !user.is_active && item.solved)
  const canOpen =
    solvers.length > 0 ||
    (user?.role === 'admin' && (item.inactive_solvers?.length ?? 0) > 0) ||
    isInactiveSelfSolved
  return (
    <button
      disabled={!canOpen}
      onClick={() => open(item)}
      aria-label={item.problem_key + ' ' + count + ' 人通过'}
      className={
        'inline-flex items-center justify-center gap-2 rounded-full text-[13px] font-medium whitespace-nowrap text-[#6E6E73] tabular-nums transition-colors enabled:hover:bg-blue-50 enabled:hover:text-[#0071E3] disabled:text-[#86868B] ' +
        (compact ? 'px-2 py-1' : 'min-h-8 bg-black/[0.03] px-2.5')
      }
    >
      {!compact && solvers.length > 0 && (
        <span aria-hidden className="flex -space-x-1.5">
          {solvers.slice(0, 3).map((s) => (
            <UserAvatar
              key={s.student_id}
              name={s.display_name}
              avatarUrl={s.avatar_url}
              isActive={s.is_active}
              size="xs"
              className="ring-2! ring-white!"
            />
          ))}
        </span>
      )}
      {count}
      {compact ? '人' : ' 人通过'}
    </button>
  )
}

export function SolverMember({
  member: s,
  details = false,
}: {
  member: Omit<SheetSolver, 'first_ac_at'>
  details?: boolean
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 text-left">
      <UserAvatar name={s.display_name} avatarUrl={s.avatar_url} isActive={s.is_active} size="sm" />
      <div className="min-w-0">
        <Link
          className="font-semibold break-all hover:text-[#0071E3]"
          to={'/u/' + encodeURIComponent(s.student_id)}
        >
          {s.display_name}
        </Link>
        <div className="flex flex-wrap items-center gap-1 text-[11px] font-normal text-[#6E6E73]">
          {details && <span className="font-mono break-all">{s.student_id}</span>}
          {s.grade && <span className="rounded-md bg-black/5 px-1.5">{s.grade}</span>}
          {!s.is_active && <span className="rounded-md bg-rose-50 px-1.5 text-[#8E4A65]">不活跃</span>}
        </div>
      </div>
    </div>
  )
}

export function SheetSolversModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const { user } = useAuth()
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  useEffect(() => {
    const dialog = ref.current!
    const previous = document.body.style.overflow
    dialog.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = previous
    }
  }, [])
  const activeSolvers = item.solvers ?? []
  const inactiveSolvers = user?.role === 'admin' ? (item.inactive_solvers ?? []) : []
  const solvers = showInactive ? [...activeSolvers, ...inactiveSolvers] : activeSolvers
  const matches = solvers.filter((s) =>
    [s.display_name, s.student_id, s.grade].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <dialog
      ref={ref}
      aria-labelledby="solver-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="apple-card m-auto w-[min(32rem,94vw)] overflow-hidden p-0 text-[#1D1D1F] backdrop:bg-black/30 backdrop:backdrop-blur-sm"
    >
      <div className="flex max-h-[84dvh] flex-col text-sm tabular-nums">
        <header className="space-y-3 border-b border-black/[0.06] p-5">
          <div className="flex items-center gap-2">
            <Badge platform={item.platform} />
            <Difficulty p={item} />
            <PointsBadge value={item.effective_points} />
            <button
              aria-label="关闭"
              className="ml-auto rounded-full bg-[#F5F5F7] p-2 hover:bg-black/10"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
          <h2 id="solver-title" className="text-lg font-semibold break-words">
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="hover:text-[#0071E3]">
              <span className="font-mono text-[#0071E3]">{item.problem_key}</span> {item.title}{' '}
              <ExternalLink size={15} className="inline" />
            </a>
          </h2>
          <div className="flex items-center justify-between gap-2">
            <strong>{activeSolvers.length} 人通过</strong>
            {user?.role === 'member' && !user.is_active && item.solved && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200/80">
                你已通过此题（不活跃仅本人可见）
              </span>
            )}
            {inactiveSolvers.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[#6E6E73]">
                <input
                  type="checkbox"
                  className="accent-[#0071E3]"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                />
                含不活跃 ({inactiveSolvers.length})
              </label>
            )}
          </div>
          {solvers.length > 6 && (
            <SheetSearch placeholder="搜索姓名、学号或年级" value={query} change={setQuery} />
          )}
        </header>
        <ul className="divide-y divide-black/[0.06] overflow-y-auto overscroll-contain px-5">
          {matches.map((s) => (
            <li key={s.student_id} className="flex items-center justify-between gap-3 py-3">
              <SolverMember member={s} details />
            </li>
          ))}
          {!matches.length && <li className="py-10 text-center text-[#6E6E73]">暂无匹配的队员</li>}
        </ul>
      </div>
    </dialog>
  )
}
