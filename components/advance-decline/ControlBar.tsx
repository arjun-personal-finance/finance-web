'use client'

import type { ReactNode } from 'react'
import { DEFAULT_TIMEFRAME, INDEX_OPTIONS, RATIO_SMA_OPTIONS, TIMEFRAMES } from '@/lib/advanceDecline'
import type { Dataset } from '@/lib/advanceDecline'
import QuoteSelector from './QuoteSelector'

export interface ControlsState {
  dataset: Dataset
  timeframe: string
  cumSmaPeriods: number[]
  indexLabel: string
  compareSymbols: string[]
}

export interface ControlBarProps extends ControlsState {
  primarySymbol: string
  quoteErrors: Record<string, string>
  onChange: (patch: Partial<ControlsState>) => void
}

const pill = (active: boolean) =>
  `px-2.5 py-1 text-xs rounded border transition-colors ${
    active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
  }`

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="text-xs font-medium text-gray-500 mr-1">{label}</span>
      {children}
    </div>
  )
}

export default function ControlBar(props: ControlBarProps) {
  const { dataset, timeframe, cumSmaPeriods, indexLabel, compareSymbols, primarySymbol, quoteErrors, onChange } = props

  const switchDataset = (next: Dataset) => {
    if (next !== dataset) onChange({ dataset: next, timeframe: DEFAULT_TIMEFRAME[next], cumSmaPeriods: [] })
  }
  const toggleSma = (p: number) =>
    onChange({ cumSmaPeriods: cumSmaPeriods.includes(p) ? cumSmaPeriods.filter((x) => x !== p) : [...cumSmaPeriods, p] })

  return (
    <div className="bg-white rounded-lg shadow-md p-4 space-y-3 border border-gray-200">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Group label="Dataset">
          {(['daily', 'monthly'] as const).map((d) => (
            <button key={d} type="button" className={pill(dataset === d)} onClick={() => switchDataset(d)}>
              {d === 'daily' ? 'Daily' : 'Monthly'}
            </button>
          ))}
        </Group>
        <Group label="Timeframe">
          {TIMEFRAMES[dataset].map((t) => (
            <button key={t.value} type="button" className={pill(timeframe === t.value)} onClick={() => onChange({ timeframe: t.value })}>
              {t.label}
            </button>
          ))}
        </Group>
        <Group label="Index">
          <select
            aria-label="Index"
            value={indexLabel}
            onChange={(e) => onChange({ indexLabel: e.target.value })}
            className="px-2 py-1 border border-gray-300 rounded-md text-sm bg-white"
          >
            {INDEX_OPTIONS.map((o) => (
              <option key={o.label} value={o.label}>
                {o.label}
              </option>
            ))}
          </select>
        </Group>
        <Group label="Cumulative A/D SMA">
          {RATIO_SMA_OPTIONS[dataset].map((p) => (
            <button key={p} type="button" aria-pressed={cumSmaPeriods.includes(p)} className={pill(cumSmaPeriods.includes(p))} onClick={() => toggleSma(p)}>
              {p}
            </button>
          ))}
        </Group>
      </div>

      <div className="border-t pt-3">
        <QuoteSelector
          symbols={compareSymbols}
          primarySymbol={primarySymbol}
          errors={quoteErrors}
          onChange={(symbols) => onChange({ compareSymbols: symbols })}
        />
      </div>
    </div>
  )
}