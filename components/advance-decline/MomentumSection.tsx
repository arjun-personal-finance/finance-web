'use client'

import { useEffect, useMemo, useState } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { alignQuoteToAd, fetchQuoteHistory, formatUtcMs } from '@/lib/advanceDecline'
import type { QuotePoint } from '@/lib/advanceDecline'
import { COLORS, baseOptions, coloredAxis } from './chartCommon'
import { FullscreenButton, useFullscreen } from './fullscreen'
import { formatDuration } from './divergence'
import { MI_PERIODS, average, crossesOf, stretchesOf } from './momentum'
import type { MaType, MiStretch, Momentum } from './momentum'

const LINE_COLOR: Record<number, string> = { 10: '#f59e0b', 20: '#db2777', 50: '#0891b2', 100: '#16a34a', 150: '#92400e', 200: '#6D28D9' }

const chip = (up: boolean) => `px-3 py-1 rounded-full text-xs font-medium ${up ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`
const pill = (on: boolean) =>
  `px-2.5 py-1 text-xs rounded border ${on ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`

interface Props {
  momentum: Momentum | null
  error: string | null
  index: { label: string; symbol: string } // the control panel's dropdown selection
}

export default function MomentumSection({ momentum, error, index }: Props) {
  const [type, setType] = useState<MaType>('sma')
  const [periods, setPeriods] = useState<number[]>([50, 200])
  const fs = useFullscreen<HTMLElement>()
  const height = fs.isFullscreen ? Math.max(360, fs.viewportH - 180) : 440

  // ---- index history over the full momentum range ---------------------------
  const [quote, setQuote] = useState<{ symbol: string; points: QuotePoint[] } | null>(null)
  const first = momentum?.dates[0]
  const lastDate = momentum?.dates[momentum.dates.length - 1]

  useEffect(() => {
    if (!first || !lastDate) return
    let cancelled = false
    fetchQuoteHistory(index.symbol, first, lastDate)
      .then((points) => {
        if (!cancelled) setQuote({ symbol: index.symbol, points })
      })
      .catch(() => {
        if (!cancelled) setQuote({ symbol: index.symbol, points: [] })
      })
    return () => {
      cancelled = true
    }
  }, [index.symbol, first, lastDate])

  const quoteReady = quote?.symbol === index.symbol
  const quoteFailed = quoteReady && quote.points.length === 0

  // ---- averages -----------------------------------------------------------------
  const sorted = useMemo(() => [...periods].sort((a, b) => a - b), [periods])
  const lead = sorted[sorted.length - 1] // chips and triangles follow the longest average
  const short = sorted[0]
  const tag = type.toUpperCase()

  const model = useMemo(() => {
    if (!momentum || momentum.nets.length < lead) return null
    const from = lead - 1 // start where every selected line has a value
    const xs = momentum.xs.slice(from)
    const lines = sorted.map((p) => ({ period: p, values: average(momentum.nets, p, type).slice(from) as number[] }))
    const leadValues = lines[lines.length - 1].values
    const stretches = stretchesOf(leadValues)
    const spread = sorted.length > 1 ? stretchesOf(lines[0].values.map((v, i) => v - leadValues[i])) : []
    return { from, xs, lines, stretches, spread, crosses: crossesOf(leadValues, stretches) }
  }, [momentum, sorted, lead, type])

  const options = useMemo<Highcharts.Options | null>(() => {
    if (!momentum || !model) return null
    const { from, xs, lines, crosses } = model
    const marks = new Map(crosses.filter((c) => c.strength !== 'minor').map((c) => [c.idx, c]))
    const prices =
      quote && quote.symbol === index.symbol && quote.points.length > 0
        ? alignQuoteToAd(momentum.dates.slice(from).map((date) => ({ date })), quote.points, 'daily')
        : null

    const series: Highcharts.SeriesOptionsType[] = lines.map(({ period, values }): Highcharts.SeriesOptionsType => ({
      type: 'line',
      id: `ma-${period}`,
      name: `${period}-day ${tag}`,
      yAxis: 0,
      color: LINE_COLOR[period],
      lineWidth: period === lead ? 2 : 1.2,
      turboThreshold: 0,
      custom: { format: 'dec2' },
      data: xs.map((x, i): Highcharts.PointOptionsObject => {
        const c = period === lead ? marks.get(i) : undefined
        return {
          x,
          y: values[i],
          ...(c
            ? {
                marker: {
                  enabled: true,
                  symbol: c.direction === 'up' ? 'triangle' : 'triangle-down',
                  radius: c.strength === 'major' ? 8 : 6,
                  fillColor: c.direction === 'up' ? COLORS.up : COLORS.down,
                },
              }
            : {}),
        }
      }),
    }))

    if (prices) {
      series.push({
        type: 'line',
        id: 'index',
        name: index.label,
        yAxis: 1,
        color: COLORS.price,
        lineWidth: 1.2,
        connectNulls: true,
        custom: { format: 'compact' },
        data: xs.map((x, i) => [x, prices[i]]),
      })
    }

    const base = baseOptions({ height, navigator: true, onExtremes: () => undefined })
    return {
      ...base,
      rangeSelector: {
        enabled: true,
        inputEnabled: false,
        selected: 4,
        buttons: [
          { type: 'year', count: 1, text: '1Y' },
          { type: 'year', count: 3, text: '3Y' },
          { type: 'year', count: 5, text: '5Y' },
          { type: 'year', count: 10, text: '10Y' },
          { type: 'all', text: 'All' },
        ],
      },
      yAxis: [
        coloredAxis('Average net advances', LINE_COLOR[lead], false, { plotLines: [{ value: 0, width: 1.5, color: '#111', zIndex: 3 }] }),
        coloredAxis(index.label, COLORS.price, true, { startOnTick: false, endOnTick: false }),
      ],
      series,
    }
  }, [momentum, model, quote, index.symbol, index.label, lead, tag, height])

  const describe = (s: MiStretch) => {
    const days = (model!.xs[s.end] - model!.xs[s.start]) / 86_400_000
    return `${s.start === 0 ? 'at least ' : ''}${formatDuration(days)}`
  }
  const main = model?.stretches[model.stretches.length - 1]
  const spread = model?.spread[model.spread.length - 1]
  const indicative = !(type === 'sma' && lead === 200)

  const togglePeriod = (p: number) =>
    setPeriods((list) => (list.includes(p) ? (list.length > 1 ? list.filter((x) => x !== p) : list) : [...list, p]))

  return (
    <section
      ref={fs.ref}
      className={`bg-white rounded-lg shadow-md p-4 border border-gray-200 space-y-3 ${fs.isFullscreen ? 'fixed inset-0 z-50 overflow-auto' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-gray-900">Momentum Index</h2>
        <div className="flex flex-wrap items-center gap-2">
          {main && (
            <span className={chip(main.sign === 1)}>
              {lead} {tag} {main.sign === 1 ? 'above' : 'below'} zero · {describe(main)}
              {indicative ? ' · indicative' : ''}
            </span>
          )}
          {spread && (
            <span className={chip(spread.sign === 1)}>
              {short} {spread.sign === 1 ? 'above' : 'below'} {lead} · {describe(spread)}
            </span>
          )}
          <FullscreenButton isFullscreen={fs.isFullscreen} onClick={fs.toggle} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-gray-500 mr-1">Average</span>
          {(['sma', 'ema'] as const).map((t) => (
            <button key={t} type="button" className={pill(type === t)} onClick={() => setType(t)}>
              {t.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-gray-500 mr-1">Periods (days)</span>
          {MI_PERIODS.map((p) => (
            <button key={p} type="button" aria-pressed={periods.includes(p)} className={pill(periods.includes(p))} onClick={() => togglePeriod(p)}>
              {p}
            </button>
          ))}
        </div>
      </div>

      <details className="text-xs text-gray-600">
        <summary className="cursor-pointer">How to read this</summary>
        <p className="mt-1">
          Each line is an average of daily net advances. Weinstein&apos;s Momentum Index is the 200-day SMA: crossing above zero
          is favourable and dropping below is bearish, and longer, deeper stretches before a cross matter more. Triangles mark
          those crossings on the longest selected average, with minor hovers hidden. A shorter average crossing the longest one
          is an earlier, noisier read. Other settings are marked indicative.
        </p>
      </details>

      {error && <p className="text-sm text-amber-700">Momentum index unavailable: {error}</p>}
      {quoteFailed && <p className="text-sm text-amber-700">Could not load {index.label}. The averages are unaffected.</p>}
      {momentum && !quoteReady && <p className="text-xs text-gray-500">Loading {index.label}…</p>}
      {!momentum && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {momentum && !model && <p className="text-sm text-amber-700">Needs at least {lead} days of history.</p>}
      {options && <HighchartsReact highcharts={Highcharts} constructorType="stockChart" options={options} />}
    </section>
  )
}