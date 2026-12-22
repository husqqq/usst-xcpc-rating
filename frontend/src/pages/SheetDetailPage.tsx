import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CircleCheck, Circle, ArrowLeft, ChevronDown, BookOpen, Users, RefreshCw } from 'lucide-react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import type { Detail, Item, ExternalPlatform } from '../types'
import {
  bar,
  SheetSearch,
  filterPill,
  link,
  card,
  Progress,
  Tags,
  Badge,
  PlatformSelect,
  PointsBadge,
  Difficulty,
} from '../components/SheetControls'
import { SheetLeaderboardMatrix } from '../components/SheetLeaderboardMatrix'
import { SheetSolversModal, SolverButton } from '../components/SheetSolversModal'
import { formatDeciNumber } from '../utils/practiceRating'

export function SheetDetailPage() {
  const { slug = '' } = useParams(),
    { user } = useAuth()
  const [sheet, set] = useState<Detail>(),
    [error, fail] = useState(''),
    [toast, notify] = useState(''),
    [version, reload] = useState(0)
  const member = user?.role === 'member'
  const [syncing, setSyncing] = useState(false)
  const [ranking, setRanking] = useState(false)
  const [selected, open] = useState<Item>()
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())
  const participants = useMemo(
    () => new Set(sheet?.items.flatMap((p) => p.solvers?.map((s) => s.student_id) ?? [])).size,
    [sheet]
  )
  const [q, search] = useState(''),
    [status, filter] = useState(''),
    [platform, select] = useState<ExternalPlatform | ''>('')
  useEffect(() => {
    set(undefined)
    open(undefined)
    setRanking(false)
    setCollapsed(new Set())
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
        <h1 className="text-3xl font-bold tracking-tight break-words">{sheet.title}</h1>
        {sheet.summary && <p className="leading-7 break-words text-[#6E6E73]">{sheet.summary}</p>}
        <div className={bar + ' text-sm font-medium tabular-nums'}>
          <span className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1.5 text-[#0071E3]">
            <BookOpen size={16} />
            {sheet.total_count} 题
          </span>
          {(sheet.total_points ?? 0) > 0 && (
            <span className="inline-flex items-center rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-700">
              {user
                ? `${formatDeciNumber(sheet.earned_points ?? 0)}分 / ${formatDeciNumber(sheet.total_points ?? 0)}分`
                : `共 ${formatDeciNumber(sheet.total_points ?? 0)}分`}
            </span>
          )}
          <span className="inline-flex items-center gap-2 rounded-full bg-[#F5F5F7] px-3 py-1.5">
            <Users size={16} />
            {participants} 人参与
          </span>
          {member && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F5F7] px-3 py-1.5 text-[#0071E3] transition-colors hover:bg-blue-50 disabled:opacity-50"
              disabled={syncing}
              onClick={async () => {
                setSyncing(true)
                try {
                  const res = await api.syncSheetSolves(sheet.slug)
                  notify(
                    `本题单已同步：新增 ${res.new_solves_count} 题，本赛季训练分 +${formatDeciNumber(res.practice_rating_after)}`
                  )
                  reload((v) => v + 1)
                } catch (e) {
                  notify(e instanceof Error ? e.message : '同步失败')
                } finally {
                  setSyncing(false)
                }
              }}
            >
              <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
              {syncing ? '同步中…' : '同步本题单过题'}
            </button>
          )}
        </div>
        {sheet.description_md && (
          <div className="text-sm leading-7 whitespace-pre-wrap break-words">{sheet.description_md}</div>
        )}
        {user && <Progress sheet={sheet} />}
      </header>
      <div
        role="group"
        aria-label="题单视图"
        className="inline-flex max-w-full rounded-xl bg-black/[0.06] p-1 text-sm font-medium tabular-nums"
      >
        {['题目列表 (' + sheet.total_count + ')', '题单榜单 (' + participants + ' 人)'].map((label, i) => (
          <button
            key={i}
            aria-pressed={ranking === !!i}
            onClick={() => setRanking(!!i)}
            className={
              'rounded-lg px-3 py-2 transition sm:px-5 ' +
              (ranking === !!i ? 'bg-white shadow-sm' : 'text-[#6E6E73] hover:text-[#0071E3]')
            }
          >
            {label}
          </button>
        ))}
      </div>
      {selected && <SheetSolversModal item={selected} onClose={() => open(undefined)} />}
      {ranking ? (
        <SheetLeaderboardMatrix items={sheet.items} open={open} />
      ) : (
        <>
          <div className={bar}>
            <SheetSearch placeholder="搜索题号、标题、章节或备注" value={q} change={search} />
            <PlatformSelect value={platform} change={select} />
            {user && (
              <div className="flex gap-1.5">
                {[
                  ['', '全部'],
                  ['no', '未通过'],
                  ['yes', '已通过'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    className={filterPill(status === value)}
                    aria-pressed={status === value}
                    onClick={() => filter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {!sheet.items.some(matches) && (
            <p className="apple-card py-12 text-center text-sm text-[#6E6E73]">暂无匹配的题目</p>
          )}
          {groups.map(({ name, items }, i) => {
            const rows = items.filter(matches)
            if (!rows.length) return null
            const body = (
              <div className="divide-y divide-black/[0.06]">
                {rows.map((p) => (
                  <div className="flex flex-col gap-3 py-4 text-sm md:flex-row md:items-center" key={p.id}>
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {user &&
                        (p.solved ? (
                          <span title="已通过">
                            <CircleCheck size={19} className="text-emerald-600" />
                          </span>
                        ) : (
                          <Circle size={19} className="text-black/20" />
                        ))}
                      <Badge platform={p.platform} />
                      <div className="min-w-0 flex-1 break-words">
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
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2 tabular-nums md:flex-nowrap">
                      <div className="text-center md:w-32">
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
                      </div>
                      <div className="text-center md:w-16">
                        <PointsBadge value={p.effective_points} />
                      </div>
                      <div className="text-right md:w-44">
                        <SolverButton item={p} open={open} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
            const expanded = !collapsed.has(i)
            return (
              <section className="apple-card px-4 sm:px-5" key={i}>
                {name && (
                  <h2>
                    <button
                      aria-expanded={expanded}
                      className="flex w-full items-center gap-3 py-4 text-left font-semibold"
                      onClick={() =>
                        setCollapsed((prev) => {
                          const next = new Set(prev)
                          if (next.has(i)) next.delete(i)
                          else next.add(i)
                          return next
                        })
                      }
                    >
                      <span className="min-w-0 flex-1 break-words">{name}</span>
                      <span className="rounded-full bg-[#F5F5F7] px-3 py-1 text-xs font-medium text-[#6E6E73] tabular-nums">
                        {user && items.filter((p) => p.solved).length + ' / '}
                        {items.length} 题
                      </span>
                      <ChevronDown
                        size={17}
                        className={'text-[#86868B] transition-transform ' + (expanded ? '' : '-rotate-90')}
                      />
                    </button>
                  </h2>
                )}
                {expanded && <div className={name ? 'border-t border-black/[0.06]' : ''}>{body}</div>}
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
