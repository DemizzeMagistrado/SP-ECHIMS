'use client'
import { useEffect } from 'react'

// A table body cell whose text is cut off with "…" shows that cell's own text as a tooltip on
// hover (mounted once in the root layout). Only body cells and the elements inside them are
// checked, never buttons, inputs, selects, badges or anything outside a table body; an element
// that already has a title keeps it.
const SKIP = 'button, a, input, select, textarea, label, [role="button"], [role="tab"], .rounded-full'

export function TruncationTitles() {
  useEffect(() => {
    const show = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const cell = target?.closest('tbody td')
      if (!(cell instanceof HTMLElement) || target!.closest(SKIP)) return
      for (let el: HTMLElement | null = target; el; el = el === cell ? null : el.parentElement) {
        if (el.title || el.closest('[title]:not(tr)') !== null) return
        if (el.scrollWidth > el.clientWidth + 1 && !el.querySelector(SKIP)) {
          el.title = el.innerText.trim()
          return
        }
      }
    }
    document.addEventListener('mouseover', show)
    return () => document.removeEventListener('mouseover', show)
  }, [])
  return null
}
