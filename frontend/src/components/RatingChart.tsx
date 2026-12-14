import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import type { ProfileRatingPoint } from '../types'
import { getCfRatingTier } from '../utils/colors'

interface RatingChartProps {
  history: ProfileRatingPoint[]
  initialRating: number
}

const BANDS = [
  { y0: 0, y1: 1200, color: 'rgba(128,128,128,0.10)' },
  { y0: 1200, y1: 1400, color: 'rgba(0,128,0,0.10)' },
  { y0: 1400, y1: 1600, color: 'rgba(3,168,158,0.12)' },
  { y0: 1600, y1: 1900, color: 'rgba(0,113,227,0.10)' },
  { y0: 1900, y1: 2100, color: 'rgba(170,0,170,0.10)' },
  { y0: 2100, y1: 2400, color: 'rgba(255,140,0,0.12)' },
  { y0: 2400, y1: 4000, color: 'rgba(255,59,48,0.10)' },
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
        borderWidth: 2.5,
      },
    }))

    chart.setOption({
      grid: { left: 60, right: 28, top: 28, bottom: 44 },
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(29,29,31,0.92)',
        borderColor: 'rgba(255,255,255,0.12)',
        borderRadius: 14,
        padding: [12, 16],
        textStyle: { color: '#F5F5F7', fontSize: 14 },
        formatter: (params: { data?: { meta?: ProfileRatingPoint } }) => {
          const m = params.data?.meta
          if (!m) return ''
          const sign = m.delta > 0 ? `+${m.delta}` : `${m.delta}`
          const deltaColor = m.delta >= 0 ? '#30D158' : '#FF453A'
          const dateStr = new Date(m.contest_time).toLocaleDateString('zh-CN')
          return `
            <div style="min-width:210px;line-height:1.6">
              <div style="font-weight:600;font-size:15px;margin-bottom:2px">${m.contest_title}</div>
              <div style="color:#A1A1A6;font-size:13px;margin-bottom:6px">${dateStr} · 第 ${m.rank} 名</div>
              <div>Rating：<b>${m.new_rating}</b> (<span style="color:${deltaColor};font-weight:600">${sign}</span>)</div>
              <div>表现分 Perf：<b>${m.perf_rating}</b> · σ = ${m.sig_after}</div>
            </div>
          `
        },
      },
      xAxis: {
        type: 'time',
        axisLine: { lineStyle: { color: '#D2D2D7' } },
        axisLabel: { color: '#6E6E73', fontSize: 13 },
      },
      yAxis: {
        type: 'value',
        min: yMin,
        max: yMax,
        splitLine: { lineStyle: { color: 'rgba(0,0,0,0.06)' } },
        axisLabel: { color: '#6E6E73', fontSize: 13 },
      },
      series: [
        {
          type: 'line',
          data: points,
          smooth: false,
          symbol: 'circle',
          symbolSize: 10,
          lineStyle: { color: '#1D1D1F', width: 2.5 },
          markArea: {
            silent: true,
            data: BANDS.map((b) => [{ yAxis: b.y0, itemStyle: { color: b.color } }, { yAxis: b.y1 }]),
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', color: '#86868B', width: 1.2 },
            data: [
              {
                yAxis: initialRating,
                label: {
                  formatter: `初始 ${initialRating}`,
                  position: 'insideEndTop',
                  fontSize: 13,
                  color: '#6E6E73',
                },
              },
            ],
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
      <div className="flex h-72 items-center justify-center rounded-2xl border border-dashed border-black/10 bg-[#F5F5F7] text-base text-[#6E6E73]">
        本赛季暂无计分比赛记录（当前起点 Rating：{initialRating}）
      </div>
    )
  }

  return <div ref={containerRef} className="h-80 w-full" />
}
