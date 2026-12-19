'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** Fullscreen for any element. Uses the Fullscreen API, falling back to a fixed overlay (e.g. iPhone Safari). */
export function useFullscreen<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [viewportH, setViewportH] = useState(0)

  // Native exit (Esc / browser UI) -> sync state
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setIsFullscreen(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // Esc for the overlay fallback, page scroll lock, viewport height tracking
  useEffect(() => {
    if (!isFullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) setIsFullscreen(false)
    }
    const onResize = () => setViewportH(window.innerHeight)
    onResize()
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
      document.body.style.overflow = prevOverflow
    }
  }, [isFullscreen])

  // Highcharts reflows on window resize; the overlay fallback doesn't fire one, so nudge it
  useEffect(() => {
    const id = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
    return () => cancelAnimationFrame(id)
  }, [isFullscreen])

  const toggle = useCallback(() => {
    const el = ref.current
    if (!el) return
    if (isFullscreen) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
      setIsFullscreen(false)
      return
    }
    if (el.requestFullscreen) {
      el.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => setIsFullscreen(true)) // fall back to overlay
    } else {
      setIsFullscreen(true)
    }
  }, [isFullscreen])

  return { ref, isFullscreen, viewportH, toggle }
}

export function FullscreenButton({ isFullscreen, onClick }: { isFullscreen: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
      title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen'}
      className="p-1.5 text-gray-600 bg-white border border-gray-300 rounded hover:bg-gray-50"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {isFullscreen ? (
          <path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" />
        ) : (
          <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />
        )}
      </svg>
    </button>
  )
}