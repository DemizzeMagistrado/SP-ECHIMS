import { childProgramEligibility, manilaDate } from '@/lib/child-program-eligibility'
import { normalizePhMobile } from '@/lib/phone'

export const masterlistFields = [
  'child_first_name', 'child_middle_name', 'child_last_name', 'child_sex', 'child_date_of_birth',
  'child_birth_place', 'barangay_name', 'municipality', 'province', 'household_address',
  'purok', 'household_no', 'is_4ps_member', 'guardian_first_name', 'guardian_middle_name',
  'guardian_last_name', 'guardian_contact_number', 'guardian_relationship',
] as const

export type MasterlistLocation = {
  barangay_id: number
  barangay_name: string
  municipality: string
  province: string
  allowed: boolean
}

export type RosterRow = { rowNumber: number; raw: Record<string, string> }

const key = (value = '') => value.trim().replace(/\s+/g, ' ').toLowerCase()
const clean = (value = '') => /^#(NAME\?|REF!|DIV\/0!|N\/A|VALUE!|NUM!|NULL!|ERROR!)$/i.test(value.trim()) ? '' : value.trim()

function parseCsv(text: string) {
  const rows: string[][] = []
  let field = '', row: string[] = [], quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && c === ',') {
      row.push(field); field = ''
    } else if (!quoted && c === '\n') {
      row.push(field); rows.push(row); row = []; field = ''
    } else if (quoted || c !== '\r') field += c
  }
  if (quoted) throw new Error('The CSV has an unclosed quoted field.')
  if (field || row.length) rows.push([...row, field])
  return rows
}

export function masterlistRaw(input: Record<string, unknown>) {
  return Object.fromEntries(masterlistFields.map(field => [field, typeof input[field] === 'string' ? clean(input[field]) : '']))
}

// Excel saves unformatted date cells as day counts from 1899-12-30. A serial outside the last
// 120 years, or in the future, stays unconverted so validation reports it as not a real date.
function excelSerialDate(value: string, today: string) {
  if (!/^\d{1,6}$/.test(value)) return null
  const date = new Date(Date.UTC(1899, 11, 30) + Number(value) * 86_400_000).toISOString().slice(0, 10)
  const oldest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`
  return date >= oldest && date <= today ? date : null
}

function dob(value: string, today: string) {
  if (/^\d+$/.test(value)) return excelSerialDate(value, today) ?? value
  const slashed = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
  if (!slashed) return value
  const [, month, day, year] = slashed
  return [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-')
}

function rosterName(value: string) {
  const split = value.indexOf(',')
  if (split < 0) return { first: value.trim(), last: '' }
  return { first: value.slice(split + 1).trim(), last: value.slice(0, split).trim() }
}

export function readMasterlist(text: string, filename: string, selected: MasterlistLocation | undefined, today = manilaDate()) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''))
  const header = rows.findIndex(row => row.some(cell => cell.trim()))
  if (header < 0) throw new Error('The CSV has no data.')
  if (key(rows[header][0]) === 'household profile summary') {
    throw new Error('This CSV is a Household Profile Summary. Upload the Consolidation or OPT+ child roster to import individual profiles.')
  }

  const consolidation = rows.findIndex(row => key(row[2]) === 'barangay' && key(row[4]) === 'name of household members' && key(row[9]) === 'date of birth')
  const opt = rows.findIndex(row => key(row[0]) === 'child seq.' && key(row[2]) === 'name of mother or caregiver' && key(row[3]) === "child's full name" && key(row[6]) === 'date of birth')
  const result: RosterRow[] = []
  let outsideAge = 0

  if (consolidation >= 0) {
    let household = { household_no: '', barangay_name: '' }
    for (let index = consolidation + 2; index < rows.length; index++) {
      const row = rows[index].map(clean)
      if (!row[4] && !row[5] && !row[6]) continue
      // A household marker or a new head ends the previous group, even when its location is blank.
      if (row[0] || row[1] || row[2] || /^(?:1\s*-\s*)?head$/i.test(row[7])) {
        household = { household_no: row[1] ?? '', barangay_name: row[2] ?? '' }
      }
      const birth = dob(row[9] ?? '', today)
      const age = childProgramEligibility(birth || null, 'ACTIVE', today)
      if (age.ageScope === 'AGED_OUT') { outsideAge++; continue }
      const reportedYears = /^(\d+)\s+years?/i.exec(row[10] ?? '')
      if (age.ageScope === 'NEEDS_REVIEW' && reportedYears && Number(reportedYears[1]) >= 5) {
        outsideAge++; continue
      }
      if (age.ageScope === 'NEEDS_REVIEW' && !reportedYears && !/\b(?:son|daughter|child)\b/i.test(row[7] ?? '')) continue
      result.push({ rowNumber: index + 1, raw: masterlistRaw({
        ...household, child_last_name: row[4], child_first_name: row[5], child_middle_name: row[6],
        child_date_of_birth: row[9], child_sex: row[11], is_4ps_member: row[16],
      }) })
    }
  } else if (opt >= 0) {
    if (!selected?.allowed) throw new Error('Select the barangay named on the OPT+ roster from your assigned locations.')
    const sourceName = /\bOPT\s+VERSION\s+\d+\s+(.+?)\s+20\d{2}\b/i.exec(filename)?.[1]
    if (sourceName && key(sourceName) !== key(selected.barangay_name)) {
      throw new Error('The barangay in the OPT+ filename differs from the selected barangay.')
    }
    for (let index = opt + 3; index < rows.length; index++) {
      const row = rows[index].map(clean)
      if (!row[3]) continue
      const child = rosterName(row[3])
      const guardian = rosterName(row[2] ?? '')
      const location = row[1] ?? ''
      const birth = dob(row[6] ?? '', today)
      if (childProgramEligibility(birth || null, 'ACTIVE', today).ageScope === 'AGED_OUT') { outsideAge++; continue }
      result.push({ rowNumber: index + 1, raw: masterlistRaw({
        child_first_name: child.first, child_last_name: child.last, child_sex: row[5], child_date_of_birth: row[6],
        barangay_name: selected.barangay_name, municipality: selected.municipality, province: selected.province,
        purok: location, guardian_first_name: guardian.first, guardian_last_name: guardian.last,
      }) })
    }
  } else {
    const headers = rows[header].map(key)
    if (!headers.some(value => value === 'child_first_name' || value === 'child_last_name')) {
      throw new Error('Use the eCHIMS template, the Household Profiling Consolidation roster, or the OPT+ Clean&Update roster.')
    }
    for (let index = header + 1; index < rows.length; index++) {
      if (!rows[index].some(cell => cell.trim())) continue
      const entries = headers.map((name, column) => [name, rows[index][column]])
      result.push({ rowNumber: index + 1, raw: masterlistRaw(Object.fromEntries(entries)) })
    }
  }

  return { rows: result, outsideAge }
}

/** Warnings a person confirms by name. Each message starts with its prefix, so the review screen can tell them from errors. */
export const REVIEW_WARNINGS = ['barangay', 'household_no'] as const
export type ReviewWarning = typeof REVIEW_WARNINGS[number]
export const DEFAULTED_BARANGAY = 'Barangay was blank.'
export const INCOMPLETE_HOUSEHOLD = 'Household number'

export function reviewWarning(message: string): ReviewWarning | null {
  return message.startsWith(DEFAULTED_BARANGAY) ? 'barangay' : message.startsWith(INCOMPLETE_HOUSEHOLD) ? 'household_no' : null
}

/** Blank, or no non-zero digit after the last separator ("202502-", "202502 -", "202502-0"). */
export function householdNoIncomplete(value: string) {
  const separator = Math.max(value.lastIndexOf('-'), value.lastIndexOf('/'))
  return !/[1-9]/.test(separator < 0 ? value : value.slice(separator + 1))
}

/**
 * `errors` block the row (ERROR). `warnings` alone mean the row needs a person to confirm it
 * (PENDING) before it can be imported. `fallback` is the barangay a blank barangay defaults to:
 * the one chosen in the upload form, or the one a row was already defaulted to.
 */
export function validateMasterlistRow(
  raw: Record<string, string>, locations: MasterlistLocation[], fallback?: MasterlistLocation, today = manilaDate(),
) {
  const errors: string[] = []
  const warnings: { code: ReviewWarning; message: string }[] = []
  let location: MasterlistLocation | null = null
  if (!raw.barangay_name) {
    const assigned = locations.filter(item => item.allowed)
    location = fallback?.allowed ? fallback : assigned.length === 1 ? assigned[0] : null
    if (location) warnings.push({ code: 'barangay', message: `${DEFAULTED_BARANGAY} Set to ${location.barangay_name}. Confirm it before importing.` })
    else errors.push('Barangay is missing. Enter the child’s barangay, or choose it in the upload form and upload again.')
  } else {
    const matchingLocations = locations.filter(item =>
      key(item.barangay_name) === key(raw.barangay_name)
      && (!raw.municipality || key(item.municipality) === key(raw.municipality))
      && (!raw.province || key(item.province) === key(raw.province)))
    location = matchingLocations.length === 1 ? matchingLocations[0] : null
    if (matchingLocations.length > 1) errors.push(`Barangay “${raw.barangay_name}” exists in more than one municipality. Enter the municipality and province.`)
    else if (!location) errors.push(`Barangay “${raw.barangay_name}” was not found. Check the spelling.`)
  }
  if (location && !location.allowed) errors.push('Barangay is outside your assignment.')

  if (!raw.child_first_name) errors.push('First name is missing. Enter the child’s first name.')
  if (!raw.child_last_name) errors.push('Last name is missing. Enter the child’s last name.')
  const sex = key(raw.child_sex).replace(/^[mf]\s*-\s*/, '')
  const normalizedSex = sex === 'm' || sex === 'male' ? 'MALE' : sex === 'f' || sex === 'female' ? 'FEMALE' : ''
  if (!raw.child_sex) errors.push('Sex is missing. Enter M or F.')
  else if (!normalizedSex) errors.push(`Sex “${raw.child_sex}” is not recognized. Enter M or F.`)

  const birth = dob(raw.child_date_of_birth, today)
  const age = childProgramEligibility(birth || null, 'ACTIVE', today)
  if (!raw.child_date_of_birth) errors.push('Date of birth is missing. Enter it as YYYY-MM-DD.')
  else if (/^\d+$/.test(birth)) errors.push(`Date of birth ${birth} is not a real date. Enter it as YYYY-MM-DD.`)
  else if (age.ageScope === 'NEEDS_REVIEW') {
    errors.push(/^\d{4}-\d{2}-\d{2}$/.test(birth) && birth > today
      ? 'Date of birth is in the future. Check the year.'
      : `Date of birth “${raw.child_date_of_birth}” is not a valid date. Enter it as YYYY-MM-DD.`)
  }
  if (age.ageScope === 'AGED_OUT') errors.push(`Child is 5 years or older (born ${birth}). Only children 0–59 months old can be imported.`)

  // The import links households by number, so an incomplete one is dropped from normalized:
  // the child can then never match or merge into a wrong household. Missing numbers are not guessed.
  const householdIncomplete = householdNoIncomplete(raw.household_no)
  if (householdIncomplete) {
    warnings.push({
      code: 'household_no',
      message: raw.household_no
        ? `${INCOMPLETE_HOUSEHOLD} “${raw.household_no}” is incomplete. Enter the full number (for example 202502-192), or import this child without a household.`
        : `${INCOMPLETE_HOUSEHOLD} is missing. Enter it, or import this child without a household.`,
    })
  }

  const mobile = raw.guardian_contact_number ? normalizePhMobile(raw.guardian_contact_number) : ''
  const fourPs = key(raw.is_4ps_member)
  return {
    errors,
    warnings,
    location,
    normalized: {
      ...raw,
      // A defaulted barangay is written to normalized only; raw keeps the blank from the file.
      ...(!raw.barangay_name && location
        ? { barangay_name: location.barangay_name, municipality: location.municipality, province: location.province }
        : {}),
      household_no: householdIncomplete ? '' : raw.household_no,
      child_address: raw.household_address || raw.purok,
      child_date_of_birth: birth,
      child_sex: normalizedSex,
      guardian_contact_number: mobile || '',
      is_4ps_member: ['1', 'yes', 'true'].includes(fourPs) ? 'true' : ['0', 'no', 'false'].includes(fourPs) ? 'false' : '',
      barangay_id: location?.allowed ? String(location.barangay_id) : '',
    },
  }
}

/** Warnings a confirmation did not name; a row is confirmable only when this is empty. */
export function unacceptedWarnings(warnings: { code: ReviewWarning; message: string }[], accept: readonly ReviewWarning[]) {
  return warnings.filter(warning => !accept.includes(warning.code))
}

/** Staging status and stored messages for a validated row. */
export function stagingStatus(result: { errors: string[]; warnings: { message: string }[] }) {
  return {
    status: result.errors.length ? 'ERROR' : result.warnings.length ? 'PENDING' : 'VALID',
    errors: [...result.errors, ...result.warnings.map(warning => warning.message)],
  } as const
}
