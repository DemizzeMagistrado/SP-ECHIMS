'use client'
import { Input, Select } from '@/components/ui/form'
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Search, X, SearchX, CheckCircle2, ChevronDown, FileText, Info } from 'lucide-react'
import { labelClassification } from '@/lib/nutrition-history'
import type { RiskMonitoring } from '@/lib/nutrition-risk'
import { formatChildId } from '@/lib/formatters'
import { nutritionProfileHref, nutritionTone, nutritionToneText } from '@/lib/nutrition-status'
import { cn } from '@/lib/utils'
import { Spinner } from '@/components/brand/logo-loader'
import { EmptyState } from '@/components/ui/empty-state'
import { buttonVariants } from '@/components/ui/button'
import { Pagination, usePagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { CountsStrip, FilterCard, REPORT_CARD, SectionHeader } from '@/components/ui/report-parts'
import { InfoContent } from '@/components/ui/info-tip'

const PRIORITY_TONE = { CRITICAL: 'severe', HIGH: 'review', MEDIUM: 'neutral', LOW: 'neutral' } as const
// Same table styling as All assessments (.data-grid lines, zebra, hover with a navy bar, pinned Action column).
const HEAD = 'bg-brand-ice px-4 py-3 text-left align-bottom text-[13px] font-semibold text-brand-muted'
const CELL = 'px-4 py-3.5 align-top'
const PINNED = 'relative sm:sticky right-0 w-[208px] min-w-[208px] border-l-brand-line sm:shadow-[-6px_0_8px_-6px_rgba(12,18,96,0.18)]'

// Refresh comes from the page (it reloads the same data as the assessments) and sits in the filter card.
export function NutritionRiskMonitor({ monitoring, error, loading, offline, refresh }: { monitoring?: RiskMonitoring; error?: string; loading: boolean; offline: boolean; refresh?: ReactNode }) {
  const [barangay, setBarangay] = useState('All')
  const [classification, setClassification] = useState('All')
  const [severity, setSeverity] = useState('All')
  const [worsenedOnly, setWorsenedOnly] = useState(false)
  const [nameSearch, setNameSearch] = useState('')
  const records = monitoring?.records ?? []
  const barangays = Array.from(new Map(records.map((row) => [String(row.barangay_id), row.barangay_name])).entries()).sort((a, b) => a[1].localeCompare(b[1]))
  const codes = Array.from(new Set(records.flatMap((row) => row.classifications.map((item) => item.code)))).sort()
  const search = nameSearch.trim().toLowerCase()
  const visible = records.filter((row) => (!search || row.child_name.toLowerCase().includes(search))
    && (barangay === 'All' || String(row.barangay_id) === barangay)
    && (classification === 'All' || row.classifications.some((item) => item.code === classification))
    && (severity === 'All' || row.severity === severity) && (!worsenedOnly || row.worsening.length > 0))
  const { visible: page, bindList, listStyle, props: pager } = usePagination(visible)
  const counts = monitoring?.counts
  return <section className="nutrition-no-print space-y-5 rounded-2xl border border-brand-line bg-white p-5" aria-label="Nutritional risk monitoring">
    <SectionHeader
      title="Nutritional risk monitoring"
      subtitle="Nutritional risks and measurements needing review. One row per active child based on their latest assessment."
      about={<InfoContent
        title="Nutritional risk monitoring"
        description="Uses each active child's latest saved assessment, across all years."
        sections={[{ label: 'Values', value: ['Needs review = a measurement needs verification or the latest evaluation is incomplete'] }]}
        bullets={['Counts cover your full accessible scope']}
        note="Children needing review are not assumed to be normal."
      />}
    />
    {offline && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Offline: this is the last account-specific snapshot. Reconnect and refresh to verify current risks and assignments.</p>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}{monitoring && ' Showing the last available results; refresh successfully before treating them as current.'}</p>}
    {loading && !monitoring ? <Spinner showLabel label="Loading risk monitoring…" className="w-full justify-center py-6 text-sm text-muted-foreground" /> : !monitoring ? <p className="rounded-lg bg-muted p-4 text-sm">Risk monitoring data is unavailable. Refresh online after installing the updated API and SQL migration.</p> : <>
      {/* Filters, counts and the table: one card, like Child Profiling. */}
      <div className="overflow-hidden rounded-2xl border border-brand-line">
      <FilterCard
        flush
        refresh={refresh}
        below={<CountsStrip label="Risk counts" items={[
          { label: 'At-risk children', value: counts!.at_risk, tone: 'atRisk' },
          { label: 'Critical', value: counts!.critical, tone: 'severe' },
          { label: 'High priority', value: counts!.high, tone: 'review' },
          { label: 'Worsened', value: counts!.worsened, tone: 'severe' },
          { label: 'Needs review', value: counts!.needs_review, tone: 'review' },
        ]} />}
      >
        <div className="col-span-full space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={worsenedOnly} onClick={() => setWorsenedOnly(!worsenedOnly)}
              className={cn('rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                worsenedOnly ? 'border-brand-navy bg-brand-navy text-white' : 'border-brand-line bg-white text-brand-muted hover:border-brand-blue hover:text-brand-navy')}>
              Worsened only
            </button>
          </div>
          <div className="relative">
            <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search child name" value={nameSearch} onChange={(e) => setNameSearch(e.target.value)} placeholder="Search child name…" className="pl-10 pr-9" />
            {nameSearch && (
              <button type="button" onClick={() => setNameSearch('')} aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"><X size={16} /></button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Select aria-label="Barangay" value={barangay} onChange={(event) => setBarangay(event.target.value)}><option value="All">All accessible barangays</option>{barangays.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
            <Select aria-label="Classification" value={classification} onChange={(event) => setClassification(event.target.value)}><option value="All">All classifications</option>{codes.map((code) => <option key={code} value={code}>{labelClassification(code)}</option>)}</Select>
            <Select aria-label="Priority" value={severity} onChange={(event) => setSeverity(event.target.value)}>{['All', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((value) => <option key={value} value={value}>{value === 'All' ? 'All priorities' : value}</option>)}</Select>
          </div>
        </div>
      </FilterCard>
      <div>
        <div ref={bindList} style={listStyle} className="scroll-subtle overflow-x-auto">
          <table className="data-grid data-grid--hover w-full text-sm text-brand-navy">
            <thead><tr>
              {['Child', 'Barangay', 'Latest assessment', 'Risks and measurement review', 'Priority', 'Change'].map((title) => <th key={title} scope="col" className={HEAD}>{title}</th>)}
              <th scope="col" className={cn(HEAD, PINNED, 'z-[2]')}>Action</th>
            </tr></thead>
            <tbody>
              {page.map((row, i) => {
                // Screening (SAM/MAM) first, as a pill; each other indicator as "name  classification".
                const risks = [...row.classifications].sort((a, b) => Number(b.field === 'nutritional_status') - Number(a.field === 'nutritional_status'))
                return <tr key={row.child_id} data-zebra={i % 2 === 1 || undefined} data-urgent={row.worsening.length > 0 || undefined} className="group">
                  <td className={cn(CELL, 'min-w-44 transition-[box-shadow,background-color] duration-[120ms] group-hover:shadow-[inset_3px_0_0_var(--brand-navy)]')}>
                    <span className="font-semibold">{row.child_name}</span>
                    <span className="block text-xs text-brand-muted">{row.child_code ?? formatChildId(row.child_id)}</span>
                  </td>
                  <td className={CELL}>{row.barangay_name}</td>
                  <td className={cn(CELL, 'whitespace-nowrap')}>
                    {row.assessment_date}
                    <span className="block text-xs text-brand-muted">Assessment #{row.assessment_id}</span>
                  </td>
                  <td className={cn(CELL, 'min-w-[220px]')}>
                    {risks.length ? <ul className="space-y-1">{risks.map((item) => <li key={item.field}>
                      {item.field === 'nutritional_status'
                        ? <StatusBadge status={item.code} tone={nutritionTone(item.code)} label={`Screening: ${labelClassification(item.code)}`} />
                        : <><span className="text-brand-muted">{item.label}</span> <span className={cn('font-semibold', nutritionToneText(item.code))}>{labelClassification(item.code)}</span></>}
                    </li>)}</ul> : <span className="text-brand-muted">Stored risk flag requires review</span>}
                  </td>
                  <td className={CELL}><StatusBadge status={row.severity} tone={PRIORITY_TONE[row.severity as keyof typeof PRIORITY_TONE] ?? 'neutral'} /></td>
                  <td className={cn(CELL, 'min-w-[230px]')}>
                    {row.worsening.length ? <div className="space-y-1">
                      <StatusBadge status="worsened" tone="severe" />
                      {row.worsening.map((item) => <p key={item.label}><span className="text-brand-muted">{item.label}</span> {labelClassification(item.previous)} → <span className={cn('font-semibold', nutritionToneText(item.current))}>{labelClassification(item.current)}</span></p>)}
                      <p className="text-xs text-brand-muted">Compared with assessment #{row.previous_assessment_id}, {row.previous_date}</p>
                    </div> : <span className="text-brand-muted">{row.previous_assessment_id ? 'No comparable worsening detected' : 'No earlier assessment date'}</span>}
                  </td>
                  <td className={cn(CELL, PINNED, 'z-[1]')}>
                    <Link href={nutritionProfileHref(row.child_id)} className={cn(buttonVariants({ variant: 'row', size: 'row' }), 'w-full')}>
                      <FileText aria-hidden="true" />View child record<span className="sr-only"> for {row.child_name}</span>
                    </Link>
                  </td>
                </tr>
              })}
              {!visible.length && <tr><td colSpan={7}>{records.length ? <EmptyState icon={SearchX} title="No at-risk children match these filters" description="Try a different barangay or risk type." /> : <EmptyState icon={CheckCircle2} title="No children at risk right now" description="No child in your scope has a recorded current risk." />}</td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination {...pager} label="Risk monitoring pages" />
      </div>
      </div>
      {/* Same collapsed card as Follow-up guidance; text unchanged. */}
      <details className={cn(REPORT_CARD, 'group')}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-2xl px-4 text-sm font-semibold text-brand-navy outline-none focus-visible:ring-2 focus-visible:ring-brand-sky [&::-webkit-details-marker]:hidden">
          <Info size={16} aria-hidden="true" className="shrink-0 text-brand-muted" />
          How priority and worsening are set
          <ChevronDown size={16} aria-hidden="true" className="ml-auto text-brand-muted transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
        </summary>
        <p className="border-t border-brand-line/70 px-4 py-3 text-sm text-brand-navy">
          Priority uses active alert-rule settings with a medium monitoring baseline. Worsening compares valid saved classifications from the same evaluator version and an earlier assessment date.
        </p>
      </details>
    </>}
  </section>
}
