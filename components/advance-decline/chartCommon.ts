// Shared chart helpers: colours, zoom syncing between stacked charts, tooltip formatting.
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type Highcharts from 'highcharts/highstock'
import { formatCompact, formatNet, formatUtcMs } from '@/lib/advanceDecline'

export const COLORS = {
  ad: '#ED7D31', // orange: A/D line / ratio (left axis)
  price: '#0000FF', // blue: primary quote (right axis)
  compare: ['#7B1FA2', '#00897B', '#6D4C41'],
  up: '#26A64B',
  down: '#D32F2F',
  ema: '#1E3A8A',
  sma: ['#8E24AA', '#00838F', '#5D4037', '#AD1457', '#33691E'],
  grid: '#d9d9d9',
}

/** Visible x range in UTC milliseconds. null = show everything. */
export interface ZoomRange {
  min: number
  max: number
}

export type ValueFormat = 'int' | 'dec2' | 'net' | 'compact'

export function formatValue(kind: ValueFormat | undefined, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-'
  switch (kind) {
    case 'net':
      return formatNet(v)
    case 'int':
    case 'compact':
      return formatCompact(v)
    default:
      return v.toFixed(2)
  }
}

/** Keeps the latest callback in a ref so chart options do not change on every render. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)
  ref.current = value
  return ref
}

// While the user drags/pans, Highcharts fires afterSetExtremes on every step. Report at most once per
// animation frame. State lives at module level because the charts build a fresh handler per event.
let extremesFrame = 0
let queuedReport: { report: (z: ZoomRange | null) => void; zoom: ZoomRange | null } | null = null

/** afterSetExtremes handler: reports user zooms/pans/navigator drags (batched per frame), ignores our own sync calls. */
export function makeExtremesHandler(report: (z: ZoomRange | null) => void) {
  return function (e: Highcharts.AxisSetExtremesEventObject) {
    if (e.trigger === 'sync') return
    const { min, max, dataMin, dataMax } = e
    let zoom: ZoomRange | null
    if (typeof min !== 'number' || typeof max !== 'number') {
      zoom = null
    } else {
      const full = typeof dataMin === 'number' && typeof dataMax === 'number' && min <= dataMin && max >= dataMax
      zoom = full ? null : { min, max }
    }
    queuedReport = { report, zoom }
    if (extremesFrame) return
    extremesFrame = requestAnimationFrame(() => {
      extremesFrame = 0
      const q = queuedReport
      queuedReport = null
      if (q) q.report(q.zoom)
    })
  }
}

/** Applies the shared zoom to this chart (no event loop thanks to trigger 'sync'). */
export function useApplyZoom(chartRef: RefObject<{ chart?: Highcharts.Chart } | null>, zoom: ZoomRange | null, dataKey: unknown) {
  useEffect(() => {
    const chart = chartRef.current?.chart
    const axis = chart?.xAxis?.[0]
    if (!chart || !axis) return
    // This chart is the one being dragged/panned right now: it is the source of `zoom`, so don't pull it back.
    if ((chart as unknown as { mouseIsDown?: string | false }).mouseIsDown) return
    const { min, max, dataMin, dataMax } = axis.getExtremes()
    if (zoom === null) {
      if (min !== dataMin || max !== dataMax) axis.setExtremes(undefined, undefined, true, false, { trigger: 'sync' })
    } else if (min !== zoom.min || max !== zoom.max) {
      axis.setExtremes(zoom.min, zoom.max, true, false, { trigger: 'sync' })
    }
  }, [chartRef, zoom, dataKey])
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

interface SharedTooltipContext {
  x: number
  points?: {
    y: number | null
    color?: string
    series: { name: string; userOptions: { custom?: { format?: ValueFormat } } }
  }[]
}

/** Shared tooltip: date header + one row per series, formatted by series.custom.format. */
export function sharedTooltipFormatter(this: SharedTooltipContext): string {
  const rows = (this.points ?? []).map((p) => {
    const fmt = p.series.userOptions.custom?.format
    const color = typeof p.color === 'string' ? p.color : '#555'
    return `<span style="color:${color}">●</span> ${escapeHtml(p.series.name)}: <b>${formatValue(fmt, p.y)}</b>`
  })
  return `<b>${formatUtcMs(this.x)}</b><br/>${rows.join('<br/>')}`
}

/** Options common to all three stacked charts. */
export function baseOptions(opts: {
  height: number
  onExtremes: (e: Highcharts.AxisSetExtremesEventObject) => void
  navigator?: boolean
}): Highcharts.Options {
  return {
    chart: {
      height: opts.height,
      animation: false,
      // Click-and-drag pans horizontally (no selection box). Pinch still zooms on touch screens.
      panning: { enabled: true, type: 'x' },
      zooming: { pinchType: 'x' },
      spacingRight: 8,
    },
    credits: { enabled: false },
    title: { text: undefined },
    rangeSelector: { enabled: false },
    scrollbar: { enabled: false },
    navigator: { enabled: !!opts.navigator, height: 36 },
    legend: { enabled: true, align: 'left', verticalAlign: 'bottom', symbolRadius: 0, symbolWidth: 14, symbolHeight: 14 },
    tooltip: { shared: true, split: false, formatter: sharedTooltipFormatter as unknown as Highcharts.TooltipFormatterCallbackFunction },
    xAxis: {
      type: 'datetime',
      crosshair: true,
      gridLineWidth: 1,
      gridLineDashStyle: 'Dash',
      gridLineColor: COLORS.grid,
      events: { afterSetExtremes: opts.onExtremes },
    },
    plotOptions: {
      series: {
        animation: false,
        // Highstock groups points by default (columns would be SUMMED): keep values exact.
        dataGrouping: { enabled: false },
        marker: { enabled: false },
        states: { hover: { lineWidthPlus: 0 } },
      },
    },
  }
}

/** Y axis whose line/labels/title share the series colour. */
export function coloredAxis(title: string, color: string, opposite: boolean, extra: Highcharts.YAxisOptions = {}): Highcharts.YAxisOptions {
  return {
    title: { text: title, style: { color } },
    opposite,
    lineWidth: 2,
    lineColor: color,
    gridLineWidth: opposite ? 0 : 1,
    labels: {
      align: opposite ? 'left' : 'right',
      x: opposite ? 8 : -8,
      style: { color: '#444' },
      formatter: function () {
        return formatCompact(typeof this.value === 'number' ? this.value : Number(this.value))
      },
    },
    ...extra,
  }
}