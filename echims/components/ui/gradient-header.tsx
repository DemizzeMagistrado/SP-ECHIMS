import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Navy page-header box (same look as the Dashboard greeting): wraps tabs, title, subtitle and actions.
 *  Children use their variant="gradient" (TabBar, PageHeader, SectionHeader, FilterChips, InfoTip). */
export function GradientHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('relative isolate overflow-hidden rounded-2xl bg-brand-navy px-5 py-4 text-white sm:px-6', className)}>
      <div aria-hidden className="absolute -right-24 -top-32 -z-10 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(8,125,185,0.6),transparent)]" />
      {children}
    </div>
  )
}

/** 1px divider between the module tabs and the title inside GradientHeader. */
export function GradientDivider() {
  return <div aria-hidden className="my-3 border-t border-white/12" />
}
