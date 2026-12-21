'use client'

import { useMemo, useRef, useState } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { formatUtcMs, isoToUtcMs } from '@/lib/advanceDecline'
import type { AdPoint, Dataset, QuoteLine } from '@/lib/advanceDecline'
import { COLORS, baseOptions, coloredAxis, makeExtremesHandler, useApplyZoom, useLatest } from './chartCommon'
import type { ZoomRange } from './chartCommon'
import { FullscreenButton, useFullscreen } from './fullscreen'
import { DIV_CONFIG, findDivergences, findPeaks, formatDuration, statusAt } from './divergence'
import type { DivKind, DivTier } from './divergence'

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

const BAND_COLOR: Record<DivKind, Record<DivTier, string>> = {
  negative: { short: 'rgba(245,158,11,0.16)', medium: 'rgba(220,38,38,0.12)', long: 'rgba(220,38,38,0.24)' },
  positive: { short: 'rgba(34,197,94,0.12)', medium: 'rgba(34,197,94,0.18)', long: 'rgba(34,197,94,0.28)' },
}
const CHIP_CLS: Record<DivKind, Record<DivTier, string>> = {
  negative: { short: 'bg-amber-100 text-amber-800', medium: 'bg-red-100 text-red-800', long: 'bg-red-200 text-red-900' },
  positive: { short: 'bg-green-100 text-green-800', medium: 'bg-green-100 text-green-800', long: 'bg-green-200 text-green-900' },
}
const MEANING: Record<DivKind, Record<DivTier, string>> = {
  negative: {
    short: 'A few weeks: usually just a correction inside an ongoing bull market.',
    medium: 'Building: breadth is lagging the index for a while. Watch for support breaking.',
    long: 'Several months: a problem. Weinstein watches for the A/D line and the index breaking down from a top.',
  },
  positive: {
    short: 'A few weeks: early. Sectors may be starting to hold up.',
    medium: 'Building: breadth is holding up better than the index.',
    long: 'Several months: a long-term positive. The longer it lasts, the more significant the reversal.',
  },
}

/** Cumulative A/D line (left axis) vs quote(s) (right axis). Owns the range slider that drives all charts. */
export default function AdLineChart({ points, maPeriods, quotes, indexed, dataset, zoom, onZoomChange, height = 420 }: AdLineChartProps) {
  const chartRef = useRef<HighchartsReact.RefObject>(null)
  const onZoomRef = useLatest(onZoomChange)
  const xs = useMemo(() => points.map((p) => isoToUtcMs(p.date)), [points])
  const [showDiv, setShowDiv] = useState(true)

  const fs = useFullscreen<HTMLDivElement>()
  const chartHeight = fs.isFullscreen ? Math.max(360, fs.viewportH - 90) : height

  // ---- divergence analysis (index = the primary quote) ----------------------
  const primary = quotes[0] ?? null
  const lookback = DIV_CONFIG[dataset].lookback
  const enoughHistory = points.length > lookback
  const analysis = useMemo(() => {
    if (!primary || primary.values.length !== points.length) return null
    const ad = points.map((p) => p.cum_ad)
    return {
      runs: findDivergences(xs, ad, primary.values, dataset),
      peaks: findPeaks(xs, ad, primary.values),
    }
  }, [points, xs, primary, dataset])

  // Right edge of the visible range -> bar index (so the badge follows what you are looking at)
  const rightIdx = useMemo(() => {
    if (zoom === null) return xs.length - 1
    let lo = 0
    let hi = xs.length - 1
    let ans = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (xs[mid] <= zoom.max) {
        ans = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return ans
  }, [zoom, xs])
  const status = analysis ? statusAt(analysis.runs, xs, rightIdx, dataset) : null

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

    // Divergence bands + peak markers live on the x axis (they don't depend on zoom, so panning never rebuilds them)
    const xBase = (Array.isArray(base.xAxis) ? base.xAxis[0] : base.xAxis) ?? {}
    const active = showDiv && enoughHistory && analysis
    const plotBands: Highcharts.XAxisPlotBandsOptions[] = active
      ? analysis.runs.map((r) => ({ from: r.from, to: r.to, color: BAND_COLOR[r.kind][r.tier], zIndex: 0 }))
      : []
    const plotLines: Highcharts.XAxisPlotLinesOptions[] =
      active && analysis.peaks
        ? [
            {
              value: analysis.peaks.adX,
              color: COLORS.ad,
              width: 1,
              dashStyle: 'Dash',
              zIndex: 4,
              label: { text: 'A/D peak', align: 'right', x: -4, rotation: 0, style: { color: COLORS.ad, fontSize: '10px' } },
            },
            {
              value: analysis.peaks.pxX,
              color: COLORS.price,
              width: 1,
              dashStyle: 'Dash',
              zIndex: 4,
              label: { text: `${quotes[0]?.label ?? 'Index'} peak`, align: 'left', x: 4, rotation: 0, style: { color: COLORS.price, fontSize: '10px' } },
            },
          ]
        : []

    return { ...base, xAxis: { ...xBase, plotBands, plotLines }, yAxis, series }
  }, [points, maPeriods, quotes, indexed, dataset, chartHeight, xs, onZoomRef, showDiv, enoughHistory, analysis])

  useApplyZoom(chartRef, zoom, points)

  // ---- header pieces ----------------------------------------------------------
  const peaks = analysis?.peaks
  const peakText =
    showDiv && enoughHistory && peaks && Math.abs(peaks.months) >= 1
      ? `A/D line peaked ${Math.abs(peaks.months).toFixed(1)} months ${peaks.months > 0 ? 'before' : 'after'} ${quotes[0]?.label ?? 'the index'} (${formatUtcMs(peaks.adX)} vs ${formatUtcMs(peaks.pxX)}). Historically, breadth tops 5 to 10 months before the index.`
      : null

  return (
    <div
      ref={fs.ref}
      className={`bg-white rounded-lg shadow-md p-4 border border-gray-200 ${
        fs.isFullscreen ? 'fixed inset-0 z-50 overflow-auto rounded-none' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold text-gray-900">NSE Advance Decline Line Chart (AD Line Chart)</h3>
        <div className="flex flex-wrap items-center gap-2">
          {showDiv && primary && enoughHistory && analysis && (
            <div className="relative group">
              <button type="button" className="flex items-center gap-1.5 focus:outline-none" aria-describedby="div-help">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-medium ${
                    status ? CHIP_CLS[status.run.kind][status.tier] : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {status
                    ? `${status.run.kind === 'negative' ? 'Negative' : 'Positive'} divergence · ${formatDuration(status.days)}`
                    : 'In gear · no divergence'}
                </span>
                <span
                  aria-hidden="true"
                  className="w-5 h-5 inline-flex items-center justify-center rounded-full border border-gray-300 text-xs text-gray-500"
                >
                  i
                </span>
              </button>
              <div
                id="div-help"
                role="tooltip"
                className="invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity absolute right-0 top-full mt-2 w-[24rem] max-w-[90vw] z-30 rounded-lg border border-gray-200 bg-white p-4 text-left text-xs text-gray-700 shadow-lg space-y-3"
              >
                <p className="font-semibold text-gray-900 text-sm">How to read this</p>
                <p>
                  When the A/D line and the index rise together, breadth confirms the move. The badge shows the state at the
                  right edge of the visible chart. Shaded bands mark past divergences.
                </p>
                <ul className="space-y-1.5">
                  <li>
                    <span className="font-semibold text-red-800">Negative divergence:</span> {quotes[0]?.label ?? 'the index'} is
                    within {(DIV_CONFIG[dataset].nearPct * 100).toFixed(0)}% of its {lookback}-bar high while the A/D line is at
                    least {(DIV_CONFIG[dataset].minGap * 100).toFixed(0)}% of its own range below its high. Money is leaving the
                    secondary stocks while the blue chips hold up.
                  </li>
                  <li>
                    <span className="font-semibold text-green-800">Positive divergence:</span> the index is near its{' '}
                    {lookback}-bar low while the A/D line holds at least {(DIV_CONFIG[dataset].minGap * 100).toFixed(0)}% of
                    its range above its own low. Some sectors are stabilising while the index is still weak.
                  </li>
                </ul>
                <p>
                  <span className="font-semibold">Duration matters.</span> Amber or light means weeks (a correction in a bull
                  market). Darker means months, and the longer it lasts the more significant the eventual reversal.
                </p>
                {status && (
                  <div className="rounded-md bg-gray-50 border border-gray-200 p-2">
                    <p className="font-semibold text-gray-900">Current reading</p>
                    <p>
                      {status.run.kind === 'negative' ? 'Negative' : 'Positive'} divergence for about {formatDuration(status.days)}
                      . {MEANING[status.run.kind][status.tier]}
                    </p>
                  </div>
                )}
                <p className="text-gray-500">
                  Needs history: use a timeframe of 3Y or longer so the {lookback}-bar lookback has data. A rule-based aid, not a signal.
                </p>
              </div>
            </div>
          )}
          <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
            <input type="checkbox" checked={showDiv} onChange={(e) => setShowDiv(e.target.checked)} className="rounded border-gray-300" />
            Divergence
          </label>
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
      {showDiv && primary && !enoughHistory && (
        <p className="text-xs text-amber-700 mb-2">
          Divergence needs more history than the current timeframe provides. Switch to a longer timeframe (3Y or more).
        </p>
      )}
      {peakText && <p className="text-xs text-gray-500 mb-2">{peakText}</p>}
      <HighchartsReact ref={chartRef} highcharts={Highcharts} constructorType="stockChart" options={options} />
    </div>
  )
}