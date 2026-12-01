import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// One pastel map for every status chip. Pass the raw status (any case, _ or -):
//   <StatusBadge status="PENDING" />  <StatusBadge status="due-soon" label="Due in 3 days" dot />
// Text/background pairs are all ≥ 4.5:1 (WCAG AA for small text).
const TONES = {
  good: 'bg-good-soft text-good ring-good/20',
  warn: 'bg-warn-soft text-warn ring-warn/25',
  danger: 'bg-danger-soft text-danger ring-danger/20',
  info: 'bg-brand-ice text-[#035C8C] ring-brand-blue/20',
  nutrition: 'bg-nutrition-soft text-nutrition ring-nutrition/20',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-300/60',
  // Nutritional status only (lib/nutrition-status.ts): severe / SAM, risk of overweight, normal.
  severe: 'bg-severe-soft text-severe ring-severe/20 [&_svg]:text-severe-icon',
  risk: 'bg-risk-soft text-risk ring-risk/20',
  healthy: 'bg-healthy-soft text-healthy ring-healthy/20',
  // "At risk" (nutrition) only: orange, distinct from warn amber and danger red.
  atRisk: 'bg-atrisk-soft text-atrisk ring-atrisk-line',
  // Needs review / high priority / pending (amber, the nutrition review token).
  review: 'bg-review-soft text-review ring-review-line/40',
} as const

export type StatusTone = keyof typeof TONES

const STATUS_TONE: Record<string, StatusTone> = {
  approved: 'good', completed: 'good', complete: 'good', normal: 'good', active: 'good', valid: 'good', imported: 'good',
  synced: 'good', done: 'good', resolved: 'good', 'in-stock': 'good', sent: 'good', delivered: 'good', validated: 'good',
  pending: 'warn', 'due-soon': 'warn', due: 'warn', 'low-stock': 'warn', duplicate: 'warn', 'needs-revision': 'warn',
  review: 'warn', draft: 'warn', uncertain: 'warn', queued: 'warn',
  rejected: 'danger', overdue: 'danger', expired: 'danger', error: 'danger', failed: 'danger',
  critical: 'danger', blocked: 'danger', 'out-of-stock': 'danger', suspended: 'danger',
  'at-risk': 'atRisk',
  upcoming: 'info', scheduled: 'info', ongoing: 'info', 'in-progress': 'info', new: 'info', open: 'info',
  cancelled: 'neutral', canceled: 'neutral', skipped: 'neutral', inactive: 'neutral', unknown: 'neutral', closed: 'neutral',
}

// The six request statuses use one exact palette in every module (ACT-REV01 / INV-REV01), unless a
// caller passes its own tone.
const REQUEST_STATUS_COLORS: Record<string, { backgroundColor: string; color: string }> = {
  pending: { backgroundColor: '#FEF3C7', color: '#92610E' },
  approved: { backgroundColor: '#DDF1E8', color: '#17694C' },
  'needs-revision': { backgroundColor: '#FFF4DB', color: '#9C6B10' },
  ongoing: { backgroundColor: '#DFF3F9', color: '#0B759A' },
  completed: { backgroundColor: '#F0F2F5', color: '#55617F' },
  cancelled: { backgroundColor: '#FEE2E2', color: '#C42B2B' },
  // Account statuses (User Management).
  active: { backgroundColor: '#DDF1E8', color: '#17694C' },
  inactive: { backgroundColor: '#F0F2F5', color: '#55617F' },
  suspended: { backgroundColor: '#FEE2E2', color: '#C42B2B' },
  // Alert severity and alert status (Alerts).
  critical: { backgroundColor: '#FEE2E2', color: '#C42B2B' },
  warning: { backgroundColor: '#FEF3C7', color: '#92610E' },
  info: { backgroundColor: '#DFF3F9', color: '#0B759A' },
  unread: { backgroundColor: '#FEF3C7', color: '#92610E' },
  read: { backgroundColor: '#F0F2F5', color: '#55617F' },
  resolved: { backgroundColor: '#DDF1E8', color: '#17694C' },
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, '-')
const titleCase = (s: string) => s.replace(/[-_]+/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())

const STATUS_LABELS: Record<string, string> = { 'needs-revision': 'Returned for correction', returned: 'Returned for correction' }

export function statusTone(status: string): StatusTone {
  return STATUS_TONE[norm(status)] ?? 'neutral'
}

export function StatusBadge({ status, label, tone, dot = false, icon, className }: {
  status: string
  /** Defaults to the status in sentence case ("PARTIALLY_RECEIVED" → "Partially received"). */
  label?: ReactNode
  /** Overrides the tone looked up from the status. */
  tone?: StatusTone
  dot?: boolean
  icon?: ReactNode
  className?: string
}) {
  const exact = tone ? undefined : REQUEST_STATUS_COLORS[norm(status)]
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset', TONES[tone ?? statusTone(status)], exact && 'ring-0', className)}
      style={exact}
    >
      {dot && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
      {icon}
      {label ?? STATUS_LABELS[norm(status)] ?? titleCase(status)}
    </span>
  )
}
