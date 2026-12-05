# Role permissions (NIP-REV01)

One source of truth: the role → module → actions matrix `rolePermissions` in `lib/echims-data.ts`.
Everything else is derived from it:

| Consumer | Derived how |
|---|---|
| Sidebar (`roleModules`) | Sidebar modules the role can `view` (fixed display order) |
| Page access (`canAccess`, `components/auth/route-gate.tsx`) | Route → guarding module (`ROUTE_MODULES`, most specific prefix wins) → `view`. Pages outside the matrix render as before. |
| Buttons (`canPerform(role, module, action)`) | Direct |
| Auth layer (`lib/auth/permissions.ts` `hasPermission(roleCode, 'vaccination.create')`) | Each permission name maps to one (module, action) of the matrix |
| API routes | `canPerform` (or `lib/auth/route-role.ts` `roleAllowed`) with the role from `get_my_profile` |
| Database | RLS and SECURITY DEFINER functions enforce the same rules, plus barangay / RHU scope |

Role codes ↔ names: `ROLE_NAME` / `ROLE_CODE` / `toUserRole()` in `lib/echims-data.ts`
(Administrator · PHN = Public Health Nurse · RHM = Rural Health Midwife · BHW = Barangay Health
Worker · BNS = Barangay Nutrition Scholar). Self-check: `node --experimental-strip-types scripts/check-permissions.mts`.

Sources: manuscript Use Case Diagram (Fig. 14), DFD, User Stories 4.3.9, and the NIP-REV01 decisions.

## Matrix

V view · C create · E edit · A approve / review / decide · X export · R request. (Administrator: see "Administrator (2026-12-02)" below.) Earlier text: Administrator had every action on every module.

| Module | PHN | RHM | BHW | BNS |
|---|---|---|---|---|
| Dashboard | V | V | V | V |
| User Management (accounts, barangay assignment) | — | — | — | — |
| Child Profiling (children, guardians, households) | V C E X | V C E A | V C E | V |
| Geospatial (Map) | V X | V | V | V |
| Masterlist Upload | V C E | V C E (assigned barangays) | V C E (assigned barangays) | — |
| Vaccination (records) | V E A X — **no create** | V C E | V C E (own unapproved, RLS) | — |
| Vaccination Schedule (due list, requests, SMS reminders) | V A X | V R | V R | — |
| NIP Catalog / Vaccines tab | V (+ companion medicines, batch format) | V | V | — |
| Vaccine Batch Requests | V A | V C | — | — |
| Nutritional Assessment | V X (monitor) | V E (confirm admissions) | — | V C E X |
| Supplementation | V C X (supply plans, compliance) | V C E | **V C (record administration)** | V C E |
| Inventory (stock) | V C E A X (receive, decide stock requests) | V R (assigned barangays) | — | — |
| Stock Allocation | V C E A | — | — | — |
| Inventory Transactions (usage log) | V X | V C (log usage) | — | — |
| Batch Trace | V | — | — | — |
| Health Activities | V A (review requests) | V C E | V C E (as is, ACT-REV01) | V C E (as is, ACT-REV01) |
| Alerts | V | V | V | V |
| Reports | V C X A (validate) | V C X | V X: **approved** Child / Household / Vaccination / Supplementation reports of own barangay(s), print / download | V X (nutrition) |
| Settings | V E | V E | V E (Profile, Security only) | V E |

Administrator only: alert rules, vaccine add / edit / deactivate, account approval, barangay
assignment. Settings for every role: Profile (profile, workplace, sign-out; read-only), Notifications (which sources show in the bell; `user_notification_preference`, own row only) and Security (change password with the current password, sign out of other devices, last sign-in). The Organization tab and the unsaved Notifications and Security controls were removed on 2026-12-02.

## Mismatches found and how they were resolved

| # | Mismatch | Resolution |
|---|---|---|
| 1 | Two matrices: `echims-data.ts` (UI) and `lib/auth/permissions.ts` (auth layer) listed permissions separately; e.g. permissions.ts still gave PHN `vaccination.create`. | `permissions.ts` now derives every permission from the one matrix; PHN has no `vaccination.create`. |
| 2 | `canAccess` existed but was never used: any page opened by URL regardless of role. | `RouteGate` in the dashboard layout shows "Not available for your role"; `canAccess` resolves the specific module (e.g. `/inventory/batch-requests` → Vaccine Batch Requests, `/masterlist-upload` → Masterlist Upload). |
| 3 | Sidebar list (`roleModules`) was maintained by hand and disagreed with the matrix (PHN had Health Activities in the sidebar but nothing in the matrix; BHW had Inventory in the matrix but not the sidebar). | `roleModules` is derived. Health Activities added for PHN (view, review). |
| 4 | Masterlist Import tab shown to BHW and BNS (API refused them); RHM given access by migration 05. | PHN / Admin only (migration 09); RHM restored for its assigned barangays on 2026-12-02 (security_corrections); BHW the same on 2026-12-02 (bhw_masterlist). BNS never. Administrator: upload results only (view) from 2026-12-05; see "Administrator (2026-12-05)". |
| 5 | RHM had no Inventory module; `/inventory/batch-requests` was routed through Vaccination. | RHM: Inventory view + request, usage log; tabs Stock Overview, Usage Log, Replenishment, Batch Requests. Allocation and Batch Trace tabs hidden. Batch Requests mapped to its own permission; the extra "Batch requests" shortcut on Vaccination › Records removed. |
| 6 | BHW / BNS had Inventory view in the matrix and the inventory APIs answered any signed-in role. | BHW / BNS removed; `/api/inventory` and `/api/inventory/stock-overview` return 403 without Inventory view. |
| 7 | RLS let a PHN insert vaccination records (FOR ALL policy) though the APIs refuse. | Migration 12 splits the PHN policy into select / update / delete. |
| 8 | PHN matrix said "Inventory Transactions: create" but only the RHM can log usage (`inv_log_usage`). | PHN: view / export. |
| 9 | RHM matrix said "Nutritional Assessment: create" but the API lets only BNS record assessments (the child profile showed a button that failed). | RHM: view / edit (confirm admissions). PHN: view / export (monitor). |
| 10 | BHW had no Supplementation although `msp_record_supplementation` already allows assigned BHW, and panel feedback asks for it. | BHW: Supplementation view + record administration (the existing form with the eligibility check). |
| 11 | BHW Settings showed Organization and Notifications. | Superseded 2026-12-02: Settings has no tabs (profile, workplace, sign-out) for every role. |
| 12 | Unused `SMS` module / `/sms` route in the matrix. | Removed. SMS reminders are actions on Vaccination › Schedule; history in Alerts. |

| 13 | BHW Reports in the matrix, but the database refused BHW (`list_generated_reports`), so the page errored. | Decision (manuscript "View Approved Reports", barangay-level for BHWs): migration 13. BHW sees VALIDATED reports for modules CHILD, HOUSEHOLD, VACCINATION, SUPPLEMENTATION whose barangays are all theirs; open and print / download. No preview / generate / save / validate, no nutrition or inventory, no other barangays. The Reports page shows only "Approved Reports" for BHW (no Report Preview tab) and "No approved reports for your barangay yet" when empty. RHM, BNS, PHN, Admin unchanged (same totals and report IDs before and after). |

### Still open

| # | Item | Needed |
|---|---|---|
| B | Supplementation "create" covers both recording an administration and registering a supply plan at module level; the API separates them (`record` for RHM/BHW/BNS, `stock` / plans for PHN/RHM). | None for now; noted so the matrix is not read as "PHN records administrations". |

## Manuscript parts to update (BHW Supplementation)

- **Use Case Diagram (Fig. 14):** add the BHW → "Record supplementation administration" use case
  (and "View supplementation history"), like the existing RHM / BNS links.
- **DFD:** add the data flow from BHW to the Supplementation process (administration record, with
  the eligibility check) and from the process to the supplementation records store.
- **User Stories 4.3.9:** add "As a BHW, I want to record a child's supplementation (with an
  eligibility check) so that doses given during home visits are captured."
- Also reflect: PHN does not record vaccinations; RHM has Inventory (view assigned barangays, log
  usage, request stock / batches); masterlist upload is the PHN, and the RHM and BHW for their assigned barangays
  (the Administrator views upload results only, from 2026-12-05).

## RBAC audit decisions (2026-12-01)

Findings from the 2026-11-29 RBAC audit (H = high, M = medium, L = low). Security fixes stay in
scope: cross-RHU and cross-barangay access, `anon` grants and direct writes that skip the RPCs.

| Finding | Decision |
|---|---|
| M4: PHN registers and edits children | **Allowed.** The PHN keeps it; the manuscript will be updated. Removed from the fix list. |
| M2: `/api/inventory/transactions` without a role check | Documented exception (BHW/BNS read their barangay's ledger). |
| M3: BNS writes child, household and profile rows directly | Documented exception. |
| M5: PHN can delete vaccination records in the RHU | Documented exception. |
| M6: PHN inserts or deletes general alerts | Documented exception. |
| M7: PHN reads the staff and assignments of every RHU | Documented exception. |
| M8: PHN writes `vaccination_setting` and `vaccine_companion_item` | Documented exception. |
| M9: BHW records supplementation | Documented exception (see "Manuscript parts to update"). |
| L5: BNS requests health activities; BHW views approved reports | Documented exception. |
| M10: Administrator writes program data | Documented exception (assignments, catalogs, alert rules, corrections). Masterlist import removed from the exception on 2026-12-05 (app and API now; database once `admin_no_masterlist` is applied). |

Account administration is Administrator-only (profile edit, status, workplace, delete), checked
by the API and the database; see `supabase/proposals/account_permissions`,
`workplace_assignment` and `deleted_accounts`.

## Security corrections and Administrator (2026-12-02)

Applied: `inventory_rhu_scoped_policies` (H1/H2), `guardian_scoped_policies` (H3), `security_corrections`.

| Item | Rule now |
|---|---|
| Inventory / stock ledger | PHN: own RHU only. Ledger writes only through the functions (RHM `inv_log_usage`, PHN receive/allocate/decide). |
| Guardians | Visible when one of the guardian's children is in the user's scope. BNS does not create guardians (L6). |
| Masterlist | PHN, RHM and BHW (assigned barangays only; `bhw_masterlist`, live 20261202123410). Not BNS. Administrator: upload results only from 2026-12-05 (see below). |
| Stock requests | No direct inserts; RHM requests through `inv_request_vaccine_batch`, `inv_create_replenishment`, `request_supplement_stock`; PHN reads and decides in its RHU. |
| SMS log | RHM, BHW (assigned barangays), PHN, Administrator. Not BNS. Sending: RHM and BHW only. |
| Vaccine audit log, alert rules | Administrator only; everyone gets the active inventory thresholds through `inventory_alert_thresholds()`. |
| BHW / BNS inventory (L4) | Supplement items only (batches and ledger), for supplementation recording. No vaccine stock. |
| Administrator (B9, revised 2026-12-02) | Views every module. Actions: accounts (approve / decline, roles, RHU and barangay assignments, activate / deactivate / suspend, delete with references kept), vaccine and supplement catalog, alert rules and configuration audit. Masterlist: upload results only (2026-12-05). Reports and SMS view only. No Vaccination CSV export (2026-12-05). No child registration or edits (child corrections removed), no recording, reviewing, stock-in, allocation, usage or stock / batch decisions, no activity requests or review, no report generation or validation. The UI and API routes refuse these; the database keeps the documented M10 access. |
| PHN health activities | Reviews requests only; does not create them (UI and `/api/health-activities` POST). |

## Administrator (2026-12-05)

| Change | App / API | Database |
|---|---|---|
| No masterlist upload, staging or import | Upload button and wizard hidden; `/api/masterlist/upload`, `/staging`, `/import` (and `/profile`) refuse the Administrator (`masterlistAccess('manage')` needs Masterlist Upload create). | `mlu_can_manage()` = PHN, RHM, BHW: `supabase/proposals/admin_no_masterlist.PROPOSED.sql` (not applied yet; known issue 17). |
| Masterlist results stay view-only | Dashboard card "Latest masterlist upload" opens a read-only list of saved batches (file, date, status, counts); `/api/masterlist/batches` GET allows Masterlist Upload view. No staging rows. | Same proposal: new `mlu_can_view_batch()` = `is_admin()` OR `mlu_can_read_batch()`, used only by the two batch SELECT policies. The import still checks `mlu_can_read_batch()`, so the Administrator cannot import through it. |
| No Vaccination CSV export | Matrix: Vaccination view only, so `/api/vaccination/records` returns `can_export: false` and the Export CSV button is hidden. There is no vaccination export route (the button only showed "coming in a later update"). | — |

Export, download and print controls the Administrator still sees (unchanged):

| Page | Control | Also seen by |
|---|---|---|
| Inventory › Batch trace | Export CSV (batch trace) | PHN |
| Nutritional Assessment › Summary / list | Print summary, Print list (Nutritional Assessment export) | PHN, BNS |
| Child Profiling › child profile | Print | everyone who opens a profile |
| Child profile › Immunization history | Print | everyone who opens a profile |

Reports: the Administrator gets no Print / Save PDF or Download buttons (hidden for the role; the export route requires PHN validation).
