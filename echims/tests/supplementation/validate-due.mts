// Run: node --experimental-strip-types tests/supplementation/validate-due.mts
// Checks that the 6–11-month vitamin A dose hands over to the 12–59-month schedule (FIX-GD2-ALERTS).
import assert from 'node:assert/strict'
import { buildSupplementationDue, type ProtocolBand } from '../../lib/supplementation-due.ts'

const snap = { tier: 'ROUTINE', purpose: 'ROUTINE', supplement_type: 'VITAMIN_A', protocol_code: 'MSP_VITA_ROUTINE_6_11', age_min_months: 6, age_max_months: 11, interval_months: 6 }
const infantDose = (date: string) => [{ supplementation_record_id: 6, supplementation_date: date, supplement_id: 9, record_type: 'ADMINISTERED', tier: 'ROUTINE', purpose: 'ROUTINE', protocol_snapshot: snap }]
const band = (code: string, min: number, max: number): ProtocolBand => ({ protocol_code: code, supplement_type: 'VITAMIN_A', tier: 'ROUTINE', purpose: 'ROUTINE', age_min_months: min, age_max_months: max, status: 'ACTIVE' })
const protocols = [band('MSP_VITA_ROUTINE_6_11', 6, 11), band('MSP_VITA_ROUTINE_12_59', 12, 59)]
const birth = '2025-09-01', today = '2026-12-07'

const due = buildSupplementationDue(infantDose('2026-06-07'), birth, 'ACTIVE', today, protocols)[0]
assert.equal(due.status, 'DUE_TODAY'); assert.equal(due.dueDate, '2026-12-07'); assert.equal(due.reference, 'MSP_VITA_ROUTINE_12_59')

const overdue = buildSupplementationDue(infantDose('2026-05-15'), birth, 'ACTIVE', today, protocols)[0]
assert.equal(overdue.status, 'OVERDUE'); assert.equal(overdue.dueDate, '2026-11-15')

// No continuing protocol: unchanged behaviour.
assert.equal(buildSupplementationDue(infantDose('2026-06-07'), birth, 'ACTIVE', today)[0].status, 'REVIEW_REQUIRED')
console.log('supplementation-due: ok')
