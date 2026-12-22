// Builds the chart series in the browser from the full history (mirrors the backend formulas).
import type { AdPoint, AdResponse, Dataset } from '@/lib/advanceDecline'

const MONTHS: Record<string, number> = { '6m': 6, '1y': 12, '3y': 36, '5y': 60, '10y': 120 }

function shiftMonths(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const idx = y * 12 + (m - 1) + months
  const ny = Math.floor(idx / 12)
  const nm = (idx % 12) + 1
  const day = Math.min(d, new Date(Date.UTC(ny, nm, 0)).getUTCDate())
  return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function sma(values: number[], p: number): (number | null)[] {
  let sum = 0
  return values.map((v, i) => {
    sum += v
    if (i >= p) sum -= values[i - p]
    return i >= p - 1 ? sum / p : null
  })
}

export function buildSeries(full: AdPoint[], dataset: Dataset, timeframe: string, smaPeriods: number[]): AdResponse {
  let start = 0
  const n = MONTHS[timeframe]
  if (n && full.length > 0) {
    // anchored on the latest stored row, like the backend
    const from = shiftMonths(full[full.length - 1].date, dataset === 'daily' ? -n : -(n - 1))
    const i = full.findIndex((p) => p.date >= from)
    start = i < 0 ? 0 : i
  }

  let running = 0
  const cum = full.map((p) => (running += p.net))
  const base = start > 0 ? cum[start - 1] : 0
  const smas = smaPeriods.map((p) => ({ p, values: sma(cum, p) }))

  const data: AdPoint[] = full.slice(start).map((point, k) => {
    const j = start + k
    return {
      ...point,
      cum_ad: cum[j] - base,
      ma: Object.fromEntries(smas.map(({ p, values }) => [String(p), values[j] === null ? null : (values[j] as number) - base])),
    }
  })

  return {
    dataset,
    timeframe,
    start: data[0]?.date ?? null,
    end: data[data.length - 1]?.date ?? null,
    count: data.length,
    ma_periods: smaPeriods,
    ema_periods: [],
    ma_unit: dataset === 'daily' ? 'trading days' : 'months',
    data,
  }
}