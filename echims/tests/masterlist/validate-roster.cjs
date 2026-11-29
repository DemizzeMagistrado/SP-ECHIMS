// Self-check: node tests/masterlist/validate-roster.cjs
// Masterlist row validation: Excel serial dates, blank barangays, household numbers, and the row messages.
// "today" is fixed so the age checks do not depend on the real date.
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, like tests/child-archive */
const fs = require('node:fs'); const assert = require('node:assert/strict'); const path = require('node:path');
const ts = require(process.env.ECHIMS_TYPESCRIPT || 'typescript');

// Transpile lib/*.ts on demand and resolve the "@/lib/..." alias the way tsconfig does.
const lib = path.join(__dirname, '../../lib');
const cache = {};
function load(name) {
  if (cache[name]) return cache[name].exports;
  const source = fs.readFileSync(path.join(lib, `${name}.ts`), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
  assert.equal((compiled.diagnostics || []).length, 0, `${name}.ts transpiles`);
  const mod = cache[name] = { exports: {} };
  const localRequire = id => id.startsWith('@/lib/') ? load(id.slice('@/lib/'.length)) : require(id);
  new Function('module', 'exports', 'require', compiled.outputText)(mod, mod.exports, localRequire);
  return mod.exports;
}
const { validateMasterlistRow, stagingStatus, readMasterlist, masterlistRaw, householdNoIncomplete, uploadSelection, preselectedBarangay } = load('masterlist-roster');

const TODAY = '2026-11-26';
const BIBIRAO = { barangay_id: 7, barangay_name: 'BIBIRAO', municipality: 'Daet', province: 'Camarines Norte', allowed: true };
const OTHER = { barangay_id: 8, barangay_name: 'GAHONON', municipality: 'Daet', province: 'Camarines Norte', allowed: true };
const OUTSIDE = { barangay_id: 9, barangay_name: 'LAG-ON', municipality: 'Daet', province: 'Camarines Norte', allowed: false };
const serial = iso => String((Date.parse(iso) - Date.UTC(1899, 11, 30)) / 86_400_000);
const row = overrides => masterlistRaw({
  child_first_name: 'Ana', child_last_name: 'Reyes', child_sex: 'F', child_date_of_birth: '2023-05-10', barangay_name: 'BIBIRAO',
  household_no: '202502-192', ...overrides,
});
const check = (overrides, locations = [BIBIRAO, OUTSIDE], selected, checkHousehold = true) => {
  const result = validateMasterlistRow(row(overrides), locations, selected, TODAY, checkHousehold);
  return { ...result, ...stagingStatus(result) };
};

// Excel serial dates convert into normalized; raw keeps the file's value.
let r = check({ child_date_of_birth: '44737' });
assert.equal(r.normalized.child_date_of_birth, '2022-06-25'); assert.equal(r.status, 'VALID'); assert.deepEqual(r.errors, []);
r = check({ child_date_of_birth: '45292' });
assert.equal(r.normalized.child_date_of_birth, '2024-01-01'); assert.equal(r.status, 'VALID');
assert.equal(validateMasterlistRow(row({ child_date_of_birth: '44737' }), [BIBIRAO], undefined, TODAY).normalized.child_date_of_birth, '2022-06-25');
assert.equal(row({ child_date_of_birth: '44737' }).child_date_of_birth, '44737');

// Implausible serials (more than 120 years ago, or in the future) are refused clearly.
for (const value of ['123', '99999']) {
  r = check({ child_date_of_birth: value });
  assert.equal(r.status, 'ERROR');
  assert.deepEqual(r.errors, [`Date of birth ${value} is not a real date. Enter it as YYYY-MM-DD.`]);
}
// Non-numeric invalid dates still fail.
r = check({ child_date_of_birth: 'June 2022' });
assert.deepEqual(r.errors, ['Date of birth “June 2022” is not a valid date. Enter it as YYYY-MM-DD.']);
assert.deepEqual(check({ child_date_of_birth: '' }).errors, ['Date of birth is missing. Enter it as YYYY-MM-DD.']);
assert.deepEqual(check({ child_date_of_birth: '2027-01-01' }).errors, ['Date of birth is in the future. Check the year.']);

// Age boundary after conversion: 59 months passes, exactly 60 months (5 years) fails.
for (const value of ['2021-12-26', serial('2021-12-26')]) assert.equal(check({ child_date_of_birth: value }).status, 'VALID', `59 months: ${value}`);
for (const value of ['2021-11-26', serial('2021-11-26'), serial('2020-03-01')]) {
  r = check({ child_date_of_birth: value });
  assert.equal(r.status, 'ERROR', `60+ months: ${value}`);
  assert.match(r.errors[0], /^Child is 5 years or older \(born \d{4}-\d{2}-\d{2}\)\. Only children 0–59 months old can be imported\.$/);
}

// Valid ISO dates are unchanged; slash dates still convert.
assert.equal(check({ child_date_of_birth: '2023-05-10' }).normalized.child_date_of_birth, '2023-05-10');
assert.equal(check({ child_date_of_birth: '5/10/2023' }).normalized.child_date_of_birth, '2023-05-10');

// Blank barangay: the upload-form selection is used and the row is VALID; without one it is an error.
const MISSING_BARANGAY = ['Barangay is missing. Select a barangay in the upload form.'];
r = check({ barangay_name: '' }, [BIBIRAO, OTHER], OTHER);
assert.equal(r.status, 'VALID'); assert.deepEqual(r.errors, []);
assert.equal(r.normalized.barangay_name, 'GAHONON'); assert.equal(r.normalized.barangay_id, '8'); assert.equal(r.location.barangay_id, 8);
assert.equal(r.normalized.municipality, 'Daet');
assert.equal(row({ barangay_name: '' }).barangay_name, '', 'raw keeps the blank');
r = check({ barangay_name: '' }, [BIBIRAO, OTHER]);
assert.equal(r.status, 'ERROR'); assert.deepEqual(r.errors, MISSING_BARANGAY);
// No selection is an error even with a single assignment (the form preselects it instead).
assert.deepEqual(check({ barangay_name: '' }, [BIBIRAO]).errors, MISSING_BARANGAY);
assert.deepEqual(check({ barangay_name: '' }, [BIBIRAO, OTHER], OUTSIDE).errors, MISSING_BARANGAY, 'an unassigned selection is not used');
// A filled-in barangay ignores the selection.
assert.equal(check({ barangay_name: 'BIBIRAO' }, [BIBIRAO, OTHER], OTHER).normalized.barangay_id, '7');
// The upload form preselects a single assignment; several (or none) mean the user picks.
assert.equal(preselectedBarangay([BIBIRAO]), '7');
assert.equal(preselectedBarangay([BIBIRAO, OTHER]), '');
assert.equal(preselectedBarangay([]), '');
// The server resolves the posted selection: blank is none, outside the assignment is rejected (null).
assert.equal(uploadSelection([BIBIRAO, OUTSIDE], null), undefined);
assert.equal(uploadSelection([BIBIRAO, OUTSIDE], ''), undefined);
assert.equal(uploadSelection([BIBIRAO, OUTSIDE], '7'), BIBIRAO);
assert.equal(uploadSelection([BIBIRAO, OUTSIDE], '9'), null, 'outside the assignment');
assert.equal(uploadSelection([BIBIRAO, OUTSIDE], '999'), null, 'unknown barangay');

// Missing data stays an error, with a message that says what to enter.
assert.deepEqual(check({ child_sex: '' }).errors, ['Sex is missing. Enter M or F.']);
assert.deepEqual(check({ child_sex: 'X' }).errors, ['Sex “X” is not recognized. Enter M or F.']);
assert.deepEqual(check({ child_first_name: '' }).errors, ['First name is missing. Enter the child’s first name.']);
assert.deepEqual(check({ child_last_name: '' }).errors, ['Last name is missing. Enter the child’s last name.']);
assert.deepEqual(check({ barangay_name: 'BIBIRAOO' }).errors, ['Barangay “BIBIRAOO” was not found. Check the spelling.']);

// Household number: blank or cut off at its separator stays VALID, cleared in normalized and marked no_household.
for (const value of ['202502-', '202502 -', '202502-0', '202502-000', '', 'N/A']) {
  assert.equal(householdNoIncomplete(value), true, `incomplete: "${value}"`);
  r = check({ household_no: value });
  assert.equal(r.status, 'VALID', `VALID: "${value}"`); assert.deepEqual(r.errors, []);
  assert.equal(r.normalized.household_no, '', 'never matched or merged on import');
  assert.equal(r.normalized.no_household, 'true');
}
assert.equal(row({ household_no: '202502-' }).household_no, '202502-', 'raw keeps the file value');
for (const value of ['202502-192', '202502-010', '202502-635', '192']) {
  assert.equal(householdNoIncomplete(value), false, `complete: "${value}"`);
  r = check({ household_no: value });
  assert.equal(r.status, 'VALID'); assert.equal(r.normalized.household_no, value); assert.equal(r.normalized.no_household, '');
}
// Other errors still decide the status; the household mark rides along.
r = check({ household_no: '202502-', child_sex: '' });
assert.equal(r.status, 'ERROR'); assert.deepEqual(r.errors, ['Sex is missing. Enter M or F.']); assert.equal(r.normalized.no_household, 'true');
// With the check off (OPT+), a blank number is not marked.
r = check({ household_no: '' }, undefined, undefined, false);
assert.equal(r.status, 'VALID'); assert.equal(r.normalized.no_household, ''); assert.equal(r.normalized.household_no, '');

// End to end through the CSV reader (eCHIMS template): the serial stays in raw.
const csv = 'child_first_name,child_last_name,child_sex,child_date_of_birth,barangay_name,household_no\nAna,Reyes,F,44737,,202502-\n';
let read = readMasterlist(csv, 'template.csv', undefined, TODAY);
assert.equal(read.format, 'template'); assert.equal(read.rows[0].raw.child_date_of_birth, '44737');
r = validateMasterlistRow(read.rows[0].raw, [BIBIRAO, OTHER], OTHER, TODAY, read.format !== 'opt');
assert.equal(stagingStatus(r).status, 'VALID'); assert.equal(r.normalized.child_date_of_birth, '2022-06-25');
assert.equal(r.normalized.barangay_id, '8'); assert.equal(r.normalized.no_household, 'true');

// OPT+ roster: no household column, so its blank numbers are not marked.
const opt = [
  'Child Seq.,Location,Name of Mother or Caregiver,Child\'s Full Name,,Sex,Date of Birth',
  ',,,,,,', ',,,,,,',
  '1,Purok 1,"Cruz, Maria","Cruz, Ana",,F,2023-05-10',
].join('\n');
read = readMasterlist(opt, 'roster.csv', BIBIRAO, TODAY);
assert.equal(read.format, 'opt'); assert.equal(read.rows.length, 1);
r = validateMasterlistRow(read.rows[0].raw, [BIBIRAO], BIBIRAO, TODAY, read.format !== 'opt');
assert.equal(stagingStatus(r).status, 'VALID'); assert.equal(r.normalized.no_household, '');

console.log('PASS: masterlist serial dates, blank barangays, household numbers and row messages.');
