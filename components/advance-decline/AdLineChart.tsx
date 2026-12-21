'use client'

import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { formatUtcMs, isoToUtcMs } from '@/lib/advanceDecline'
import type { AdPoint, Dataset, QuoteLine } from '@/lib/advanceDecline'
import { COLORS, baseOptions, coloredAxis, makeExtremesHandler, useApplyZoom, useLatest } from './chartCommon'
import type { ZoomRange } from './chartCommon'
import { FullscreenButton, useFullscreen } from './fullscreen'
import { DIV_CONFIG, bullishReading, findDivergences, findPeaks, formatDuration, statusAt } from './divergence'
import type { DivKind, DivTier } from './divergence'
import { AD_TREND_CONFIG, adTrendAt, adTrendReading, findAdTrend } from './adTrend'
import type { AdTrendRun, AdTrendState } from './adTrend'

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

const kindLabel = (k: DivKind) => (k === 'negative' ? 'Bearish' : 'Bullish')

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
    short: 'Early: the A/D line is still making new lows while the index has already bottomed and started to rally. Typical as a major bottom forms.',
    medium: 'Building: breadth keeps making lows while the index holds up. Buyers are still favouring quality stocks over speculative ones.',
    long: 'Several months of A/D lows the index would not confirm. Look for the A/D trend to turn teal or green (it stops making lower lows) as confirmation.',
  },
}

const TREND_LINE_COLOR: Record<AdTrendState, string> = {
  improving: '#16a34a', // green
  holding: '#0d9488', // teal
  lowerLows: '#dc2626', // red
}
const TREND_CHIP_CLS: Record<AdTrendState | 'neutral', string> = {
  improving: 'bg-green-100 text-green-800',
  holding: 'bg-teal-100 text-teal-800',
  lowerLows: 'bg-red-100 text-red-800',
  neutral: 'bg-gray-100 text-gray-700',
}

const pct0 = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`

/** Colour the A/D line by trend state (everything else keeps the normal colour). */
function trendZones(runs: AdTrendRun[]): Highcharts.SeriesZonesOptionsObject[] {
  const zones: Highcharts.SeriesZonesOptionsObject[] = []
  for (const r of runs) {
    zones.push({ value: r.from, color: COLORS.ad })
    zones.push({ value: r.to, color: TREND_LINE_COLOR[r.state] })
  }
  zones.push({ color: COLORS.ad })
  return zones
}

/** A coloured status chip with a hover/focus tooltip. */
function InfoChip({ chipCls, label, children }: { chipCls: string; label: string; children: ReactNode }) {
  return (
    <div className="relative group">
      <button type="button" className="flex items-center gap-1.5 focus:outline-none">
        <span className={`px-3 py-1 rounded-full text-xs font-medium ${chipCls}`}>{label}</span>
        <span
          aria-hidden="true"
          className="w-5 h-5 inline-flex items-center justify-center rounded-full border border-gray-300 text-xs text-gray-500"
        >
          i
        </span>
      </button>
      <div
        role="tooltip"
        className="invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity absolute right-0 top-full mt-2 w-[24rem] max-w-[90vw] z-30 rounded-lg border border-gray-200 bg-white p-4 text-left text-xs text-gray-700 shadow-lg space-y-3"
      >
        {children}
      </div>
    </div>
  )
}

/** Cumulative A/D line (left axis) vs quote(s) (right axis). Owns the range slider that drives all charts. */
export default function AdLineChart({ points, maPeriods, quotes, indexed, dataset, zoom, onZoomChange, height = 420 }: AdLineChartProps) {
  const chartRef = useRef<HighchartsReact.RefObject>(null)
  const onZoomRef = useLatest(onZoomChange)
  const xs = useMemo(() => points.map((p) => isoToUtcMs(p.date)), [points])
  const adVals = useMemo(() => points.map((p) => p.cum_ad), [points])
  const [showDiv, setShowDiv] = useState(true)
  const [showTrend, setShowTrend] = useState(true)

  const fs = useFullscreen<HTMLDivElement>()
  const chartHeight = fs.isFullscreen ? Math.max(360, fs.viewportH - 90) : height

  const unitWord = dataset === 'monthly' ? 'months' : 'trading days'
  const divCfg = DIV_CONFIG[dataset]
  const trendCfg = AD_TREND_CONFIG[dataset]
  const enoughDiv = points.length > divCfg.lookback
  const enoughTrend = points.length > trendCfg.lookback

  // ---- divergence analysis (index = the primary quote) ----------------------
  const primary = quotes[0] ?? null
  const indexName = quotes[0]?.label ?? 'the index'
  const analysis = useMemo(() => {
    if (!primary || primary.values.length !== points.length) return null
    return {
      runs: findDivergences(xs, adVals, primary.values, dataset),
      peaks: findPeaks(xs, adVals, primary.values),
    }
  }, [points, xs, adVals, primary, dataset])

  // ---- A/D trend (A/D line only) -----------------------------------------------
  const trendRuns = useMemo(() => findAdTrend(xs, adVals, dataset), [xs, adVals, dataset])

  // Right edge of the visible range -> bar index (so the badges follow what you are looking at)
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
  const bullReading =
    status && status.run.kind === 'positive' && primary ? bullishReading(adVals, primary.values, rightIdx, dataset) : null
  const trend = adTrendAt(trendRuns, xs, rightIdx, dataset)
  const trendReading = adTrendReading(adVals, rightIdx, dataset)

  const options = useMemo<Highcharts.Options>(() => {
    const adName = dataset === 'monthly' ? 'AD Line (monthly avg)' : 'AD Line'
    const rightTitle = indexed ? 'Indexed (start = 100)' : (quotes[0]?.label ?? '')
    const zones = showTrend && enoughTrend && trendRuns.length > 0 ? trendZones(trendRuns) : null
    const series: Highcharts.SeriesOptionsType[] = [
      {
        type: 'line',
        name: adName,
        data: points.map((p, i) => [xs[i], p.cum_ad]),
        yAxis: 0,
        color: COLORS.ad,
        lineWidth: 1.2,
        ...(zones ? { zoneAxis: 'x', zones } : {}),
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
    const active = showDiv && enoughDiv && analysis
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
  }, [points, maPeriods, quotes, indexed, dataset, chartHeight, xs, onZoomRef, showDiv, enoughDiv, analysis, showTrend, enoughTrend, trendRuns])

  useApplyZoom(chartRef, zoom, points)

  // ---- header pieces ----------------------------------------------------------
  const peaks = analysis?.peaks
  const peakText =
    showDiv && enoughDiv && peaks && Math.abs(peaks.months) >= 1
      ? `A/D line peaked ${Math.abs(peaks.months).toFixed(1)} months ${peaks.months > 0 ? 'before' : 'after'} ${indexName} (${formatUtcMs(peaks.adX)} vs ${formatUtcMs(peaks.pxX)}). Historically, breadth tops 5 to 10 months before the index.`
      : null

  const trendLabel =
    trend.state === 'improving'
      ? `A/D improving · ${formatDuration(trend.days)}`
      : trend.state === 'holding'
        ? `A/D pullback holding · ${formatDuration(trend.days)}`
        : trend.state === 'lowerLows'
          ? `A/D making lower lows · ${formatDuration(trend.days)}`
          : 'A/D trend · neutral'

  const needsHistory = (showDiv && !!primary && !enoughDiv) || (showTrend && !enoughTrend)
  const deadPct = (trendCfg.dead * 100).toFixed(0)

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
          {showTrend && enoughTrend && (
            <InfoChip chipCls={TREND_CHIP_CLS[trend.state]} label={trendLabel}>
              <p className="font-semibold text-gray-900 text-sm">A/D trend: is breadth improving?</p>
              <p>
                This looks only at the A/D line, not the index. It finds the line&apos;s lowest point over the last{' '}
                {trendCfg.lookback} {unitWord}, then checks how old that low is, how far the line has recovered from it, and
                which way the line is moving.
              </p>
              <ul className="space-y-1.5">
                <li>
                  <span className="font-semibold text-red-800">Making lower lows (red):</span> a new {trendCfg.lookback}-bar low
                  was set within the last {trendCfg.freshLow} {unitWord}. Breadth is still deteriorating.
                </li>
                <li>
                  <span className="font-semibold text-green-800">Improving (green):</span> the low is at least {trendCfg.minAge}{' '}
                  {unitWord} old (no lower low since), the line has recovered at least {(trendCfg.bounce * 100).toFixed(0)}% of
                  its range from it, and the line is rising (up more than {deadPct}% of its range over the last{' '}
                  {trendCfg.slopeLen} bars).
                </li>
                <li>
                  <span className="font-semibold text-teal-800">Pullback holding (teal):</span> same structure, but the line
                  is falling (down more than {deadPct}% over the last {trendCfg.slopeLen} bars). The higher low is intact. A
                  break below the low turns it red.
                </li>
                <li>
                  <span className="font-semibold text-gray-800">Neutral (orange):</span> no meaningful recovery from the low
                  yet.
                </li>
              </ul>
              <p>Moves within ±{deadPct}% keep the previous green or teal state, so small wiggles don&apos;t flip the colour.</p>
              {trendReading && (
                <div className="rounded-md bg-gray-50 border border-gray-200 p-2 space-y-0.5">
                  <p className="font-semibold text-gray-900">Current reading</p>
                  <p>
                    Lowest point of the last {trendCfg.lookback} bars:{' '}
                    <span className="font-medium">{xs[trendReading.lowIdx] ? formatUtcMs(xs[trendReading.lowIdx]) : '-'}</span> (
                    {trendReading.age} {unitWord} ago)
                  </p>
                  <p>
                    Recovered from that low: <span className="font-medium">{(trendReading.bounce * 100).toFixed(0)}%</span> of
                    its range (needs {(trendCfg.bounce * 100).toFixed(0)}%+)
                  </p>
                  <p>
                    Change over the last {trendCfg.slopeLen} bars:{' '}
                    <span className="font-medium">{pct0(trendReading.change)}</span> of its range (rising above +{deadPct}%,
                    falling below −{deadPct}%)
                  </p>
                </div>
              )}
              <p className="text-gray-500">
                On the chart, the A/D line is green while improving, teal while pulling back with the low intact, and red while
                making lower lows. A rule-based aid, not a signal.
              </p>
            </InfoChip>
          )}
          {showDiv && primary && enoughDiv && analysis && (
            <InfoChip
              chipCls={status ? CHIP_CLS[status.run.kind][status.tier] : 'bg-gray-100 text-gray-700'}
              label={status ? `${kindLabel(status.run.kind)} divergence · ${formatDuration(status.days)}` : 'In gear · no divergence'}
            >
              <p className="font-semibold text-gray-900 text-sm">How to read this</p>
              <p>
                When the A/D line and the index move together, breadth confirms the move. The badge shows the state at the
                right edge of the visible chart. Shaded bands mark past divergences (Weinstein calls them negative and positive
                divergences).
              </p>
              <ul className="space-y-1.5">
                <li>
                  <span className="font-semibold text-red-800">Bearish divergence (red or amber):</span> {indexName} is within{' '}
                  {(divCfg.nearPct * 100).toFixed(0)}% of its {divCfg.lookback}-bar high while the A/D line is at least{' '}
                  {(divCfg.minGap * 100).toFixed(0)}% of its own range below its high. Money is leaving the secondary stocks
                  while the blue chips hold up.
                </li>
                <li>
                  <span className="font-semibold text-green-800">Bullish divergence (green):</span> the A/D line makes a fresh{' '}
                  {divCfg.lookback}-bar low that {indexName} does not confirm. The index had already bottomed at least{' '}
                  {divCfg.minLag} {unitWord} earlier (after falling {(divCfg.minDrop * 100).toFixed(0)}%+) and is at least{' '}
                  {(divCfg.idxBounce * 100).toFixed(0)}% above that low. The band then runs for {divCfg.hold} {unitWord}, and
                  is cancelled if the index undercuts its low. Buyers return to quality issues first and shun the speculative
                  ones, which is typical as a major bottom forms (the 1932 to 33 example).
                </li>
              </ul>
              <p>
                <span className="font-semibold">Duration matters.</span> Amber or light means weeks. Darker means months, and the
                longer it lasts the more significant the eventual reversal.
              </p>
              {status && (
                <div className="rounded-md bg-gray-50 border border-gray-200 p-2 space-y-0.5">
                  <p className="font-semibold text-gray-900">Current reading</p>
                  <p>
                    {kindLabel(status.run.kind)} divergence for about {formatDuration(status.days)}.{' '}
                    {MEANING[status.run.kind][status.tier]}
                  </p>
                  {bullReading && (
                    <>
                      <p>
                        {indexName} low: <span className="font-medium">{formatUtcMs(xs[bullReading.pxLowIdx])}</span> · A/D low:{' '}
                        <span className="font-medium">{formatUtcMs(xs[bullReading.adLowIdx])}</span> ({bullReading.lag}{' '}
                        {unitWord} later)
                      </p>
                      <p>
                        At that A/D low the index was <span className="font-medium">{(bullReading.bounce * 100).toFixed(1)}%</span>{' '}
                        above its own low, after a <span className="font-medium">{(bullReading.decline * 100).toFixed(0)}%</span>{' '}
                        decline.
                      </p>
                    </>
                  )}
                </div>
              )}
              <p className="text-gray-500">
                Needs history: use a timeframe of 3Y or longer so the {divCfg.lookback}-bar lookback has data. A rule-based aid,
                not a signal.
              </p>
            </InfoChip>
          )}
          <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
            <input type="checkbox" checked={showTrend} onChange={(e) => setShowTrend(e.target.checked)} className="rounded border-gray-300" />
            A/D trend
          </label>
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
      {needsHistory && (
        <p className="text-xs text-amber-700 mb-2">
          These signals need more history than the current timeframe provides. Switch to a longer timeframe (3Y or more).
        </p>
      )}
      {peakText && <p className="text-xs text-gray-500 mb-2">{peakText}</p>}
      <HighchartsReact ref={chartRef} highcharts={Highcharts} constructorType="stockChart" options={options} />
    </div>
  )
}