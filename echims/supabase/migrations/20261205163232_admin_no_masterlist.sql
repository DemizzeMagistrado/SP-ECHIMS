-- Applied to the live project on 2026-12-06 as migration 20261205163232 (one transaction), after a
-- rolled-back test (before / after / rollback) passed: supabase/proposals/admin_no_masterlist.TEST.sql.
-- Rollback: supabase/proposals/admin_no_masterlist.ROLLBACK.sql (reads the backup written in step 0).
--
-- Decision 2026-12-05: the Administrator no longer uploads, stages or imports masterlists; the PHN,
-- the RHM and the BHW keep it (RHM / BHW: assigned barangays, unchanged). The Administrator keeps a
-- read-only view of the saved upload batches (dashboard card, batch results). The app and API
-- already refuse the Administrator (commit fe2747f).
--
-- Changes:
--   1. mlu_can_manage(): is_admin() removed -> PHN, RHM or BHW. Batch insert / update / delete and
--      every staging-row policy need it, so the Administrator loses upload, staging and import.
--   2. mlu_in_scope(): is_admin() removed. Without this the Administrator could still edit imported
--      children's guardian / household sections (mlu_update_profile_section) and read import match
--      previews (mlu_preview_matches), which check only mlu_in_scope(). The RHM / BHW barangay limit
--      and the PHN RHU limit are unchanged.
--   3. Read path: the two SELECT policies on masterlist_upload_batch become
--      "public.is_admin() OR (<their live expression>)", so the Administrator still reads saved
--      batches (read-only) and every other role reads exactly what it reads today. The live
--      expression is mlu_can_manage() AND (uploaded_by = auth.uid() OR mlu_can_read_batch(batch_id));
--      the uploaded_by part must stay, or INSERT ... RETURNING after an upload fails (found by the
--      first rolled-back test, 2026-12-06; the earlier mlu_can_view_batch() wrapper dropped it).
--      mlu_can_read_batch() itself is NOT widened: mlu_import_batch() uses it as its permission
--      check, so widening it would let the Administrator import.
-- Expects the live state after bhw_masterlist (20261202123410); stops if a function differs.

-- 0. Backup (kept after apply; the rollback reads it) ------------------------------------------
CREATE SCHEMA IF NOT EXISTS backup_admin_no_masterlist;
REVOKE ALL ON SCHEMA backup_admin_no_masterlist FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS backup_admin_no_masterlist.function_defs AS
SELECT p.oid::regprocedure::text AS signature, pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('mlu_can_manage', 'mlu_in_scope');
CREATE TABLE IF NOT EXISTS backup_admin_no_masterlist.policy_expr AS
SELECT tablename, policyname, qual
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'masterlist_upload_batch'
  AND policyname IN ('mlu_roster_batch_select', 'mlu_roster_batch_select_scope');
REVOKE ALL ON ALL TABLES IN SCHEMA backup_admin_no_masterlist FROM PUBLIC, anon, authenticated;

-- 1 + 2. Remove is_admin() from mlu_can_manage() and mlu_in_scope() ----------------------------
DO $$
DECLARE f text; d text; n text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.mlu_can_manage()', 'public.mlu_in_scope(bigint)'] LOOP
    d := pg_catalog.pg_get_functiondef(f::regprocedure);
    IF (SELECT count(*) FROM regexp_matches(d, 'public\.is_admin\(\)', 'g')) <> 1 THEN
      RAISE EXCEPTION '% is not in the expected state (one is_admin() call); patch not applied.', f;
    END IF;
    n := regexp_replace(d, 'public\.is_admin\(\)\s+OR\s+', '/* echims:mlu-no-admin */ ');
    IF n = d OR n ~ 'is_admin' THEN
      RAISE EXCEPTION '% did not change as expected; patch not applied.', f;
    END IF;
    EXECUTE n;
  END LOOP;
END $$;

-- 3. Read-only batch view for the Administrator ---------------------------------------------------
DO $$
DECLARE p record;
BEGIN
  IF (SELECT count(*) FROM backup_admin_no_masterlist.policy_expr) <> 2 THEN
    RAISE EXCEPTION 'Expected policies mlu_roster_batch_select and mlu_roster_batch_select_scope; patch not applied.';
  END IF;
  FOR p IN SELECT * FROM backup_admin_no_masterlist.policy_expr LOOP
    IF p.qual ~ 'is_admin' THEN
      RAISE EXCEPTION '% already mentions is_admin(); patch not applied.', p.policyname;
    END IF;
    EXECUTE pg_catalog.format('ALTER POLICY %I ON public.%I USING (public.is_admin() OR (%s))', p.policyname, p.tablename, p.qual);
  END LOOP;
END $$;
