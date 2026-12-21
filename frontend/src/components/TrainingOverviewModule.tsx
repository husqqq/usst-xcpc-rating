import { useMemo, useState } from 'react'
import type { HeatmapCellOut, TrainingSummaryOut } from '../types'
import { getCfRatingTier } from '../utils/colors'

interface TrainingOverviewModuleProps {
  summary: TrainingSummaryOut
  hasExternalHandles: boolean
  hasMultipleAccounts?: boolean
}

const TAG_ZH_MAP: Record<string, string> = {
  dp: '动态规划',
  greedy: '贪心',
  implementation: '模拟与实现',
  math: '数学',
  'data structures': '数据结构',
  'constructive algorithms': '构造',
  'brute force': '暴力枚举',
  'binary search': '二分查找',
  graphs: '图论',
  trees: '树',
  'dfs and similar': 'DFS / 搜索',
  sortings: '排序',
  'number theory': '数论',
  strings: '字符串',
  'two pointers': '双指针',
  combinatorics: '组合数学',
  bitmasks: '位运算 / 状压',
  'shortest paths': '最短路',
  dsu: '并查集',
  probabilities: '概率与期望',
  geometry: '计算几何',
  games: '博弈论',
  'divide and conquer': '分治',
  flows: '网络流',
  hashing: '哈希',
  interactive: '交互题',
  matrices: '矩阵',
  'string suffix structures': '后缀结构',
  fft: 'FFT / 多项式',
  'ternary search': '三分',
  'graph matchings': '图匹配',
  '2-sat': '2-SAT',
  'meet-in-the-middle': '折半搜索',
  'chinese remainder theorem': '中国剩余定理',
}

function formatTagLabel(tag: string): { primary: string; secondary?: string } {
  const zh = TAG_ZH_MAP[tag.toLowerCase()]
  return zh ? { primary: zh, secondary: tag } : { primary: tag }
}

interface GridDay {
  date: string
  ac: number
  submissions: number
  max_diff: number | null
  weekIndex: number
  dayOfWeek: number // 0=Sun..6=Sat
}

function buildHeatmapGrid(cells: HeatmapCellOut[]): {
  weeks: number
  days: GridDay[]
  monthLabels: { weekIndex: number; label: string }[]
} {
  const map = new Map<string, HeatmapCellOut>()
  for (const c of cells) map.set(c.date, c)

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(today)
  start.setDate(today.getDate() - 364)

  const firstDow = start.getDay()
  const days: GridDay[] = []
  const monthLabels: { weekIndex: number; label: string }[] = []
  let lastMonth = -1

  for (let i = 0; i < 365; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const iso = `${y}-${m}-${day}`
    const totalIndex = i + firstDow
    const weekIndex = Math.floor(totalIndex / 7)
    const dayOfWeek = totalIndex % 7
    const hit = map.get(iso)

    if (d.getMonth() !== lastMonth && (dayOfWeek === 0 || i === 0)) {
      monthLabels.push({ weekIndex, label: `${d.getMonth() + 1}月` })
      lastMonth = d.getMonth()
    }

    days.push({
      date: iso,
      ac: hit?.ac ?? 0,
      submissions: hit?.submissions ?? 0,
      max_diff: hit?.max_diff ?? null,
      weekIndex,
      dayOfWeek,
    })
  }

  const weeks = Math.floor((364 + firstDow) / 7) + 1
  return { weeks, days, monthLabels }
}

/** 3-level green count heatmap: 1题 / 2-3题 / 4+题 */
function countHeatColor(ac: number): string {
  if (ac <= 0) return '#EBEDF0'
  if (ac === 1) return '#9BE9A8'
  if (ac <= 3) return '#40C463'
  return '#216E39'
}

interface BrickStyle {
  name: string
  background: string
  isBrick: boolean
}

/** Codeforces-style difficulty brick wall based on daily max solved difficulty */
function getBrickStyle(ac: number, maxDiff: number | null): BrickStyle {
  if (ac <= 0) {
    return { name: '无过题', background: '#EBEDF0', isBrick: false }
  }
  if (maxDiff === null) {
    return { name: '无定级题', background: '#CBD5E1', isBrick: true }
  }
  if (maxDiff < 1200) {
    return { name: '灰砖', background: '#9CA3AF', isBrick: true }
  }
  if (maxDiff < 1400) {
    return { name: '绿砖', background: '#22C55E', isBrick: true }
  }
  if (maxDiff < 1600) {
    return { name: '青砖', background: '#06B6D4', isBrick: true }
  }
  if (maxDiff < 1900) {
    return { name: '蓝砖', background: '#3B82F6', isBrick: true }
  }
  if (maxDiff < 2100) {
    return { name: '紫砖', background: '#A855F7', isBrick: true }
  }
  if (maxDiff < 2400) {
    return { name: '橙砖', background: '#F97316', isBrick: true }
  }
  if (maxDiff < 3000) {
    return { name: '红砖', background: '#EF4444', isBrick: true }
  }
  return {
    name: '黑红砖',
    background: 'linear-gradient(135deg, #18181B 38%, #DC2626 38%)',
    isBrick: true,
  }
}

const BRICK_LEGEND: { label: string; background: string }[] = [
  { label: '<1200', background: '#9CA3AF' },
  { label: '1200+', background: '#22C55E' },
  { label: '1400+', background: '#06B6D4' },
  { label: '1600+', background: '#3B82F6' },
  { label: '1900+', background: '#A855F7' },
  { label: '2100+', background: '#F97316' },
  { label: '2400+', background: '#EF4444' },
  { label: '3000+', background: 'linear-gradient(135deg, #18181B 38%, #DC2626 38%)' },
]

export function TrainingOverviewModule({
  summary,
  hasExternalHandles,
  hasMultipleAccounts = false,
}: TrainingOverviewModuleProps) {
  const [visualMode, setVisualMode] = useState<'heatmap' | 'bricks'>('heatmap')
  const [hoveredDay, setHoveredDay] = useState<GridDay | null>(null)

  const { weeks, days, monthLabels, dayByCoord } = useMemo(() => {
    const built = buildHeatmapGrid(summary.heatmap)
    const lookup = new Map<string, GridDay>()
    for (const d of built.days) lookup.set(`${d.weekIndex}:${d.dayOfWeek}`, d)
    return { ...built, dayByCoord: lookup }
  }, [summary.heatmap])

  const maxTagCount = summary.tags.length > 0 ? summary.tags[0].count : 1
  const maxDiffCount =
    summary.difficulties.length > 0 ? Math.max(...summary.difficulties.map((d) => d.count)) : 1

  const readout = hoveredDay ?? days[days.length - 1]
  const readoutBrick = readout ? getBrickStyle(readout.ac, readout.max_diff) : null
  const hasAnyData = summary.total_solved > 0 || summary.total_submissions > 0

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-[#1D1D1F]">训练总览</h2>
        <p className="mt-1 text-base text-[#6E6E73]">
          {hasMultipleAccounts
            ? '汇总全部关联的 Codeforces、AtCoder、牛客与 USSTOJ账号刷题记录（相同过题已自动去重）'
            : '汇总 Codeforces、AtCoder、牛客与 USSTOJ刷题记录'}
        </p>
      </div>

      {!hasAnyData ? (
        <div className="apple-card p-10 text-center text-base text-[#6E6E73]">
          {hasExternalHandles
            ? '暂未同步到 Codeforces / AtCoder / 牛客 / USSTOJ 刷题记录，可在「设置」中点击「立即刷新」拉取。'
            : '绑定 Codeforces、AtCoder、牛客或 USSTOJ账号后，这里将自动展示训练总览、刷题热力图与算法标签分布。'}
        </div>
      ) : (
        <>
          {/* 1. Overview Metrics Strip (3 clean cards) */}
          <div className="grid gap-5 sm:grid-cols-3">
            <div className="apple-card p-6">
              <div className="text-sm font-medium text-[#6E6E73]">累计过题（CF + ATC + 牛客 + USSTOJ）</div>
              <div className="mt-2 text-4xl font-bold tracking-tight text-[#1D1D1F] tabular-nums">
                {summary.total_solved}
              </div>
              <div className="mt-2 text-sm text-[#6E6E73] tabular-nums">
                CF {summary.cf_solved} · AtCoder {summary.atcoder_solved} · 牛客 {summary.nowcoder_solved ?? 0} · USSTOJ {summary.hydro_solved ?? 0}
              </div>
            </div>

            <div className="apple-card p-6">
              <div className="text-sm font-medium text-[#6E6E73]">近期新增过题</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-[#0071E3] tabular-nums">
                  +{summary.solved_7d}
                </span>
                <span className="text-sm font-medium text-[#6E6E73]">近 7 天</span>
              </div>
              <div className="mt-2 text-sm text-[#6E6E73] tabular-nums">
                近 30 天新增 {summary.solved_30d} 题
              </div>
            </div>

            <div className="apple-card p-6">
              <div className="text-sm font-medium text-[#6E6E73]">连续刷题</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-emerald-600 tabular-nums">
                  {summary.current_streak}
                </span>
                <span className="text-sm font-medium text-[#6E6E73]">天</span>
              </div>
              <div className="mt-2 text-sm text-[#6E6E73] tabular-nums">
                最长连续 {summary.max_streak} 天 · 年活跃 {summary.active_days_365} 天
              </div>
            </div>
          </div>

          {/* 2. Dual-Mode 365-Day Heatmap / Difficulty Brick Wall */}
          <div className="apple-card p-6 sm:p-7">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-xl font-semibold text-[#1D1D1F]">刷题热力图</h3>
                <p className="mt-0.5 text-sm text-[#6E6E73]">
                  {visualMode === 'heatmap'
                    ? `近一年共活跃 ${summary.active_days_365} 天 · 按当日过题数着色`
                    : `近一年共活跃 ${summary.active_days_365} 天 · 按当日通过最难题难度着色`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {readout && readoutBrick && (
                  <div className="rounded-full bg-[#F5F5F7] px-4 py-1.5 text-sm font-medium text-[#1D1D1F] tabular-nums">
                    {readout.date} · 过题{' '}
                    <span className="font-semibold text-emerald-600">{readout.ac}</span>
                    {readout.max_diff !== null && (
                      <>
                        {' '}
                        · 最高难度 <span className="font-semibold">{readout.max_diff}</span>
                      </>
                    )}
                  </div>
                )}

                {/* Apple Segmented Control: 过题数 vs 难度 */}
                <div className="inline-flex rounded-full bg-black/[0.06] p-1">
                  <button
                    type="button"
                    onClick={() => setVisualMode('heatmap')}
                    className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                      visualMode === 'heatmap'
                        ? 'bg-white text-[#1D1D1F] shadow-xs'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    过题数
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisualMode('bricks')}
                    className={`rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                      visualMode === 'bricks'
                        ? 'bg-white text-[#1D1D1F] shadow-xs'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    难度
                  </button>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto pb-2">
              <div className="inline-block min-w-[740px]">
                {/* Month labels */}
                <div className="mb-1.5 flex pl-9 text-xs font-medium text-[#6E6E73]">
                  {Array.from({ length: weeks }).map((_, w) => {
                    const m = monthLabels.find((x) => x.weekIndex === w)
                    return (
                      <div key={w} className="w-[15px] shrink-0 text-left">
                        {m ? <span className="whitespace-nowrap">{m.label}</span> : ''}
                      </div>
                    )
                  })}
                </div>

                <div className="flex gap-1.5">
                  {/* Weekday labels */}
                  <div className="flex w-7 flex-col justify-between py-0.5 text-right text-xs text-[#86868B]">
                    <span></span>
                    <span>一</span>
                    <span></span>
                    <span>三</span>
                    <span></span>
                    <span>五</span>
                    <span></span>
                  </div>

                  {/* 53x7 Grid */}
                  <div className="flex gap-[3px]">
                    {Array.from({ length: weeks }).map((_, w) => (
                      <div key={w} className="flex flex-col gap-[3px]">
                        {Array.from({ length: 7 }).map((__, dow) => {
                          const cell = dayByCoord.get(`${w}:${dow}`)
                          if (!cell) {
                            return <div key={dow} className="h-[12px] w-[12px]" />
                          }
                          const isHovered = hoveredDay?.date === cell.date
                          if (visualMode === 'heatmap') {
                            const bg = countHeatColor(cell.ac)
                            return (
                              <button
                                key={dow}
                                type="button"
                                onMouseEnter={() => setHoveredDay(cell)}
                                onFocus={() => setHoveredDay(cell)}
                                title={`${cell.date}：过题 ${cell.ac} 题`}
                                className={`h-[12px] w-[12px] rounded-[3px] transition-transform ${
                                  isHovered ? 'scale-125 ring-2 ring-[#1D1D1F]/40' : ''
                                }`}
                                style={{ backgroundColor: bg }}
                              />
                            )
                          }

                          const brick = getBrickStyle(cell.ac, cell.max_diff)
                          return (
                            <button
                              key={dow}
                              type="button"
                              onMouseEnter={() => setHoveredDay(cell)}
                              onFocus={() => setHoveredDay(cell)}
                              title={
                                cell.ac > 0
                                  ? `${cell.date}：过题 ${cell.ac} 题${
                                      cell.max_diff !== null
                                        ? ` · 最高难度 ${cell.max_diff}`
                                        : ' · 无定级题'
                                    }`
                                  : `${cell.date}：无过题`
                              }
                              className={`h-[12px] w-[12px] rounded-[2.5px] transition-transform ${
                                brick.isBrick
                                  ? 'shadow-[inset_0_1px_0_rgba(255,255,255,0.38),inset_0_-1px_0_rgba(0,0,0,0.18)]'
                                  : ''
                              } ${isHovered ? 'scale-125 ring-2 ring-[#1D1D1F]/50' : ''}`}
                              style={{ background: brick.background }}
                            />
                          )
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Mode-specific Legend */}
            {visualMode === 'heatmap' ? (
              <div className="mt-3 flex flex-wrap items-center justify-end gap-4 text-xs text-[#6E6E73]">
                {[
                  { label: '0 题', color: '#EBEDF0' },
                  { label: '1 题', color: '#9BE9A8' },
                  { label: '2–3 题', color: '#40C463' },
                  { label: '4+ 题', color: '#216E39' },
                ].map((item) => (
                  <span key={item.label} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-3 w-3 rounded-[3px]"
                      style={{ backgroundColor: item.color }}
                    />
                    {item.label}
                  </span>
                ))}
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center justify-end gap-3 text-xs text-[#6E6E73]">
                {BRICK_LEGEND.map((item) => (
                  <span key={item.label} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-3 w-3 rounded-[2.5px] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),inset_0_-1px_0_rgba(0,0,0,0.18)]"
                      style={{ background: item.background }}
                    />
                    {item.label}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 3. Tags & Difficulty Distribution */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Tags Card */}
            <div className="apple-card flex flex-col p-6 sm:p-7">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-xl font-semibold text-[#1D1D1F]">算法标签分布</h3>
                <span className="text-sm text-[#6E6E73]">共 {summary.tags.length} 类标签</span>
              </div>

              {summary.tags.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-12 text-base text-[#86868B]">
                  暂无标签数据（来自 Codeforces AC 题目）
                </div>
              ) : (
                <div className="max-h-[360px] space-y-2.5 overflow-y-auto pr-1">
                  {summary.tags.map((item) => {
                    const { primary, secondary } = formatTagLabel(item.tag)
                    const pct = Math.max(4, Math.round((item.count / maxTagCount) * 100))
                    return (
                      <div key={item.tag} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-base">
                          <div className="truncate">
                            <span className="font-medium text-[#1D1D1F]">{primary}</span>
                            {secondary && (
                              <span className="ml-2 font-mono text-xs text-[#86868B]">{secondary}</span>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-base font-semibold text-[#1D1D1F] tabular-nums">
                            {item.count}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#F5F5F7]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#0071E3] to-[#2997FF]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Difficulty Distribution Card */}
            <div className="apple-card flex flex-col p-6 sm:p-7">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-xl font-semibold text-[#1D1D1F]">难度分布</h3>
                <span className="text-sm text-[#6E6E73]">CF + AtCoder 合并</span>
              </div>

              {summary.difficulties.length === 0 ? (
                <div className="flex flex-1 items-center justify-center py-12 text-base text-[#86868B]">
                  暂无题目难度数据
                </div>
              ) : (
                <div className="space-y-3">
                  {summary.difficulties.map((d) => {
                    const tier = getCfRatingTier(d.bucket)
                    const pct = Math.max(4, Math.round((d.count / maxDiffCount) * 100))
                    return (
                      <div key={d.bucket} className="flex items-center gap-3.5 text-base">
                        <span
                          className="w-16 shrink-0 text-right font-mono font-semibold tabular-nums"
                          style={{ color: tier.color }}
                        >
                          {d.label}
                        </span>
                        <div className="h-3.5 flex-1 overflow-hidden rounded-full bg-[#F5F5F7]">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${pct}%`, backgroundColor: tier.color, opacity: 0.82 }}
                          />
                        </div>
                        <span className="w-10 shrink-0 text-right font-mono font-semibold text-[#1D1D1F] tabular-nums">
                          {d.count}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
