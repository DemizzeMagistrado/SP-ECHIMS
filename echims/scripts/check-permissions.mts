// Self-check: node --experimental-strip-types scripts/check-permissions.mts
// The one role matrix (lib/echims-data) and everything derived from it (sidebar, page access,
// auth-layer permissions) match the NIP-REV01 decisions in docs/permissions.md.
import assert from 'node:assert/strict'
import { canAccess, canPerform, roleModules, ROLE_NAME } from '../lib/echims-data.ts'
// lib/auth/permissions.ts maps 'vaccination.create' etc. to these (module, action) pairs.
const hasPermission = (code: keyof typeof ROLE_NAME, p: 'vaccination.create' | 'users.manage') =>
  canPerform(ROLE_NAME[code], p === 'vaccination.create' ? 'Vaccination' : 'User Management', p === 'vaccination.create' ? 'create' : 'edit')

const PHN = 'Public Health Nurse', RHM = 'Rural Health Midwife', BHW = 'Barangay Health Worker', BNS = 'Barangay Nutrition Scholar'

// Sidebar
assert.ok(roleModules.Administrator.includes('User Management'))
assert.ok(roleModules[RHM].includes('Inventory'), 'RHM sees Inventory')
assert.ok(!roleModules[BHW].includes('Inventory') && !roleModules[BNS].includes('Inventory'), 'no Inventory for BHW / BNS')
assert.ok(roleModules[BHW].includes('Supplementation'), 'BHW sees Supplementation')
assert.ok(roleModules[PHN].includes('Health Activities'))
for (const r of [PHN, RHM, BHW, BNS] as const) assert.ok(!roleModules[r].includes('User Management'))

// Masterlist upload: PHN, RHM and BHW (RHM / BHW: assigned barangays, enforced in the database); never BNS.
// The Administrator only views the saved batch results (no upload, staging or import).
// (The upload is a popup in Children now; the role rule is the 'Masterlist Upload' permission.)
for (const r of [PHN, RHM, BHW] as const) assert.ok(canPerform(r, 'Masterlist Upload', 'create'), `${r} masterlist`)
assert.ok(canPerform('Administrator', 'Masterlist Upload', 'view'), 'Administrator views masterlist results')
for (const a of ['create', 'edit'] as const) assert.ok(!canPerform('Administrator', 'Masterlist Upload', a), `Administrator masterlist ${a}`)
assert.ok(!canPerform(BNS, 'Masterlist Upload', 'view'), 'BNS masterlist')

// Administrator: views every sidebar module, but records, registers, reviews and decides nothing
assert.ok(['Dashboard', 'Health Activities', 'Child Profiling', 'Vaccination', 'Nutritional Assessment', 'Supplementation', 'Inventory', 'Alerts', 'Reports', 'Settings'].every((m) => roleModules.Administrator.includes(m)))
for (const [m, a] of [['Child Profiling', 'create'], ['Child Profiling', 'edit'], ['Vaccination', 'create'], ['Vaccination', 'approve'], ['Vaccination Schedule', 'approve'], ['Vaccine Batch Requests', 'approve'], ['Nutritional Assessment', 'create'], ['Supplementation', 'create'], ['Inventory', 'create'], ['Inventory', 'approve'], ['Stock Allocation', 'create'], ['Inventory Transactions', 'create'], ['Health Activities', 'create'], ['Health Activities', 'approve'], ['Reports', 'create'], ['Reports', 'approve']] as const)
  assert.ok(!canPerform('Administrator', m, a), `Administrator ${m} ${a}`)
assert.ok(canPerform('Administrator', 'NIP Catalog', 'edit') && canPerform('Administrator', 'Alerts', 'edit'))
// Vaccination: the Administrator views but does not export CSV; the PHN still does.
assert.ok(canPerform('Administrator', 'Vaccination', 'view') && !canPerform('Administrator', 'Vaccination', 'export'), 'Administrator vaccination export')

// Vaccination: PHN never creates; RHM / BHW record
assert.ok(!canPerform(PHN, 'Vaccination', 'create') && canPerform(PHN, 'Vaccination', 'approve'))
assert.ok(canPerform(RHM, 'Vaccination', 'create') && canPerform(BHW, 'Vaccination', 'create'))
assert.ok(!hasPermission('PHN', 'vaccination.create') && hasPermission('BHW', 'vaccination.create'))

// Inventory: RHM views, requests and logs usage; no receiving / allocation
// (INV-REV01: one /inventory page; each section shows when its module allows 'view'.)
assert.ok(canAccess(RHM, '/inventory') && canPerform(RHM, 'Inventory Transactions', 'view') && canPerform(RHM, 'Vaccine Batch Requests', 'view'))
assert.ok(!canPerform(RHM, 'Stock Allocation', 'view') && !canPerform(RHM, 'Batch Trace', 'view') && !canPerform(RHM, 'Inventory', 'create'))
assert.ok(canPerform(RHM, 'Inventory', 'request') && canPerform(RHM, 'Inventory Transactions', 'create'))
assert.ok(!canPerform(BHW, 'Vaccine Batch Requests', 'view') && !canAccess(BHW, '/inventory'))

// Vaccines tab for every Vaccination role
for (const r of [PHN, RHM, BHW] as const) assert.ok(canAccess(r, '/vaccination/vaccines'))
assert.ok(!canAccess(BNS, '/vaccination/records'))

// Role codes ↔ names
assert.equal(ROLE_NAME.PHN, PHN)
assert.ok(hasPermission('Administrator', 'users.manage') && !hasPermission('PHN', 'users.manage'))
console.log('permissions ok')
