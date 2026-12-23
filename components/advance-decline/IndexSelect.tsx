'use client'

import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { INDEX_GROUPS, INDEX_OPTIONS } from '@/lib/advanceDecline'
import type { IndexOption } from '@/lib/advanceDecline'

export interface IndexSelectProps {
  value: string // symbol of the selected index; anything else shows the placeholder
  onChange: (option: IndexOption) => void
  placeholder?: string
}

/** Grouped index dropdown with a fixed-height, scrollable list (a native <select> popup cannot be sized). */
export default function IndexSelect({ value, onChange, placeholder = 'Select index' }: IndexSelectProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const selected = INDEX_OPTIONS.find((o) => o.symbol === value)

  useEffect(() => {
    if (!open) return
    // Start the list at the current selection without scrolling the page
    const list = listRef.current
    const current = list?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? list?.querySelector('button')
    if (list && current) {
      list.scrollTop = current.offsetTop - list.clientHeight / 2
      current.focus({ preventScroll: true })
    }
    const onOutside = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [open])

  const close = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      return close()
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(listRef.current?.querySelectorAll('button') ?? [])
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? at + 1 : at - 1
    items[Math.max(0, Math.min(items.length - 1, next))]?.focus()
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Index: ${selected?.label ?? placeholder}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-56 items-center justify-between gap-2 px-2 py-1.5 border border-gray-300 rounded-md text-sm bg-white text-left"
      >
        <span className="truncate">{selected?.label ?? placeholder}</span>
        <span aria-hidden="true" className="text-xs text-gray-500">
          ▾
        </span>
      </button>

      {open && (
        <div
          ref={listRef}
          className="absolute left-0 top-full z-40 mt-1 max-h-64 w-60 overflow-y-auto overscroll-contain rounded-md border border-gray-200 bg-white py-1 shadow-lg"
        >
          {INDEX_GROUPS.map((g) => (
            <div key={g.group} role="group" aria-label={g.group}>
              <p className="px-3 py-1 text-xs font-semibold text-gray-500">{g.group}</p>
              {g.options.map((o) => (
                <button
                  key={o.symbol}
                  type="button"
                  aria-current={o.symbol === value}
                  onClick={() => {
                    onChange(o)
                    close()
                  }}
                  className={`block w-full px-4 py-1.5 text-left text-sm focus:outline-none ${
                    o.symbol === value ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-gray-100 focus:bg-gray-100'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
