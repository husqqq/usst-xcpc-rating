import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, ArrowUpRight } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { api } from '../api/client'
import type { Sheet } from '../types'
import { bar, btn, field, Progress, Tags } from '../components/SheetControls'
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
        <input
          type="search"
          className={field + ' w-full sm:w-72'}
          placeholder="搜索题单或标签"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        {['', ...new Set(data.flatMap((s) => s.tags))].map((t) => (
          <button
            key={t}
            aria-pressed={t === tag}
            className={'rounded-full px-4 py-2 text-sm ' + (tag === t ? 'bg-[#1D1D1F] text-white' : 'bg-white')}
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
            className="apple-card flex flex-col gap-4 p-6 transition hover:-translate-y-1 hover:shadow-lg"
            to={'/sheets/' + encodeURIComponent(s.slug)}
          >
            <div className={bar + ' text-sm text-[#0071E3]'}>
              <BookOpen size={20} />
              {s.total_count} 题<ArrowUpRight className="ml-auto" size={18} />
            </div>
            <h2 className="text-2xl font-semibold break-words">{s.title}</h2>
            <p className="grow text-sm text-[#6E6E73]">{s.summary}</p>
            <Tags sheet={s} />
            {user && <Progress sheet={s} />}
          </Link>
        ))}
      </div>
    </div>
  )
}
