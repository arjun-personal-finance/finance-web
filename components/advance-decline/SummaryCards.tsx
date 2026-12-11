'use client'

import { formatDate, formatCompact, formatMonthYear, formatNet } from '@/lib/advanceDecline'
import type { Dataset } from '@/lib/advanceDecline'

interface SummaryCardsProps {
  dataset: Dataset
  latestDate: string | null // ISO YYYY-MM-DD (formatted here)
  latestRatio: number | null
  latestNet: number | null
  cumAdChange: number | null
  latestEma: number | null
  emaPeriod: number
  dataLast: string | null // ISO date of the newest stored row for this dataset
}

const card = 'bg-white rounded-lg shadow-md p-4 border border-gray-200'
const label = 'text-xs font-medium text-gray-500 uppercase tracking-wider'

export default function SummaryCards({
  dataset,
  latestDate,
  latestRatio,
  latestNet,
  cumAdChange,
  latestEma,
  emaPeriod,
  dataLast,
}: SummaryCardsProps) {
  const fmtDate = (iso: string) => (dataset === 'monthly' ? formatMonthYear(iso) : formatDate(iso))
  const ratioBadge = latestRatio === null ? null : latestRatio > 3.0 ? 'Extreme high' : latestRatio < 0.3 ? 'Extreme low' : null
  const signColor = (v: number | null) => (v !== null && v >= 0 ? 'text-green-700' : 'text-red-700')

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
      <div className={card}>
        <p className={label}>Latest {dataset === 'monthly' ? 'month' : 'date'}</p>
        <p className="text-lg font-semibold text-gray-900 mt-1">{latestDate ? fmtDate(latestDate) : '—'}</p>
        {dataLast && <p className="text-xs text-gray-500 mt-1">Data through {fmtDate(dataLast)}</p>}
      </div>

      <div className={card}>
        <p className={label}>A/D ratio</p>
        <div className="flex items-baseline gap-2 mt-1">
          <p className="text-2xl font-bold text-gray-900">{latestRatio !== null ? latestRatio.toFixed(2) : '—'}</p>
          {ratioBadge && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800">{ratioBadge}</span>
          )}
        </div>
      </div>

      <div className={card}>
        <p className={label}>Net advances</p>
        <p className={`text-2xl font-bold mt-1 ${signColor(latestNet)}`}>{latestNet !== null ? formatNet(latestNet) : '—'}</p>
      </div>

      <div className={card}>
        <p className={label}>Change in cumulative A/D</p>
        <p className={`text-2xl font-bold mt-1 ${signColor(cumAdChange)}`}>
          {cumAdChange !== null ? (cumAdChange >= 0 ? '+' : '') + formatCompact(cumAdChange) : '—'}
        </p>
        <p className="text-xs text-gray-500 mt-1">Over the selected timeframe</p>
      </div>

      <div className={card}>
        <p className={label}>EMA({emaPeriod}) of net advances</p>
        <p className={`text-2xl font-bold mt-1 ${latestEma === null ? 'text-gray-900' : signColor(latestEma)}`}>
          {latestEma !== null ? formatNet(latestEma) : '—'}
        </p>
      </div>
    </div>
  )
}
