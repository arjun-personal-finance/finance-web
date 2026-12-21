// Divergence between the cumulative A/D line and the index.
//  Bearish ('negative'): the index is at/near a high while the A/D line lags well below its own high (Stage 3 top).
//  Bullish ('positive'): the A/D line makes a NEW low that the index does NOT confirm: the index bottomed earlier
//  and has already turned up (Weinstein's 1932-33 example). Detected as an event on the A/D low bar, then held.
import type { Dataset } from '@/lib/advanceDecline'

export type DivKind = 'negative' | 'positive'
export type DivTier = 'short' | 'medium' | 'long'

export interface DivRun {
  kind: DivKind
  startIdx: number
  endIdx: number
  from: number // ms
  to: number // ms
  days: number
  tier: DivTier
}

export interface DivConfig {
  lookback: number // bars used for the rolling highs/lows (daily 126 ~ 6 months)
  // bearish
  nearPct: number // index counts as "at a high" when within this fraction of it
  minGap: number // A/D must be this fraction of its lookback range below its high
  // bullish
  minLag: number // the index's lookback low must be at least this many bars OLDER than A/D's new low
  adLower: number // A/D's new low must be this fraction of its range below where it stood at the index's low
  minDrop: number // the index must have fallen at least this fraction from its high down to its low
  idxBounce: number // on the A/D low bar the index must already be at least this fraction above its own low
  hold: number // the bullish band runs this many bars after the A/D low (cancelled if the index undercuts its low)
  // both
  mergeGap: number // bridge gaps of up to this many bars between runs of the same kind
  minRun: number // drop runs shorter than this many bars
}

export const DIV_CONFIG: Record<Dataset, DivConfig> = {
  daily: {
    lookback: 126, nearPct: 0.02, minGap: 0.3,
    minLag: 7, adLower: 0.03, minDrop: 0.06, idxBounce: 0.01, hold: 20,
    mergeGap: 10, minRun: 10,
  },
  monthly: {
    lookback: 12, nearPct: 0.03, minGap: 0.3,
    minLag: 1, adLower: 0.03, minDrop: 0.06, idxBounce: 0.01, hold: 2,
    mergeGap: 1, minRun: 2,
  },
}

// Weinstein: "several weeks" = likely a correction, "several months" = a real problem
export const TIER_DAYS = { medium: 60, long: 120 }

const DAY_MS = 86_400_000

export function tierOf(days: number): DivTier {
  return days >= TIER_DAYS.long ? 'long' : days >= TIER_DAYS.medium ? 'medium' : 'short'
}

export function formatDuration(days: number): string {
  if (days < 14) return `${Math.max(1, Math.round(days))} days`
  if (days < 70) return `${Math.round(days / 7)} weeks`
  return `${(days / 30.4).toFixed(1)} months`
}

/**
 * Bullish EVENT at bar i: the A/D line makes a fresh lookback low that the index has not confirmed.
 * Returns the numbers behind the call, or null when any condition fails.
 */
function bullishEvent(ad: number[], px: (number | null)[], i: number, cfg: DivConfig) {
  const start = i - cfg.lookback
  if (start < 0) return null
  let adLo = Infinity
  let adHi = -Infinity
  let adLoIdx = -1
  let pxLo = Infinity
  let pxLoIdx = -1
  for (let j = start; j <= i; j++) {
    const a = ad[j]
    const q = px[j]
    if (Number.isFinite(a)) {
      if (a <= adLo) {
        adLo = a // "<=": on ties the most recent low wins
        adLoIdx = j
      }
      if (a > adHi) adHi = a
    }
    if (q !== null && Number.isFinite(q) && q <= pxLo) {
      pxLo = q
      pxLoIdx = j
    }
  }
  if (adLoIdx !== i || pxLoIdx < 0) return null // A/D must be making its low right now
  const adRange = adHi - adLo
  if (!(adRange > 0)) return null

  // the index low is older than the A/D low (the index did not confirm it)
  const lag = i - pxLoIdx
  if (lag < cfg.minLag) return null
  // A/D's new low is materially below where it stood at the index's low
  if (!Number.isFinite(ad[pxLoIdx]) || (ad[pxLoIdx] - adLo) / adRange < cfg.adLower) return null

  // the index fell a meaningful amount into its low (a real decline)
  let pxHiBefore = -Infinity
  for (let j = start; j <= pxLoIdx; j++) {
    const q = px[j]
    if (q !== null && Number.isFinite(q) && q > pxHiBefore) pxHiBefore = q
  }
  if (!(pxHiBefore > 0) || !(pxLo > 0)) return null
  const decline = (pxHiBefore - pxLo) / pxHiBefore
  if (decline < cfg.minDrop) return null

  // the index has already turned up (it is not at its low)
  const p = px[i]
  if (p === null || !Number.isFinite(p)) return null
  const bounce = p / pxLo - 1
  if (bounce < cfg.idxBounce) return null

  return { adLowIdx: i, pxLowIdx: pxLoIdx, lag, bounce, decline, pxLo }
}

/** The numbers behind the bullish call in force at bar `idx`, for the tooltip (null when it does not apply there). */
export function bullishReading(ad: number[], px: (number | null)[], idx: number, dataset: Dataset) {
  const cfg = DIV_CONFIG[dataset]
  for (let e = Math.min(idx, ad.length - 1); e >= Math.max(cfg.lookback, idx - cfg.hold); e--) {
    const ev = bullishEvent(ad, px, e, cfg)
    if (ev) return { ...ev, barsSince: idx - e }
  }
  return null
}

/**
 * Per-bar state, then runs.
 *  negative: index within nearPct of its lookback high, A/D at least minGap (of its range) below its lookback high
 *  positive: from the bar where the A/D line makes an unconfirmed new low, for `hold` bars, unless the index undercuts its low
 */
export function findDivergences(xs: number[], ad: number[], px: (number | null)[], dataset: Dataset): DivRun[] {
  const cfg = DIV_CONFIG[dataset]
  const n = xs.length
  const state: (DivKind | null)[] = new Array(n).fill(null)
  let active: { pxLo: number; until: number } | null = null

  for (let i = cfg.lookback; i < n; i++) {
    const p = px[i]
    if (p === null || !Number.isFinite(p) || !Number.isFinite(ad[i])) continue

    let adHi = -Infinity
    let adLo = Infinity
    let pxHi = -Infinity
    for (let j = i - cfg.lookback; j <= i; j++) {
      const a = ad[j]
      const q = px[j]
      if (Number.isFinite(a)) {
        if (a > adHi) adHi = a
        if (a < adLo) adLo = a
      }
      if (q !== null && Number.isFinite(q) && q > pxHi) pxHi = q
    }
    const range = adHi - adLo
    if (range > 0 && Number.isFinite(pxHi) && p >= pxHi * (1 - cfg.nearPct) && (adHi - ad[i]) / range >= cfg.minGap) {
      state[i] = 'negative'
      active = null
      continue
    }

    const ev = bullishEvent(ad, px, i, cfg)
    if (ev) active = { pxLo: ev.pxLo, until: i + cfg.hold }
    if (active) {
      if (i > active.until || p < active.pxLo) active = null
      else state[i] = 'positive'
    }
  }

  // contiguous runs of the same kind
  const raw: { kind: DivKind; start: number; end: number }[] = []
  for (let i = 0; i < n; ) {
    const k = state[i]
    if (!k) {
      i++
      continue
    }
    let j = i
    while (j + 1 < n && state[j + 1] === k) j++
    raw.push({ kind: k, start: i, end: j })
    i = j + 1
  }

  // bridge short gaps so one wobble doesn't split a long divergence in two
  const merged: { kind: DivKind; start: number; end: number }[] = []
  for (const r of raw) {
    const prev = merged[merged.length - 1]
    if (prev && prev.kind === r.kind && r.start - prev.end - 1 <= cfg.mergeGap) prev.end = r.end
    else merged.push({ ...r })
  }

  return merged
    .filter((r) => r.end - r.start + 1 >= cfg.minRun)
    .map((r) => {
      const days = Math.max(1, (xs[r.end] - xs[r.start]) / DAY_MS)
      return { kind: r.kind, startIdx: r.start, endIdx: r.end, from: xs[r.start], to: xs[r.end], days, tier: tierOf(days) }
    })
}

/** Divergence in force at bar `idx` (the right edge of the visible chart), exactly as the bands show it. */
export function statusAt(runs: DivRun[], xs: number[], idx: number, _dataset: Dataset): { run: DivRun; days: number; tier: DivTier } | null {
  if (idx < 0) return null
  for (const run of runs) {
    if (run.startIdx <= idx && idx <= run.endIdx) {
      const days = Math.max(1, (xs[idx] - run.from) / DAY_MS)
      return { run, days, tier: tierOf(days) }
    }
  }
  return null
}

/** Highest point of the A/D line and of the index over the last `windowDays`, and how far apart they are. */
export function findPeaks(
  xs: number[],
  ad: number[],
  px: (number | null)[],
  windowDays = 548, // ~18 months
): { adX: number; pxX: number; months: number } | null {
  if (xs.length === 0) return null
  const startX = xs[xs.length - 1] - windowDays * DAY_MS
  let startIdx = 0
  while (startIdx < xs.length && xs[startIdx] < startX) startIdx++
  if (startIdx >= xs.length - 1) return null

  let adBest = -Infinity
  let adIdx = -1
  let pxBest = -Infinity
  let pxIdx = -1
  for (let i = startIdx; i < xs.length; i++) {
    if (Number.isFinite(ad[i]) && ad[i] > adBest) {
      adBest = ad[i]
      adIdx = i
    }
    const q = px[i]
    if (q !== null && Number.isFinite(q) && q > pxBest) {
      pxBest = q
      pxIdx = i
    }
  }
  // A "peak" on the first bar of the window is just the window edge (the line drifted down from there)
  if (adIdx < 0 || pxIdx < 0 || adIdx === startIdx || pxIdx === startIdx) return null
  return { adX: xs[adIdx], pxX: xs[pxIdx], months: (xs[pxIdx] - xs[adIdx]) / (DAY_MS * 30.44) }
}