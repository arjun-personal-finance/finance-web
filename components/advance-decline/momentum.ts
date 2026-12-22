// Momentum Index: SMA or EMA of daily net advances. Weinstein's original is the 200-day SMA.
import { isoToUtcMs } from '@/lib/advanceDecline'
import type { AdPoint } from '@/lib/advanceDecline'

export type MaType = 'sma' | 'ema'
export const MI_PERIODS = [10, 20, 50, 100, 150, 200]
const LONG_BARS = 126
const DEEP_FRACTION = 0.5

export type MiStrength = 'major' | 'moderate' | 'minor'
export interface MiStretch { sign: 1 | -1; start: number; end: number }
export interface MiCross { idx: number; direction: 'up' | 'down'; strength: MiStrength }
export interface Momentum { dates: string[]; xs: number[]; nets: number[] }

export function computeMomentum(points: AdPoint[]): Momentum {
  return {
    dates: points.map((p) => p.date),
    xs: points.map((p) => isoToUtcMs(p.date)),
    nets: points.map((p) => p.net),
  }
}

/** null until `period` values exist. The EMA is seeded with the SMA of the first `period` values. */
export function average(values: number[], period: number, type: MaType): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null)
  let sum = 0
  let prev = 0
  const alpha = 2 / (period + 1)
  for (let i = 0; i < values.length; i++) {
    if (i < period) {
      sum += values[i]
      if (i === period - 1) {
        prev = sum / period
        out[i] = prev
      }
    } else if (type === 'sma') {
      sum += values[i] - values[i - period]
      out[i] = sum / period
    } else {
      prev = alpha * values[i] + (1 - alpha) * prev
      out[i] = prev
    }
  }
  return out
}

/** Consecutive stretches above / below zero. */
export function stretchesOf(values: number[]): MiStretch[] {
  const out: MiStretch[] = []
  values.forEach((v, i) => {
    const last = out[out.length - 1]
    const sign: 1 | -1 = v > 0 ? 1 : v < 0 ? -1 : (last?.sign ?? 1)
    if (last && last.sign === sign) last.end = i
    else out.push({ sign, start: i, end: i })
  })
  return out
}

/** Zero-line crossings, rated by how long and how deep the stretch before them was (no hindsight). */
export function crossesOf(values: number[], stretches: MiStretch[]): MiCross[] {
  let maxAbs = 0
  let seen = 0
  return stretches.slice(1).map((s, k) => {
    const prior = stretches[k]
    while (seen <= s.start) maxAbs = Math.max(maxAbs, Math.abs(values[seen++]))
    let extreme = 0
    for (let i = prior.start; i <= prior.end; i++) extreme = Math.max(extreme, Math.abs(values[i]))
    const isLong = prior.end - prior.start + 1 >= LONG_BARS
    const isDeep = extreme >= DEEP_FRACTION * maxAbs
    return {
      idx: s.start,
      direction: s.sign === 1 ? 'up' : 'down',
      strength: isLong && isDeep ? 'major' : isLong || isDeep ? 'moderate' : 'minor',
    }
  })
}