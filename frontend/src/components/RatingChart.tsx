import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import type { ProfileRatingPoint } from '../types'
import { getCfRatingTier } from '../utils/colors'

interface RatingChartProps {
  history: ProfileRatingPoint[]
  initialRating: number
}

const BANDS = [
  { y0: 0, y1: 1200, color: 'rgba(128,128,128,0.12)' },
  { y0: 1200, y1: 1400, color: 'rgba(0,128,0,0.12)' },
  { y0: 1400, y1: 1600, color: 'rgba(3,168,158,0.13)' },
  { y0: 1600, y1: 1900, color: 'rgba(0,0,255,0.10)' },
  { y0: 1900, y1: 2100, color: 'rgba(170,0,170,0.12)' },
  { y0: 2100, y1: 2400, color: 'rgba(255,140,0,0.13)' },
  { y0: 2400, y1: 4000, color: 'rgba(255,0,0,0.12)' },
]

export function RatingChart({ history, initialRating }: RatingChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const chart = echarts.init(containerRef.current)

    const values = history.map((h) => h.new_rating)
    const minVal = values.length ? Math.min(initialRating, ...values) : initialRating
    const maxVal = values.length ? Math.max(initialRating, ...values) : initialRating
    const yMin = Math.max(0, Math.floor((minVal - 150) / 100) * 100)
    const yMax = Math.ceil((maxVal + 150) / 100) * 100

    const points = history.map((h) => ({
      value: [new Date(h.contest_time).getTime(), h.new_rating],
      meta: h,
      itemStyle: {
        color: getCfRatingTier(h.new_rating).color,
        borderColor: '#ffffff',
        borderWidth: 2,
      },
    }))

    chart.setOption({
      grid: { left: 52, right: 24, top: 24, bottom: 38 },
      tooltip: {
        trigger: 'item',
        backgroundColor: '#0f172a',
        borderColor: '#1e293b',
        textStyle: { color: '#f8fafc', fontSize: 12 },
        formatter: (params: { data?: { meta?: ProfileRatingPoint } }) => {
          const m = params.data?.meta
          if (!m) return ''
          const sign = m.delta > 0 ? `+${m.delta}` : `${m.delta}`
          const deltaColor = m.delta >= 0 ? '#34d399' : '#fb7185'
          const dateStr = new Date(m.contest_time).toLocaleDateString('zh-CN')
          return `
            <div style="min-width:190px">
              <div style="font-weight:600;margin-bottom:4px">${m.contest_title}</div>
              <div style="color:#94a3b8;font-size:11px;margin-bottom:6px">${dateStr} · 第 ${m.rank} 名</div>
              <div>Rating: <b>${m.new_rating}</b> (<span style="color:${deltaColor}">${sign}</span>)</div>
              <div>表现分 Perf: <b>${m.perf_rating}</b> · σ: ${m.sig_after}</div>
            </div>
          `
        },
      },
      xAxis: {
        type: 'time',
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#64748b', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        min: yMin,
        max: yMax,
        splitLine: { lineStyle: { color: 'rgba(148,163,184,0.22)' } },
        axisLabel: { color: '#64748b', fontSize: 11 },
      },
      series: [
        {
          type: 'line',
          data: points,
          smooth: false,
          symbol: 'circle',
          symbolSize: 8,
          lineStyle: { color: '#334155', width: 2.2 },
          markArea: {
            silent: true,
            data: BANDS.map((b) => [{ yAxis: b.y0, itemStyle: { color: b.color } }, { yAxis: b.y1 }]),
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', color: '#64748b', width: 1 },
            data: [{ yAxis: initialRating, label: { formatter: `初始 ${initialRating}`, position: 'insideEndTop' } }],
          },
        },
      ],
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.dispose()
    }
  }, [history, initialRating])

  if (history.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 text-sm text-slate-500">
        本赛季暂无计分比赛记录（当前起点 Rating：{initialRating}）
      </div>
    )
  }

  return <div ref={containerRef} className="h-72 w-full" />
}
