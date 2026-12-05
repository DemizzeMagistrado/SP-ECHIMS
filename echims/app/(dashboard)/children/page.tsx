'use client'
// ECHIMS_UNDER_FIVE_ROSTER
import {ChildChangeDraftPanel} from '@/components/children/child-change-draft-panel'
import {childProgramEligibility as ageArchiveEligibility,manilaDate as ageArchiveToday} from '@/lib/child-program-eligibility'
import { offlineFetch as fetch } from '@/lib/offline/fetch'

// Children list (CHILD-USR004). Search by name, Child ID, Family Serial No., guardian or
// household number; filter by barangay, status, monitoring status and age group. Six columns
// at a glance; everything else is on the profile. Registration uses the shared ChildFormModal.

import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { useRouter } from '@/lib/offline/navigation'
import { Plus, Search, SearchX, Baby, X, Upload } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { AGE_ARCHIVE_ROLES, canPerform, type UserRole } from '@/lib/echims-data'
import { ModuleTabs } from '@/components/dashboard/module-tabs'
import { PillLabel, darkFill, darkPill, strip, subPill } from '@/components/ui/module-tabs'
import { GradientHeader, GradientDivider } from '@/components/ui/gradient-header'
import { cn } from '@/lib/utils'
import { TabIndicator } from '@/components/dashboard/tab-indicator'
import { ChildDraftPanel } from '@/components/children/child-draft-panel'
import { ChildFormModal } from '@/components/children/child-form-modal'
import { MasterlistBatchResults, MasterlistUploadPanel } from '@/components/children/masterlist-upload-panel'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'
import { LogoLoader } from '@/components/brand/logo-loader'
import { TabPanel } from '@/components/brand/page-gate'
import { PageHeader } from '@/components/ui/page-header'
import { LoadError } from '@/components/ui/load-error'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { DataTable, type Column } from '@/components/ui/data-table'
import { StatusBadge } from '@/components/ui/status-badge'
import { CHILD_ID_HELP, FSN_HELP, InfoContent, InfoTip } from '@/components/ui/info-tip'
import { monthsOld } from '@/lib/children/profile-fields'
import { householdNoLabel } from '@/lib/formatters'

type Child = {
  child_id: number
  id: string
  familySerialNo: string
  householdNo: string
  householdNumber: string
  guardianName: string
  motherName: string
  name: string
  barangay: string
  dob: string
  age: string
  sex: string
  status: string
  monitoringStatus: string
  /** No household linked (transfer accepted with an address only). */
  householdMissing?: boolean
}
type Barangay = { barangay_id: number; barangay_name: string }

const fetcher = async (url: string) => {
  const response = await fetch(url)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'The child list could not be loaded. Check your connection and refresh.')
  return data
}

type AgeBand = 'all' | 'newborn' | 'infant' | 'psac'
const daysOld = (dob: string) => Math.floor((Date.now() - new Date(`${dob}T00:00:00Z`).getTime()) / 86400000)
const ageBands: { value: AgeBand; label: string; matches: (dob: string) => boolean }[] = [
  { value: 'all', label: 'All ages', matches: () => true },
  { value: 'newborn', label: 'Newborn (0–28 days)', matches: (dob) => daysOld(dob) >= 0 && daysOld(dob) <= 28 },
  { value: 'infant', label: 'Infant (0–11 months)', matches: (dob) => monthsOld(dob) < 12 },
  { value: 'psac', label: 'PSAC (12–59 months)', matches: (dob) => monthsOld(dob) >= 12 && monthsOld(dob) <= 59 },
]
const statusOptions = ['ACTIVE', 'INACTIVE', 'MOVED', 'LOST', 'DECEASED']
const childStatusTone = (s: string) => (s === 'ACTIVE' ? 'good' : s === 'DECEASED' ? 'danger' : s === 'MOVED' || s === 'LOST' ? 'warn' : 'neutral') as 'good' | 'danger' | 'warn' | 'neutral'

export default function ChildHealthPage() {
  // Wait for the trusted role before deriving permissions, so a view-only role never sees
  // Register Child flash on the first render.
  const { user, isReady } = useAuth()
  const router = useRouter()
  const role = user?.role as UserRole | undefined
  const isApproved = user?.accountStatus === 'APPROVED'
  const canRegister = Boolean(role && isApproved && canPerform(role, 'Child Profiling', 'create'))
  // Upload: PHN, RHM, BHW. View (saved batch results only): also the Administrator.
  const canUploadMasterlist = Boolean(role && isApproved && canPerform(role, 'Masterlist Upload', 'create'))
  const canViewMasterlist = Boolean(role && isApproved && canPerform(role, 'Masterlist Upload', 'view'))
  const canSeeArchive = Boolean(role && isApproved && AGE_ARCHIVE_ROLES.includes(role))

  const { data: barangays } = useSWR<Barangay[]>('/api/barangays', fetcher)

  // FINAL-POLISH: the former "Archived Children" tab now lives here as a view toggle.
  // Active = under-five (0–59 months). Archived = aged out on the fifth birthday
  // (echims_list_age_archived_children in the backend has the same source rule).
  const [chosenView, setView] = useState<'active' | 'archived'>('active')
  // Admin and BNS never get the archive, even from a ?view=archived link (the API also refuses it).
  const view = canSeeArchive ? chosenView : 'active'
  const { data: children, error, isLoading, mutate } = useSWR<Child[]>(view === 'archived' ? '/api/children?archived=1' : '/api/children', fetcher, { keepPreviousData: true })
  // Keep the URL synced so notification deep links (?view=archived) and the legacy
  // /child-profiling/archived route can land straight on the archive without a flash.
  const [masterlistOpen, setMasterlistOpen] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const q = new URLSearchParams(window.location.search)
    if (q.get('view') === 'archived') setView('archived')
    // ?masterlist=1 (Dashboard Imports widget) opens the upload popup.
    if (q.get('masterlist') === '1') setMasterlistOpen(true)
  }, [])
  const [search, setSearch] = useState('')
  const [barangayFilter, setBarangayFilter] = useState('all')
  const [ageFilter, setAgeFilter] = useState<AgeBand>('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [monitoringFilter, setMonitoringFilter] = useState('all')
  const [householdFilter, setHouseholdFilter] = useState<'all' | 'missing'>('all')
  const [registerOpen, setRegisterOpen] = useState(false)

  const records = useMemo(() => {
    const all = children ?? []
    if (view === 'archived') {
      // Age-based archive: the child reached their fifth birthday. Profiles,
      // history and continuing care are preserved (see backend eligibility rules).
      return all.filter(c => ageArchiveEligibility(c.dob, c.status, ageArchiveToday()).underFive === false)
    }
    return all.filter(c => ageArchiveEligibility(c.dob, c.status, ageArchiveToday()).underFive === true)
  }, [children, view])
  const monitoringOptions = useMemo(() => [...new Set(records.map((c) => c.monitoringStatus).filter(Boolean))].sort(), [records])
  const barangayName = (id: string) => barangays?.find((b) => String(b.barangay_id) === id)?.barangay_name ?? '—'

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const age = ageBands.find((b) => b.value === ageFilter)?.matches ?? (() => true)
    return records.filter((c) =>
      (!q || [c.name, c.id, c.familySerialNo, c.guardianName, c.motherName, c.householdNo, c.householdNumber].some((v) => v?.toLowerCase().includes(q))) &&
      (barangayFilter === 'all' || c.barangay === barangayFilter) &&
      (statusFilter === 'all' || c.status === statusFilter) &&
      (monitoringFilter === 'all' || c.monitoringStatus === monitoringFilter) &&
      (householdFilter === 'all' || c.householdMissing) &&
      (ageFilter === 'all' || age(c.dob)))
  }, [records, search, barangayFilter, ageFilter, statusFilter, monitoringFilter, householdFilter])

  const otherFilter = barangayFilter !== 'all' || ageFilter !== 'all' || statusFilter !== 'all' || monitoringFilter !== 'all' || householdFilter !== 'all'
  // 'search' = only the search box narrows the list (empty-state wording); truthy like before.
  const anyFilter = otherFilter ? 'filters' : search.trim() !== '' ? 'search' : false
  function clearFilters() {
    setSearch(''); setBarangayFilter('all'); setAgeFilter('all'); setStatusFilter('all'); setMonitoringFilter('all'); setHouseholdFilter('all')
  }

  const columns: Column<Child>[] = [
    { key: 'id', header: 'Child ID', headerExtra: <InfoTip label="About Child ID">{CHILD_ID_HELP}</InfoTip>, cell: (c) => <span className="font-mono text-xs font-semibold text-brand-navy">{c.id}</span>, sortValue: (c) => c.id, className: 'whitespace-nowrap', width: '14%' },
    {
      key: 'name', header: 'Name', sortValue: (c) => c.name, width: '24%',
      // One line on desktop (full name on hover and on the profile); two on phone cards, always
      // reserved so every card is the same height.
      cell: (c) => (
        <Link href={`/child-profiling/children/${c.child_id}`} onClick={(e) => e.stopPropagation()} title={c.name} className="line-clamp-2 min-h-10 break-words font-medium text-brand-navy underline-offset-4 hover:underline sm:line-clamp-1 sm:min-h-0">
          {c.name}
        </Link>
      ),
    },
    { key: 'age', header: 'Age', cell: (c) => `${Math.max(0, monthsOld(c.dob))} mos`, sortValue: (c) => monthsOld(c.dob), align: 'right', className: 'whitespace-nowrap', width: '8%' },
    { key: 'barangay', header: 'Barangay', cell: (c) => <span title={barangayName(c.barangay)} className="block truncate">{barangayName(c.barangay)}</span>, sortValue: (c) => barangayName(c.barangay), width: '16%' },
    {
      key: 'fsn', header: 'FSN / Household', headerExtra: <InfoTip label="About the Family Serial Number (FSN)" align="end">{FSN_HELP}</InfoTip>, sortValue: (c) => c.familySerialNo, width: '18%',
      // The HH line only when there is one: the fixed row height keeps rows even, and a lone pill
      // or FSN centres like the other cells.
      cell: (c) => (
        <div className="flex flex-col items-end sm:items-start">
          <span className="flex h-6 max-w-full items-center">
          {c.familySerialNo ? (
            <button type="button" title="Show this household's children" onClick={(e) => { e.stopPropagation(); setSearch(c.familySerialNo) }}
              className="font-mono text-xs text-brand-navy underline-offset-4 hover:underline">{c.familySerialNo}</button>
          ) : c.householdMissing
            ? <StatusBadge status="household-missing" tone="warn" label="Household not assigned" />
            : <span className="text-muted-foreground">—</span>}
          </span>
          {c.householdNo && <span className="block h-4 max-w-full truncate text-xs leading-4 text-muted-foreground">{householdNoLabel(c.householdNo)}</span>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', cell: (c) => view === 'archived' && (c.status ?? 'ACTIVE') === 'ACTIVE'
      ? <StatusBadge status="archived" tone="neutral" label="Archived" />
      : <StatusBadge status={c.status ?? 'ACTIVE'} tone={childStatusTone(c.status)} />, sortValue: (c) => c.status, className: 'whitespace-nowrap', width: '12%' },
  ]

  if (!isReady) return <LogoLoader label="Loading child profiling…" />

  return (
    <div className="space-y-6">
      <GradientHeader>
      <ModuleTabs parent="Child Profiling" role={role} />
      <GradientDivider />
      <PageHeader
        variant="gradient"
        title="Children"
        subtitle={<>
          {view === 'archived'
            ? 'Children who turned five. Profiles and service histories are kept.'
            : 'Register and monitor children aged 0–59 months.'}
          {' '}
          {/* Inline after the subtitle (this page only) so it no longer takes its own row. */}
          <InfoTip label="About this view" text="About this view" align="start" variant="gradient">
            <InfoContent
              title={view === 'archived' ? 'Archived (age-out) children' : 'Active children (0–59 months)'}
              description={view === 'archived'
                ? 'Children who have reached their fifth birthday. They leave the under-five program on the exact anniversary; profiles, service history and continuing care remain available.'
                : 'Registered children currently inside the 0–59 month under-five program for your assigned scope.'}
              sections={[
                { label: 'Scope', value: 'Filtered to your authorized barangays or RHU. Transfers in / out are handled in Transfer Inbox, not here.' },
                { label: 'Values', value: view === 'archived'
                  ? ['Age-out is not an Inactive status', 'History stays available']
                  : ['Status = registry state', 'Monitoring = latest service rules']
                },
                ...(canSeeArchive ? [{ label: 'Tip' as const, value: view === 'archived'
                  ? 'Switch to Active to register a child.'
                  : 'Switch to Archived (age-out) for children past age five.'
                }] : []),
              ]}
            />
          </InfoTip>
        </>}
        actions={
          <>
            {canUploadMasterlist && view === 'active' && (
              <Button variant="secondary" onClick={() => setMasterlistOpen(true)}>
                <Upload size={17} aria-hidden="true" /> Upload masterlist
              </Button>
            )}
            {canRegister && view === 'active' && (
              <Button onClick={() => setRegisterOpen(true)}><Plus size={17} aria-hidden="true" />Register child</Button>
            )}
          </>
        }
      />
      {/* View switch (FINAL-POLISH: merged Archived Children into this tab). */}
      {canSeeArchive && <div className="mt-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Children view" className={cn(strip, 'flex flex-wrap gap-1.5')}>
          {([
            { value: 'active' as const, label: 'Active (0–59 mos)' },
            { value: 'archived' as const, label: 'Archived (age-out)' },
          ]).map(opt => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={view === opt.value}
              onClick={() => setView(opt.value)}
              className={cn(subPill(view === opt.value), darkPill(view === opt.value))}
            >
              <PillLabel>{opt.label}</PillLabel>
            </button>
          ))}
          <TabIndicator group="children-view" activeKey={view} className={darkFill} />
        </div>
      </div>}
      </GradientHeader>
      <ChildChangeDraftPanel onUploaded={()=>{void mutate()}}/>
      {canRegister && view === 'active' && <ChildDraftPanel onUploaded={() => mutate()} />}

      {error && !children ? (
        <LoadError what="child records" error={error} onRetry={() => void mutate()} />
      ) : isLoading && !children ? (
        <LogoLoader size="section" label="Loading child records…" />
      ) : (
        // Active <-> Archived: holds the table's height and fades, so the page does not jump.
        <TabPanel tabKey={view}>
        <DataTable
          stableHeight
          // Fixed heights: 69px rows (room for a two-line FSN cell), 227px phone cards.
          rowHeight={{ row: 69, card: 227 }}
          minWidth={720}
          rows={filtered}
          columns={columns}
          rowKey={(c) => c.child_id}
          caption="Registered children"
          refreshing={isLoading}
          mobile="cards"
          onRowClick={(c) => router.push(`/child-profiling/children/${c.child_id}`)}
          rowLabel={(c) => `Open ${c.name}'s profile`}
          empty={anyFilter
            ? { icon: SearchX, title: anyFilter === 'search' ? 'No children match your search.' : 'No children match these filters', description: 'Try a broader search or clear the filters.', action: <Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button> }
            : view === 'archived'
              ? { icon: Baby, title: 'No archived children yet', description: 'Children appear here automatically on their fifth birthday. Their profiles and service histories remain available.' }
              : { icon: Baby, title: 'No children registered yet', description: canRegister ? 'Use Register Child to add the first child in your area.' : 'Registered children in your area will be listed here.' }}
          toolbar={
            <div className="w-full min-w-0 space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} aria-hidden="true" />
                <Input
                  aria-label="Search children"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, Child ID, Family Serial No., guardian or household no."
                  className="pl-10 pr-9"
                />
                {search && (
                  <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"><X size={16} /></button>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Select aria-label="Barangay" value={barangayFilter} onChange={(e) => setBarangayFilter(e.target.value)}>
                  <option value="all">All barangays</option>
                  {(barangays ?? []).map((b) => <option key={b.barangay_id} value={String(b.barangay_id)}>{b.barangay_name}</option>)}
                </Select>
                <Select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">All statuses</option>
                  {statusOptions.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
                </Select>
                <Select aria-label="Monitoring status" value={monitoringFilter} onChange={(e) => setMonitoringFilter(e.target.value)}>
                  <option value="all">All monitoring statuses</option>
                  {monitoringOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                </Select>
                <Select aria-label="Age group" value={ageFilter} onChange={(e) => setAgeFilter(e.target.value as AgeBand)}>
                  {ageBands.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                </Select>
                <Select aria-label="Household" value={householdFilter} onChange={(e) => setHouseholdFilter(e.target.value as 'all' | 'missing')}>
                  <option value="all">All households</option>
                  <option value="missing">No household</option>
                </Select>
              </div>
              {anyFilter && (
                <p className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span>Showing <strong className="text-foreground">{filtered.length}</strong> of {records.length}</span>
                  <button type="button" onClick={clearFilters} className="font-medium text-primary underline-offset-4 hover:underline">Clear filters</button>
                </p>
              )}
            </div>
          }
        />
        </TabPanel>
      )}

      {/* Upload: PHN, RHM and BHW (the last two: assigned barangays only). The Administrator only
          reaches this from the dashboard card (?masterlist=1) and sees the saved results, read-only. */}
      {masterlistOpen && canViewMasterlist && (
        <Modal
          open
          size="xl"
          title={canUploadMasterlist ? 'Upload masterlist' : 'Masterlist uploads'}
          subtitle={canUploadMasterlist
            ? 'Bulk-register children, households and guardians from a CSV masterlist.'
            : 'Results of masterlists uploaded by PHN, RHM and BHW accounts. View only.'}
          onClose={() => { setMasterlistOpen(false); void mutate() }}
          cancelLabel="Close"
        >
          {canUploadMasterlist ? <MasterlistUploadPanel /> : <MasterlistBatchResults />}
        </Modal>
      )}

      {registerOpen && canRegister && (
        <ChildFormModal
          mode="create"
          onDraftSaved={() => { setRegisterOpen(false); toast.success('Saved on this device. Review and upload the draft when you are back online.') }}
          onClose={() => setRegisterOpen(false)}
          onSaved={() => { setRegisterOpen(false); mutate(); toast.success('Child registered') }}
          onError={(message) => toast.error(message)}
        />
      )}
    </div>
  )
}
