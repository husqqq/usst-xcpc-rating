import type { HonorCategory, HonorDivision, HonorPodium, HonorXcpcSummary } from '../types'

export const HONOR_PODIUM_OPTIONS: { value: '' | HonorPodium; label: string }[] = [
  { value: '', label: '无（非冠亚季军）' },
  { value: '冠军', label: '冠军' },
  { value: '亚军', label: '亚军' },
  { value: '季军', label: '季军' },
]

export const LANQIAO_DIVISIONS: HonorDivision[] = [
  'C/C++ A组',
  'C/C++ B组',
  'Java A组',
  'Java B组',
  'Python A组',
  'Python B组',
]

export function getAwardBadgeClass(level: string): string {
  switch (level) {
    case 'gold':
    case 'nat1':
      return 'bg-amber-100/90 text-amber-800 border border-amber-300/80'
    case 'silver':
    case 'nat2':
      return 'bg-slate-100 text-slate-700 border border-slate-300/80'
    case 'bronze':
    case 'nat3':
      return 'bg-orange-100/90 text-orange-800 border border-orange-300/80'
    case 'prov1':
      return 'bg-blue-50 text-[#0066CC] border border-blue-200/90'
    case 'prov2':
      return 'bg-teal-50 text-teal-700 border border-teal-200/90'
    default:
      return 'bg-slate-100/80 text-slate-600 border border-slate-200'
  }
}

export function getAwardOrbStyle(level: string): { cls: string; text: string } {
  switch (level) {
    case 'gold':
      return { cls: 'bg-gradient-to-br from-amber-300 to-amber-600 text-white', text: '金' }
    case 'nat1':
      return { cls: 'bg-gradient-to-br from-amber-300 to-amber-600 text-white', text: '国一' }
    case 'silver':
      return { cls: 'bg-gradient-to-br from-slate-300 to-slate-500 text-white', text: '银' }
    case 'nat2':
      return { cls: 'bg-gradient-to-br from-slate-300 to-slate-500 text-white', text: '国二' }
    case 'bronze':
      return { cls: 'bg-gradient-to-br from-orange-300 to-orange-700 text-white', text: '铜' }
    case 'nat3':
      return { cls: 'bg-gradient-to-br from-orange-300 to-orange-700 text-white', text: '国三' }
    case 'prov1':
      return { cls: 'bg-gradient-to-br from-sky-400 to-[#0071E3] text-white', text: '省一' }
    case 'prov2':
      return { cls: 'bg-gradient-to-br from-teal-400 to-teal-700 text-white', text: '省二' }
    default:
      return { cls: 'bg-gradient-to-br from-slate-400 to-slate-600 text-white', text: '省三' }
  }
}

export function getCategoryTag(
  category: HonorCategory,
  subtype: string,
  subtypeLabel: string
): { label: string; cls: string } {
  if (category === 'xcpc' && subtype === 'regional') {
    return { label: 'XCPC · 区域赛', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80' }
  }
  if (category === 'xcpc') {
    return {
      label: `XCPC · ${subtypeLabel}`,
      cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/80',
    }
  }
  if (category === 'gplt') {
    return { label: '天梯赛', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80' }
  }
  return {
    label: `蓝桥杯 · ${subtypeLabel}`,
    cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/80',
  }
}

export function formatXcpcMedals(summary: HonorXcpcSummary): string {
  const parts: string[] = []
  if (summary.gold > 0) parts.push(`${summary.gold}金`)
  if (summary.silver > 0) parts.push(`${summary.silver}银`)
  if (summary.bronze > 0) parts.push(`${summary.bronze}铜`)
  return parts.join('')
}
