'use client'

import { useEffect, useMemo, useState } from 'react'
import Highcharts from 'highcharts/highstock'
import HighchartsReact from 'highcharts-react-official'
import { fetchQuoteHistory, isoToUtcMs } from '@/lib/advanceDecline'
import type { QuotePoint } from '@/lib/advanceDecline'
import { FullscreenButton, useFullscreen } from './fullscreen'

type Timeframe = '1d' | '1wk' | '1mo'
type ChartType = 'candles' | 'line'
type Bar = { time: string; open: number; high: number; low: number; close: number }
type MaPoint = { time: string; value: number }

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

// ---- helpers ---------------------------------------------------------------
const todayIso = () => new Date().toISOString().slice(0, 10)
const yearsAgoIso = (n: number) => {
  const d = new Date()
  d.setFullYear(d.getFullYear() - n)
  return d.toISOString().slice(0, 10)
}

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
    const key = bucketKey(p.date, tf)
    const b = buckets.get(key)
    if (!b) {
      buckets.set(key, { time: key, open, high, low, close })
    } else {
      b.high = Math.max(b.high, high)
      b.low = Math.min(b.low, low)
      b.close = close // points arrive in date order, so the last close wins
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

// Rough Weinstein stage from price vs MA and MA slope (last ~5 bars)
function stageOf(bars: Bar[], ma: MaPoint[]) {
  if (bars.length === 0 || ma.length < 6) return null
  const price = bars[bars.length - 1].close
  const m = ma[ma.length - 1].value
  const prev = ma[ma.length - 6].value
  const slope = (m - prev) / prev
  const rising = slope > 0.003
  const falling = slope < -0.003
  const above = price > m
  if (above && rising) return { n: 2, label: 'Stage 2 – Advancing', cls: 'bg-green-100 text-green-800' }
  if (!above && falling) return { n: 4, label: 'Stage 4 – Declining', cls: 'bg-red-100 text-red-800' }
  if (above) return { n: 3, label: 'Stage 3 – Topping', cls: 'bg-amber-100 text-amber-800' }
  return { n: 1, label: 'Stage 1 – Basing', cls: 'bg-blue-100 text-blue-800' }
}

// ---- chart (Highcharts Stock) ------------------------------------------------
function PriceChart({
  symbol,
  bars,
  ma,
  type,
  maLabel,
  height = 460,
}: {
  symbol: string
  bars: Bar[]
  ma: MaPoint[]
  type: ChartType
  maLabel: string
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
      tooltip: { shared: true, split: false, xDateFormat: '%e %b %Y' },
      legend: { enabled: true },
      series: [priceSeries, maSeries],
    }
  }, [symbol, bars, ma, type, maLabel, height])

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
  const stage = useMemo(() => stageOf(bars, ma), [bars, ma])
  const hasOhlc = useMemo(
    () => (raw[active] ?? []).some((p) => p.open !== undefined && p.high !== undefined && p.low !== undefined),
    [raw, active],
  )
  const effectiveType: ChartType = hasOhlc ? chartType : 'line'
  const unit = timeframe === '1d' ? 'D' : timeframe === '1wk' ? 'W' : 'M'
  const maLabel = `${maPeriod}${unit} MA`

  const addSymbol = () => {
    let s = input.trim().toUpperCase()
    if (!s) return
    if (!SYMBOL_RE.test(s)) return setMessage('Use letters, digits and ^ . & = - _ only (max 20 characters).')
    if (!/[.^=]/.test(s)) s += '.NS' // plain NSE ticker -> Yahoo format; use e.g. 500325.BO for BSE
    setMessage(null)
    setSymbols((list) => (list.includes(s) ? list : [...list, s]))
    setActive(s)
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
    <section ref={fs.ref} className={`bg-white rounded-lg shadow-md border border-gray-200 p-4 md:p-6 space-y-4 ${
            fs.isFullscreen ? 'fixed inset-0 z-50 overflow-auto rounded-none' : ''
        }`}
        >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Market Stage Analysis</h2>
          <p className="text-gray-600 text-sm">Price vs moving average, Stan Weinstein style</p>
        </div>
        <div className="flex items-center gap-2">
            {stage && <span className={`px-3 py-1 rounded-full text-sm font-medium ${stage.cls}`}>{stage.label}</span>}
            <FullscreenButton isFullscreen={fs.isFullscreen} onClick={fs.toggle} />
        </div>
      </div>

      {/* quote input */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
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
                {s}
                <button
                  type="button"
                  aria-label={`Remove ${s}`}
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
          Could not load {active}: {errors[active]}
        </div>
      )}
      {!active && <p className="text-gray-500 text-sm">Add a quote to begin.</p>}
      {active && loading && !raw[active] && (
        <p className="text-gray-500 text-sm" aria-busy="true">
          Loading {active}...
        </p>
      )}
      {bars.length > 0 && (
        <>
          <PriceChart symbol={active} bars={bars} ma={ma} type={effectiveType} maLabel={maLabel} height={chartHeight} />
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