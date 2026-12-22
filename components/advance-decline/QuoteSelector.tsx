'use client'

import { useState } from 'react'
import { MAX_COMPARE_SYMBOLS } from '@/lib/advanceDecline'

export interface QuoteSelectorProps {
  symbols: string[]
  primarySymbol: string // already plotted; cannot be added again
  errors?: Record<string, string> // per-symbol load errors
  onChange: (symbols: string[]) => void
  placeholder?: string
}

// Letters, digits and the few punctuation marks used in tickers (^NSEI, RELIANCE.NS, M&M.NS, BTC-USD, GC=F).
const SYMBOL_RE = /^[A-Z0-9^.&=\-_ ]{1,20}$/

/** Chips input for the Compare feature: type a symbol, press Enter or click Add. */
export default function QuoteSelector({
  symbols,
  primarySymbol,
  errors = {},
  onChange,
  placeholder = 'Enter symbol (e.g. RELIANCE.NS)',
}: QuoteSelectorProps) {
  const [inputValue, setInputValue] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const addSymbol = (raw: string) => {
    let symbol = raw.trim().toUpperCase()
    if (!symbol) return
    if (!SYMBOL_RE.test(symbol)) return setMessage('Use letters, digits and ^ . & = - _ only (max 20 characters).')
    if (!/[.^=]|-USD$/.test(symbol)) symbol += '.NS' // RELIANCE -> RELIANCE.NS, BAJAJ-AUTO -> BAJAJ-AUTO.NS
    if (symbol === primarySymbol.toUpperCase() || symbols.includes(symbol)) return setMessage(`${symbol} is already on the chart.`)
    if (symbols.length >= MAX_COMPARE_SYMBOLS) return setMessage(`You can compare up to ${MAX_COMPARE_SYMBOLS} quotes.`)
    setMessage(null)
    setInputValue('')
    onChange([...symbols, symbol])
  }

  return (
    <div className="space-y-2">
      <label htmlFor="compare-symbol" className="text-sm font-medium text-gray-700">
        Compare quotes (right axis, all indexed to 100):
      </label>
      <div className="flex items-center gap-2">
        <input
          id="compare-symbol"
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addSymbol(inputValue)
            }
          }}
          placeholder={placeholder}
          className="flex-1 p-2 border border-gray-300 rounded-md text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
          spellCheck={false}
          autoComplete="off"
        />
        <button
          type="button"
          onClick={() => addSymbol(inputValue)}
          disabled={!inputValue.trim()}
          className="px-3 py-2 text-sm font-medium bg-gray-100 border border-gray-300 rounded-md hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Add
        </button>
      </div>
      {message && (
        <p role="status" className="text-xs text-amber-700">
          {message}
        </p>
      )}
      {symbols.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {symbols.map((symbol) => {
            const err = errors[symbol]
            return (
              <span
                key={symbol}
                title={err}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border rounded-full ${
                  err ? 'bg-red-50 text-red-800 border-red-200' : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                {symbol}
                {err && <span className="font-normal">(failed to load)</span>}
                <button
                  type="button"
                  onClick={() => onChange(symbols.filter((s) => s !== symbol))}
                  className="ml-1 p-0.5 hover:bg-blue-100 rounded-full"
                  aria-label={`Remove ${symbol}`}
                >
                  ×
                </button>
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}
