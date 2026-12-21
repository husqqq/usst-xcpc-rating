import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CircleCheck, Circle, ArrowLeft } from 'lucide-react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import type { Detail, Item, ExternalPlatform } from '../types'
import {
  bar,
  field,
  link,
  card,
  Progress,
  Tags,
  Badge,
  PlatformSelect,
  points,
  Difficulty,
} from '../components/SheetControls'
export function SheetDetailPage() {
  const { slug = '' } = useParams(),
    { user } = useAuth()
  const [sheet, set] = useState<Detail>(),
    [error, fail] = useState(''),
    [toast, notify] = useState(''),
    [version, reload] = useState(0)
  const [q, search] = useState(''),
    [status, filter] = useState(''),
    [platform, select] = useState<ExternalPlatform | ''>('')
  useEffect(() => {
    set(undefined)
  }, [slug, user?.student_id, user?.role])
  useEffect(() => {
    let live = true
    fail('')
    api
      .getSheet(slug)
      .then((s) => live && set(s))
      .catch((e) => live && fail(String(e)))
    return () => {
      live = false
    }
  }, [slug, version, user?.student_id, user?.role])
  useEffect(() => {
    const timer = setTimeout(() => notify(''), 4000)
    return () => clearTimeout(timer)
  }, [version])
  const back = (
    <Link to="/sheets" className={link + ' inline-flex items-center gap-2'}>
      <ArrowLeft size={16} />
      全部题单
    </Link>
  )
  if (error || !sheet || sheet.slug !== slug)
    return (
      <>
        {back}
        <p>{error || '正在加载…'}</p>
      </>
    )
  const groups: { name: string; items: Item[] }[] = []
  for (const p of sheet.items) {
    if (groups.at(-1)?.name !== p.section_name) groups.push({ name: p.section_name, items: [] })
    groups[groups.length - 1].items.push(p)
  }
  const matches = (p: Item) =>
    (!user || !status || p.solved === (status === 'yes')) &&
    (!platform || platform === p.platform) &&
    [p.title, p.problem_key, p.note, p.section_name].join(' ').toLowerCase().includes(q.trim().toLowerCase())
  return (
    <div className="space-y-5">
      {back}
      {toast && (
        <div
          role="status"
          className="fixed bottom-8 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-black/90 px-5 py-3 text-white"
        >
          {toast}
        </div>
      )}
      <header className={card}>
        <Tags sheet={sheet} />
        <h1 className="text-3xl font-bold">{sheet.title}</h1>
        <p className="text-[#6E6E73]">{sheet.summary}</p>
        {user ? <Progress sheet={sheet} /> : <p>{sheet.total_count} 题</p>}
        <div className="text-sm leading-7 whitespace-pre-wrap break-words">{sheet.description_md}</div>
      </header>
      <div className={bar}>
        <select
          className={field}
          value={status}
          aria-label="通过状态"
          disabled={!user}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">全部状态</option>
          <option value="no">未通过</option>
          <option value="yes">已通过</option>
        </select>
        <PlatformSelect value={platform} change={select} />
        <input
          className={field + ' grow'}
          type="search"
          placeholder="搜索题号、标题、章节或备注"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {!sheet.items.some(matches) && '暂无匹配的题目'}
      {groups.map(({ name, items }, i) => {
        const rows = items.filter(matches)
        if (!rows.length) return null
        const body = (
          <div className="divide-y divide-black/5">
            {rows.map((p) => (
              <div className={bar + ' py-4 text-sm'} key={p.id}>
                {user &&
                  (p.solved ? (
                    <span
                      title={
                        p.first_ac_at
                          ? new Date(p.first_ac_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) +
                            ' 北京时间'
                          : '已通过'
                      }
                    >
                      <CircleCheck size={19} className="text-emerald-600" />
                    </span>
                  ) : (
                    <Circle size={19} className="text-black/20" />
                  ))}
                <Badge platform={p.platform} />
                <div className="min-w-40 flex-1 break-words">
                  <a
                    className="font-medium hover:text-[#0071E3]"
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span className="mr-2 font-mono text-[#0071E3]">{p.problem_key}</span>
                    {p.title}
                  </a>
                  {p.note && <p className="mt-1 text-xs text-[#6E6E73]">{p.note}</p>}
                </div>
                <Difficulty
                  p={p}
                  updated={
                    user?.role === 'admin'
                      ? (n) => {
                          notify('难度已更新，已重算 ' + n + ' 人')
                          reload((v) => v + 1)
                        }
                      : undefined
                  }
                />
                <span
                  className={
                    'rounded-full px-3 py-1 font-semibold ' +
                    (p.effective_points ? 'bg-blue-50 text-blue-700' : 'text-gray-400')
                  }
                >
                  {points(p.effective_points)}
                </span>
                <span className="text-xs text-[#6E6E73]">全队 {p.team_solved_count} 人</span>
              </div>
            ))}
          </div>
        )
        return name ? (
          <details open key={i} className="apple-card px-5 py-3">
            <summary className="cursor-pointer py-2 font-semibold">
              {name}
              <span className="float-right text-sm text-[#6E6E73]">
                {user && items.filter((p) => p.solved).length + ' / '}
                {items.length} 题
              </span>
            </summary>
            {body}
          </details>
        ) : (
          <div className="apple-card px-5" key={i}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
