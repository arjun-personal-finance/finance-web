// A/D trend: is breadth improving, pulling back inside an improvement, or still making lower lows?
// Uses only the cumulative A/D line (no index needed).
import type { Dataset } from '@/lib/advanceDecline'

export type AdTrendState = 'improving' | 'holding' | 'lowerLows'

export interface AdTrendRun {
  state: AdTrendState
  startIdx: number
  endIdx: number
  from: number // ms, first bar of the run
  to: number // ms, first bar after the run (so the colouring covers the last segment)
  days: number
}

export interface AdTrendStatus {
  state: AdTrendState | 'neutral'
  days: number
}

export interface AdTrendConfig {
  lookback: number // bars used to find the A/D line's recent low (daily 126 ~ 6 months)
  freshLow: number // "making lower lows": the low is this many bars old or less
  minAge: number // improving/holding: the low must be at least this many bars old (no lower low since)...
  bounce: number // ...and A/D must have recovered this fraction of its lookback range off that low
  slopeLen: number // direction = change of the A/D line over this many bars...
  dead: number // ...rising above +dead, falling below -dead (fraction of the lookback range); in between keeps the previous state
  mergeGap: number // bridge gaps of up to this many bars between runs of the same state
  minRun: number // drop runs shorter than this many bars
}

export const AD_TREND_CONFIG: Record<Dataset, AdTrendConfig> = {
  daily: { lookback: 126, freshLow: 10, minAge: 15, bounce: 0.15, slopeLen: 10, dead: 0.02, mergeGap: 5, minRun: 5 },
  monthly: { lookback: 12, freshLow: 1, minAge: 2, bounce: 0.15, slopeLen: 1, dead: 0.02, mergeGap: 1, minRun: 1 },
}

const DAY_MS = 86_400_000

function windowStats(ad: number[], i: number, lookback: number) {
  let lo = Infinity
  let hi = -Infinity
  let loIdx = -1
  for (let j = i - lookback; j <= i; j++) {
    const a = ad[j]
    if (!Number.isFinite(a)) continue
    if (a <= lo) {
      lo = a // "<=": on ties the most recent low wins
      loIdx = j
    }
    if (a > hi) hi = a
  }
  return loIdx < 0 ? null : { lo, hi, loIdx }
}

export function findAdTrend(xs: number[], ad: number[], dataset: Dataset): AdTrendRun[] {
  const cfg = AD_TREND_CONFIG[dataset]
  const n = xs.length
  const state: (AdTrendState | null)[] = new Array(n).fill(null)

  let prev: AdTrendState | null = null
  for (let i = cfg.lookback; i < n; i++) {
    const w = windowStats(ad, i, cfg.lookback)
    const range = w ? w.hi - w.lo : 0
    if (!w || !(range > 0)) {
      prev = null
      continue
    }
    const age = i - w.loIdx
    let s: AdTrendState | null = null
    if (age <= cfg.freshLow) {
      s = 'lowerLows'
    } else if (age >= cfg.minAge && (ad[i] - w.lo) / range >= cfg.bounce) {
      const change = (ad[i] - ad[i - cfg.slopeLen]) / range
      if (change > cfg.dead) s = 'improving'
      else if (change < -cfg.dead) s = 'holding'
      else if (prev === 'improving' || prev === 'holding') s = prev // flat: keep the previous state (no flicker)
    }
    state[i] = s
    prev = s
  }

  // contiguous runs of the same state
  const raw: { state: AdTrendState; start: number; end: number }[] = []
  for (let i = 0; i < n; ) {
    const s = state[i]
    if (!s) {
      i++
      continue
    }
    let j = i
    while (j + 1 < n && state[j + 1] === s) j++
    raw.push({ state: s, start: i, end: j })
    i = j + 1
  }

  // bridge short gaps so one wobble doesn't split a run in two
  const merged: { state: AdTrendState; start: number; end: number }[] = []
  for (const r of raw) {
    const last = merged[merged.length - 1]
    if (last && last.state === r.state && r.start - last.end - 1 <= cfg.mergeGap) last.end = r.end
    else merged.push({ ...r })
  }

  const minDays = dataset === 'monthly' ? 30 : 1
  return merged
    .filter((r) => r.end - r.start + 1 >= cfg.minRun)
    .map((r) => ({
      state: r.state,
      startIdx: r.start,
      endIdx: r.end,
      from: xs[r.start],
      to: xs[Math.min(r.end + 1, n - 1)],
      days: Math.max(minDays, (xs[r.end] - xs[r.start]) / DAY_MS),
    }))
}

/** State at bar `idx` (the right edge of the visible chart), exactly as the line is coloured there. */
export function adTrendAt(runs: AdTrendRun[], xs: number[], idx: number, dataset: Dataset): AdTrendStatus {
  if (idx < 0) return { state: 'neutral', days: 0 }
  const minDays = dataset === 'monthly' ? 30 : 1
  for (const run of runs) {
    if (run.startIdx <= idx && idx <= run.endIdx) {
      return { state: run.state, days: Math.max(minDays, (xs[idx] - run.from) / DAY_MS) }
    }
  }
  return { state: 'neutral', days: 0 }
}

/** The numbers behind the state at bar `idx`, for the tooltip. */
export function adTrendReading(ad: number[], idx: number, dataset: Dataset) {
  const cfg = AD_TREND_CONFIG[dataset]
  if (idx < cfg.lookback || idx >= ad.length) return null
  const w = windowStats(ad, idx, cfg.lookback)
  if (!w) return null
  const range = w.hi - w.lo
  if (!(range > 0)) return null
  return {
    lowIdx: w.loIdx,
    age: idx - w.loIdx,
    bounce: (ad[idx] - w.lo) / range,
    change: (ad[idx] - ad[idx - cfg.slopeLen]) / range, // direction over the last slopeLen bars, as a fraction of the range
  }
}