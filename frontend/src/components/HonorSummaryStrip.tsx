import type { UserHonorSummaryOut } from '../types'
import { formatXcpcMedals } from '../utils/honors'

interface HonorSummaryStripProps {
  summary?: UserHonorSummaryOut | null
  compact?: boolean
  onJumpToDetails?: () => void
}

export function HonorSummaryStrip({ summary, compact = false, onJumpToDetails }: HonorSummaryStripProps) {
  if (!summary || summary.total === 0) return null

  const chips: { key: string; tag: string; tagCls: string; value: string }[] = []

  const regMedals = formatXcpcMedals(summary.xcpc_regional)
  if (regMedals) {
    chips.push({
      key: 'xcpc_regional',
      tag: 'XCPC 区域赛',
      tagCls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80',
      value: regMedals,
    })
  }

  const invCityMedals = formatXcpcMedals(summary.xcpc_inv_city)
  if (invCityMedals) {
    chips.push({
      key: 'xcpc_inv_city',
      tag: '邀请赛/市赛',
      tagCls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/80',
      value: invCityMedals,
    })
  }

  const lanqiaoItems: [keyof typeof summary.lanqiao, string][] = [
    ['nat1', '蓝桥杯国一'],
    ['nat2', '蓝桥杯国二'],
    ['nat3', '蓝桥杯国三'],
    ['prov1', '蓝桥杯省一'],
    ['prov2', '蓝桥杯省二'],
    ['prov3', '蓝桥杯省三'],
  ]
  for (const [field, label] of lanqiaoItems) {
    const cnt = summary.lanqiao[field]
    if (cnt > 0) {
      chips.push({
        key: `lq_${field}`,
        tag: label,
        tagCls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/80',
        value: `×${cnt}`,
      })
    }
  }

  const gpltItems: [keyof typeof summary.gplt, string][] = [
    ['nat1', '天梯赛国一'],
    ['nat2', '天梯赛国二'],
    ['nat3', '天梯赛国三'],
  ]
  for (const [field, label] of gpltItems) {
    const cnt = summary.gplt[field]
    if (cnt > 0) {
      chips.push({
        key: `gplt_${field}`,
        tag: label,
        tagCls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
        value: `×${cnt}`,
      })
    }
  }

  if (chips.length === 0) return null

  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? 'mt-3.5' : ''}`}>
      {chips.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={onJumpToDetails}
          className={`inline-flex items-center gap-2 rounded-xl border border-black/[0.07] bg-[#F5F5F7]/80 px-2.5 py-1.5 text-sm transition-colors ${
            onJumpToDetails ? 'cursor-pointer hover:border-[#0071E3]/40 hover:bg-white' : 'cursor-default'
          }`}
        >
          <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${c.tagCls}`}>
            {c.tag}
          </span>
          <span className="font-mono text-sm font-bold text-[#1D1D1F] tabular-nums">{c.value}</span>
        </button>
      ))}
    </div>
  )
}
