'use client'

import { useMemo, useRef, useState } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { isoToUtcMs } from '@/lib/advanceDecline'
import type { AdPoint, QuoteLine } from '@/lib/advanceDecline'
import { COLORS, baseOptions, coloredAxis, makeExtremesHandler, useApplyZoom, useLatest } from './chartCommon'
import type { ZoomRange } from './chartCommon'

interface RatioChartProps {
  points: AdPoint[]
  quotes: QuoteLine[]
  indexed: boolean
  smaPeriods: number[]
  zoom: ZoomRange | null
  onZoomChange: (zoom: ZoomRange | null) => void
  height?: number
}

const GUIDES = [
  { value: 3, label: '3.0 exhaustion high' },
  { value: 1, label: '1.0 neutral' },
  { value: 0.3, label: '0.3 exhaustion low' },
]

/** Daily A/D ratio (left axis, starts at 0, never clipped) + SMA lines vs quote(s) (right axis). */
export default function RatioChart({ points, quotes, indexed, smaPeriods, zoom, onZoomChange, height = 340 }: RatioChartProps) {
  const chartRef = useRef<HighchartsReact.RefObject>(null)
  const onZoomRef = useLatest(onZoomChange)
  const [guides, setGuides] = useState(true)
  const xs = useMemo(() => points.map((p) => isoToUtcMs(p.date)), [points])

  const options = useMemo<Highcharts.Options>(() => {
    const series: Highcharts.SeriesOptionsType[] = [
      {
        type: 'line',
        name: 'A/D Ratio',
        data: points.map((p, i) => [xs[i], p.ratio]),
        yAxis: 0,
        color: COLORS.ad,
        lineWidth: 1.2,
        custom: { format: 'dec2' },
      },
      ...smaPeriods.map((period, i): Highcharts.SeriesOptionsType => ({
        type: 'line',
        name: `SMA(${period}) of ratio`,
        data: points.map((p, j) => [xs[j], p.ma?.[String(period)] ?? null]),
        yAxis: 0,
        color: COLORS.sma[i % COLORS.sma.length],
        lineWidth: 1.6,
        custom: { format: 'dec2' },
      })),
      ...quotes.map((q, i): Highcharts.SeriesOptionsType => ({
        type: 'line',
        name: q.label,
        data: q.values.map((v, j) => [xs[j], v]),
        yAxis: 1,
        color: i === 0 ? COLORS.price : COLORS.compare[(i - 1) % COLORS.compare.length],
        lineWidth: 1.2,
        connectNulls: true,
        custom: { format: indexed ? 'dec2' : 'compact' },
      })),
    ]
    const left = coloredAxis('A/D ratio', COLORS.ad, false, {
      min: 0,
      plotLines: guides
        ? GUIDES.map((g) => ({
            value: g.value,
            width: 1,
            dashStyle: 'Dash' as const,
            color: '#999',
            zIndex: 3,
            label: { text: g.label, align: 'left' as const, x: 4, style: { color: '#777', fontSize: '10px' } },
          }))
        : [],
    })
    const yAxis: Highcharts.YAxisOptions[] = [left]
    if (quotes.length > 0) {
      yAxis.push(coloredAxis(indexed ? 'Indexed (start = 100)' : (quotes[0]?.label ?? ''), COLORS.price, true, { startOnTick: false, endOnTick: false }))
    }
    const base = baseOptions({
      height,
      onExtremes: (e) => makeExtremesHandler((z) => onZoomRef.current?.(z))(e),
    })
    return { ...base, yAxis, series }
  }, [points, quotes, indexed, smaPeriods, guides, height, xs, onZoomRef])

  useApplyZoom(chartRef, zoom, points)

  return (
    <div className="bg-white rounded-lg shadow-md p-4 border border-gray-200">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-gray-900">Historical NSE Advance Decline Ratio Chart</h3>
        <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
          <input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} className="rounded border-gray-300" />
          Guides (3.0 / 1.0 / 0.3)
        </label>
      </div>
      <HighchartsReact ref={chartRef} highcharts={Highcharts} constructorType="stockChart" options={options} />
    </div>
  )
}
