// Advance / decline data types, fetch functions and pure helpers.
// All computations (net, cum_ad, ratio, SMA, EMA) are done by the backend;
// this layer only fetches, aligns with quote data and formats for display.

import { getHistoricalPriceData } from './api'

// Backend base URL. TODO: use the same constant/env var as lib/api.ts if it has one.
const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL ?? 'https://finance-backend-ou68.onrender.com').replace(/\/$/, '')
const AD_BASE_URL = `${API_ORIGIN}/api/v1/advances-decline`

const TOKEN_KEY = 'auth_token'
const ROLE_KEY = 'user_role'
function getHeaders(): HeadersInit {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  }

  // Get token from localStorage
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('auth_token')
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }
  }

  return headers
}

/**
 * Remove authentication token and role
 */
export function removeAuthToken(): void {
  if (typeof window !== 'undefined') {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(ROLE_KEY)
  }
}

/**
 * Logout function
 */
export function logout(): void {
  removeAuthToken()
}

// Wrapper function to handle authenticated fetch requests
async function authenticatedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  // Add auth headers
  const headers = getHeaders()
  const authOptions = {
    ...options,
    headers: {
      ...headers,
      ...options.headers,
    },
  }

  const response = await fetch(url, authOptions)

  // Check for unauthorized response
  if (response.status === 401) {
    logout()
    // Redirect to home page to show login modal
    if (typeof window !== 'undefined') {
      window.location.href = '/'
    }
    throw new Error('Unauthorized - logged out')
  }

  return response
}

// ---------------------------------------------------------------------------
// Types and UI constants
// ---------------------------------------------------------------------------
export type Dataset = 'daily' | 'monthly'

export interface AdPoint {
  date: string // YYYY-MM-DD (monthly rows: first day of month)
  advances: number
  declines: number
  ratio: number // advances / declines, 2 decimals (as published by NSE)
  net: number // advances - declines
  cum_ad: number // running sum of net, starts at the first point of the loaded window
  ma?: Record<string, number | null> // // SMA of cum_ad (same scale as the A/D line), only if requested
  ema?: Record<string, number | null> // EMA of net advances, only if requested
}

export interface AdResponse {
  dataset: Dataset
  timeframe: string
  start: string | null // null when the table is empty
  end: string | null
  count: number
  ma_periods: number[]
  ema_periods: number[]
  ma_unit: string
  data: AdPoint[]
}

export interface MetaDataset {
  first: string | null
  last: string | null
  rows: number
}

export interface MetaResponse {
  daily: MetaDataset
  monthly: MetaDataset
}

export interface QuotePoint {
  date: string // YYYY-MM-DD
  close: number
  open?: number
  high?: number
  low?: number
  volume?: number
}

/** One quote line aligned 1:1 with the A/D points (null => gap). */
export interface QuoteLine {
  key: string
  label: string
  values: (number | null)[]
}

export interface TimeframeOption {
  value: string // exactly what the backend expects (lowercase)
  label: string
}

const tf = (values: string[]): TimeframeOption[] =>
  values.map((v) => ({ value: v, label: v === 'all' ? 'All' : v.toUpperCase() }))

export const TIMEFRAMES: Record<Dataset, TimeframeOption[]> = {
  daily: tf(['6m', '1y', '3y', '5y', '10y', 'all']),
  monthly: tf(['1y', '3y', '5y', '10y', 'all']),
}
export const DEFAULT_TIMEFRAME: Record<Dataset, string> = { daily: '3y', monthly: '5y' }
export const RATIO_SMA_OPTIONS: Record<Dataset, number[]> = {
  daily: [10, 20, 50, 100, 200],
  monthly: [3, 6, 12, 24],
}
export const NET_EMA_OPTIONS: Record<Dataset, number[]> = { daily: [5, 10, 20], monthly: [3, 6] }
export const DEFAULT_NET_EMA: Record<Dataset, number> = { daily: 10, monthly: 3 }

export interface IndexOption {
  label: string
  symbol: string // Yahoo Finance ticker
}

// Some of these may have little daily history on Yahoo; the chart then shows only a few bars or "no data".
export const INDEX_GROUPS: { group: string; options: IndexOption[] }[] = [
  {
    group: 'Broad market',
    options: [
      { label: 'Nifty 50', symbol: '^NSEI' },
      { label: 'Nifty Next 50', symbol: '^NSMIDCP' },
      { label: 'Nifty 100', symbol: '^CNX100' },
      { label: 'Nifty 200', symbol: '^CNX200' },
      { label: 'Nifty 500', symbol: '^CRSLDX' },
      { label: 'Nifty Midcap 50', symbol: '^NSEMDCP50' },
      { label: 'Nifty Midcap 100', symbol: 'NIFTY_MIDCAP_100.NS' },
      { label: 'Nifty Midcap 150', symbol: 'NIFTYMIDCAP150.NS' },
      { label: 'Nifty Smallcap 100', symbol: '^CNXSC' },
      { label: 'Nifty Smallcap 250', symbol: 'NIFTYSMLCAP250.NS' },
    ],
  },
  {
    group: 'Sectoral',
    options: [
      { label: 'Nifty Bank', symbol: '^NSEBANK' },
      { label: 'Nifty Auto', symbol: '^CNXAUTO' },
      { label: 'Nifty Financial Services', symbol: 'NIFTY_FIN_SERVICE.NS' },
      { label: 'Nifty FMCG', symbol: '^CNXFMCG' },
      { label: 'Nifty IT', symbol: '^CNXIT' },
      { label: 'Nifty Media', symbol: '^CNXMEDIA' },
      { label: 'Nifty Metal', symbol: '^CNXMETAL' },
      { label: 'Nifty Pharma', symbol: '^CNXPHARMA' },
      { label: 'Nifty PSU Bank', symbol: '^CNXPSUBANK' },
      { label: 'Nifty Private Bank', symbol: 'NIFTY_PVT_BANK.NS' },
      { label: 'Nifty Realty', symbol: '^CNXREALTY' },
      { label: 'Nifty Consumer Durables', symbol: 'NIFTY_CONSR_DURBL.NS' },
      { label: 'Nifty Oil & Gas', symbol: 'NIFTY_OIL_AND_GAS.NS' },
      { label: 'Nifty Healthcare', symbol: 'NIFTY_HEALTHCARE.NS' },
    ],
  },
  {
    group: 'Thematic',
    options: [
      { label: 'Nifty Energy', symbol: '^CNXENERGY' },
      { label: 'Nifty Infrastructure', symbol: '^CNXINFRA' },
      { label: 'Nifty Commodities', symbol: '^CNXCMDT' },
      { label: 'Nifty India Consumption', symbol: '^CNXCONSUM' },
      { label: 'Nifty PSE', symbol: '^CNXPSE' },
      { label: 'Nifty MNC', symbol: '^CNXMNC' },
      { label: 'Nifty CPSE', symbol: 'NIFTY_CPSE.NS' },
    ],
  },
]

// Flat list for lookups. The first entry (Nifty 50) is the default.
export const INDEX_OPTIONS: IndexOption[] = INDEX_GROUPS.flatMap((g) => g.options)

/** Index name for a ticker; any other symbol is returned unchanged. */
export const symbolLabel = (symbol: string): string => INDEX_OPTIONS.find((o) => o.symbol === symbol)?.label ?? symbol
export const MAX_COMPARE_SYMBOLS = 3

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

/** Readable message from a FastAPI error body (detail may be a string or [{msg}, ...]). */
export async function describeErrorResponse(response: Response): Promise<string> {
  const fallback = `Request failed (${response.status})`
  try {
    const body: unknown = await response.json()
    const detail = (body as { detail?: unknown }).detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) {
      const msgs = detail
        .map((d) => (d && typeof d === 'object' && 'msg' in d ? String((d as { msg: unknown }).msg) : null))
        .filter((m): m is string => !!m)
      if (msgs.length) return msgs.join('; ')
    }
  } catch {
    // body was not JSON; use the fallback
  }
  return fallback
}

export interface FetchAdOptions {
  dataset: Dataset
  timeframe: string
  ma: number[] // MA periods of the cumulative A/D line
  ema: number[] // EMA periods of net advances
  signal?: AbortSignal
}

export async function fetchAdvanceDecline({ dataset, timeframe, ma, ema, signal }: FetchAdOptions): Promise<AdResponse> {
  const params = new URLSearchParams()
  params.append('timeframe', timeframe)
  for (const period of ma) params.append('ma', String(period))
  for (const period of ema) params.append('ema', String(period))

  const response = await authenticatedFetch(`${AD_BASE_URL}/${dataset}?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!response.ok) throw new Error(await describeErrorResponse(response))
  return (await response.json()) as AdResponse
}

export async function fetchAdvanceDeclineMeta(signal?: AbortSignal): Promise<MetaResponse> {
  const response = await authenticatedFetch(`${AD_BASE_URL}/meta`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!response.ok) throw new Error(await describeErrorResponse(response))
  return (await response.json()) as MetaResponse
}

const toNum = (v: unknown): number =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN

/** Normalise whatever the price-history source returns into sorted, unique daily bars (OHLC kept when present). */
export function normalizeQuotePoints(raw: unknown): QuotePoint[] {
  if (!Array.isArray(raw)) return []
  const byDate = new Map<string, QuotePoint>()
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    const date = typeof rec.date === 'string' ? rec.date.slice(0, 10) : ''
    const close = toNum(rec.close)
    if (!ISO_RE.test(date) || !Number.isFinite(close)) continue
    const point: QuotePoint = { date, close }
    const open = toNum(rec.open)
    const high = toNum(rec.high)
    const low = toNum(rec.low)
    if (Number.isFinite(open)) point.open = open
    if (Number.isFinite(high)) point.high = high
    if (Number.isFinite(low)) point.low = low
    const volume = toNum(rec.volume)
    if (Number.isFinite(volume)) point.volume = volume
    byDate.set(date, point)
  }
  return Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

// Daily closes for a symbol over [startDate, endDate] via the existing (authenticated) price-history source.
export async function fetchQuoteHistory(symbol: string, startDate: string, endDate: string): Promise<QuotePoint[]> {
  const raw: unknown = await getHistoricalPriceData(symbol, startDate, endDate, '1d')
  return normalizeQuotePoints(raw)
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** "YYYY-MM-DD" -> "D Mon YYYY" without new Date() (avoids UTC shift). */
export function formatDate(iso: string): string {
  const m = ISO_RE.exec(iso)
  if (!m) return iso
  return `${Number(m[3])} ${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}`
}

/** "YYYY-MM-DD" -> "Mon YYYY" (monthly points). */
export function formatMonthYear(iso: string): string {
  const m = ISO_RE.exec(iso)
  if (!m) return iso
  return `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}`
}

/** UTC milliseconds -> "D Mon YYYY" (chart tooltips; chart x values are UTC midnight). */
export function formatUtcMs(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** "YYYY-MM" of an ISO date. */
export function yearMonth(iso: string): string {
  return iso.slice(0, 7)
}

/** "YYYY-MM-DD" -> UTC midnight in ms; NaN when malformed. Never depends on the browser timezone. */
export function isoToUtcMs(iso: string): number {
  const m = ISO_RE.exec(iso)
  if (!m) return NaN
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

/** Last calendar day of the month containing `iso`. */
export function endOfMonthIso(iso: string): string {
  const m = ISO_RE.exec(iso)
  if (!m) return iso
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()
  return `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}`
}

/** Date range to request quotes for: monthly windows must run to the END of the last month. */
export function quoteRangeFor(dataset: Dataset, start: string, end: string): { start: string; end: string } {
  return { start, end: dataset === 'monthly' ? endOfMonthIso(end) : end }
}

const group3 = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** Compact axis labels: -30,000 | 1.2M | 0.87 */
export function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return (value / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
  if (abs >= 1_000) return (value < 0 ? '-' : '') + group3(Math.round(abs))
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

/** Net advances with sign and thousands separators. */
export function formatNet(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  return (value >= 0 ? '+' : '-') + group3(Math.round(Math.abs(value)))
}

/** Rebase so the first usable (finite, non-zero) value becomes 100; gaps stay null. */
export function rebaseTo100(values: (number | null)[]): (number | null)[] {
  const base = values.find((v): v is number => v !== null && Number.isFinite(v) && v !== 0)
  if (base === undefined) return values.map(() => null)
  return values.map((v) => (v !== null && Number.isFinite(v) ? (v / base) * 100 : null))
}

/** Daily closes -> month-end close per year-month. */
export function monthEndCloses(quotePoints: QuotePoint[]): { date: string; close: number; yearMonth: string }[] {
  const byMonth = new Map<string, QuotePoint>()
  for (const q of quotePoints) {
    const ym = yearMonth(q.date)
    const existing = byMonth.get(ym)
    if (!existing || q.date > existing.date) byMonth.set(ym, q)
  }
  return Array.from(byMonth.values())
    .map((q) => ({ date: q.date, close: q.close, yearMonth: yearMonth(q.date) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * Align quote closes to the A/D points (same length and order).
 * daily: exact date match; monthly: month-end close matched by year-month. Missing => null (gap).
 */
export function alignQuoteToAd(points: { date: string }[], quotes: QuotePoint[], dataset: Dataset): (number | null)[] {
  if (dataset === 'monthly') {
    const byYm = new Map<string, number>()
    for (const q of monthEndCloses(quotes)) byYm.set(q.yearMonth, q.close)
    return points.map((p) => byYm.get(yearMonth(p.date)) ?? null)
  }
  const byDate = new Map<string, number>()
  for (const q of quotes) byDate.set(q.date, q.close)
  return points.map((p) => byDate.get(p.date) ?? null)
}