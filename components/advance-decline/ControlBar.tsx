'use client'

import {
  DEFAULT_NET_EMA,
  DEFAULT_TIMEFRAME,
  INDEX_OPTIONS,
  NET_EMA_OPTIONS,
  RATIO_SMA_OPTIONS,
  TIMEFRAMES,
} from '@/lib/advanceDecline'
import type { Dataset } from '@/lib/advanceDecline'
import QuoteSelector from './QuoteSelector'

export interface ControlsState {
  dataset: Dataset
  timeframe: string // backend value, lowercase ('1y', 'all', ...)
  ratioSmaPeriods: number[]
  netEmaPeriod: number
  indexLabel: string
  compareEnabled: boolean
  compareSymbols: string[]
}

export interface ControlBarProps extends ControlsState {
  primarySymbol: string
  quoteErrors: Record<string, string>
  onChange: (patch: Partial<ControlsState>) => void
}

const pill = (active: boolean) =>
  `px-3 py-1.5 text-sm rounded border transition-colors ${
    active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
  }`

export default function ControlBar({
  dataset,
  timeframe,
  ratioSmaPeriods,
  netEmaPeriod,
  indexLabel,
  compareEnabled,
  compareSymbols,
  primarySymbol,
  quoteErrors,
  onChange,
}: ControlBarProps) {
  const switchDataset = (next: Dataset) => {
    if (next === dataset) return
    // Periods valid for daily (e.g. SMA 200) are rejected by the monthly API, so reset them together.
    onChange({ dataset: next, timeframe: DEFAULT_TIMEFRAME[next], ratioSmaPeriods: [], netEmaPeriod: DEFAULT_NET_EMA[next] })
  }

  const toggleSma = (p: number) =>
    onChange({
      ratioSmaPeriods: ratioSmaPeriods.includes(p) ? ratioSmaPeriods.filter((x) => x !== p) : [...ratioSmaPeriods, p],
    })

  return (
    <div className="bg-white rounded-lg shadow-md p-5 space-y-4 border border-gray-200">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium text-gray-700">Dataset:</span>
          <div className="flex border border-gray-300 rounded-md overflow-hidden bg-gray-50" role="group" aria-label="Dataset">
            {(['daily', 'monthly'] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={dataset === d}
                onClick={() => switchDataset(d)}
                className={`px-4 py-2 text-sm font-medium transition-colors ${
                  dataset === d ? 'bg-white text-gray-900' : 'text-gray-600 hover:bg-gray-100'
                } ${d === 'daily' ? 'border-r border-gray-300' : ''}`}
              >
                {d === 'daily' ? 'Daily' : 'Monthly'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Timeframe">
          <span className="text-xs font-medium text-gray-500 uppercase tracking-wider">Timeframe</span>
          {TIMEFRAMES[dataset].map((t) => (
            <button key={t.value} type="button" aria-pressed={t.value === timeframe} onClick={() => onChange({ timeframe: t.value })} className={pill(t.value === timeframe)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t pt-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-gray-700">
              Ratio SMA ({dataset === 'daily' ? 'trading days' : 'months'}):
            </span>
            <span className="text-xs text-gray-500">{ratioSmaPeriods.length || 'none'}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {RATIO_SMA_OPTIONS[dataset].map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={ratioSmaPeriods.includes(p)}
                onClick={() => toggleSma(p)}
                className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                  ratioSmaPeriods.includes(p)
                    ? 'bg-orange-100 text-orange-700 border-orange-300 font-semibold'
                    : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="net-ema" className="text-sm font-medium text-gray-700">
            Net advances EMA:
          </label>
          <select
            id="net-ema"
            value={netEmaPeriod}
            onChange={(e) => onChange({ netEmaPeriod: parseInt(e.target.value, 10) })}
            className="w-full p-2 border border-gray-300 rounded-md text-sm bg-white"
          >
            {NET_EMA_OPTIONS[dataset].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <label htmlFor="index-select" className="text-sm font-medium text-gray-700">
            Index:
          </label>
          <select
            id="index-select"
            value={indexLabel}
            onChange={(e) => onChange({ indexLabel: e.target.value })}
            className="w-full p-2 border border-gray-300 rounded-md text-sm bg-white"
          >
            {INDEX_OPTIONS.map((o) => (
              <option key={o.label} value={o.label}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="border-t pt-4 space-y-3">
        <div className="flex items-center gap-2">
          <input
            id="compare-toggle"
            type="checkbox"
            checked={compareEnabled}
            onChange={(e) => onChange(e.target.checked ? { compareEnabled: true } : { compareEnabled: false, compareSymbols: [] })}
            className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <label htmlFor="compare-toggle" className="text-sm font-medium text-gray-700 cursor-pointer">
            Compare with another quote
          </label>
        </div>
        {compareEnabled && (
          <QuoteSelector
            symbols={compareSymbols}
            primarySymbol={primarySymbol}
            errors={quoteErrors}
            onChange={(symbols) => onChange({ compareSymbols: symbols })}
          />
        )}
      </div>
    </div>
  )
}
