'use client'

import { useEffect, useMemo, useState } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { fetchQuoteHistory, isoToUtcMs, symbolLabel } from '@/lib/advanceDecline'
import type { QuotePoint } from '@/lib/advanceDecline'
import { FullscreenButton, useFullscreen } from './fullscreen'
import IndexSelect from './IndexSelect'

type Timeframe = '1d' | '1wk' | '1mo'
type ChartType = 'candles' | 'line'
type Bar = { time: string; open: number; high: number; low: number; close: number; volume: number }
type MaPoint = { time: string; value: number }
type Slope = 'up' | 'flat' | 'down'
type StageNo = 1 | 2 | 3 | 4

const TIMEFRAMES: { value: Timeframe; label: string }[] = [
  { value: '1d', label: 'Daily' },
  { value: '1wk', label: 'Weekly' },
  { value: '1mo', label: 'Monthly' },
]
const MA_PRESETS = [10, 20, 30, 40, 50, 200]
const HISTORY_YEARS = 8
const DEFAULT_SYMBOLS = ['^NSEI']

// Same rule as QuoteSelector: letters, digits and ^ . & = - _
const SYMBOL_RE = /^[A-Z0-9^.&=\-_ ]{1,20}$/

const UP = '#16a34a'
const DOWN = '#dc2626'
const MA_COLOR = '#f59e0b'
const LINE_COLOR = '#2563eb'

// ---- stage tuning ----------------------------------------------------------
const SLOPE_K = 0.25 // MA counts as rising/falling when its move over the lookback exceeds SLOPE_K x the average bar range
const MIN_SLOPE_THR = 0.001 // never use a threshold below 0.1%
const VOL_CONFIRM = 2 // Weinstein: breakout volume should be at least 2x the prior 4-bar average
const VOL_BASE_BARS = 4

const STAGE_CLS: Record<StageNo, string> = {
  1: 'bg-blue-100 text-blue-800',
  2: 'bg-green-100 text-green-800',
  3: 'bg-amber-100 text-amber-800',
  4: 'bg-red-100 text-red-800',
}
const STAGE_HEX: Record<StageNo, string> = {
  1: '#1d4ed8',
  2: '#15803d',
  3: '#b45309',
  4: '#b91c1c',
}

// ---- helpers ---------------------------------------------------------------
const todayIso = () => new Date().toISOString().slice(0, 10)
const yearsAgoIso = (n: number) => {
  const d = new Date()
  d.setFullYear(d.getFullYear() - n)
  return d.toISOString().slice(0, 10)
}
const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`
const fmtPrice = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })

function bucketKey(date: string, tf: Timeframe): string {
  if (tf === '1d') return date
  if (tf === '1mo') return `${date.slice(0, 7)}-01`
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) // Monday of that week
  return d.toISOString().slice(0, 10)
}

function toBars(points: QuotePoint[], tf: Timeframe): Bar[] {
  const buckets = new Map<string, Bar>()
  for (const p of points) {
    const close = p.close
    const open = p.open ?? close
    const high = p.high ?? close
    const low = p.low ?? close
    const volume = p.volume ?? 0
    const key = bucketKey(p.date, tf)
    const b = buckets.get(key)
    if (!b) {
      buckets.set(key, { time: key, open, high, low, close, volume })
    } else {
      b.high = Math.max(b.high, high)
      b.low = Math.min(b.low, low)
      b.close = close // points arrive in date order, so the last close wins
      b.volume += volume
    }
  }
  return [...buckets.values()].sort((a, b) => (a.time < b.time ? -1 : 1))
}

function sma(bars: Bar[], period: number): MaPoint[] {
  const out: MaPoint[] = []
  let sum = 0
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close
    if (i >= period) sum -= bars[i - period].close
    if (i >= period - 1) out.push({ time: bars[i].time, value: sum / period })
  }
  return out
}

// ---- stage engine ------------------------------------------------------------
interface StageCore {
  n: StageNo
  label: string
  priceVsMa: number // fraction, e.g. 0.032 = 3.2% above the MA
  slope: number // MA change over `lookback` bars, as a fraction
  slopeThr: number // +/- threshold used for rising/falling
  lookback: number
  volume: { ratio: number; confirmed: boolean } | null
}

interface StageResult extends StageCore {
  indicative: boolean // true unless Weekly + 30 MA (the standard Weinstein setup)
}

/** Typical bar range as a fraction of price over the 26 bars ending at endIdx. Falls back to close-to-close moves when there are no real highs/lows. */
function avgRangePct(bars: Bar[], endIdx: number, n = 26): number {
  const recent = bars.slice(Math.max(0, endIdx + 1 - n), endIdx + 1)
  let sum = 0
  let cnt = 0
  for (const b of recent) {
    if (b.close > 0) {
      sum += (b.high - b.low) / b.close
      cnt++
    }
  }
  const range = cnt ? sum / cnt : 0
  if (range > 0.0005) return range
  let s2 = 0
  let c2 = 0
  for (let i = 1; i < recent.length; i++) {
    if (recent[i - 1].close > 0) {
      s2 += Math.abs(recent[i].close / recent[i - 1].close - 1)
      c2++
    }
  }
  return c2 ? s2 / c2 : 0.01
}

/** Peak volume from the reference bar to endIdx vs the average of the 4 bars before the reference. null when volume is missing. */
function volumeCheck(bars: Bar[], refIdx: number, endIdx: number): { ratio: number; confirmed: boolean } | null {
  const baseBars = bars.slice(Math.max(0, refIdx - VOL_BASE_BARS), refIdx)
  if (baseBars.length < 2) return null
  const base = baseBars.reduce((s, b) => s + b.volume, 0) / baseBars.length
  if (!(base > 0)) return null
  const window = bars.slice(refIdx, endIdx + 1)
  if (window.length === 0) return null
  const peak = Math.max(...window.map((b) => b.volume))
  const ratio = peak / base
  return { ratio, confirmed: ratio >= VOL_CONFIRM }
}

/** Stage as of MA index `last`, using only bars up to that point (no hindsight). */
function stageAt(bars: Bar[], ma: MaPoint[], period: number, last: number): StageCore | null {
  // Lookback scales with the MA period (30 -> 5 bars, 200 -> 33 bars)
  const lb = Math.max(3, Math.round(period / 6))
  if (last < lb + 1) return null

  const off = bars.length - ma.length // ma[i] lines up with bars[i + off]
  const end = last + off
  const closeAt = (i: number) => bars[i + off].close
  const thr = Math.max(MIN_SLOPE_THR, SLOPE_K * avgRangePct(bars, end))
  const slopeAt = (i: number) => (ma[i].value - ma[i - lb].value) / ma[i - lb].value
  const stateOf = (v: number): Slope => (v > thr ? 'up' : v < -thr ? 'down' : 'flat')

  const slope = slopeAt(last)
  const s = stateOf(slope)
  const above = closeAt(last) > ma[last].value
  const priceVsMa = closeAt(last) / ma[last].value - 1

  // Context: what was the MA doing over the `period` bars before the current lookback window?
  let ups = 0
  let downs = 0
  let cnt = 0
  for (let i = Math.max(lb, last - period); i <= last - lb; i++) {
    const st = stateOf(slopeAt(i))
    cnt++
    if (st === 'up') ups++
    else if (st === 'down') downs++
  }
  const priorUp = cnt > 0 && ups / cnt >= 0.5
  const priorDown = cnt > 0 && downs / cnt >= 0.5

  // Did price recently cross up through the MA? (first bar above it after the latest bar at/below it)
  let crossIdx: number | null = null
  if (above) {
    for (let i = last - 1; i >= Math.max(0, last - 2 * lb); i--) {
      if (closeAt(i) <= ma[i].value) {
        crossIdx = i + 1
        break
      }
    }
  }

  let n: StageNo
  let label: string
  if (above) {
    if (s === 'up') {
      n = 2
      label = crossIdx !== null ? 'Stage 2 – Early advance' : 'Stage 2 – Advancing'
    } else if (s === 'flat' && !priorUp) {
      n = 1
      label = 'Stage 1 – Breakout watch'
    } else if (s === 'down' && priorDown) {
      n = 4
      label = 'Stage 4 – Bounce in downtrend'
    } else {
      n = 3
      label = 'Stage 3 – Topping'
    }
  } else if (s === 'down') {
    n = 4
    label = 'Stage 4 – Declining'
  } else if (s === 'up') {
    n = 2
    label = 'Stage 2 – Pullback'
  } else if (priorUp) {
    n = 3
    label = 'Stage 3 – Topping'
  } else {
    n = 1
    label = 'Stage 1 – Basing'
  }

  const volume = volumeCheck(bars, crossIdx !== null ? crossIdx + off : Math.max(0, end - 1), end)

  return { n, label, priceVsMa, slope, slopeThr: thr, lookback: lb, volume }
}

/** Latest-bar stage for the badge. */
function stageOf(bars: Bar[], ma: MaPoint[], period: number, timeframe: Timeframe): StageResult | null {
  if (ma.length === 0) return null
  const core = stageAt(bars, ma, period, ma.length - 1)
  if (!core) return null
  return { ...core, indicative: !(timeframe === '1wk' && period === 30) }
}

// ---- stage badge + tooltip ---------------------------------------------------
function StageBadge({ stage, maLabel }: { stage: StageResult; maLabel: string }) {
  const v = stage.volume
  const volText = v ? `Vol ${v.ratio.toFixed(1)}×${v.confirmed ? ' ✓' : ''}` : 'Vol n/a'
  const volCls = v?.confirmed ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'

  return (
    <div className="relative group">
      <button type="button" className="flex items-center gap-2 focus:outline-none" aria-describedby="stage-help">
        <span
          className={`px-3 py-1 rounded-full text-sm font-medium ${STAGE_CLS[stage.n]} ${
            stage.indicative ? 'border border-dashed border-current' : ''
          }`}
        >
          {stage.label}
          {stage.indicative ? ' · indicative' : ''}
        </span>
        <span className={`px-2 py-1 rounded-full text-xs font-medium ${volCls}`}>{volText}</span>
        <span
          aria-hidden="true"
          className="w-5 h-5 inline-flex items-center justify-center rounded-full border border-gray-300 text-xs text-gray-500"
        >
          i
        </span>
      </button>

      <div
        id="stage-help"
        role="tooltip"
        className="invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity absolute right-0 top-full mt-2 w-[24rem] max-w-[90vw] z-30 rounded-lg border border-gray-200 bg-white p-4 text-left text-xs text-gray-700 shadow-lg space-y-3"
      >
        <p className="font-semibold text-gray-900 text-sm">How to read this</p>
        <p>
          Stan Weinstein splits every stock&apos;s cycle into four stages using a weekly chart and the 30-week moving
          average. The badge shows where this chart sits right now. Hover any bar on the chart to see the stage at that
          point in time.
        </p>

        <ul className="space-y-1.5">
          <li>
            <span className="font-semibold text-blue-800">Stage 1 – Basing:</span> price moves sideways around a flat
            MA after a decline. Watch only. &quot;Breakout watch&quot; means price is above a flat MA that was
            previously falling or flat: it needs a volume breakout to become Stage 2.
          </li>
          <li>
            <span className="font-semibold text-green-800">Stage 2 – Advancing:</span> price above a rising MA. The only
            stage Weinstein buys in. &quot;Early advance&quot; means price only just crossed above the MA.
            &quot;Pullback&quot; means price dipped below a still-rising MA, so watch whether it recovers.
          </li>
          <li>
            <span className="font-semibold text-amber-800">Stage 3 – Topping:</span> the MA flattens or rolls over
            after an advance and price chops around it. Stop buying and tighten stops.
          </li>
          <li>
            <span className="font-semibold text-red-800">Stage 4 – Declining:</span> price below a falling MA. Avoid
            or exit longs. &quot;Bounce in downtrend&quot; is price rallying above a MA that is still falling.
          </li>
        </ul>

        <div>
          <p className="font-semibold text-gray-900">Volume chip</p>
          <p>
            Peak volume since the breakout (or the last 2 bars) divided by the average of the 4 bars before it. A ✓
            means 2× or more, Weinstein&apos;s rule of thumb for a real breakout. It matters most for Stage 1 to 2
            breakouts. &quot;n/a&quot; means the data has no volume. The current weekly bar may be incomplete, so
            volume can understate until the week closes.
          </p>
        </div>

        <div className="rounded-md bg-gray-50 border border-gray-200 p-2 space-y-0.5">
          <p className="font-semibold text-gray-900">Current reading</p>
          <p>
            Price vs {maLabel}: <span className="font-medium">{pct(stage.priceVsMa)}</span>
          </p>
          <p>
            {maLabel} slope over {stage.lookback} bars: <span className="font-medium">{pct(stage.slope)}</span> (rising
            above +{(stage.slopeThr * 100).toFixed(1)}%, falling below −{(stage.slopeThr * 100).toFixed(1)}%)
          </p>
          <p>
            Volume:{' '}
            <span className="font-medium">
              {stage.volume ? `${stage.volume.ratio.toFixed(1)}× prior average` : 'not available'}
            </span>
          </p>
        </div>

        {stage.indicative && (
          <p className="text-amber-700">
            Dashed badge = indicative. The standard Weinstein stage uses Weekly with a 30 MA, so switch to those for the
            textbook reading.
          </p>
        )}
        <p className="text-gray-500">A rule-based aid, not a signal. Confirm against the chart and the base pattern.</p>
      </div>
    </div>
  )
}

// ---- chart (Highcharts Stock) ------------------------------------------------
interface TipPoint {
  color?: string
  y?: number
  series: { name: string }
  point: { open?: number; high?: number; low?: number; close?: number }
}
interface TipCtx {
  x: number | string
  points?: TipPoint[]
}

function PriceChart({
  symbol,
  bars,
  ma,
  type,
  maLabel,
  timeframe,
  stages,
  indicative,
  height = 460,
}: {
  symbol: string
  bars: Bar[]
  ma: MaPoint[]
  type: ChartType
  maLabel: string
  timeframe: Timeframe
  stages: Map<number, StageCore>
  indicative: boolean
  height?: number
}) {
  const options = useMemo<Highcharts.Options>(() => {
    const priceSeries: Highcharts.SeriesOptionsType =
      type === 'candles'
        ? {
            type: 'candlestick',
            name: symbol,
            data: bars.map((b) => [isoToUtcMs(b.time), b.open, b.high, b.low, b.close]),
            color: DOWN,
            lineColor: DOWN,
            upColor: UP,
            upLineColor: UP,
          }
        : {
            type: 'line',
            name: `${symbol} Close`,
            data: bars.map((b) => [isoToUtcMs(b.time), b.close]),
            color: LINE_COLOR,
            lineWidth: 1.5,
          }

    const maSeries: Highcharts.SeriesOptionsType = {
      type: 'line',
      name: maLabel,
      data: ma.map((m) => [isoToUtcMs(m.time), m.value]),
      color: MA_COLOR,
      lineWidth: 2,
      marker: { enabled: false },
    }

    return {
      chart: { height },
      credits: { enabled: false },
      rangeSelector: {
        selected: 3,
        buttons: [
          { type: 'month', count: 6, text: '6M' },
          { type: 'year', count: 1, text: '1Y' },
          { type: 'year', count: 3, text: '3Y' },
          { type: 'year', count: 5, text: '5Y' },
          { type: 'all', text: 'All' },
        ],
      },
      navigator: { enabled: true },
      xAxis: { type: 'datetime' },
      yAxis: [{ opposite: true, labels: { align: 'left' }, title: { text: undefined } }],
      // Bars are already resampled to the chosen timeframe, so don't let Highstock regroup them
      // (it would change the candles/MA and break the per-bar stage lookup).
      plotOptions: { series: { dataGrouping: { enabled: false } } },
      tooltip: {
        shared: true,
        split: false,
        formatter: function () {
          const ctx = this as unknown as TipCtx
          const x = Number(ctx.x)
          const header =
            timeframe === '1wk'
              ? `Week of ${Highcharts.dateFormat('%e %b %Y', x)}`
              : timeframe === '1mo'
                ? Highcharts.dateFormat('%b %Y', x)
                : Highcharts.dateFormat('%e %b %Y', x)

          const lines: string[] = [`<b>${header}</b>`]
          for (const p of ctx.points ?? []) {
            const dot = `<span style="color:${p.color ?? '#6b7280'}">●</span>`
            const o = p.point
            if (o && o.open !== undefined && o.close !== undefined) {
              lines.push(`${dot} ${p.series.name}`)
              lines.push(
                `O ${fmtPrice(o.open)}  H ${fmtPrice(o.high ?? o.close)}  L ${fmtPrice(o.low ?? o.close)}  C ${fmtPrice(o.close)}`,
              )
            } else if (p.y !== undefined && p.y !== null) {
              lines.push(`${dot} ${p.series.name}: <b>${fmtPrice(p.y)}</b>`)
            }
          }

          const st = stages.get(x)
          if (st) {
            lines.push(
              `<span style="color:${STAGE_HEX[st.n]}">●</span> <b>${st.label}</b>${indicative ? ' (indicative)' : ''}`,
            )
            lines.push(`Price vs ${maLabel}: ${pct(st.priceVsMa)} · MA slope: ${pct(st.slope)}`)
            if (st.volume) lines.push(`Volume: ${st.volume.ratio.toFixed(1)}×${st.volume.confirmed ? ' ✓' : ''}`)
          } else {
            lines.push(`<span style="color:#6b7280">Stage: n/a (not enough bars for ${maLabel})</span>`)
          }
          return lines.join('<br/>')
        },
      },
      legend: { enabled: true },
      series: [priceSeries, maSeries],
    }
  }, [symbol, bars, ma, type, maLabel, timeframe, stages, indicative, height])

  // key={type} remounts the chart when switching candles/line so the series type swaps cleanly
  return <HighchartsReact key={type} highcharts={Highcharts} constructorType="stockChart" options={options} />
}

// ---- section ---------------------------------------------------------------
export default function MarketStageSection() {
  const [symbols, setSymbols] = useState<string[]>(DEFAULT_SYMBOLS)
  const [active, setActive] = useState(DEFAULT_SYMBOLS[0])
  const [input, setInput] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [timeframe, setTimeframe] = useState<Timeframe>('1wk') // Weinstein = weekly
  const [maPeriod, setMaPeriod] = useState(30) // 30-week MA
  const [chartType, setChartType] = useState<ChartType>('candles')

  const [raw, setRaw] = useState<Record<string, QuotePoint[]>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)

  const fs = useFullscreen<HTMLElement>()
  const chartHeight = fs.isFullscreen ? Math.max(320, fs.viewportH - 260) : 460

  // Fetch daily history once per symbol; resample client-side for weekly/monthly
  useEffect(() => {
    if (!active || raw[active]) return
    let cancelled = false
    setLoading(true)
    fetchQuoteHistory(active, yearsAgoIso(HISTORY_YEARS), todayIso())
      .then((pts) => {
        if (cancelled) return
        if (pts.length === 0) {
          // getHistoricalPriceData swallows errors and returns [], so treat empty as a failure (and don't cache it)
          setErrors((er) => ({
            ...er,
            [active]: 'No price data returned. Check the symbol (NSE stocks need .NS) or try again, the price API may be rate limited.',
          }))
          return
        }
        setRaw((r) => ({ ...r, [active]: pts }))
        setErrors((e) => {
          const { [active]: _, ...rest } = e
          return rest
        })
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setErrors((er) => ({ ...er, [active]: e instanceof Error ? e.message : 'Failed to load' }))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [active, raw])

  const bars = useMemo(() => (raw[active] ? toBars(raw[active], timeframe) : []), [raw, active, timeframe])
  const ma = useMemo(() => sma(bars, maPeriod), [bars, maPeriod])
  const stage = useMemo(() => stageOf(bars, ma, maPeriod, timeframe), [bars, ma, maPeriod, timeframe])

  // Stage at every bar (keyed by the bar's x value) for the chart tooltip
  const stageByTime = useMemo(() => {
    const map = new Map<number, StageCore>()
    for (let i = 0; i < ma.length; i++) {
      const s = stageAt(bars, ma, maPeriod, i)
      if (s) map.set(isoToUtcMs(ma[i].time), s)
    }
    return map
  }, [bars, ma, maPeriod])
  const indicative = !(timeframe === '1wk' && maPeriod === 30)

  const hasOhlc = useMemo(
    () => (raw[active] ?? []).some((p) => p.open !== undefined && p.high !== undefined && p.low !== undefined),
    [raw, active],
  )
  const effectiveType: ChartType = hasOhlc ? chartType : 'line'
  const unit = timeframe === '1d' ? 'D' : timeframe === '1wk' ? 'W' : 'M'
  const maLabel = `${maPeriod}${unit} MA`

  const showSymbol = (s: string) => {
    setMessage(null)
    setSymbols((list) => (list.includes(s) ? list : [...list, s]))
    setActive(s)
  }

  const addSymbol = () => {
    let s = input.trim().toUpperCase()
    if (!s) return
    if (!SYMBOL_RE.test(s)) return setMessage('Use letters, digits and ^ . & = - _ only (max 20 characters).')
    if (!/[.^=]/.test(s)) s += '.NS' // plain NSE ticker -> Yahoo format; use e.g. 500325.BO for BSE
    showSymbol(s)
    setInput('')
  }
  const removeSymbol = (s: string) => {
    setSymbols((list) => {
      const next = list.filter((x) => x !== s)
      if (active === s) setActive(next[0] ?? '')
      return next
    })
    setRaw((r) => {
      const { [s]: _, ...rest } = r
      return rest
    })
    setErrors((e) => {
      const { [s]: _, ...rest } = e
      return rest
    })
  }

  const pill = (on: boolean) =>
    `px-3 py-1 text-sm rounded-md border ${
      on ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
    }`

  return (
    <section
      ref={fs.ref}
      className={`bg-white rounded-lg shadow-md border border-gray-200 p-4 md:p-6 space-y-4 ${
        fs.isFullscreen ? 'fixed inset-0 z-50 overflow-auto rounded-none' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Market Stage Analysis</h2>
          <p className="text-gray-600 text-sm">Price vs moving average, Stan Weinstein style</p>
        </div>
        <div className="flex items-center gap-2">
          {stage && <StageBadge stage={stage} maLabel={maLabel} />}
          <FullscreenButton isFullscreen={fs.isFullscreen} onClick={fs.toggle} />
        </div>
      </div>

      {/* quote input */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <IndexSelect value={active} onChange={(o) => showSymbol(o.symbol)} />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addSymbol()
              }
            }}
            placeholder="Add quote, e.g. RELIANCE"
            className="border border-gray-300 rounded-md px-3 py-1.5 text-sm w-64 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
            spellCheck={false}
            autoComplete="off"
            aria-label="Add quote symbol"
          />
          <button
            type="button"
            onClick={addSymbol}
            disabled={!input.trim()}
            className="px-3 py-1.5 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Add
          </button>
          <div className="flex flex-wrap gap-2">
            {symbols.map((s) => (
              <span
                key={s}
                className={`inline-flex items-center gap-1 ${pill(s === active)} cursor-pointer ${errors[s] ? 'border-red-300' : ''}`}
                onClick={() => setActive(s)}
                title={errors[s]}
              >
                {symbolLabel(s)}
                <button
                  type="button"
                  aria-label={`Remove ${symbolLabel(s)}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    removeSymbol(s)
                  }}
                  className="opacity-60 hover:opacity-100"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
        {message && (
          <p role="status" className="text-xs text-amber-700">
            {message}
          </p>
        )}
      </div>

      {/* chart controls */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-1">
          <span className="text-xs text-gray-500 mr-1">Timeframe</span>
          {TIMEFRAMES.map((t) => (
            <button key={t.value} type="button" className={pill(timeframe === t.value)} onClick={() => setTimeframe(t.value)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <span className="text-xs text-gray-500 mr-1">MA period</span>
          {MA_PRESETS.map((p) => (
            <button key={p} type="button" className={pill(maPeriod === p)} onClick={() => setMaPeriod(p)}>
              {p}
            </button>
          ))}
          <input
            type="number"
            min={2}
            max={400}
            value={maPeriod}
            onChange={(e) => setMaPeriod(Math.max(2, Math.min(400, Number(e.target.value) || 30)))}
            className="border border-gray-300 rounded-md px-2 py-1 text-sm w-16 ml-1"
            aria-label="Custom MA period"
          />
        </div>
        <div className="flex items-center gap-1">
          <span className="text-xs text-gray-500 mr-1">Chart</span>
          <button
            type="button"
            disabled={!hasOhlc}
            title={hasOhlc ? undefined : 'Price source returned closes only'}
            className={`${pill(effectiveType === 'candles')} disabled:opacity-40 disabled:cursor-not-allowed`}
            onClick={() => setChartType('candles')}
          >
            Candles
          </button>
          <button type="button" className={pill(effectiveType === 'line')} onClick={() => setChartType('line')}>
            Line
          </button>
        </div>
      </div>

      {/* body */}
      {errors[active] && (
        <div role="alert" className="bg-red-50 text-red-800 rounded-md p-3 text-sm">
          Could not load {symbolLabel(active)}: {errors[active]}
        </div>
      )}
      {!active && <p className="text-gray-500 text-sm">Add a quote to begin.</p>}
      {active && loading && !raw[active] && (
        <p className="text-gray-500 text-sm" aria-busy="true">
          Loading {symbolLabel(active)}...
        </p>
      )}
      {bars.length > 0 && (
        <>
          <PriceChart
            symbol={symbolLabel(active)}
            bars={bars}
            ma={ma}
            type={effectiveType}
            maLabel={maLabel}
            timeframe={timeframe}
            stages={stageByTime}
            indicative={indicative}
            height={chartHeight}
          />
          {ma.length === 0 && (
            <p className="text-xs text-amber-700">
              Not enough bars for a {maLabel}. Lower the period or use a shorter timeframe.
            </p>
          )}
        </>
      )}
    </section>
  )
}