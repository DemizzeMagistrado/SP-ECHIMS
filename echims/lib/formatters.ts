// CP-USR001 — Human-readable display formatters for entity IDs.
//
// The DB keeps simple integer PKs (child_id, household_id, guardian_id). The UI
// should show scannable codes like "CH-2026-00047" that encode registration year
// and are zero-padded for consistency. This is a UI-only concern — API parsers
// still accept both plain numbers and formatted codes (see parseId helpers).
//
// Design:
// - formatChildId: prefers registration year, falls back to short format when
//   no year context is available (e.g. legacy data, abstract widgets).
// - formatHouseholdId: prefers the natural household_no (which may already be
//   barangay-coded), falls back to padded surrogate id.
// - formatGuardianId: simple padded code (guardians are not year-scoped).

export function formatChildId(childId: number, yearSource?: string | null): string {
  const padded = String(childId).padStart(5, '0')
  if (!yearSource) return `CH-${padded}`
  const date = new Date(yearSource)
  if (Number.isNaN(date.getTime())) return `CH-${padded}`
  return `CH-${date.getFullYear()}-${padded}`
}

export function formatHouseholdId(householdId: number, householdNo?: string | null): string {
  if (householdNo && householdNo.trim()) return householdNoLabel(householdNo)
  return `HH-${String(householdId).padStart(5, '0')}`
}

/** A stored household number with one "HH" label: numbers that already start with "HH" ("HH-2026-BAG-002")
 *  are shown as stored, others get "HH " in front. Display only; the stored value is unchanged. */
export function householdNoLabel(householdNo: string): string {
  const no = householdNo.trim()
  return /^hh[\s-]/i.test(no) ? no : `HH ${no}`
}

export function formatGuardianId(guardianId: number): string {
  return `G-${String(guardianId).padStart(5, '0')}`
}

// Acronyms stay upper case; any other code is title-cased ("VITAMIN_A" → "Vitamin A").
const SUPPLEMENT_TYPE_LABELS: Record<string, string> = { MNP: 'MNP', LNS_SQ: 'LNS-SQ' }

/** A supplement type code (supplement.supplement_type) as people read it. */
export function supplementTypeLabel(code: string): string {
  return SUPPLEMENT_TYPE_LABELS[code] ?? code.toLowerCase().split('_').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
}