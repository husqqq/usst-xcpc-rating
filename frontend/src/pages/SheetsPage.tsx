import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, ArrowUpRight } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { api } from '../api/client'
import type { Sheet } from '../types'
import { bar, btn, filterPill, SheetSearch, Progress, Tags } from '../components/SheetControls'
import { formatDeciNumber } from '../utils/practiceRating'
export function SheetsPage() {
  const { user } = useAuth(),
    admin = user?.role === 'admin'
  const [draft, setDraft] = useState(false),
    [q, search] = useState(''),
    [tag, filter] = useState(''),
    [data, set] = useState<Sheet[]>([]),
    [msg, notice] = useState('')
  useEffect(() => {
    let live = true
    set([])
    notice('正在加载…')
    api
      .listSheets(admin && draft)
      .then((r) => {
        if (live) {
          set(r)
          notice('')
        }
      })
      .catch((e) => live && notice(String(e)))
    return () => {
      live = false
    }
  }, [admin, draft, user?.student_id])
  const visible = data.filter(
    (s) =>
      (admin || s.is_published) &&
      (!tag || s.tags.includes(tag)) &&
      [s.title, s.summary, ...s.tags].join(' ').toLowerCase().includes(q.trim().toLowerCase())
  )
  return (
    <div className="space-y-6">
      <div className={bar}>
        <h1 className="mr-auto text-4xl font-bold tracking-tight">题单</h1>
        {admin && (
          <>
            <label className="text-sm">
              <input
                type="checkbox"
                checked={draft}
                onChange={(e) => {
                  filter('')
                  setDraft(e.target.checked)
                }}
              />{' '}
              包含草稿
            </label>
            <Link className={btn} to="/admin?tab=sheets">
              题单管理
            </Link>
          </>
        )}
      </div>
      <div className={bar}>
        <SheetSearch placeholder="搜索题单或标签" value={q} change={search} />
        {[
          '',
          ...[...new Set(data.flatMap((s) => s.tags))].sort((a, b) => {
            const al = a.toLowerCase(),
              bl = b.toLowerCase()
            return al < bl ? -1 : al > bl ? 1 : a < b ? -1 : a > b ? 1 : 0
          }),
        ].map((t) => (
          <button
            key={t}
            aria-pressed={t === tag}
            className={filterPill(tag === t)}
            onClick={() => filter(t)}
          >
            {t || '全部'}
          </button>
        ))}
      </div>
      {msg || (!visible.length && '暂无匹配的题单')}
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((s) => (
          <Link
            key={s.id}
            className="apple-card group flex min-w-0 flex-col gap-3 p-5 transition hover:-translate-y-0.5 hover:shadow-md sm:p-6"
            to={'/sheets/' + encodeURIComponent(s.slug)}
          >
            <div className={bar + ' text-sm text-[#0071E3]'}>
              <span className="flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1.5 font-medium tabular-nums">
                <BookOpen size={16} />
                {s.total_count} 题
              </span>
              {(s.total_points ?? 0) > 0 && (
                <span className="rounded-full bg-emerald-50 px-3 py-1.5 font-medium text-emerald-700 tabular-nums">
                  {user
                    ? `${formatDeciNumber(s.earned_points ?? 0)}分 / ${formatDeciNumber(s.total_points ?? 0)}分`
                    : `共 ${formatDeciNumber(s.total_points ?? 0)}分`}
                </span>
              )}
              <ArrowUpRight className="ml-auto text-[#86868B] group-hover:text-[#0071E3]" size={18} />
            </div>
            <h2 className="text-2xl font-semibold break-words">{s.title}</h2>
            <p className="grow text-sm leading-6 break-words text-[#6E6E73]">{s.summary}</p>
            <Tags sheet={s} />
            {user && <Progress sheet={s} />}
          </Link>
        ))}
      </div>
    </div>
  )
}
