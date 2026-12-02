'use client'
import { FilterBar } from '@/components/ui/filter-bar'
import { CatalogSection } from '@/components/vaccination/vaccine-catalog'
import { NextDose, vaccinationProfileHref } from '@/components/vaccination/next-dose'
import { useSessionState } from '@/lib/use-session-state'
import { CorrectRecordButton, RecordHistoryButton } from '@/components/vaccination/record-correction'
import { offlineFetch as fetch } from '@/lib/offline/fetch'

// Vaccination module — all sections merged into one page (one route).
// Sections: Schedule (with Missed / reminders) · Records.
// Each section keeps its own permission check, data fetching and modals.
// Only the active section is mounted, so only its API calls fire.

import React, { Fragment, useMemo, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import { refreshOfflineViews as globalMutate } from '@/lib/offline/refresh'
import { useVaccinationView } from '@/hooks/use-vaccination-view'
import { vaccinationKeyMatches } from '@/lib/vaccination-cache'
import { VaccinationOfflineTools, VaccinationSnapshotNotice } from '@/components/vaccination/vaccination-offline-tools'
import Link from 'next/link'
import { usePathname, useRouter } from '@/lib/offline/navigation'
import { Plus, CalendarClock, CheckCircle2, Syringe, ArrowRight, Search, SearchX, Download, CalendarX, MessageSquare, Undo2 } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { canPerform, type UserRole } from '@/lib/echims-data'
import { toast } from '@/components/ui/toast'
import { NIP_CATALOG } from '@/lib/nip-schedule'
import { RecordVaccinationModal } from '@/components/vaccination/record-vaccination-modal'
import { LogoLoader } from '@/components/brand/logo-loader'
import { TabPanel } from '@/components/brand/page-gate'
import { FilterChips, TabBar } from '@/components/ui/module-tabs'
import { EmptyState } from '@/components/ui/empty-state'
import { REPORT_CARD } from '@/components/ui/report-parts'
import { PageHeader } from '@/components/ui/page-header'
import { GradientHeader, GradientDivider, HeaderActions, HeaderSlots } from '@/components/ui/gradient-header'
import { InfoContent, InfoTip } from '@/components/ui/info-tip'
import { LoadError } from '@/components/ui/load-error'
import { Button, buttonVariants } from '@/components/ui/button'
import { DateInput, Input, Select, Textarea } from '@/components/ui/form'
import { StatusBadge } from '@/components/ui/status-badge'
import { AccordionCard, useSingleOpen } from '@/components/ui/accordion-card'
import { DataTable } from '@/components/ui/data-table'
import { Modal } from '@/components/ui/modal'
import { PAGE_SIZE, Pagination, collapsedRowsHeight, usePagination, useStableHeight } from '@/components/ui/pagination'
import { Field } from '@/components/ui/form'
import { BhwAssistBadge, BhwAssistToggle } from '@/components/vaccination/bhw-assist'
import { ScheduleHistoryButton } from '@/components/vaccination/schedule-history'
import { BulkReminderButton, SendReminderButton, remindersByChild, type ReminderData } from '@/components/vaccination/schedule-reminders'
import { NoAccess } from '@/components/ui/no-access'

/* ═════════════════════════ Shared helpers ═════════════════════════ */

/** After a dose is saved or reviewed: records plus every computed next date (Schedule, Records'
 *  Next schedule column, child profile history). Next dates are never typed in; the server
 *  computes them from date of birth, approved doses and the NIP rules (lib/nip-schedule). */
function revalidateAfterDose() {
  for (const url of ['/api/vaccination/records', '/api/vaccination/defaulters', '/api/vaccination/history']) revalidateVaccination(url)
}

function revalidateVaccination(url: string) {
 return globalMutate(key => vaccinationKeyMatches(key,url))
}

function one<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null
  return Array.isArray(v) ? (v[0] ?? null) : v
}

// Date-only strings (YYYY-MM-DD)
function formatYmd(ymd: string | null | undefined): string {
  if (!ymd) return '—'
  return new Date(ymd + 'T00:00:00').toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })
}


function fullName(c: { first_name: string; middle_name: string | null; last_name: string }) {
  return [c.first_name, c.middle_name, c.last_name].filter(Boolean).join(' ')
}


/* ═════════════════════════ Records (NIP-USR003) ═════════════════════════ */

type RecordChildRef = {
  child_id: number
  child_code?: string | null
  first_name: string
  middle_name: string | null
  last_name: string
  date_of_birth: string
  barangay_id: number | null
  barangay?: { barangay_name: string } | { barangay_name: string }[] | null
}
type ItemRef = { item_id: number; item_name: string }
type VaccineRef = {
  vaccine_id: number
  vaccine_type: string | null
  dose_volume: string | null
  route: string | null
  target_age: string | null
  item: ItemRef | ItemRef[] | null
  companions?: { item: ItemRef | ItemRef[] | null }[] | null
}
type UserRef = { user_id: string; full_name: string | null }
type RecorderRef = {
  user_id: string
  user: UserRef | UserRef[] | null
}
type RecordRow = {
  vaccination_record_id: number
  vaccination_date: string
  dose_number: number
  batch_number: string | null
  vaccination_site: string | null
  remarks: string | null
  created_at: string
  schedule_id: number | null
  /** Edit counter (migration 08), for Keep mine / Keep saved on concurrent edits. */
  revision?: number | null
  /** REJECTED only on rows saved before migration 07 (shown as Returned for correction). */
  status: 'PENDING' | 'APPROVED' | 'NEEDS_CORRECTION' | 'REJECTED'
  approved_by: string | null
  approved_at: string | null
  review_remarks: string | null
  child: RecordChildRef | RecordChildRef[] | null
  vaccine: VaccineRef | VaccineRef[] | null
  recorder: RecorderRef | RecorderRef[] | null
  approver: UserRef | UserRef[] | null
  /** Companion medications given with this dose (written on approval). */
  companions?: { item_id: number; quantity: number; deducted: boolean; note: string | null; item: ItemRef | ItemRef[] | null }[] | null
}
type RecordsPayload = {
  rows: RecordRow[]
  can_create: boolean
  can_review: boolean
  can_export: boolean
  role: UserRole
}

const RECORD_STATUS_META = {
  PENDING: { label: 'Awaiting approval' },
  APPROVED: { label: 'Approved' },
  // RHU QA: nothing is rejected; the PHN returns the record with a note, the recorder corrects
  // and resubmits it (migration 07). REJECTED = a row saved before that change.
  NEEDS_CORRECTION: { label: 'Returned for correction' },
  REJECTED: { label: 'Returned for correction' },
} as const
const needsCorrection = (s: RecordRow['status']) => s === 'NEEDS_CORRECTION' || s === 'REJECTED'
// Needs correction = amber; other statuses keep their usual tone.
const recordTone = (s: RecordRow['status']) => (needsCorrection(s) ? 'warn' as const : undefined)

function userName(u: UserRef | null) { return u?.full_name || '—' }
function recorderName(r: RecorderRef | null) {
  if (!r) return '—'
  const u = Array.isArray(r.user) ? r.user[0] : r.user
  return userName(u ?? null)
}
function vaccineLabel(v: VaccineRef | null): string {
  if (!v) return '—'
  const item = one(v.item)
  return item?.item_name || v.vaccine_type || `Vaccine #${v.vaccine_id}`
}

function RecordsSection({ onGoToSchedule }: { onGoToSchedule: () => void }) {
  const { user, isReady } = useAuth()
  const role = user?.role as UserRole | undefined
  const canView = role ? canPerform(role, 'Vaccination', 'view') : false
  const canTrace = role === 'Public Health Nurse' || role === 'Administrator'

  // Search, chip and page survive opening a child and pressing Back.
  const key = (n: string) => `vacc.${user?.id ?? 'anon'}.records.${n}`
  const [q, setQRaw] = useSessionState(key('q'), '')
  const [statusFilter, setStatusRaw] = useSessionState(key('status'), '')
  const [page, setPage] = useSessionState(key('page'), 0)
  const setQ = (v: string) => { setQRaw(v); setPage(0) }
  const setStatusFilter = (v: string) => { setStatusRaw(v); setPage(0) }
  const [modalOpen, setModalOpen] = useState(false)
  const [reviewing, setReviewing] = useState<{ row: RecordRow; action: 'APPROVE' | 'RETURN' } | null>(null)
  const [reviewRemarks, setReviewRemarks] = useState('')
  const [remarksError, setRemarksError] = useState<string | null>(null)
  const [submittingReview, setSubmittingReview] = useState(false)

  const qs = useMemo(() => {
    const p = new URLSearchParams()
    if (q.trim()) p.set('q', q.trim())
    if (statusFilter) p.set('status', statusFilter)
    return p.toString()
  }, [q, statusFilter])

  const url = `/api/vaccination/records${qs ? `?${qs}` : ''}`
  // Next dose per child, computed by the server (same data as the Schedule tab and child profile):
  // a missed dose (its new date) first, else the earliest pending dose. Never entered by hand.
  const schedule = useVaccinationView<DosesPayload>(isReady && canView ? '/api/vaccination/defaulters?include=pending' : null)
  const nextByChild = useMemo(() => {
    const map = new Map<number, DoseRow>()
    for (const d of [...(schedule.data?.defaulters ?? []), ...(schedule.data?.pending ?? [])]) if (nextFirst(d, map.get(d.child_id))) map.set(d.child_id, d)
    return map
  }, [schedule.data])
  const completedIds = useMemo(() => new Set((schedule.data?.completed ?? []).map((c) => c.child_id)), [schedule.data])
  const { data, error, isLoading, refreshing, readOnly, savedAt, mutate } = useVaccinationView<RecordsPayload>(isReady && canView ? url : null)
  const router = useRouter()

  if (!isReady) return <LogoLoader />
  if (!canView) return <div className="rounded-2xl border border-border bg-white p-10 text-center text-red-600">You are not authorized to view vaccination records.</div>

  const rows = data?.rows ?? []
  const canCreate = data?.can_create ?? false
  const canReview = !readOnly && (data?.can_review ?? false)
  const canExport = !readOnly && (data?.can_export ?? false)
  // The trailing Actions column only when a row in view has something for this viewer: the PHN
  // reviews a pending record; the recorder (or the PHN) corrects a returned one.
  const reviewable = (row: RecordRow) => canReview && row.status === 'PENDING'
  const correctable = (row: RecordRow) => !readOnly && row.status === 'NEEDS_CORRECTION' && (one(row.recorder)?.user_id === user?.id || canReview)
  const showActions = rows.some((row) => reviewable(row) || correctable(row))

  function openReview(row: RecordRow, action: 'APPROVE' | 'RETURN') {
    setReviewing({ row, action }); setReviewRemarks(''); setRemarksError(null)
  }

  async function submitReview() {
    if (readOnly || !reviewing) return
    if (!navigator.onLine) { toast.warning('You are offline. Reconnect to review this record; nothing was changed.'); return }
    if (reviewing.action === 'RETURN' && !reviewRemarks.trim()) { setRemarksError('Say what needs fixing so the recorder can correct it.'); return }
    setSubmittingReview(true)
    try {
      const r = await fetch(`/api/vaccination/record-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ record_id: reviewing.row.vaccination_record_id, action: reviewing.action, review_remarks: reviewRemarks.trim() || null }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Unable to submit the review.')
      const comp = (d.companions ?? []) as { item_name: string; deducted: boolean }[]
      const notDeducted = comp.filter((c) => !c.deducted).map((c) => c.item_name)
      toast.success(reviewing.action === 'APPROVE'
        ? `Record approved. Vaccine stock deducted${comp.length ? `; ${comp.filter((c) => c.deducted).map((c) => c.item_name).join(', ') || 'no companion'} deducted too` : ''}.`
        : 'Record returned for correction. The recorder was notified and can see your note.')
      if (notDeducted.length) toast.warning(`${notDeducted.join(', ')} had no stock in this barangay, so it was recorded but not deducted. Restock it in Inventory.`)
      setReviewing(null)
      revalidateAfterDose()
    } catch (err) {
      toast.error(`${err instanceof Error ? err.message : 'Review failed.'} Nothing was changed; try again.`)
    } finally {
      setSubmittingReview(false)
    }
  }

  const reviewChild = reviewing ? one(reviewing.row.child) : null

  return (
    <div className="space-y-4">
      <VaccinationSnapshotNotice savedAt={savedAt} readOnly={readOnly} />
      {/* Shown in the page's navy header, right of the title. */}
      <HeaderActions slot="records">
          <InfoTip label="About this view" text="About this view" align="end" variant="gradient">
            <InfoContent
              title="Vaccination: Records"
              description="Administered vaccines awaiting PHN review or already approved."
              sections={[
                { label: 'Values', value: 'Each row is one administered dose for a child, with the vaccine, date, batch, and current approval status.' },
                { label: 'Tip', value: 'PHN reviews pending records. Returned records can be corrected and resubmitted.' },
              ]}
            />
          </InfoTip>
          {canExport && (
            <Button variant="tonal" onClick={() => toast.info('CSV export is coming in a later update.')}>
              <Download size={16} aria-hidden="true" /> Export CSV
            </Button>
          )}
          {canCreate && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus size={17} aria-hidden="true" /> Add new record
            </Button>
          )}
      </HeaderActions>

      <VaccinationOfflineTools />

      {/* While loading, the table stays (same fixed height) with a loading message in its body. */}
      {!isLoading && error && !data ? (
        <LoadError what="vaccination records" error={error} retrying={refreshing} onRetry={() => void mutate()} />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.vaccination_record_id}
          caption="Vaccination records"
          refreshing={refreshing}
          mobile="cards"
          stableHeight
          // Fixed heights (3 lines per row; one phone card); cells below are clamped to fit.
          rowHeight={{ row: 88, card: 312 }}
          minWidth={showActions ? 1120 : 888}
          page={page}
          onPageChange={setPage}
          onRowClick={(row) => { const c = one(row.child); if (c) router.push(vaccinationProfileHref(c.child_id)) }}
          rowLabel={(row) => { const c = one(row.child); return c ? `Open ${fullName(c)}'s vaccination schedule` : 'Record' }}
          toolbar={
            <fieldset disabled={readOnly} className="flex w-full flex-col gap-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} aria-hidden="true" />
                <Input aria-label="Search records" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Child name, Child ID, FSN, vaccine or batch…" className="pl-9" />
              </div>
              <FilterChips label="Record status" value={statusFilter} onChange={setStatusFilter} options={[
                { value: '', label: 'All' },
                { value: 'PENDING', label: 'Awaiting approval' },
                { value: 'APPROVED', label: 'Approved' },
                { value: 'NEEDS_CORRECTION', label: 'Returned for correction' },
              ]} />
            </fieldset>
          }
          empty={isLoading ? { icon: Syringe, title: 'Loading records…' } : q.trim() ? {
            icon: SearchX,
            title: statusFilter ? `No ${RECORD_STATUS_META[statusFilter as keyof typeof RECORD_STATUS_META]?.label.toLowerCase()} records match your search.` : 'No records match your search.',
            description: 'Try a different name, Child ID or batch, or clear the search.',
            action: <Button variant="secondary" size="sm" onClick={() => setQ('')}>Clear search</Button>,
          } : {
            icon: Syringe,
            title: statusFilter ? `No ${RECORD_STATUS_META[statusFilter as keyof typeof RECORD_STATUS_META]?.label.toLowerCase()} records` : 'No vaccination records yet',
            description: canCreate
              ? 'Use “Add new record” to log an administered dose. Records save as pending for PHN approval.'
              : 'Records in your scope will appear here once BHWs or RHMs log administered doses.',
            action: <Button variant="secondary" size="sm" onClick={onGoToSchedule}>Go to Schedule <ArrowRight size={14} aria-hidden="true" /></Button>,
          }}
          columns={[
            {
              key: 'child', header: 'Child', width: '18%', sortValue: (row) => { const c = one(row.child); return c ? fullName(c) : '' },
              cell: (row) => {
                const c = one(row.child)
                return c ? (
                  <span className="flex min-w-0 flex-col items-end sm:items-start">
                    <span title={fullName(c)} className="line-clamp-2 break-words font-semibold text-brand-navy">{fullName(c)}</span>
                    <span className="max-w-full truncate text-xs text-muted-foreground">{c.child_code ?? `#${c.child_id}`}</span>
                  </span>
                ) : <span className="text-muted-foreground">—</span>
              },
            },
            {
              key: 'vaccine', header: 'Vaccine', width: '24%', sortValue: (row) => vaccineLabel(one(row.vaccine)),
              cell: (row) => {
                const comps = row.companions ?? []
                const label = `${vaccineLabel(one(row.vaccine))} · Dose ${row.dose_number}`
                const companionNames = (comps.length > 0 ? comps : row.status === 'PENDING' ? (one(row.vaccine)?.companions ?? []) : []).map((x) => one(x.item)?.item_name).filter(Boolean).join(', ')
                const detail = [row.batch_number && `Batch ${row.batch_number}`, companionNames && (comps.length > 0 ? `with ${companionNames}` : `${companionNames} on approval`), `by ${recorderName(one(row.recorder))}`].filter(Boolean).join(' · ')
                return (
                  <span className="flex min-w-0 flex-col items-end sm:items-start">
                    <span title={label} className="max-w-full truncate font-medium">{label}</span>
                    <span title={detail} className="max-w-full truncate text-xs text-muted-foreground">
                      {/* No batch number: the line starts at the companions / recorder instead of "Batch —". */}
                      {row.batch_number && <>Batch {canTrace ? <Link href={`/inventory?tab=batches&batch_number=${encodeURIComponent(row.batch_number)}#batch-trace`} className="font-medium text-brand-blue hover:underline">{row.batch_number}</Link> : row.batch_number} · </>}
                      {companionNames && <>{comps.length > 0 ? `with ${companionNames}` : `${companionNames} on approval`} · </>}
                      by {recorderName(one(row.recorder))}
                    </span>
                  </span>
                )
              },
            },
            { key: 'date', header: 'Date given', width: '8.5rem', className: 'whitespace-nowrap', sortValue: (row) => row.vaccination_date, cell: (row) => formatYmd(row.vaccination_date) },
            { key: 'status', header: 'Status', width: '12rem', sortValue: (row) => row.status, cell: (row) => (
              <span className="flex min-h-11 min-w-0 flex-col items-end gap-1 sm:items-start">
                <span className="flex max-w-full items-center gap-1">
                  <StatusBadge status={row.status} tone={recordTone(row.status)} label={RECORD_STATUS_META[row.status].label} />
                  {/* Always visible (not hover-only) on rows that have a review history. */}
                  {(row.status !== 'PENDING' || row.review_remarks) && <RecordHistoryButton compact recordId={row.vaccination_record_id} title={`${vaccineLabel(one(row.vaccine))} dose ${row.dose_number}`} />}
                </span>
                {needsCorrection(row.status) && row.review_remarks && <span title={row.review_remarks} className="max-w-full truncate text-xs text-muted-foreground">PHN: {row.review_remarks}</span>}
              </span>
            ) },
            {
              key: 'next', header: 'Next schedule', width: '10.5rem', sortValue: (row) => { const c = one(row.child); const n = c ? nextByChild.get(c.child_id) : undefined; return n ? doseDate(n) : null },
              cell: (row) => {
                const c = one(row.child)
                const n = c ? nextByChild.get(c.child_id) : undefined
                if (c && !n && completedIds.has(c.child_id)) return <span className="text-sm font-medium text-good" title="Every routine dose given or past its age limit">Completed</span>
                if (!c || !n) return <span className="text-muted-foreground" title={schedule.isLoading ? 'Loading the schedule…' : 'No missed or pending dose'}>—</span>
                const missed = n.status === 'OVERDUE'
                // At most 3 lines in the fixed row height.
                return <div className="max-h-14 overflow-hidden"><NextDose date={doseDate(n)} vaccine={n.vaccine_type} dose={n.dose_number} missed={missed} provisional={n.provisional} href={vaccinationProfileHref(c.child_id, missed ? n.vaccine_code : null)} /></div>
              },
            },
            // Trailing, only when some row has an action for this viewer (see showActions).
            ...(showActions ? [{
              key: 'actions', header: <span className="sr-only">Actions</span>, width: '14.5rem',
              cell: (row: RecordRow) => {
                // One line in a fixed-width column (History lives in the Status cell).
                return (
                  <div className="flex flex-nowrap justify-end gap-2 sm:justify-start">
                    {reviewable(row) && <>
                      <Button size="sm" onClick={() => openReview(row, 'APPROVE')}><CheckCircle2 size={14} aria-hidden="true" /> Approve</Button>
                      <Button size="sm" variant="tonal" onClick={() => openReview(row, 'RETURN')} aria-label="Return for correction" title="Return for correction"><Undo2 size={14} aria-hidden="true" /></Button>
                    </>}
                    {/* The recorder (or the reviewer) fixes a returned record and sends it back. */}
                    {correctable(row) && (
                      <CorrectRecordButton record={row} title={`${vaccineLabel(one(row.vaccine))} dose ${row.dose_number}${one(row.child) ? ` for ${fullName(one(row.child)!)}` : ''}`} onDone={revalidateAfterDose} />
                    )}
                  </div>
                )
              },
            }] : []),
          ]}
        />
      )}

      <RecordVaccinationModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={revalidateAfterDose}
        ownerId={user?.id ?? null}
      />

      <Modal
        open={Boolean(reviewing) && !readOnly}
        size="sm"
        onClose={() => setReviewing(null)}
        busy={submittingReview}
        title={reviewing?.action === 'RETURN' ? 'Return for correction' : 'Approve record'}
        subtitle={reviewing ? `${vaccineLabel(one(reviewing.row.vaccine))} dose ${reviewing.row.dose_number}${reviewChild ? ` for ${fullName(reviewChild)}` : ''}` : undefined}
        onSubmit={(e) => { e.preventDefault(); void submitReview() }}
        bodyClassName="space-y-4"
        footer={<Button type="submit" loading={submittingReview}>{reviewing?.action === 'RETURN' ? 'Return to recorder' : 'Approve'}</Button>}
      >
        {reviewing?.action === 'APPROVE' && (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
            One dose is deducted from the child&rsquo;s barangay stock{(one(reviewing.row.vaccine)?.companions ?? []).length ? `, plus ${(one(reviewing.row.vaccine)?.companions ?? []).map((x) => one(x.item)?.item_name).filter(Boolean).join(', ')}` : ''}.
          </p>
        )}
        {reviewing?.action === 'RETURN' && <p className="text-sm text-brand-muted">Use this when something in the record needs fixing (child, dose, date or batch). The recorder sees your note. The child&rsquo;s schedule is not affected.</p>}
        <Field label={reviewing?.action === 'RETURN' ? 'What needs fixing?' : 'Remarks (optional)'} required={reviewing?.action === 'RETURN'} error={remarksError}>
          <Textarea value={reviewRemarks} onChange={(e) => { setReviewRemarks(e.target.value); setRemarksError(null) }} rows={3} />
        </Field>
      </Modal>
    </div>
  )
}
/* ═════════════════════ Schedule (NIP-USR002 + NIP-USR005 Defaulters) ═════════════════════ */
// One card per child: Missed doses (with their rescheduled dates), the next Pending date, the
// latest schedule request (Approve / Ask for new date), the BHW-assist flag and guardian SMS
// reminders. Chips: All · Pending · Missed (the former Defaulters view) · BHW to assist.

type ScheduleChildRef = {
  child_id: number; child_code: string | null; first_name: string; middle_name: string | null; last_name: string; date_of_birth: string
  household?: { family_serial_no: string | null } | { family_serial_no: string | null }[] | null
  assist?: { reason: string | null } | { reason: string | null }[] | null
}
type BarangayRef = { barangay_id: number; barangay_name: string }
type ScheduleRow = {
  schedule_id: number
  status: 'PENDING' | 'APPROVED' | 'NEEDS_REVISION' | 'ONGOING' | 'COMPLETED' | 'CANCELLED'
  schedule_date: string
  created_at: string
  remarks: string | null
  review_remarks: string | null
  child_id: number | null
  child: ScheduleChildRef | ScheduleChildRef[] | null
  barangay: BarangayRef | BarangayRef[] | null
}
type SchedulePayload = { rows: ScheduleRow[]; can_review: boolean; role: UserRole }

const SCHEDULE_STATUS_META: Record<ScheduleRow['status'], { label: string }> = {
  PENDING: { label: 'Awaiting approval' },
  APPROVED: { label: 'Approved' },
  NEEDS_REVISION: { label: 'Needs new date' },
  ONGOING: { label: 'Ongoing' },
  COMPLETED: { label: 'Completed' },
  CANCELLED: { label: 'Cancelled' },
}

type DoseRow = {
  child_id: number
  child_name: string
  child_code: string | null
  family_serial_no: string | null
  bhw_assist: { reason: string | null } | null
  date_of_birth: string
  barangay_name: string | null
  vaccine_code: string
  vaccine_type: string
  dose_number: number
  due_date: string
  days_overdue: number
  rescheduled_date: string | null
  status: 'OVERDUE' | 'UPCOMING'
  /** Depends on a dose recorded but still awaiting approval. */
  provisional?: boolean
}
type CompletedChild = Pick<DoseRow, 'child_id' | 'child_name' | 'child_code' | 'family_serial_no' | 'bhw_assist' | 'date_of_birth' | 'barangay_name'>
type DosesPayload = {
  defaulters: DoseRow[]
  pending?: DoseRow[]
  /** Children with no missed or pending dose (every dose given or past its window). */
  completed?: CompletedChild[]
  counts: { overdue: number; unique_children_affected: number; total_children_in_scope: number; total_shown: number; total_matched: number; completed?: number }
}
type ChildCard = {
  child_id: number
  child_name: string
  child_code: string | null
  family_serial_no: string | null
  bhw_assist: { reason: string | null } | null
  date_of_birth: string | null
  barangay_name: string | null
  missed: DoseRow[]
  pending: DoseRow[]
  worst: DoseRow | null
  request: ScheduleRow | null
  /** Earliest date the child should come in (rescheduled missed date or next pending date). */
  nextDate: string | null
  /** Every routine dose given or past its eligibility window. */
  completed?: boolean
}

type StatusChip = 'all' | 'pending' | 'missed' | 'assist'
const CHIPS: StatusChip[] = ['all', 'pending', 'missed', 'assist']
const doseDate = (d: DoseRow) => d.rescheduled_date ?? d.due_date
/** Is `a` the better "next dose" than `b`? Missed doses first, then the earliest date. */
function nextFirst(a: DoseRow, b: DoseRow | undefined) {
  if (!b) return true
  if ((a.status === 'OVERDUE') !== (b.status === 'OVERDUE')) return a.status === 'OVERDUE'
  return doseDate(a) < doseDate(b)
}
const subscribeNoop = () => () => {}

function ScheduleSection() {
  const { user, isReady } = useAuth()
  const role = user?.role as UserRole | undefined
  const canView = role ? canPerform(role, 'Vaccination', 'view') : false
  const canSeeRequests = role ? canPerform(role, 'Vaccination Schedule', 'view') : false
  const canFlag = role !== undefined && role !== 'Barangay Nutrition Scholar'

  // /vaccination/defaulters redirects here with ?status=missed.
  const linkedChip = useSyncExternalStore(subscribeNoop, () => {
    const v = new URLSearchParams(window.location.search).get('status') ?? ''
    return (CHIPS as string[]).includes(v) ? (v as StatusChip) : 'all'
  }, () => 'all' as StatusChip)
  const [chipChoice, setChipChoice] = useState<StatusChip | null>(null)
  const chip = chipChoice ?? linkedChip
  // Filters, search and page survive opening a child and pressing Back; the chip lives in the
  // URL (?status=), so Back and dashboard links land on the same view.
  const key = (n: string) => `vacc.${user?.id ?? 'anon'}.schedule.${n}`
  const [requestFilter, setRequestRaw] = useSessionState(key('request'), '')
  const [vaccineFilter, setVaccineRaw] = useSessionState(key('vaccine'), '')
  const [search, setSearchRaw] = useSessionState(key('q'), '')
  const [from, setFromRaw] = useSessionState(key('from'), '')
  const [to, setToRaw] = useSessionState(key('to'), '')
  const [page, setPage] = useSessionState(key('page'), 0)
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0) }
  const setRequestFilter = reset(setRequestRaw), setVaccineFilter = reset(setVaccineRaw), setSearch = reset(setSearchRaw), setFrom = reset(setFromRaw), setTo = reset(setToRaw)
  const setChip = (c: StatusChip) => {
    setChipChoice(c); setPage(0)
    if (window.location.pathname.startsWith('/vaccination')) {
      const u = new URL(window.location.href)
      if (c === 'all') u.searchParams.delete('status'); else u.searchParams.set('status', c)
      window.history.replaceState(null, '', u)
    }
  }
  const { isOpen, toggle: toggleOpen } = useSingleOpen<number>()
  const [reviewing, setReviewing] = useState<ScheduleRow | null>(null)
  const [reviewAction, setReviewAction] = useState<'APPROVE' | 'REVISE'>('APPROVE')
  const [reviewRemarks, setReviewRemarks] = useState('')
  const [remarksError, setRemarksError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const dosesUrl = `/api/vaccination/defaulters?include=pending${vaccineFilter ? `&vaccine=${vaccineFilter}` : ''}`
  const requestsUrl = '/api/vaccination/schedule'
  const smsUrl = '/api/sms/reminders?program=VACCINATION'
  const doses = useVaccinationView<DosesPayload>(isReady && canView ? dosesUrl : null)
  const requests = useVaccinationView<SchedulePayload>(isReady && canSeeRequests ? requestsUrl : null)
  const sms = useVaccinationView<ReminderData>(isReady && canView ? smsUrl : null)
  const readOnly = doses.readOnly
  const refreshAll = () => { revalidateVaccination(dosesUrl); revalidateVaccination(requestsUrl); revalidateVaccination(smsUrl) }

  const cards = useMemo<ChildCard[]>(() => {
    const byChild = new Map<number, ChildCard>()
    const card = (d: DoseRow) => {
      let c = byChild.get(d.child_id)
      if (!c) {
        c = { child_id: d.child_id, child_name: d.child_name, child_code: d.child_code, family_serial_no: d.family_serial_no, bhw_assist: d.bhw_assist,
          date_of_birth: d.date_of_birth, barangay_name: d.barangay_name, missed: [], pending: [], worst: null, request: null, nextDate: null }
        byChild.set(d.child_id, c)
      }
      return c
    }
    for (const d of doses.data?.defaulters ?? []) {
      const c = card(d)
      c.missed.push(d)
      if (!c.worst || d.days_overdue > c.worst.days_overdue) c.worst = d
    }
    for (const d of doses.data?.pending ?? []) card(d).pending.push(d)
    for (const d of doses.data?.completed ?? []) {
      if (!byChild.has(d.child_id)) byChild.set(d.child_id, { ...d, missed: [], pending: [], worst: null, request: null, nextDate: null, completed: true })
    }
    // Latest request per child (rows are newest first). A child with a request but no due doses still shows.
    for (const r of requests.data?.rows ?? []) {
      const ch = one(r.child)
      if (!ch || (byChild.get(ch.child_id)?.request)) continue
      let c = byChild.get(ch.child_id)
      if (!c) {
        if (vaccineFilter) continue
        c = { child_id: ch.child_id, child_name: fullName(ch), child_code: ch.child_code, family_serial_no: one(ch.household)?.family_serial_no ?? null,
          bhw_assist: one(ch.assist), date_of_birth: ch.date_of_birth, barangay_name: one(r.barangay)?.barangay_name ?? null, missed: [], pending: [], worst: null, request: null, nextDate: null }
        byChild.set(ch.child_id, c)
      }
      c.request = r
    }
    for (const c of byChild.values()) {
      const dates = [...c.missed, ...c.pending].map(doseDate).sort()
      c.nextDate = dates[0] ?? c.request?.schedule_date ?? null
    }
    return [...byChild.values()].sort((a, b) =>
      (b.worst?.days_overdue ?? -1) - (a.worst?.days_overdue ?? -1) || (a.nextDate ?? '9').localeCompare(b.nextDate ?? '9') || a.child_name.localeCompare(b.child_name))
  }, [doses.data, requests.data, vaccineFilter])

  const reminders = useMemo(() => remindersByChild(sms.data), [sms.data])

  // One check for both the list and the chip counts, so each count equals the rows that chip shows.
  const { shown, chipCount } = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matches = (c: ChildCard, tab: StatusChip) => {
      if (c.completed && tab !== 'all') return false
      if (tab === 'missed' && c.missed.length === 0) return false
      if (tab === 'pending' && c.pending.length === 0) return false
      if (tab === 'assist' && !c.bhw_assist) return false
      if (requestFilter && c.request?.status !== requestFilter) return false
      if (from && (!c.nextDate || c.nextDate < from)) return false
      if (to && (!c.nextDate || c.nextDate > to)) return false
      if (!q) return true
      return [c.child_name, c.child_code, c.family_serial_no, c.barangay_name, ...c.missed.map((d) => d.vaccine_type), ...c.pending.map((d) => d.vaccine_type)]
        .filter(Boolean).join(' ').toLowerCase().includes(q)
    }
    return {
      shown: cards.filter((c) => matches(c, chip)),
      chipCount: Object.fromEntries(CHIPS.map((tab) => [tab, cards.filter((c) => matches(c, tab)).length])) as Record<StatusChip, number>,
    }
  }, [cards, chip, requestFilter, from, to, search])
  const pageControl = useMemo(() => ({ page, onPageChange: setPage }), [page, setPage])
  const { visible, bindList, listStyle, props: pagerProps } = usePagination(shown, PAGE_SIZE, pageControl)
  // Same stable height as the Children list, from 5 collapsed cards: open cards scroll inside the
  // list, so the card and the pager never change height between pages.
  const { bindArea: bindStable, height: stableHeight } = useStableHeight(pagerProps.pageCount > 1, true, collapsedRowsHeight)


  if (!isReady) return <LogoLoader />
  if (!canView) return <div className="rounded-2xl border border-border bg-white p-10 text-center text-red-600">You are not authorized to view the vaccination schedule.</div>

  const canReview = !readOnly && (requests.data?.can_review ?? false)
  const counts = doses.data?.counts

  function openReview(row: ScheduleRow, action: 'APPROVE' | 'REVISE') {
    setReviewing(row); setReviewAction(action); setReviewRemarks(''); setRemarksError(null)
  }
  async function submitReview() {
    if (readOnly || !reviewing) return
    if (!navigator.onLine) { toast.warning('You are offline. Reconnect to review this request; nothing was changed.'); return }
    if (reviewAction === 'REVISE' && !reviewRemarks.trim()) { setRemarksError('Say which date or change is needed.'); return }
    setSubmitting(true)
    try {
      const r = await fetch('/api/vaccination/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedule_id: reviewing.schedule_id, action: reviewAction, review_remarks: reviewRemarks.trim() || null }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Unable to submit the review.')
      toast.success(reviewAction === 'APPROVE' ? 'Schedule approved.' : 'Sent back to the requester for a new date.')
      setReviewing(null)
      refreshAll()
    } catch (err) {
      toast.error(`${err instanceof Error ? err.message : 'Unable to submit the review.'} Nothing was changed; try again.`)
    } finally {
      setSubmitting(false)
    }
  }
  const reviewChild = reviewing ? one(reviewing.child) : null
  const truncated = Boolean(counts && counts.total_matched > counts.total_shown)
  const chipLabel: Record<StatusChip, string> = { all: 'All', pending: 'Pending', missed: 'Defaulters (Missed)', assist: 'BHW to assist' }

  return (
    <div className="space-y-4">
      <VaccinationSnapshotNotice savedAt={doses.savedAt} readOnly={readOnly} />

      {doses.isLoading ? (
        <LogoLoader size="section" label="Loading the schedule…" />
      ) : doses.error && !doses.data ? (
        <LoadError what="the vaccination schedule" error={doses.error} onRetry={() => void doses.mutate()} />
      ) : (
        // Filters and the schedule list: one card, like Child Profiling.
        <div className={REPORT_CARD}>
        <fieldset disabled={readOnly} className="border-b border-brand-line">
          <FilterBar
            className="p-4"
            chips={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FilterChips label="Show" value={chip} onChange={setChip} options={CHIPS.map((c) => ({ value: c, label: chipLabel[c], count: chipCount[c] }))} />
                {/* Shown in the page's navy header, right of the title. */}
                <HeaderActions slot="schedule">
                  <InfoTip label="About this view" text="About this view" align="end" variant="gradient">
                    <InfoContent
                      title="Vaccination: Schedule"
                      description="Upcoming, overdue, and completed vaccination schedules for children in your scope."
                      sections={[
                        { label: 'Values', value: 'Schedules are generated from the National Immunization Program (NIP). Overdue means the child missed the target window.' },
                        { label: 'Tip', value: 'Guardians receive SMS reminders for upcoming and overdue doses when SMS is enabled.' },
                      ]}
                    />
                  </InfoTip>
                  {!readOnly && <>
                    <Link href="/alerts?tab=SMS_LOGS" className={buttonVariants({ variant: 'tonal' })}>
                      <MessageSquare size={16} aria-hidden="true" /> SMS logs
                    </Link>
                    <BulkReminderButton rows={sms.data?.rows ?? []} data={sms.data} onSent={refreshAll} />
                  </>}
                </HeaderActions>
              </div>
            }
            search={
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} aria-hidden="true" />
                <Input aria-label="Search the schedule" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Child name, Child ID, FSN, barangay or vaccine…" className="pl-9" />
              </div>
            }
            // Only when the server capped the list; the chip counts already say how many children.
            info={truncated && counts ? `Showing the ${counts.total_shown} longest-missed of ${counts.total_matched} missed doses. Pick a vaccine to see the rest.` : null}
          >
            <Select aria-label="Vaccine" value={vaccineFilter} onChange={(e) => setVaccineFilter(e.target.value)}>
              <option value="">All vaccines</option>
              {NIP_CATALOG.filter((v) => v.routine_enabled !== false).map((v) => <option key={v.code} value={v.code}>{v.vaccine_type}</option>)}
            </Select>
            <Select aria-label="Schedule request" value={requestFilter} onChange={(e) => setRequestFilter(e.target.value)} disabled={!canSeeRequests}>
              <option value="">Any request</option>
              {(['PENDING', 'APPROVED', 'NEEDS_REVISION', 'COMPLETED', 'CANCELLED'] as const).map((k) => <option key={k} value={k}>{SCHEDULE_STATUS_META[k].label}</option>)}
            </Select>
            <DateInput value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="Next date from" placeholder="Next date from (MM/DD/YYYY)" />
            <DateInput value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="Next date to" placeholder="Next date to (MM/DD/YYYY)" />
          </FilterBar>
        </fieldset>

        <div key={`${chip}|${vaccineFilter}|${requestFilter}`} className={`animate-in fade-in duration-150 motion-reduce:animate-none ${doses.refreshing ? 'opacity-60 transition-opacity' : ''}`}>
          {shown.length === 0 ? (
            <EmptyState
              icon={chip === 'missed' ? CheckCircle2 : CalendarX}
              title={chip === 'missed' && !search.trim() ? 'No missed doses right now' : 'No children match these filters'}
              description={chip === 'missed' && !search.trim() ? 'Every child in scope is up to date on their vaccinations.' : 'Try another chip, name, Child ID, vaccine or date range.'}
              className="bg-white"
            />
          ) : (
            <div className={cn(!stableHeight && 'bg-white')}>
              <div ref={bindList} style={stableHeight ? { height: stableHeight } : listStyle} className={cn('scroll-mt-4', stableHeight > 0 && 'scroll-subtle overflow-y-auto overscroll-contain')}>
              <ul ref={bindStable} className="space-y-2.5 bg-white p-3">
                {visible.map((c) => {
                  const open = isOpen(c.child_id)
                  const req = c.request
                  const next = [...c.missed, ...c.pending].reduce<DoseRow | undefined>((b, d) => (nextFirst(d, b) ? d : b), undefined)
                  return (
                    <AccordionCard
                      key={c.child_id}
                      id={`schedule-${c.child_id}`}
                      open={open}
                      onToggle={() => toggleOpen(c.child_id)}
                      header={<>
                        {/* 12rem basis: on a phone the status line wraps below the name instead of squeezing it. */}
                        <span className="min-w-0 flex-[1_1_12rem]">
                          {/* Plain text: the header toggles the card; "View" inside it is the only way to the profile. */}
                          <span className="font-semibold text-brand-navy">{c.child_name}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{c.child_code ?? `#${c.child_id}`} · {c.barangay_name ?? '—'}{c.date_of_birth ? ` · Born ${formatYmd(c.date_of_birth)}` : ''}</span>
                        </span>
                        {/* Status summary: the next dose (compact), a missed count only when more than one,
                            and the request only when it needs action. */}
                        <span className="flex flex-wrap items-center justify-start gap-x-3 gap-y-1.5 sm:justify-end">
                          {next && <NextDose date={doseDate(next)} vaccine={next.vaccine_type} dose={next.dose_number} missed={next.status === 'OVERDUE'} provisional={next.provisional} />}
                          {c.missed.length > 1 && <StatusBadge status="missed" tone="danger" label={`${c.missed.length} missed`} />}
                          {c.completed && <StatusBadge status="completed" tone="good" label="Completed" />}
                          {req && (req.status === 'PENDING' || req.status === 'NEEDS_REVISION') && <StatusBadge status={req.status === 'PENDING' ? 'pending' : 'upcoming'} label={SCHEDULE_STATUS_META[req.status].label} />}
                          <BhwAssistBadge assist={c.bhw_assist} />
                        </span>
                      </>}
                    >
                      {/* Bounded on purpose: actions and the latest request only, so an open card stays small.
                          The full missed / pending dose list lives on the child profile (View). */}
                      <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {canReview && req?.status === 'PENDING' && <>
                          <Button size="sm" onClick={() => openReview(req, 'APPROVE')}><CheckCircle2 size={14} aria-hidden="true" /> Approve {formatYmd(req.schedule_date)}</Button>
                          <Button size="sm" variant="tonal" onClick={() => openReview(req, 'REVISE')}><CalendarClock size={14} aria-hidden="true" /> Ask for new date</Button>
                        </>}
                        {!readOnly && (c.missed.length > 0 || c.pending.length > 0) && <SendReminderButton row={reminders.get(c.child_id)} data={sms.data} onSent={refreshAll} />}
                        {canFlag && !readOnly && <BhwAssistToggle variant="ghost" childId={c.child_id} childName={c.child_name} assist={c.bhw_assist} onChanged={refreshAll} />}
                        {canSeeRequests && <ScheduleHistoryButton variant="ghost" childId={c.child_id} childName={c.child_name} />}
                        <Link href={vaccinationProfileHref(c.child_id)} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>View <ArrowRight size={12} aria-hidden="true" /></Link>
                      </div>
                      {req ? (
                        // One line each, truncated (full text on hover and in View history).
                        <p className="rounded-lg bg-white px-4 py-2.5 text-sm ring-1 ring-border/70">
                          <span className="block truncate"><span className="font-medium text-brand-navy">Schedule request for {formatYmd(req.schedule_date)}</span> · {SCHEDULE_STATUS_META[req.status].label}</span>
                          {(req.review_remarks || req.remarks) && (
                            <span className="block truncate text-xs text-muted-foreground" title={req.review_remarks ?? req.remarks ?? undefined}>
                              {req.review_remarks ? `Reviewer: ${req.review_remarks}` : `Requester: ${req.remarks}`}
                            </span>
                          )}
                        </p>
                      ) : c.missed.length === 0 && c.pending.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{c.completed ? 'Completed: every routine dose is given or past its age limit.' : 'No routine doses due right now.'}</p>
                      ) : null}
                      </div>
                    </AccordionCard>
                  )
                })}
              </ul>
              </div>
              <Pagination {...pagerProps} label="Schedule pages" />
            </div>
          )}
        </div>
        </div>
      )}

      <Modal
        open={Boolean(reviewing) && !readOnly}
        size="sm"
        onClose={() => setReviewing(null)}
        busy={submitting}
        title={reviewAction === 'APPROVE' ? 'Approve schedule' : 'Ask for a new date'}
        subtitle={reviewing && reviewChild ? `${fullName(reviewChild)} · ${formatYmd(reviewing.schedule_date)}` : undefined}
        onSubmit={(e) => { e.preventDefault(); void submitReview() }}
        bodyClassName="space-y-4"
        footer={<Button type="submit" loading={submitting}>{reviewAction === 'APPROVE' ? 'Approve' : 'Send back for a new date'}</Button>}
      >
        {reviewing?.remarks && (
          <div className="rounded-lg bg-brand-ice p-3 text-sm">
            <p className="font-semibold text-brand-navy">Requester remarks</p>
            <p className="mt-1 text-brand-muted">{reviewing.remarks}</p>
          </div>
        )}
        <Field
          label={reviewAction === 'REVISE' ? 'What needs to change?' : 'Remarks (optional)'}
          required={reviewAction === 'REVISE'}
          hint={reviewAction === 'REVISE' ? 'The requester sees this and picks a new date.' : undefined}
          error={remarksError}
        >
          <Textarea
            value={reviewRemarks}
            onChange={(e) => { setReviewRemarks(e.target.value); setRemarksError(null) }}
            rows={3}
            placeholder={reviewAction === 'REVISE' ? 'e.g. No vaccinator on that day. Please choose a Wednesday.' : 'Any notes for the requester…'}
          />
        </Field>
      </Modal>
    </div>
  )
}

/* ═════════════════════════ Page ═════════════════════════ */

// Three tabs (NIP-REV01): Defaulters is Schedule's "Defaulters (Missed)" chip (with a count on the
// tab), SMS reminders are on Schedule rows, Vaccines is the NIP catalog (Admin/PHN edit it there;
// /vaccination/catalog and /settings/vaccine-catalog redirect to it) and Batch Requests live in Inventory.
const TABS = [
  { id: 'records', label: 'Records', resource: 'Vaccination', subtitle: 'Administered vaccines awaiting PHN approval or already logged.' },
  { id: 'schedule', label: 'Schedule', resource: 'Vaccination', subtitle: "Each child's next dose, Missed doses with their new dates, schedule requests and guardian reminders." },
  { id: 'vaccines', label: 'Vaccines', resource: 'NIP Catalog', subtitle: 'The DOH immunization catalog and schedule rules. Open a vaccine for eligibility and guidelines; every change is logged.' },
] as const

/** Schedule tab label with the number of defaulters (children with a missed dose). Same URL as
 *  the Schedule list's default view, so SWR shares one request. */
function ScheduleTabLabel({ enabled }: { enabled: boolean }) {
  const { data } = useVaccinationView<DosesPayload>(enabled ? '/api/vaccination/defaulters?include=pending' : null)
  const n = data?.counts.unique_children_affected ?? 0
  return (
    <span className="inline-flex items-center gap-2">
      Schedule
      {n > 0 && <span aria-label={`${n} defaulters`} className="inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-bold leading-5 text-white tabular-nums">{n}</span>}
    </span>
  )
}

type TabId = (typeof TABS)[number]['id']

export default function VaccinationPage() {
  const pathname = usePathname()
  const { user, isReady } = useAuth()
  const role = user?.role as UserRole | undefined
  const [chosen, setTab] = useState<TabId | null>(null)
  const tab: TabId = chosen ?? (pathname?.endsWith('/schedule') ? 'schedule' : pathname?.endsWith('/vaccines') ? 'vaccines' : 'records')
  // The tab's own URL (filters reset), so opening a child and pressing Back returns here.
  const chooseTab = (t: TabId) => {
    setTab(t)
    if (window.location.pathname.startsWith('/vaccination')) window.history.replaceState(null, '', `/vaccination/${t}`)
  }
  // Header action slots, one per tab: each section portals its buttons into its own slot.
  const [slots, setSlots] = useState<Record<string, HTMLElement | null>>({})
  const slotRefs = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, (el: HTMLDivElement | null) => {
    setSlots((s) => (s[t.id] === el ? s : { ...s, [t.id]: el }))
  }])), [])

  if (!isReady) {
    return <LogoLoader />
  }

  const visible = role ? TABS.filter((t) => canPerform(role, t.resource, 'view')) : []
  if (visible.length === 0) {
    return (
      <NoAccess>You do not have access to the Vaccination module.</NoAccess>
    )
  }
  const active: TabId = visible.some((t) => t.id === tab) ? tab : visible[0].id

  return (
    <div className="space-y-5">
      {/* Navy header: section tabs, then the active section's title and subtitle. */}
      <GradientHeader>
      <TabBar
        variant="gradient"
        label="Vaccination sections"
        group="vaccination"
        value={active}
        onChange={chooseTab}
        items={visible.map((t) => ({ value: t.id, label: t.id === 'schedule' ? <ScheduleTabLabel enabled={Boolean(role && canPerform(role, 'Vaccination', 'view'))} /> : t.id === 'vaccines'
          ? <span className="inline-flex items-center gap-2"><Syringe size={15} aria-hidden="true" />{t.label}</span>
          : t.label }))}
      />
      <GradientDivider />
      <PageHeader
        variant="gradient"
        title={visible.find((t) => t.id === active)!.label}
        subtitle={visible.find((t) => t.id === active)!.subtitle}
        // One slot per tab (opened tabs stay mounted); only the active tab's slot shows.
        actions={visible.map((t) => <div key={t.id} ref={slotRefs[t.id]} className={t.id === active ? 'contents' : 'hidden'} />)}
      />
      </GradientHeader>

      {/* Holds the previous tab's height and fades the new one in once its data is in. */}
      <HeaderSlots.Provider value={slots}>
      <TabPanel tabKey={active}>
        {active === 'records' && <RecordsSection key={user?.id} onGoToSchedule={() => chooseTab('schedule')} />}
        {active === 'schedule' && <ScheduleSection key={user?.id} />}
        {active === 'vaccines' && <CatalogSection key={user?.id} />}
      </TabPanel>
      </HeaderSlots.Provider>
    </div>
  )
}
