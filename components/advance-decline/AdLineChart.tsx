'use client'

import { useMemo, useRef } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { isoToUtcMs } from '@/lib/advanceDecline'
import type { AdPoint, Dataset, QuoteLine } from '@/lib/advanceDecline'
import { COLORS, baseOptions, coloredAxis, makeExtremesHandler, useApplyZoom, useLatest } from './chartCommon'
import type { ZoomRange } from './chartCommon'
import { FullscreenButton, useFullscreen } from './fullscreen'

interface AdLineChartProps {
  points: AdPoint[]
  maPeriods: number[] // NEW: periods the backend computed (use data.ma_periods)
  quotes: QuoteLine[]
  indexed: boolean // quotes are rebased to 100 (Compare mode)
  dataset: Dataset
  zoom: ZoomRange | null
  onZoomChange: (zoom: ZoomRange | null) => void
  height?: number
}

/** Cumulative A/D line (left axis) vs quote(s) (right axis). Owns the range slider that drives all charts. */
export default function AdLineChart({ points, maPeriods, quotes, indexed, dataset, zoom, onZoomChange, height = 420 }: AdLineChartProps) {
  const chartRef = useRef<HighchartsReact.RefObject>(null)
  const onZoomRef = useLatest(onZoomChange)
  const xs = useMemo(() => points.map((p) => isoToUtcMs(p.date)), [points])

  const fs = useFullscreen<HTMLDivElement>()
  const chartHeight = fs.isFullscreen ? Math.max(360, fs.viewportH - 90) : height

  const options = useMemo<Highcharts.Options>(() => {
    const adName = dataset === 'monthly' ? 'AD Line (monthly avg)' : 'AD Line'
    const rightTitle = indexed ? 'Indexed (start = 100)' : (quotes[0]?.label ?? '')
    const series: Highcharts.SeriesOptionsType[] = [
      {
        type: 'line',
        name: adName,
        data: points.map((p, i) => [xs[i], p.cum_ad]),
        yAxis: 0,
        color: COLORS.ad,
        lineWidth: 1.2,
        custom: { format: 'compact' },
      },
      ...maPeriods.map((period, k): Highcharts.SeriesOptionsType => ({
        type: 'line',
        name: `SMA ${period} of AD Line`,
        data: points.map((p, i) => [xs[i], p.ma?.[String(period)] ?? null]),
        yAxis: 0,
        color: COLORS.sma[k % COLORS.sma.length],
        lineWidth: 1.2,
        dashStyle: 'ShortDash',
        custom: { format: 'compact' },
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
    const yAxis: Highcharts.YAxisOptions[] = [coloredAxis(dataset === 'monthly' ? 'Cumulative (of monthly average net advances)' : 'Cumulative A/D line', COLORS.ad, false)]
    if (quotes.length > 0) yAxis.push(coloredAxis(rightTitle, COLORS.price, true, { startOnTick: false, endOnTick: false }))

    const base = baseOptions({
      height: chartHeight,
      navigator: true,
      onExtremes: (e) => makeExtremesHandler((z) => onZoomRef.current?.(z))(e),
    })
    return { ...base, yAxis, series }
  }, [points, maPeriods, quotes, indexed, dataset, chartHeight, xs, onZoomRef])

  useApplyZoom(chartRef, zoom, points)

  return (
    <div
      ref={fs.ref}
      className={`bg-white rounded-lg shadow-md p-4 border border-gray-200 ${
        fs.isFullscreen ? 'fixed inset-0 z-50 overflow-auto rounded-none' : ''
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-gray-900">NSE Advance Decline Line Chart (AD Line Chart)</h3>
        <div className="flex items-center gap-2">
          {zoom !== null && (
            <button
              type="button"
              onClick={() => onZoomChange(null)}
              className="px-2.5 py-1 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
            >
              Show all
            </button>
          )}
          <FullscreenButton isFullscreen={fs.isFullscreen} onClick={fs.toggle} />
        </div>
      </div>
      <HighchartsReact ref={chartRef} highcharts={Highcharts} constructorType="stockChart" options={options} />
    </div>
  )
}