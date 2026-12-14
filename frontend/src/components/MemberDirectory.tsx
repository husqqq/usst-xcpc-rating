import { useEffect, useRef, useState } from 'react'
import { KeyRound, Search, Trash2, UserCheck, UserX } from 'lucide-react'
import type { AdminMember } from '../types'

interface Props {
  users: AdminMember[]
  busy: boolean
  onToggleActive: (member: AdminMember) => void
  onResetPassword: (studentId: string) => void
  onDelete: (member: AdminMember) => Promise<void>
}

const field = 'h-11 min-w-0 w-full rounded-2xl border border-black/10 bg-[#FAFAFC] px-3 text-[15px] focus:border-[#0071E3] focus:bg-white focus:outline-none'
const action = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50'
const emptyFilters = { query: '', grade: '', status: '', participation: '' }

export function MemberDirectory({ users, busy, onToggleActive, onResetPassword, onDelete }: Props) {
  const [filters, setFilters] = useState(emptyFilters)
  const [target, setTarget] = useState<AdminMember | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (target) dialog.current?.showModal()
  }, [target])

  const grades = [...new Set(users.map((u) => u.grade || '未填写'))].sort((a, b) =>
    b.localeCompare(a, 'zh-CN', { numeric: true })
  )
  const keywords = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = users.filter((u) => {
    if (filters.grade && (u.grade || '未填写') !== filters.grade) return false
    if (filters.status && (filters.status === 'active') !== u.is_active) return false
    if (filters.participation && (filters.participation === 'none') !== (u.participation_count === 0)) return false
    const values = [u.student_id, u.display_name, u.cf_handle, u.atcoder_handle]
    return keywords.every((word) => values.some((value) => value?.toLowerCase().includes(word)))
  })

  return (
    <section className="apple-card overflow-hidden" aria-label="队员列表">
      <div className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-semibold">队员列表</h2>
          <span className="text-[15px] tabular-nums text-[#6E6E73]" aria-live="polite">
            {matches.length} / {users.length} 人
          </span>
          <button
            onClick={() => setFilters(emptyFilters)}
            disabled={!Object.values(filters).some(Boolean)}
            className="ml-auto text-[15px] font-medium text-[#0071E3] disabled:text-[#86868B]"
          >
            清空筛选
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(290px,2fr)_1fr_1fr_1.2fr]">
          <div className="relative col-span-2 lg:col-span-1">
            <Search className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-[#6E6E73]" />
            <input
              type="search"
              aria-label="搜索学号、姓名或平台账号"
              placeholder="学号、姓名、CF 或 AtCoder"
              value={filters.query}
              onChange={(e) => setFilters({ ...filters, query: e.target.value })}
              className={field + ' pl-10'}
            />
          </div>
          <select
            aria-label="入学年级"
            className={field}
            value={filters.grade}
            onChange={(e) => setFilters({ ...filters, grade: e.target.value })}
          >
            <option value="">全部入学年级</option>
            {filters.grade && !grades.includes(filters.grade) && <option value={filters.grade}>{filters.grade}</option>}
            {grades.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select
            aria-label="活跃状态"
            className={field}
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="">全部状态</option>
            <option value="active">活跃</option>
            <option value="inactive">不活跃</option>
          </select>
          <select
            aria-label="参赛情况"
            className={field + ' col-span-2 lg:col-span-1'}
            value={filters.participation}
            onChange={(e) => setFilters({ ...filters, participation: e.target.value })}
          >
            <option value="">全部参赛情况</option>
            <option value="played">已参赛</option>
            <option value="none">未参赛（可删除）</option>
          </select>
        </div>
        <p className="text-sm text-[#6E6E73]">
          只可删除从未参赛的账号。场次包含所有赛季的打星和不计分记录。
        </p>
      </div>
      <table className="block w-full text-left md:table">
        <thead className="hidden bg-[#FAFAFC] text-sm text-[#6E6E73] md:table-header-group">
          <tr>
            <th className="px-5 py-3">姓名 / 学号</th>
            <th className="px-3 py-3">年级</th>
            <th className="px-3 py-3">状态</th>
            <th className="px-3 py-3 text-center">参赛场次</th>
            <th className="hidden px-3 py-3 lg:table-cell">CF / AtCoder</th>
            <th className="px-5 py-3 text-right">操作</th>
          </tr>
        </thead>
        <tbody className="block divide-y divide-black/[0.06] md:table-row-group">
          {matches.map((u) => (
            <tr key={u.id} className="grid grid-cols-2 items-center gap-2 border-black/[0.06] p-4 hover:bg-[#FAFAFC] md:table-row">
              <td className="md:px-5 md:py-3">
                <div className="font-semibold break-all">{u.display_name}</div>
                <div className="font-mono text-[15px] text-[#6E6E73]">{u.student_id}</div>
              </td>
              <td className="text-right text-[15px] text-[#424245] md:px-3 md:text-left">{u.grade || '未填写'}</td>
              <td className="md:px-3">
                <span className={'rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap ' +
                  (u.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-100 text-amber-800')}>
                  {u.is_active ? '活跃' : '不活跃'}
                </span>
              </td>
              <td className="text-right text-[15px] whitespace-nowrap tabular-nums md:px-3 md:text-center">
                {u.participation_count} 场
              </td>
              <td className="col-span-2 font-mono text-sm break-all text-[#6E6E73] md:hidden lg:table-cell lg:max-w-52 lg:px-3">
                {u.cf_handle || '—'} / {u.atcoder_handle || '—'}
              </td>
              <td className="col-span-2 md:px-3">
                <div className="flex flex-wrap items-center justify-between md:justify-end">
                  <button
                    disabled={busy}
                    onClick={() => onToggleActive(u)}
                    className={action + ' text-[#0071E3] hover:bg-[#0071E3]/10'}
                  >
                    {u.is_active ? <UserX size={16} /> : <UserCheck size={16} />}
                    {u.is_active ? '设为不活跃' : '恢复活跃'}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => onResetPassword(u.student_id)}
                    className={action + ' text-[#424245] hover:bg-black/[0.05]'}
                  >
                    <KeyRound size={16} />
                    重置密码
                  </button>
                  <button
                    disabled={busy || u.participation_count !== 0}
                    title={u.participation_count === 0 ? '删除误建账号' : '已有参赛记录，不能删除'}
                    aria-label={'删除 ' + u.display_name + ' ' + u.student_id}
                    onClick={() => setTarget(u)}
                    className={action + ' text-rose-600 enabled:hover:bg-rose-50 disabled:text-[#6E6E73]'}
                  >
                    <Trash2 size={16} />
                    删除
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {matches.length === 0 && (
        <div className="px-5 py-12 text-center text-[#6E6E73]">
          {users.length ? '没有符合筛选条件的队员' : '暂无队员账号'}
        </div>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="delete-member-title"
        onClose={() => setTarget(null)}
        className="m-auto w-[min(420px,90vw)] rounded-3xl p-6 text-[#1D1D1F] shadow-xl backdrop:bg-black/30"
      >
        {target && (
          <>
            <h3 id="delete-member-title" className="text-xl font-semibold">永久删除队员账号？</h3>
            <p className="mt-4 break-all">{target.display_name} · {target.student_id}</p>
            <p className="mt-2 text-[15px] leading-relaxed text-[#6E6E73]">
              该账号没有参赛记录。删除后，账号和本地保存的训练数据将无法恢复，学号可重新使用。
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button className="h-11 rounded-full bg-[#F5F5F7] px-5" onClick={() => dialog.current?.close()}>
                取消
              </button>
              <button
                disabled={busy}
                className="h-11 rounded-full bg-rose-600 px-5 font-medium text-white hover:bg-rose-700"
                onClick={() => {
                  dialog.current?.close()
                  void onDelete(target)
                }}
              >
                永久删除
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  )
}
