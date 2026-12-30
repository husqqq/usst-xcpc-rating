const SHANGHAI_TZ = 'Asia/Shanghai'

const shanghaiYearFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHANGHAI_TZ,
  year: 'numeric',
})

const shanghaiDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHANGHAI_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function formatShanghaiYear(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = shanghaiYearFmt.formatToParts(d)
  const year = parts.find((p) => p.type === 'year')?.value
  return year || ''
}

export function formatShanghaiDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = shanghaiDateFmt.formatToParts(d)
  const year = parts.find((p) => p.type === 'year')?.value
  const month = parts.find((p) => p.type === 'month')?.value
  const day = parts.find((p) => p.type === 'day')?.value
  if (!year || !month || !day) return ''
  return `${year}-${month}-${day}`
}

export function groupPostsByShanghaiYear<
  T extends { published_at?: string | null; created_at?: string | null }
>(items: readonly T[]): [string, T[]][] {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const year = formatShanghaiYear(item.published_at || item.created_at) || '未知'
    const bucket = map.get(year)
    if (bucket) bucket.push(item)
    else map.set(year, [item])
  }
  return [...map.entries()]
}
