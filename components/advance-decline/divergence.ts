// Divergence between the cumulative A/D line and the index (Weinstein: negative divergence at tops, positive at bottoms).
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
  nearPct: number // index counts as "at a high/low" when within this fraction of it
  minGap: number // A/D must be this fraction of its lookback range away from its high (negative) / low (positive)
  mergeGap: number // bridge gaps of up to this many bars between runs of the same kind
  minRun: number // drop runs shorter than this many bars
}

export const DIV_CONFIG: Record<Dataset, DivConfig> = {
  daily: { lookback: 126, nearPct: 0.02, minGap: 0.3, mergeGap: 10, minRun: 10 },
  monthly: { lookback: 12, nearPct: 0.03, minGap: 0.3, mergeGap: 1, minRun: 2 },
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
 * Per-bar state, then runs.
 *  negative: index within nearPct of its lookback high, A/D at least minGap (of its range) below its lookback high
 *  positive: index within nearPct of its lookback low, A/D at least minGap (of its range) above its lookback low
 */
export function findDivergences(xs: number[], ad: number[], px: (number | null)[], dataset: Dataset): DivRun[] {
  const cfg = DIV_CONFIG[dataset]
  const n = xs.length
  const state: (DivKind | null)[] = new Array(n).fill(null)

  for (let i = cfg.lookback; i < n; i++) {
    const p = px[i]
    if (p === null || !Number.isFinite(p) || !Number.isFinite(ad[i])) continue
    let adHi = -Infinity
    let adLo = Infinity
    let pxHi = -Infinity
    let pxLo = Infinity
    for (let j = i - cfg.lookback; j <= i; j++) {
      const a = ad[j]
      const q = px[j]
      if (Number.isFinite(a)) {
        if (a > adHi) adHi = a
        if (a < adLo) adLo = a
      }
      if (q !== null && Number.isFinite(q)) {
        if (q > pxHi) pxHi = q
        if (q < pxLo) pxLo = q
      }
    }
    const range = adHi - adLo
    if (!(range > 0) || !Number.isFinite(pxHi) || !Number.isFinite(pxLo)) continue

    const nearHigh = p >= pxHi * (1 - cfg.nearPct)
    const nearLow = p <= pxLo * (1 + cfg.nearPct)
    if (nearHigh && (adHi - ad[i]) / range >= cfg.minGap) state[i] = 'negative'
    else if (nearLow && (ad[i] - adLo) / range >= cfg.minGap) state[i] = 'positive'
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

/** Divergence in force at bar `idx` (the right edge of the visible chart), with its duration so far. */
export function statusAt(runs: DivRun[], xs: number[], idx: number, dataset: Dataset): { run: DivRun; days: number; tier: DivTier } | null {
  if (idx < 0) return null
  const tol = DIV_CONFIG[dataset].mergeGap
  for (const run of runs) {
    if (run.startIdx <= idx && idx <= run.endIdx + tol) {
      const days = Math.max(1, (xs[Math.min(idx, run.endIdx)] - run.from) / DAY_MS)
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