'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'

/** Navy page-header box (same look as the Dashboard greeting): wraps tabs, title, subtitle and actions.
 *  Children use their variant="gradient" (TabBar, PageHeader, SectionHeader, FilterChips, InfoTip). */
export function GradientHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // Not overflow-hidden: menus opened from header buttons must show in full. Only the glow is clipped.
    // z-10 keeps those menus above the page content that follows.
    <div className={cn('relative isolate z-10 rounded-2xl bg-brand-navy px-5 py-4 text-white sm:px-6', className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl">
        <div className="absolute -right-24 -top-32 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(8,125,185,0.6),transparent)]" />
      </div>
      {children}
    </div>
  )
}

/** 1px divider between the module tabs and the title inside GradientHeader. */
export function GradientDivider() {
  return <div aria-hidden className="my-3 border-t border-white/12" />
}

/** Header action slots by name (e.g. one per tab): the page renders the slot elements in its
 *  PageHeader actions, and each section puts its own buttons there with <HeaderActions>, keeping
 *  its state and role checks where they are. */
export const HeaderSlots = createContext<Record<string, HTMLElement | null>>({})

export function HeaderActions({ slot, children }: { slot: string; children: ReactNode }) {
  const el = useContext(HeaderSlots)[slot]
  return el ? createPortal(children, el) : null
}
