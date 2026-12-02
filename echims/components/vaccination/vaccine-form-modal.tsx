'use client'
import { offlineFetch as fetch } from '@/lib/offline/fetch'

// NIP-USR006 — Add / edit vaccine form modal (admin-only).

import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Syringe, Hash, Droplet, MapPin, Calendar, BookOpen, Shield, Info, Link as LinkIcon } from 'lucide-react'
import { toast } from '@/components/ui/toast'

import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'

export type VaccineCatalogRow = {
  vaccine_id: number
  vaccine_type: string
  dose_volume: string | null
  route: string | null
  target_age: string | null
  min_age_days: number
  interval_days: number | null
  total_doses: number
  max_age_days?: number | null
  min_interval_days?: number | null
  updated_at: string
  // NIP-USR011 — DOH guideline fields (nullable; "" means user cleared it).
  eligibility: string | null
  contraindications: string | null
  doh_guidelines: string | null
  source_reference: string | null
  item: { item_id: number; item_name: string; description: string | null; unit: string; status: string } |
        { item_id: number; item_name: string; description: string | null; unit: string; status: string }[] | null
}

type Props = {
  open: boolean
  onClose: () => void
  onSaved: () => void
  editing: VaccineCatalogRow | null   // null = CREATE, non-null = EDIT
}

function one<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null
  return Array.isArray(v) ? (v[0] ?? null) : v
}

export function VaccineFormModal({ open, onClose, onSaved, editing }: Props) {
  const isEdit = Boolean(editing)

  const [itemName, setItemName] = useState('')
  const [description, setDescription] = useState('')
  const [unit, setUnit] = useState('dose')
  const [vaccineType, setVaccineType] = useState('')
  const [doseVolume, setDoseVolume] = useState('')
  const [route, setRoute] = useState('')
  const [targetAge, setTargetAge] = useState('')
  const [minAgeDays, setMinAgeDays] = useState<string>('0')
  const [intervalDays, setIntervalDays] = useState<string>('')
  const [totalDoses, setTotalDoses] = useState<string>('1')
  const [maxAgeDays, setMaxAgeDays] = useState<string>('')
  const [minIntervalDays, setMinIntervalDays] = useState<string>('')
  // NIP-USR011 — guideline fields (free text, admin edits here).
  const [eligibility, setEligibility] = useState('')
  const [contraindications, setContraindications] = useState('')
  const [dohGuidelines, setDohGuidelines] = useState('')
  const [sourceReference, setSourceReference] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)   // 2-step confirmation before save

  useEffect(() => {
    if (!open) return
    const item = editing ? one(editing.item) : null
    setItemName(item?.item_name ?? '')
    setDescription(item?.description ?? '')
    setUnit(item?.unit ?? 'dose')
    setVaccineType(editing?.vaccine_type ?? '')
    setDoseVolume(editing?.dose_volume ?? '')
    setRoute(editing?.route ?? '')
    setTargetAge(editing?.target_age ?? '')
    setMinAgeDays(String(editing?.min_age_days ?? 0))
    setIntervalDays(editing?.interval_days != null ? String(editing.interval_days) : '')
    setTotalDoses(String(editing?.total_doses ?? 1))
    setMaxAgeDays(editing?.max_age_days != null ? String(editing.max_age_days) : '')
    setMinIntervalDays(editing?.min_interval_days != null ? String(editing.min_interval_days) : '')
    setEligibility(editing?.eligibility ?? '')
    setContraindications(editing?.contraindications ?? '')
    setDohGuidelines(editing?.doh_guidelines ?? '')
    setSourceReference(editing?.source_reference ?? '')
    setFormError(null)
    setConfirming(false)
  }, [open, editing])

  const totalDosesNum = Number(totalDoses)
  const intervalRequired = useMemo(() => totalDosesNum > 1, [totalDosesNum])


  function validate(): string | null {
    if (!itemName.trim()) return 'Vaccine name is required.'
    if (!vaccineType.trim()) return 'Short code (vaccine_type) is required — e.g. BCG, PENTA.'
    if (vaccineType.trim().length > 32) return 'Short code must be 32 characters or fewer.'
    const min = Number(minAgeDays)
    if (!Number.isSafeInteger(min) || min < 0) return 'Minimum age (days) must be a non-negative integer.'
    const dose = Number(totalDoses)
    if (!Number.isSafeInteger(dose) || dose < 1 || dose > 10) return 'Total doses must be 1-10.'
    if (dose > 1) {
      const iv = Number(intervalDays)
      if (!Number.isSafeInteger(iv) || iv <= 0) return 'Interval (days) must be a positive integer when total doses > 1.'
    }
    if (maxAgeDays.trim()) {
      const mx = Number(maxAgeDays)
      if (!Number.isSafeInteger(mx) || mx < 1 || mx > 3650) return 'Age limit must be 1–3650 days, or empty for no limit.'
      if (mx <= min) return 'Age limit must be later than the minimum age of dose 1.'
    }
    if (minIntervalDays.trim()) {
      const mi = Number(minIntervalDays)
      if (!Number.isSafeInteger(mi) || mi < 1 || mi > 730) return 'Minimum interval must be 1–730 days, or empty.'
    }
    return null
  }

  function requestSave(e: React.FormEvent) {
    e.preventDefault()
    const err = validate()
    if (err) { setFormError(err); return }
    setFormError(null)
    setConfirming(true)
  }

  async function doSave() {
    setSubmitting(true)
    try {
      const payload = {
        ...(isEdit ? { vaccine_id: editing!.vaccine_id } : {}),
        item_name: itemName.trim(),
        description: description.trim() || null,
        unit: unit.trim() || 'dose',
        vaccine_type: vaccineType.trim().toUpperCase(),
        dose_volume: doseVolume.trim() || null,
        route: route.trim() || null,
        target_age: targetAge.trim() || null,
        min_age_days: Number(minAgeDays),
        interval_days: totalDosesNum > 1 ? Number(intervalDays) : null,
        total_doses: Number(totalDoses),
        max_age_days: maxAgeDays.trim() ? Number(maxAgeDays) : null,
        min_interval_days: minIntervalDays.trim() ? Number(minIntervalDays) : null,
        // NIP-USR011 — guideline fields (empty string → NULL at the API).
        eligibility: eligibility.trim() || null,
        contraindications: contraindications.trim() || null,
        doh_guidelines: dohGuidelines.trim() || null,
        source_reference: sourceReference.trim() || null,
      }
      const r = await fetch('/api/vaccines/catalog', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Save failed.')
      toast.success(isEdit ? 'Vaccine updated.' : 'Vaccine created.')
      onSaved()
      onClose()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed.')
      setConfirming(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={submitting}
      size="lg"
      icon={<Syringe />}
      title={isEdit ? 'Edit vaccine' : 'Add new vaccine'}
      subtitle="Catalog + schedule rules follow DOH guidelines. Changes affect schedule computation."
      onSubmit={requestSave}
      bodyClassName="space-y-5"
      footerStart={confirming ? <span className="text-xs text-warn"><strong>Confirm {isEdit ? 'update' : 'creation'}.</strong> Logged in the audit trail; may change schedules and Missed alerts.</span> : null}
      footer={!confirming ? (
        <Button type="submit">{isEdit ? 'Review changes' : 'Review new vaccine'}</Button>
      ) : (
        <>
          <Button variant="secondary" onClick={() => setConfirming(false)} disabled={submitting}>Back</Button>
          <Button onClick={doSave} loading={submitting}>{submitting ? 'Saving…' : `Yes, ${isEdit ? 'update' : 'create'}`}</Button>
        </>
      )}
    >
          {/* Identity */}
          <section className="space-y-3 rounded-xl border border-brand-line bg-brand-ice/30 p-4">
            <SectionTitle>Vaccine identity</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Vaccine name" required>
                <input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="e.g. Pentavalent Vaccine" className={INPUT} required />
              </Field>
              <Field label="Short code (vaccine_type)" required hint="UPPERCASE, max 32 chars">
                <input value={vaccineType} onChange={(e) => setVaccineType(e.target.value.toUpperCase())} placeholder="e.g. PENTA" className={INPUT} maxLength={32} required />
              </Field>
            </div>
            <Field label="Description">
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="e.g. DPT-HepB-Hib 5-in-1 combination" className={`${INPUT} resize-none`} />
            </Field>
          </section>

          {/* Administration details */}
          <section className="space-y-3 rounded-xl border border-brand-line bg-brand-ice/30 p-4">
            <SectionTitle>Administration</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={<><Droplet size={11} className="inline" /> Dose volume</>}>
                <input value={doseVolume} onChange={(e) => setDoseVolume(e.target.value)} placeholder="e.g. 0.5 mL" className={INPUT} />
              </Field>
              <Field label={<><MapPin size={11} className="inline" /> Route</>}>
                <input value={route} onChange={(e) => setRoute(e.target.value)} placeholder="e.g. Intramuscular" className={INPUT} />
              </Field>
              <Field label="Unit (inventory)">
                <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="dose" className={INPUT} />
              </Field>
            </div>
            <Field label={<><Calendar size={11} className="inline" /> Target age (display text)</>}>
              <input value={targetAge} onChange={(e) => setTargetAge(e.target.value)} placeholder="e.g. 6, 10, 14 weeks" className={INPUT} />
            </Field>
          </section>

          {/* Schedule rules — THIS drives due/overdue computation */}
          <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
            <SectionTitle tone="amber">Schedule rules (used by alerts and defaulters)</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={<><Hash size={11} className="inline" /> Total doses</>} required hint="1-10">
                <input type="number" min={1} max={10} value={totalDoses} onChange={(e) => setTotalDoses(e.target.value)} className={INPUT} required />
              </Field>
              <Field label="Minimum age (days)" required hint="Days after birth for dose 1">
                <input type="number" min={0} value={minAgeDays} onChange={(e) => setMinAgeDays(e.target.value)} className={INPUT} required />
              </Field>
              <Field label={`Interval (days)${intervalRequired ? '' : ' — not needed for single-dose'}`} required={intervalRequired} hint="Days between consecutive doses">
                <input
                  type="number"
                  min={1}
                  value={intervalDays}
                  onChange={(e) => setIntervalDays(e.target.value)}
                  disabled={!intervalRequired}
                  placeholder={intervalRequired ? 'e.g. 28' : '—'}
                  className={`${INPUT} ${!intervalRequired ? 'bg-slate-100 text-brand-muted' : ''}`}
                  required={intervalRequired}
                />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Age limit (days)" hint="From this age a dose not yet given is Not eligible, not Missed. Empty = no limit. E.g. BCG 365, Hep-B birth dose 14.">
                <input type="number" min={1} max={3650} value={maxAgeDays} onChange={(e) => setMaxAgeDays(e.target.value)} placeholder="No limit" className={INPUT} />
              </Field>
              <Field label="Minimum interval (days)" hint="Shortest gap after the previous dose when a missed dose is rescheduled. Empty = interval or 28.">
                <input type="number" min={1} max={730} value={minIntervalDays} onChange={(e) => setMinIntervalDays(e.target.value)} placeholder="28" className={INPUT} />
              </Field>
            </div>
          </section>

          {/* NIP-USR011 — DOH Guidelines & Eligibility (optional but recommended)
              Shown to admin for editing; appears as the expandable "Guidelines"
              row in the catalog table, visible to Admin / PHN / RHM / BHW. */}
          <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
            <SectionTitle tone="sky">DOH Guidelines & Eligibility (reference)</SectionTitle>
            <p className="-mt-1 text-xs text-brand-muted">
              Visible to all vaccination staff from the catalog&rsquo;s expandable Guidelines row.
            </p>
            <Field label={<><BookOpen size={11} className="inline" /> Eligibility</>} hint="Who should receive this vaccine (ages, conditions)">
              <textarea value={eligibility} onChange={(e) => setEligibility(e.target.value)} rows={2} placeholder="e.g. All healthy newborns, given at birth or anytime before 12 months of age." className={`${INPUT} resize-none`} />
            </Field>
            <Field label={<><Shield size={11} className="inline" /> Contraindications</>} hint="When NOT to administer">
              <textarea value={contraindications} onChange={(e) => setContraindications(e.target.value)} rows={2} placeholder="e.g. Known immunodeficiency, high-dose steroids, pregnancy." className={`${INPUT} resize-none`} />
            </Field>
            <Field label={<><Info size={11} className="inline" /> DOH guidelines</>} hint="Administration tips, expected reactions, follow-up">
              <textarea value={dohGuidelines} onChange={(e) => setDohGuidelines(e.target.value)} rows={3} placeholder="e.g. Administer 0.05 mL intradermally on the upper outer right arm..." className={`${INPUT} resize-none`} />
            </Field>
            <Field label={<><LinkIcon size={11} className="inline" /> Source URL</>} hint="Link to the DOH source document">
              <input type="url" value={sourceReference} onChange={(e) => setSourceReference(e.target.value)} placeholder="https://doh.gov.ph/national-immunization-program" className={INPUT} />
            </Field>
          </section>

          {/* Error */}
          {formError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
    </Modal>
  )
}

// --- Small subcomponents ---
const INPUT = 'w-full rounded-xl border border-brand-line bg-white px-3.5 py-2.5 text-sm text-brand-navy outline-none transition-colors placeholder:text-brand-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:cursor-not-allowed'

function SectionTitle({ children, tone }: { children: React.ReactNode; tone?: 'amber' | 'sky' }) {
  const color = tone === 'amber' ? 'text-amber-900' : tone === 'sky' ? 'text-sky-900' : 'text-primary/80'
  return <h3 className={`text-[11px] font-bold uppercase tracking-widest ${color}`}>{children}</h3>
}

function Field({ label, required, hint, children }: { label: React.ReactNode; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-muted">
        {label} {required && <span className="text-rose-500">*</span>}
      </div>
      {children}
      {hint && <span className="block text-[10px] text-brand-muted">{hint}</span>}
    </label>
  )
}