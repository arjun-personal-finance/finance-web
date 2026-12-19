'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { isAdmin, isAuthenticated } from '@/lib/auth'
import {
  DEFAULT_NET_EMA,
  DEFAULT_TIMEFRAME,
  INDEX_OPTIONS,
  alignQuoteToAd,
  fetchAdvanceDecline,
  fetchAdvanceDeclineMeta,
  fetchQuoteHistory,
  quoteRangeFor,
  rebaseTo100,
} from '@/lib/advanceDecline'
import type { AdResponse, MetaResponse, QuoteLine, QuotePoint } from '@/lib/advanceDecline'
import ControlBar from '@/components/advance-decline/ControlBar'
import type { ControlsState } from '@/components/advance-decline/ControlBar'
import SummaryCards from '@/components/advance-decline/SummaryCards'
import AdLineChart from '@/components/advance-decline/AdLineChart'
import NetAdvancesChart from '@/components/advance-decline/NetAdvancesChart'
import RatioChart from '@/components/advance-decline/RatioChart'
import MarketStageSection from '@/components/advance-decline/MarketStageSection'
import type { ZoomRange } from '@/components/advance-decline/chartCommon'

const INITIAL_CONTROLS: ControlsState = {
  dataset: 'daily',
  timeframe: DEFAULT_TIMEFRAME.daily,
  cumSmaPeriods: [],
  netEmaPeriod: DEFAULT_NET_EMA.daily,
  indexLabel: INDEX_OPTIONS[0].label,
  compareEnabled: false,
  compareSymbols: [],
}

const isAbortError = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

export default function AdvanceDeclinePage() {
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [admin, setAdmin] = useState(false)

  const [controls, setControls] = useState<ControlsState>(INITIAL_CONTROLS)
  const patchControls = useCallback((patch: Partial<ControlsState>) => setControls((c) => ({ ...c, ...patch })), [])

  const [ad, setAd] = useState<AdResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [zoom, setZoom] = useState<ZoomRange | null>(null)

  // ---- auth gate -----------------------------------------------------------
  useEffect(() => {
    if (!isAuthenticated()) {
      router.replace('/')
      return
    }
    setAdmin(isAdmin())
    setReady(true)
  }, [router])

  // ---- coverage / freshness (once) -----------------------------------------
  useEffect(() => {
    if (!ready) return
    const ctrl = new AbortController()
    fetchAdvanceDeclineMeta(ctrl.signal)
      .then(setMeta)
      .catch(() => undefined) // freshness label is optional
    return () => ctrl.abort()
  }, [ready])

  // ---- A/D series ----------------------------------------------------------
  const { dataset, timeframe, cumSmaPeriods, netEmaPeriod } = controls
  const sma = useMemo(() => [...cumSmaPeriods].sort((a, b) => a - b), [cumSmaPeriods])

  useEffect(() => {
    if (!ready) return
    const ctrl = new AbortController() // a newer request cancels the older one: no stale charts
    setLoading(true)
    setError(null)
    fetchAdvanceDecline({ dataset, timeframe, ma: sma, ema: [netEmaPeriod], signal: ctrl.signal })
      .then((res) => {
        setAd(res)
        setZoom(null)
        setLoading(false)
      })
      .catch((e: unknown) => {
        if (isAbortError(e)) return
        setError(messageOf(e))
        setLoading(false)
      })
    return () => ctrl.abort()
  }, [ready, dataset, timeframe, sma, netEmaPeriod, reloadToken])

  // Ignore a response that belongs to the other dataset (while a dataset switch is loading).
  const visible = ad && ad.dataset === dataset ? ad : null

  // ---- quotes ----------------------------------------------------------------
  const primary = INDEX_OPTIONS.find((o) => o.label === controls.indexLabel) ?? INDEX_OPTIONS[0]
  const compareKey = controls.compareSymbols.join('|')
  const range = useMemo(
    () => (visible?.start && visible.end ? quoteRangeFor(visible.dataset, visible.start, visible.end) : null),
    [visible?.start, visible?.end, visible?.dataset], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const rangeKey = range ? `${range.start}|${range.end}` : ''

  const quoteCache = useRef(new Map<string, QuotePoint[]>())
  const [quotes, setQuotes] = useState<{ rangeKey: string; bySymbol: Record<string, QuotePoint[]> }>({ rangeKey: '', bySymbol: {} })
  const [quoteErrors, setQuoteErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!range) return
    let cancelled = false
    const wanted = [primary.symbol, ...(compareKey ? compareKey.split('|') : [])]
    Promise.all(
      wanted.map(async (symbol) => {
        const cacheKey = `${symbol}|${range.start}|${range.end}`
        const hit = quoteCache.current.get(cacheKey)
        if (hit) return { symbol, points: hit, error: null as string | null }
        try {
          const points = await fetchQuoteHistory(symbol, range.start, range.end)
          // Don't cache empty results: the price API returns [] on rate limits/errors
          if (points.length > 0) quoteCache.current.set(cacheKey, points)
          return { symbol, points, error: null as string | null }
        } catch (e: unknown) {
          return { symbol, points: null, error: messageOf(e) }
        }
      }),
    ).then((results) => {
      if (cancelled) return
      const bySymbol: Record<string, QuotePoint[]> = {}
      const errors: Record<string, string> = {}
      for (const r of results) {
        if (r.points) bySymbol[r.symbol] = r.points
        else if (r.error) errors[r.symbol] = r.error
      }
      setQuotes({ rangeKey, bySymbol })
      setQuoteErrors(errors)
    })
    return () => {
      cancelled = true
    }
  }, [range, rangeKey, primary.symbol, compareKey])

  const indexed = controls.compareEnabled && controls.compareSymbols.length > 0
  const quoteLines = useMemo<QuoteLine[]>(() => {
    if (!visible || quotes.rangeKey !== rangeKey) return []
    const list = [{ symbol: primary.symbol, label: primary.label }, ...controls.compareSymbols.map((s) => ({ symbol: s, label: s }))]
    return list
      .filter((q) => quotes.bySymbol[q.symbol])
      .map((q) => {
        const aligned = alignQuoteToAd(visible.data, quotes.bySymbol[q.symbol], visible.dataset)
        return { key: q.symbol, label: q.label, values: indexed ? rebaseTo100(aligned) : aligned }
      })
  }, [visible, quotes, rangeKey, primary.symbol, primary.label, controls.compareSymbols, indexed])

  // ---- render ----------------------------------------------------------------
  if (!ready) {
    return (
      <main className="min-h-screen bg-gray-50 p-4 md:p-8">
        <div className="max-w-7xl mx-auto flex items-center justify-center text-gray-600">Loading...</div>
      </main>
    )
  }

  const points = visible?.data ?? []
  const last = points.length > 0 ? points[points.length - 1] : null
  const emaValue = last?.ema?.[String(netEmaPeriod)] ?? null
  const dataLast = (dataset === 'daily' ? meta?.daily.last : meta?.monthly.last) ?? null
  const isEmpty = !!visible && points.length === 0

  return (
    <main className="min-h-screen bg-gray-50 p-4 md:p-8">
      <div className="max-w-7xl mx-auto space-y-6">
        <MarketStageSection />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Historical Advance/Declines</h1>
            <p className="text-gray-600 text-sm">NSE advance/decline line, ratio and breadth momentum vs Nifty</p>
          </div>
        </div>

        {last && (
          <SummaryCards
            dataset={dataset}
            latestDate={last.date}
            latestRatio={last.ratio}
            latestNet={last.net}
            cumAdChange={last.cum_ad}
            latestEma={emaValue}
            emaPeriod={netEmaPeriod}
            dataLast={dataLast}
          />
        )}

        <ControlBar
          {...controls}
          primarySymbol={primary.symbol}
          quoteErrors={quoteErrors}
          onChange={patchControls}
        />

        {error && (
          <div role="alert" className="bg-red-50 text-red-800 rounded-md p-4 flex items-center justify-between gap-4">
            <p>Could not load advance/decline data: {error}</p>
            <button
              type="button"
              onClick={() => setReloadToken((t) => t + 1)}
              className="px-4 py-2 bg-white border border-red-200 rounded-md hover:bg-red-100 text-sm font-medium"
            >
              Retry
            </button>
          </div>
        )}

        {!error && Object.keys(quoteErrors).length > 0 && (
          <div role="status" className="bg-amber-50 text-amber-800 rounded-md p-3 text-sm">
            Could not load price history for: {Object.entries(quoteErrors).map(([s, m]) => `${s} (${m})`).join(', ')}. The A/D charts are unaffected.
          </div>
        )}

        {isEmpty && !error && (
          <div className="bg-white rounded-lg shadow-md p-8 text-center text-gray-600 border border-gray-200">
            No data yet.{' '}
            {admin && (
              <Link href="/admin" className="text-blue-600 font-medium">
                Run ingestion from the Admin page
              </Link>
            )}
          </div>
        )}

        {!visible && !error && loading && (
          <div className="bg-white rounded-lg shadow-md p-8 text-center text-gray-500 border border-gray-200" aria-busy="true">
            Loading charts...
          </div>
        )}

        {visible && points.length > 0 && (
          <div className={`space-y-6 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
            <AdLineChart points={points} maPeriods={visible.ma_periods} quotes={quoteLines} indexed={indexed} dataset={dataset} zoom={zoom} onZoomChange={setZoom} />
            <NetAdvancesChart points={points} emaPeriod={netEmaPeriod} zoom={zoom} onZoomChange={setZoom} />
            <RatioChart points={points} quotes={quoteLines} indexed={indexed} zoom={zoom} onZoomChange={setZoom} />
            {dataset === 'monthly' && (
              <p className="text-xs text-gray-500">
                Monthly values are NSE monthly averages of the daily counts, so the cumulative line is a proxy.
              </p>
            )}
          </div>
        )}
      </div>
    </main>
  )
}