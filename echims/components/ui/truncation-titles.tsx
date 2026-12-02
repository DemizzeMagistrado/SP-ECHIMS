'use client'
import { useEffect } from 'react'

// Text cut off with "…" in any table shows its full text as a tooltip on hover (mounted once in
// the root layout). Elements that already have a title keep it.
export function TruncationTitles() {
  useEffect(() => {
    const show = (event: MouseEvent) => {
      let el = event.target instanceof HTMLElement ? event.target : null
      for (; el && el.tagName !== 'TABLE' && el.tagName !== 'BODY'; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 1 && !el.title && !el.closest('[title]:not(tr)')) {
          el.title = el.innerText.trim()
          return
        }
        if (el.tagName === 'TD' || el.tagName === 'TH') return
      }
    }
    document.addEventListener('mouseover', show)
    return () => document.removeEventListener('mouseover', show)
  }, [])
  return null
}
