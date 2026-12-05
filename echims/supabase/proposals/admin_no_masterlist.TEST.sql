-- Rolled-back test for admin_no_masterlist. Changes nothing: the last statement raises, so the whole
-- transaction (proposal, rollback, test rows) is undone. The result is in the error message.
-- (Sequences used by the test inserts still advance; that only leaves gaps in batch / staging ids.)
--
-- Run as ONE query (Supabase connector: one execute_sql call = one transaction). Build it with:
--   sed -e '/^-- @@PROPOSED@@$/r supabase/proposals/../migrations/20261205163232_admin_no_masterlist.sql' \
--       -e '/^-- @@ROLLBACK@@$/r supabase/proposals/admin_no_masterlist.ROLLBACK.sql' \
--       supabase/proposals/admin_no_masterlist.TEST.sql
--
-- Expected after the proposal:
--   admin            can_manage false; batch insert refused; staging refused; import refused;
--                    profile-section edit refused; still reads saved batches (count unchanged)
--   phn_a, phn_b     allowed in their own RHU (batch + staging row), unchanged
--   rhm_own          allowed (staging row in an assigned barangay)
--   rhm_other        refused (staging row in a barangay not assigned to the RHM)
--   bhw              allowed in an assigned barangay (bhw_masterlist decision, unchanged)
--   bns              refused (unchanged)
-- And after the rollback every probe equals "before".

BEGIN;

CREATE TEMP TABLE t_persona (label text PRIMARY KEY, user_id uuid) ON COMMIT DROP;
INSERT INTO t_persona
SELECT 'admin', (SELECT a.user_id FROM public.administrator a JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1)
UNION ALL SELECT 'rhm', (SELECT m.user_id FROM public.rural_health_midwife m JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1)
UNION ALL SELECT 'bhw', (SELECT w.user_id FROM public.barangay_health_worker w JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1)
UNION ALL SELECT 'bns', (SELECT s.user_id FROM public.barangay_nutrition_scholar s JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1);
INSERT INTO t_persona
SELECT 'phn_' || chr((96 + row_number() OVER (ORDER BY rhu_id))::int), user_id
FROM (SELECT DISTINCT ON (p.rhu_id) p.user_id, p.rhu_id
      FROM public.public_health_nurse p JOIN public.users u USING (user_id)
      WHERE u.account_status = 'ACTIVE' AND p.rhu_id IS NOT NULL ORDER BY p.rhu_id, p.user_id) x
ORDER BY rhu_id LIMIT 2;
DO $$ BEGIN
  IF (SELECT count(*) FROM t_persona WHERE user_id IS NOT NULL) < 6 THEN
    RAISE EXCEPTION 'Missing test personas: %', (SELECT jsonb_object_agg(label, user_id) FROM t_persona);
  END IF;
END $$;

-- A child imported from a masterlist (for the profile-section probe), and its barangay.
CREATE TEMP TABLE t_target ON COMMIT DROP AS
SELECT c.child_id, c.barangay_id FROM public.child c WHERE c.masterlist_imported_at IS NOT NULL ORDER BY c.child_id LIMIT 1;

CREATE TEMP TABLE t_result (phase text, persona text, probe text, outcome text) ON COMMIT DROP;

CREATE FUNCTION pg_temp.probe(p_phase text) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  per record; res jsonb; out text; n bigint; b bigint; brgy bigint; who text; tgt record;
BEGIN
  SELECT * INTO tgt FROM t_target;
  FOR per IN SELECT * FROM t_persona ORDER BY label LOOP
    -- The RHM is probed twice: in an assigned barangay and in one it is not assigned to.
    FOREACH who IN ARRAY CASE WHEN per.label = 'rhm' THEN ARRAY['rhm_own', 'rhm_other'] ELSE ARRAY[per.label] END LOOP
      res := '{}';
      PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', per.user_id, 'role', 'authenticated')::text, true);
      PERFORM pg_catalog.set_config('request.jwt.claim.sub', per.user_id::text, true);
      SET LOCAL ROLE authenticated;

      BEGIN SELECT public.mlu_can_manage() INTO STRICT out; EXCEPTION WHEN OTHERS THEN out := 'ERR ' || SQLSTATE; END;
      res := res || jsonb_build_object('can_manage', out);

      BEGIN SELECT count(*) INTO n FROM public.masterlist_upload_batch; out := n::text; EXCEPTION WHEN OTHERS THEN out := 'ERR ' || SQLSTATE; END;
      res := res || jsonb_build_object('read_batches', out);
      BEGIN SELECT count(*) INTO n FROM public.masterlist_staging; out := n::text; EXCEPTION WHEN OTHERS THEN out := 'ERR ' || SQLSTATE; END;
      res := res || jsonb_build_object('read_staging_rows', out);

      -- A barangay for the staging row: assigned / in scope, or (rhm_other) not assigned.
      brgy := NULL;
      IF who = 'rhm_other' THEN
        SELECT x.barangay_id INTO brgy FROM public.barangay x WHERE NOT public.is_assigned_to_barangay(x.barangay_id) ORDER BY 1 LIMIT 1;
      ELSIF who = 'admin' THEN
        SELECT x.barangay_id INTO brgy FROM public.barangay x ORDER BY 1 LIMIT 1;
      ELSE
        SELECT x.barangay_id INTO brgy FROM public.barangay x
          WHERE public.is_assigned_to_barangay(x.barangay_id) OR public.is_phn_assigned_to_rhu(x.barangay_id) ORDER BY 1 LIMIT 1;
      END IF;
      res := res || jsonb_build_object('test_barangay_found', (brgy IS NOT NULL)::text);

      -- Upload: create a batch, then a staging row in that barangay (both undone at once).
      BEGIN
        INSERT INTO public.masterlist_upload_batch (uploaded_by, file_name, file_size_bytes, row_count, valid_count, error_count, status)
        VALUES (per.user_id, 'rbac-test.csv', 1, 1, 1, 0, 'UPLOADED') RETURNING batch_id INTO b;
        out := 'allowed';
        BEGIN
          INSERT INTO public.masterlist_staging (batch_id, row_number, raw, normalized, scope_barangay_id, status, errors)
          VALUES (b, 1, '{}'::jsonb, '{}'::jsonb, brgy, 'ERROR', ARRAY['rbac test']);
          res := res || jsonb_build_object('stage_row', 'allowed');
        EXCEPTION WHEN OTHERS THEN res := res || jsonb_build_object('stage_row', 'ERR ' || SQLSTATE);
        END;
        BEGIN
          PERFORM public.mlu_import_batch(b);
          res := res || jsonb_build_object('import', 'allowed');
        EXCEPTION WHEN OTHERS THEN res := res || jsonb_build_object('import', 'ERR ' || SQLSTATE);
        END;
        RAISE EXCEPTION USING ERRCODE = 'P0099';
      EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
        WHEN OTHERS THEN out := 'ERR ' || SQLSTATE;
      END;
      res := res || jsonb_build_object('create_batch', out);

      -- Edit an imported child's household section (stops at the scope check or the stale-data check).
      IF tgt.child_id IS NOT NULL THEN
        BEGIN
          PERFORM public.mlu_update_profile_section(tgt.child_id, 'household', '{}'::jsonb, '{}'::jsonb);
          out := 'allowed';
          RAISE EXCEPTION USING ERRCODE = 'P0099';
        EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
          WHEN OTHERS THEN out := CASE WHEN SQLSTATE = '42501' THEN 'refused (42501)' ELSE 'past scope check (' || SQLSTATE || ')' END;
        END;
        res := res || jsonb_build_object('profile_section_edit', out);
      END IF;

      RESET ROLE;
      INSERT INTO t_result SELECT p_phase, who, key, value FROM jsonb_each_text(res);
    END LOOP;
  END LOOP;
  PERFORM pg_catalog.set_config('request.jwt.claims', '', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);
END $fn$;

SELECT pg_temp.probe('before');

-- @@PROPOSED@@

SELECT pg_temp.probe('after');

-- @@ROLLBACK@@

SELECT pg_temp.probe('rolled_back');

DO $$
BEGIN
  RAISE EXCEPTION 'TEST RESULT (everything rolled back): %', (
    SELECT jsonb_build_object(
      'after', (SELECT jsonb_object_agg(persona, probes) FROM (
                 SELECT persona, jsonb_object_agg(probe, outcome) probes FROM t_result WHERE phase = 'after' GROUP BY persona) x),
      'changed_by_proposal', (SELECT coalesce(jsonb_agg(jsonb_build_object('persona', b.persona, 'probe', b.probe, 'before', b.outcome, 'after', a.outcome) ORDER BY b.persona, b.probe), '[]')
                              FROM t_result b JOIN t_result a USING (persona, probe)
                              WHERE b.phase = 'before' AND a.phase = 'after' AND b.outcome IS DISTINCT FROM a.outcome),
      'not_restored_by_rollback', (SELECT coalesce(jsonb_agg(jsonb_build_object('persona', b.persona, 'probe', b.probe, 'before', b.outcome, 'rolled_back', r.outcome)), '[]')
                              FROM t_result b JOIN t_result r USING (persona, probe)
                              WHERE b.phase = 'before' AND r.phase = 'rolled_back' AND b.outcome IS DISTINCT FROM r.outcome)));
END $$;

ROLLBACK;
