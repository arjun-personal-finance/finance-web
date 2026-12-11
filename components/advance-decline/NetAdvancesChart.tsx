'use client'

import { useMemo, useRef } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { isoToUtcMs } from '@/lib/advanceDecline'
import type { AdPoint } from '@/lib/advanceDecline'
import { COLORS, baseOptions, coloredAxis, makeExtremesHandler, useApplyZoom, useLatest } from './chartCommon'
import type { ZoomRange } from './chartCommon'

interface NetAdvancesChartProps {
  points: AdPoint[]
  emaPeriod: number
  zoom: ZoomRange | null
  onZoomChange: (zoom: ZoomRange | null) => void
  height?: number
}

/** Net advances histogram (green >= 0, red < 0) with the EMA of net advances on top. */
export default function NetAdvancesChart({ points, emaPeriod, zoom, onZoomChange, height = 220 }: NetAdvancesChartProps) {
  const chartRef = useRef<HighchartsReact.RefObject>(null)
  const onZoomRef = useLatest(onZoomChange)
  const xs = useMemo(() => points.map((p) => isoToUtcMs(p.date)), [points])

  const options = useMemo<Highcharts.Options>(() => {
    const emaKey = String(emaPeriod)
    const hasEma = points.some((p) => p.ema && p.ema[emaKey] !== undefined)
    const series: Highcharts.SeriesOptionsType[] = [
      {
        type: 'column',
        name: 'Net advances',
        data: points.map((p, i) => [xs[i], p.net]),
        color: COLORS.up,
        negativeColor: COLORS.down,
        threshold: 0,
        borderWidth: 0,
        pointPadding: 0,
        groupPadding: 0,
        custom: { format: 'net' },
      },
    ]
    if (hasEma) {
      series.push({
        type: 'line',
        name: `EMA(${emaPeriod}) of net advances`,
        data: points.map((p, i) => [xs[i], p.ema?.[emaKey] ?? null]),
        color: COLORS.ema,
        lineWidth: 1.6,
        connectNulls: false,
        custom: { format: 'dec2' },
      })
    }
    const base = baseOptions({
      height,
      onExtremes: (e) => makeExtremesHandler((z) => onZoomRef.current?.(z))(e),
    })
    return {
      ...base,
      yAxis: [
        coloredAxis('Net advances', COLORS.up, false, {
          plotLines: [{ value: 0, width: 1, color: '#555', zIndex: 3 }],
        }),
      ],
      series,
    }
  }, [points, emaPeriod, height, xs, onZoomRef])

  useApplyZoom(chartRef, zoom, points)

  return (
    <div className="bg-white rounded-lg shadow-md p-4 border border-gray-200">
      <h3 className="text-sm font-semibold text-gray-900 mb-2">Net Advances (Advances − Declines)</h3>
      <HighchartsReact ref={chartRef} highcharts={Highcharts} constructorType="stockChart" options={options} />
    </div>
  )
}
