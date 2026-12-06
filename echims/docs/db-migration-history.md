# Database migration history: live project vs repo

Live Supabase project: `hjflurqcbxlnmqugttoe` (eCHIMS). First checked 2026-11-12; updated
2026-12-03 from the repo and a read-only audit, and confirmed 2026-12-07 against `list_migrations`
(57 recorded versions, after `inventory_alert_auto_resolve`).

The migration history recorded on the live database and the files in `supabase/migrations/` have
drifted apart. **Do not run `supabase db push` or `supabase migration repair` until they are
synced** — `db push` would try to replay the repo-only files (e.g. `001_core_schema.sql`, which
creates tables without `IF NOT EXISTS`) on top of the live schema.

## 0. Drift summary (confirmed 2026-12-06)

| | Count | Where |
|---|---|---|
| Recorded live, no repo file | 20 | the 18 in §1, plus `act_rev01_01` (live `20261118074949`) and `inv_rev01_01` (live `20261118095454`), whose repo files use other versions (§2b) |
| Repo file, not recorded live | 23 | the 8 in §2, plus the 15 hand-named files in §2b (includes the two above) |
| In both | 34 | §3, §3b, §3c, and the 12 connector-applied files in §3d |
| Proposals never applied | 1 | `supabase/proposals/nut_rev01_02_muac_plausibility.PROPOSED.sql` — **not applied, superseded** (§5) |

## 1. Recorded on the live project, no file in the repo (18)

These were applied directly to the database (SQL editor / dashboard / MCP). Their SQL is not in
this repo. To sync, pull each one's SQL (e.g. `supabase migration fetch`, or from
`supabase_migrations.schema_migrations.statements`) into a file named `<version>_<name>.sql`.

| Version | Name |
|---|---|
| 20260924064021 | rls_policies_core_reference_tables |
| 20260924064040 | rls_policies_user_identity_tables |
| 20260924064104 | rls_policies_household_child_guardian |
| 20260924064126 | rls_policies_clinical_program_tables |
| 20260924064143 | rls_policies_scheduling_and_inventory |
| 20260924064158 | rls_policies_alerts_sms_sync |
| 20260926065252 | add_household_profiling_fields |
| 20260928230046 | add_get_my_profile_rpc |
| 20260928230109 | fix_get_my_profile_rpc_types_v2 |
| 20260928232108 | enforce_active_account_status_in_role_checks |
| 20260928232152 | revoke_public_default_execute_grants |
| 20260929135047 | create_wra_fp_details_table |
| 20261005111857 | allow_assigned_worker_update_profile_record |
| 20261013001101 | inv_receive_stock |
| 20261013112513 | inventory_unique_item_barangay |
| 20261013195438 | inventory_view_stock |
| 20261105160737 | add_varchar_length_limits |
| 20261105160751 | restore_alert_feed_grants |

## 2. In the repo, not recorded on the live project (8)

Their effects appear to exist on the live database (applied by hand, outside the migration
history), but the history table does not list them. Confirm before marking them applied.

| File | Notes |
|---|---|
| 001_core_schema.sql | Base tables; `CREATE TABLE` without `IF NOT EXISTS` — must never be replayed on live |
| 002_health_records.sql | |
| 003_inventory.sql | |
| 004_alerts.sql | |
| 005_movement_notification.sql | |
| 006_sync.sql | |
| 007_stock_request.sql | |
| 20261015_safe_offline_submission.sql | `echims_submit_child` here is older than live (see §4) |

## 2b. In the repo under a hand-written version, not recorded under that version (15, inferred)

Their effects are believed to be live (the app depends on them), applied with SQL editor/MCP under
a generated version. Confirm each by name in `list_migrations`.

| File | Notes |
|---|---|
| 202611180001_guardian_portal_access.sql | 12-digit version |
| 202611180002_guardian_signup_branch.sql | 12-digit version |
| 202611180003_guardian_portal_histories.sql | 12-digit version |
| 202611180004_guardian_auth_sms.sql | 12-digit version |
| 202611180005_guardian_registration_locations.sql | 12-digit version |
| 20261118120000_act_rev01_01_remove_rejected_status.sql | **Recorded live as `20261118074949`** (counted in §0 live-only) |
| 20261119090000_inv_rev01_01_stock_requests_return_for_revision.sql | **Recorded live as `20261118095454`** (counted in §0 live-only) |
| 20261122003000_grd_usr003_guardian_profile_details.sql | |
| 20261122130000_sms_scoped_child_access_and_logs.sql | |
| 20261122131500_sms_bulk_permissions_and_batches.sql | |
| 20261122140000_sms_selected_guardian_history.sql | |
| 20261122143500_short_sms_reminder_templates.sql | |
| 20261122144500_agreed_sms_reminder_wording.sql | |
| 20261125010000_nut_rev002_measurement_verification.sql | Last definition of `guard_nutrition_submission` |
| 20261125110000_masterlist_scoped_rosters.sql | |

Confirmed 2026-12-06: the other 13 files have no history row under any version or name; their
effects were applied without one. Fix: rename `act_rev01_01` and `inv_rev01_01` to their recorded
versions; for the 13, `migration repair --status applied` once the live definitions are checked
equal.

## 3. In both (CP-REV01, applied 2026-11-12 via the Supabase connector)

Repo files are named with the exact recorded versions, so they already line up.

| Version | Name | What it did |
|---|---|---|
| 20261111181607 | cp_rev01_01_child_sections | child: birth weight/height, mother/father name; `echims_submit_child` saves them |
| 20261111181630 | cp_rev01_02_field_changes | PhilHealth "Unknown" → NULL (2 profile records, 4 values) |
| 20261111181849 | cp_rev01_03_child_id_fsn | `child.child_code`, `household.family_serial_no`, FSN counter, read-only triggers, backfill |
| 20261111181946 | cp_rev01_04_medical_history_catalog | 20 starter illnesses + admin write policies on `child_medical_condition_catalog` |
| 20261111190650 | cp_rev01_05_guardian_mobile | Guardian numbers stored as 09XXXXXXXXX (trigger + backfill, 1 row); `normalize_guardian_mobile` accepts spaces/dashes/10 digits; backup `backup_cp_rev01.guardian_before_mobile` |
| 20261111195843 | cp_rev01_06_bcg_eligibility | `alr_vaccination_schedule_candidates` leaves out BCG after the first birthday (12 reminder candidates removed, nothing else changed); previous definition in `backup_cp_rev01.function_definitions` (reconstructed: the first copy was rolled back with the dry run) |
| 20261111201917 | cp_rev01_07_test_household_coordinates | TEST DATA: all 14 households get a random point inside their own barangay polygon (10 misplaced points moved, 4 filled); backup `backup_cp_rev01.household_before_coords` (reconstructed from the values read before the change) |

Lesson learned: through the Supabase connector a multi-statement query runs as one transaction,
so a backup written in the same query as a `BEGIN … ROLLBACK` dry run is rolled back too. Write
the backup in its own query first.

Backup taken before applying: schema `backup_cp_rev01` (child, household, child_profile_record,
child_medical_condition_catalog, guardian, barangay, household_information_history,
child_profile_informant_history, and the previous `echims_submit_child` definition in
`function_definitions`). Keep until it is agreed it can be dropped.

## 3b. In both (NIP-REV01, applied 2026-11-12 via the Supabase connector)

| Version | Name | What it did |
|---|---|---|
| 20261112102701 | nip_rev01_01_vaccination_revisions | Note: `vaccine_companion_item` links vaccine and item, so PostgREST embeds from `vaccine` to `item` (and back) must name the relationship (`item!fk_vaccine_item`). `vaccine.vaccine_type` HEPB → `Hep-B` (1 row); Rotavirus item INACTIVE (1 row, records kept); new items MR Vaccine (vaccine 17) and Paracetamol Drops; `vaccine_companion_item` (Penta → Paracetamol Drops) and `vaccination_record_companion`; `child_vaccination_assist` (BHW-to-assist flag, RLS via child); trigger `nip_block_vaccination_schedule_reject`; `echims_normalize_batch` + canonical-batch CHECKs on 4 tables (0 rows needed normalizing); `msp_review_vaccination_record` also dispenses companion meds |
| 20261112110619 | nip_rev01_02_missed_alert_wording | `run_alert_vaccination_monitoring` writes "Missed vaccination: …" instead of "Vaccination overdue: …" (new alerts only; past alert text is guarded and kept, 102 messages copied to `backup.nip_rev01_alert_messages`) |
| 20261112113207 | nip_rev01_03_test_paracetamol_stock | TEST DATA: 50 bottles of Paracetamol Drops (batch PARA-TEST-2026) in each of the 8 test barangays: 8 inventory rows, 8 batches, 8 STOCK_IN transactions; backups `backup.nip_rev01_inventory_before_paracetamol` (11 rows) and `backup.nip_rev01_inventory_batch_before_paracetamol` (9 rows) |
| 20261112121926 | nip_rev01_04_vaccine_settings | `vaccination_setting` with the batch number format (1 row seeded: 2–30 characters, dash, example BT-2026-0012; read: all signed-in users, write: Admin/PHN) and `vci_admin` replaced by `vci_manage` so PHNs can edit companion medicines. Dry run checked: PHN updates 1/1 rows, BHW 0. Backups `backup.nip_rev01_policies`, `backup.nip_rev01_vaccine_companion_item` |
| 20261112184054 | nip_rev01_05_masterlist_rhm | RHM can create masterlist batches and import (assigned barangays only): `mlu_allowed_barangay_ids()`, `mlu_batch_insert` allows RHM, `mlu_import_batch` allows RHM and marks rows outside the RHM's barangays as ERROR. Dry run as real accounts: RHM 1 imported / 1 blocked, BHW 42501, PHN/Admin any barangay. Verified after apply: 8 batches, 15 staging rows unchanged. Backup `backup_nip_rev01_be.*` |
| 20261112201530 | nip_rev01_06_vaccine_eligibility | `vaccine.max_age_days` / `min_interval_days` (eligibility windows, editable by Admin) set for 8 vaccines; `alr_vaccination_schedule_candidates` reads the window instead of the hard-coded BCG rule. Dry run: missed Hep-B birth doses 15 → 0 (now Not eligible); all other vaccines unchanged (195 missed doses remain). All four roles read the new columns. Backup `backup_nip_rev01_be.vaccine` (9 rows) + previous function definition |
| 20261112223845 | nip_rev01_07_record_needs_correction | NEEDS_CORRECTION replaces REJECTED (1 record migrated; old status kept as a MIGRATED row in the new `vaccination_record_review_event`); `msp_review_vaccination_record` RETURN (note required, alerts recorder), `echims_resubmit_vaccination_record` (alerts the RHU's PHNs), guard trigger on status/approval columns, alert rule `NIP_RECORD_REVIEW` (inserted with `alr_validate_rule` off for that insert; audit row attributed to the active Admin account). Dry run as real accounts: BHW direct status change 42501, BHW insert APPROVED 42501, PHN return without note 22023, return → NEEDS_CORRECTION + 1 alert to BHW, BHW edit + resubmit → PENDING + 1 alert to PHN, RHM resubmitting another's record 42501. Verified: APPROVED 4, NEEDS_CORRECTION 1, 1 history row |
| 20261112223921 | nip_rev01_08_vaccination_record_revision | `vaccination_record.revision` + trigger `echims_bump_vaccination_record_revision`. Dry run: first save at revision 1 updated 1 row, a second save with the stale revision updated 0 (conflict); 5 records all at revision 1 after apply |
| 20261112224133 | nip_rev01_09_masterlist_phn_admin_only | **Undoes 05's RHM access** (decision changed; manuscript: PHN or Administrator uploads the masterlist). `mlu_batch_insert` and `mlu_import_batch` are Admin/PHN only again (restored from `backup_nip_rev01_be`), `mlu_allowed_barangay_ids()` dropped. Kept from 05: the checks use `is_admin()` / `is_phn()` (active accounts only), so a deactivated Admin/PHN can no longer upload. Dry run as real accounts: RHM, BHW, BNS refused (42501); PHN and Admin each imported 1 row. Verified: 8 batches, 15 staging rows unchanged |
| 20261112224924 | nip_rev01_10_missed_alerts_auto_resolve | Missed-dose alerts and SMS reminders count doses awaiting approval as given (returned records do not). New `alert.resolution_note`; `echims_resolve_stale_nip_alerts()` closes open NIP_DOSE_OVERDUE alerts whose child has no missed dose ("Resolved automatically: dose no longer missed"), run by a trigger on `vaccination_record` (insert / status change) and by `run_alert_vaccination_monitoring`; `guard_targeted_alert_update` allows that engine (same pattern as the CFU engine); a re-missed dose gets a new alert (key `…:rN`); `alert_notification_feed` shows the note (security_invoker kept). Dry run: 7 stale alerts resolved with the note; a child with 64 open alerts → 0 once its missed doses were recorded; after one record was returned, monitoring raised new alerts. Applied: 7 resolved, 525 open NIP alerts remain; feed readable per role. Backup `backup_nip_rev01_be.alert_nip_before_10` (532 rows) + previous definitions |
| 20261112225504 | nip_rev01_11_assign_child_household | `echims_assign_child_household(child, household)` for the "Household not assigned" task (the child's household column is guarded by the transfer workflow). Child must have no household; household in the child's barangay; caller assigned there / RHU's PHN / Admin. Dry run: BHW, RHM, BNS (not assigned to Bibirao) refused; PHN and Admin linked a new household for John Doe (rolled back); other-barangay household rejected. No data changed |
| 20261112231807 | nip_rev01_12_phn_no_vaccination_insert | Role matrix alignment: `phn_rhu_all_vaccination_record` (FOR ALL) split into select / update / delete, so a PHN can no longer insert vaccination records (the APIs already refused). Dry run: PHN insert 42501; PHN still reads 5 records, edits a pending record and returns it; BHW insert unchanged. Backup `backup_nip_rev01_be.policies_vaccination_record_before_12` |
| 20261112232749 | nip_rev01_13_bhw_view_approved_reports | BHW "View Approved Reports": `rep_scope` includes BHW assignments; `rep_can_view` lets BHW open VALIDATED CHILD / HOUSEHOLD / VACCINATION / SUPPLEMENTATION reports whose barangays are all theirs; `list_generated_reports` allows BHW (modules limited, canGenerate / canValidate false). Dry run as real accounts: RHM, BNS, PHN, Admin same totals and IDs before/after; BHW today 0 reports (no error); with test reports BHW sees and exports only the approved own-barangay Child report, other barangay / not approved / nutrition / preview / generate / validate refused (42501). Verified: 6 reports unchanged. Backup: previous definitions in `backup_nip_rev01_be.functions` |

Backup taken before applying: schema `backup` tables `nip_rev01_vaccine`, `nip_rev01_item`,
`nip_rev01_batch_numbers` (21 rows), `nip_rev01_functions` (previous review RPC and status guard).

## 3c. In both (NUT-REV01, applied 2026-11-14 via the Supabase connector)

| Version | Name | What it did |
|---|---|---|
| 20261114122132 | nut_rev01_01_assessment_edit_history | Tracked edits for nutritional assessments: `nutritional_assessment.updated_at / updated_by / revision_count`; immutable `nutritional_assessment_revision` (RLS: readable with its assessment, no client writes); `edit_nutritional_assessment(...)` (recorder BNS in an assigned barangay, or Admin; PHN / RHM view only); `guard_nutrition_submission` refuses direct measurement updates outside the edit flow; `guard_targeted_alert_update` lets the nutrition alert engines supersede NUTRITION alerts; alert rule `NUT_ADMISSION_SOURCE_CORRECTED` (rule 33, inserted with `alr_validate_rule` off for that insert, audit row attributed to the earliest active Admin). A correction out of SAM/MAM adds an UPDATED event to the admission (status unchanged) and alerts the assigned RHM / BNS; event and alert text use display labels ("SAM → At risk"). Dry run as real accounts: PHN, both RHMs and another BNS refused; recorder BNS edit → revision 1. Applied, then test edit of assessment 16 by its BNS (MUAC 4.4 → 14.4, Entry error): revision 1, AT_RISK, 5 SAM alerts resolved, admission #2 still PENDING with the UPDATED event, 4 correction alerts. Backup `backup_nut_rev01_be.*` (6 assessments, 2 admissions, 4 events, 598 alerts, 21 rules, previous guard definitions) |
| 20261114124037 | nut_rev01_03_edit_error_codes | Edit-flow errors get their own code series, NUT-E001–NUT-E007 (direct update outside the edit flow, not signed in, not found, not the recording BNS / Admin, reason, note, nothing changed); messages and logic unchanged; NUT-R004 kept. The NUT-R0xx numbers from R005 up stay the manuscript's alert-rule numbers. Both functions copied from 01 (bodies checked equal to live first) with only the codes renamed. Dry run: each code raised as expected, a valid edit still saved (rolled back). After apply: no live function, alert, admission event or revision text contains R005–R012. Backup `backup_nut_rev01_be.function_defs_before_03` |

## 3d. In both (applied via the connector with the generated version, 2026-11-29 → 2026-12-06)

Each has a `supabase/proposals/<name>.ROLLBACK.sql` where one was written.

| Version | Name |
|---|---|
| 20261129132401 | get_user_display_names |
| 20261129151420 | stock_request_rhu_scoped_policies |
| 20261130232453 | definer_function_grants |
| 20261201004225 | account_permissions |
| 20261201011310 | workplace_assignment |
| 20261201013720 | deleted_accounts |
| 20261201225529 | inventory_rhu_scoped_policies |
| 20261201225706 | guardian_scoped_policies |
| 20261201230424 | security_corrections |
| 20261202123410 | bhw_masterlist |
| 20261202141654 | notification_preferences |
| 20261205163232 | admin_no_masterlist — Administrator out of `mlu_can_manage()` / `mlu_in_scope()`; batch SELECT policies `is_admin() OR (<live expression>)`. Applied 2026-12-06 after a rolled-back test (before / after / rollback); backup schema `backup_admin_no_masterlist` |
| 20261206182032 | inventory_alert_refresh_guard — `guard_targeted_alert_update()` lets `run_alert_inventory_monitoring()` refresh message/severity of open INVENTORY alerts (INVENTORY runs had FAILED since 2026-10-16). Applied 2026-12-07 after a rolled-back test; previous body in `supabase/proposals/inventory_alert_refresh_guard.ROLLBACK.sql` |
| 20261206184518 | msp_next_protocol_reminder — `msp_reminder_candidates()`: past a ROUTINE/TARGETED protocol's age band (vitamin A 6–11, albendazole 12–23), the next dose follows the ACTIVE protocol that continues it, due at the later of the saved interval and its starting age. Applied 2026-12-07 after a rolled-back test; previous body in `supabase/proposals/msp_next_protocol_reminder.ROLLBACK.sql` |
| 20261206191749 | inventory_alert_auto_resolve — inventory alert triggers deferred to commit (no false low-stock alert on a new 0-unit row); `run_alert_inventory_monitoring()` resolves open INV_* alerts whose condition no longer holds and keys each new cycle `:rN`; guard allows only that system resolution. Applied 2026-12-07 after a rolled-back test; first run resolved 23 stale alerts. Previous bodies in `supabase/proposals/inventory_alert_auto_resolve.ROLLBACK.sql` |

(The former "written, not applied" NIP-REV01 list is empty and `supabase/pending/` no longer exists.)

## 4. Live changes with no migration anywhere (dated 2026-11-11 in code comments)

Found on the live database but in neither the history nor any git branch:

- `child_medical_condition_catalog` table + `child_medical_catalog_read` policy (was empty).
- `child_profile_record.medical_history_structured` + trigger `echims_validate_structured_medical_history`.
- `child_profile_record.informant_*` columns + triggers `echims_validate_profile_informant`,
  `echims_audit_profile_informant`, table `child_profile_informant_history`.
- `household.water_source_type`, `toilet_facility_type`, `information_revision`,
  `information_updated_by/_at` + triggers `echims_guard_household_information`,
  `echims_audit_household_information`, table `household_information_history`, function
  `echims_update_household_information`.
- `echims_submit_child` changes: water/toilet saved on the household, education input retired,
  informant and structured history saved (CP-REV01 _01 is built on this version).

These should be captured as migration files (e.g. from `supabase db dump --schema public` diffed
against the repo) so a fresh database can be built from the repo.

## 5. Proposals not applied

| File | Status |
|---|---|
| `supabase/proposals/nut_rev01_02_muac_plausibility.PROPOSED.sql` | **Not applied, superseded.** It replaces `guard_nutrition_submission` as defined in nut_rev01_03, but nut_rev002 (20261125010000) has since redefined that guard, so applying it would roll nut_rev002 back. The app already gives the soft MUAC warning (9–21 cm, `lib/nutrition-status.ts` `MUAC_SOFT_CM`); nothing depends on the hard bound NUT-E008. If a hard bound is wanted later, rewrite it on top of nut_rev002. |

## Suggested sync (later, together)

1. `supabase link --project-ref hjflurqcbxlnmqugttoe`, then fetch the 20 live-only migrations into files.
2. Write a baseline migration for §4 from a schema dump.
3. Decide what to do with `001`–`007` and `20261015` (archive them, or mark them applied with
   `supabase migration repair --status applied <version>` once confirmed equivalent).
4. Only then use `supabase db push` for new migrations.
