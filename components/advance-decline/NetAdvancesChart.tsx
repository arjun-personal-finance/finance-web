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
  zoom: ZoomRange | null
  onZoomChange: (zoom: ZoomRange | null) => void
  height?: number
}

/** Net advances histogram (green >= 0, red < 0). */
export default function NetAdvancesChart({ points, zoom, onZoomChange, height = 220 }: NetAdvancesChartProps) {
  const chartRef = useRef<HighchartsReact.RefObject>(null)
  const onZoomRef = useLatest(onZoomChange)

  const options = useMemo<Highcharts.Options>(() => {
    const base = baseOptions({ height, onExtremes: (e) => makeExtremesHandler((z) => onZoomRef.current?.(z))(e) })
    return {
      ...base,
      yAxis: [coloredAxis('Net advances', COLORS.up, false, { plotLines: [{ value: 0, width: 1, color: '#555', zIndex: 3 }] })],
      series: [
        {
          type: 'column',
          name: 'Net advances',
          data: points.map((p) => [isoToUtcMs(p.date), p.net]),
          color: COLORS.up,
          negativeColor: COLORS.down,
          threshold: 0,
          borderWidth: 0,
          pointPadding: 0,
          groupPadding: 0,
          custom: { format: 'net' },
        },
      ],
    }
  }, [points, height, onZoomRef])

  useApplyZoom(chartRef, zoom, points)

  return (
    <div className="bg-white rounded-lg shadow-md p-4 border border-gray-200">
      <h3 className="text-sm font-semibold text-gray-900 mb-2">Net Advances (Advances − Declines)</h3>
      <HighchartsReact ref={chartRef} highcharts={Highcharts} constructorType="stockChart" options={options} />
    </div>
  )
}