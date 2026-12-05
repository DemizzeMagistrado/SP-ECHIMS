-- Rolled-back test for rls_initplan (meaning unchanged + EXPLAIN before/after). Changes nothing: the last statement raises, so the whole
-- transaction (proposal, rollback, probes) is undone. The result is in the error message.
--
-- Run as ONE query (Supabase connector: one execute_sql call = one transaction). Build it with:
--   sed -e '/^-- @@PROPOSED@@$/r supabase/proposals/rls_initplan.PROPOSED.sql' \
--       -e '/^-- @@ROLLBACK@@$/r supabase/proposals/rls_initplan.ROLLBACK.sql' \
--       supabase/proposals/rls_initplan.TEST.sql
--
-- Personas (active accounts, chosen by query): Admin, PHN in RHU A, PHN in RHU B, RHM, BHW, BNS, anon.
-- Probes per persona and phase (before / after / rolled_back):
--   select   rows visible in each table
--   update   rows a no-op UPDATE reaches (undone at once)
--   insert   outcome of INSERT ... DEFAULT VALUES (SQLSTATE; undone at once)
--   cross    PHN only: children visible outside the PHN's own RHU (must stay 0)
--   fn:*     a few definer functions (ok / SQLSTATE)
--   priv:*   anon only: privilege counts (must not change here)
--   explain  EXPLAIN (ANALYZE) of a full read of each table per persona: ms and whether an InitPlan is
--            used. Timings are reported, not compared; every other probe must be equal before/after.

BEGIN;

CREATE TEMP TABLE t_persona (label text PRIMARY KEY, user_id uuid, rhu_id bigint) ON COMMIT DROP;
INSERT INTO t_persona
SELECT 'admin', (SELECT a.user_id FROM public.administrator a JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1), NULL
UNION ALL SELECT 'rhm', (SELECT m.user_id FROM public.rural_health_midwife m JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1), NULL
UNION ALL SELECT 'bhw', (SELECT w.user_id FROM public.barangay_health_worker w JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1), NULL
UNION ALL SELECT 'bns', (SELECT s.user_id FROM public.barangay_nutrition_scholar s JOIN public.users u USING (user_id) WHERE u.account_status = 'ACTIVE' ORDER BY 1 LIMIT 1), NULL
UNION ALL SELECT 'anon', NULL, NULL;
INSERT INTO t_persona
SELECT 'phn_' || chr((96 + row_number() OVER (ORDER BY rhu_id))::int), user_id, rhu_id
FROM (SELECT DISTINCT ON (p.rhu_id) p.user_id, p.rhu_id
      FROM public.public_health_nurse p JOIN public.users u USING (user_id)
      WHERE u.account_status = 'ACTIVE' AND p.rhu_id IS NOT NULL ORDER BY p.rhu_id, p.user_id) x
ORDER BY rhu_id LIMIT 2;
DO $$ BEGIN
  IF (SELECT count(*) FROM t_persona WHERE label = 'anon' OR user_id IS NOT NULL) < 7 THEN
    RAISE EXCEPTION 'Missing test personas: %', (SELECT jsonb_object_agg(label, user_id) FROM t_persona);
  END IF;
END $$;

CREATE TEMP TABLE t_result (phase text, persona text, probe text, outcome text) ON COMMIT DROP;
CREATE TEMP TABLE t_explain (phase text, persona text, tbl text, ms numeric, initplans int) ON COMMIT DROP;

CREATE FUNCTION pg_temp.probe(p_phase text) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  per record; tbl text; pk text; out text; n bigint;
  tables constant text[] := ARRAY['child', 'household', 'guardian', 'vaccination_record', 'nutritional_assessment',
    'supplementation_record', 'stock_request', 'inventory', 'inventory_batch', 'alert', 'masterlist_staging',
    'masterlist_upload_batch', 'vaccine_audit_log', 'users'];
  fns constant text[] := ARRAY['select public.is_admin()', 'select public.is_phn()', 'select public.is_health_worker()',
    'select count(*) from public.get_registration_locations(null, null, null)'];
  res jsonb;
  plan json; ms numeric; ip int; ex jsonb;
BEGIN
  FOR per IN SELECT * FROM t_persona ORDER BY label LOOP
    res := '{}';
    ex := '[]';
    IF per.label = 'anon' THEN
      PERFORM pg_catalog.set_config('request.jwt.claims', '{"role":"anon"}', true);
      PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);
      SET LOCAL ROLE anon;
    ELSE
      PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', per.user_id, 'role', 'authenticated')::text, true);
      PERFORM pg_catalog.set_config('request.jwt.claim.sub', per.user_id::text, true);
      SET LOCAL ROLE authenticated;
    END IF;

    FOREACH tbl IN ARRAY tables LOOP
      CONTINUE WHEN pg_catalog.to_regclass('public.' || tbl) IS NULL;
      BEGIN EXECUTE pg_catalog.format('select count(*) from public.%I', tbl) INTO n; out := n::text;
      EXCEPTION WHEN OTHERS THEN out := 'ERR ' || SQLSTATE; END;
      res := res || jsonb_build_object('select:' || tbl, out);

      BEGIN
        EXECUTE pg_catalog.format('explain (analyze, format json) select * from public.%I', tbl) INTO plan;
        ms := (plan->0->>'Execution Time')::numeric;
        ip := (SELECT count(*) FROM regexp_matches(plan::text, '"Subplan Name": "InitPlan', 'g'));
        ex := ex || jsonb_build_array(jsonb_build_object('tbl', tbl, 'ms', ms, 'ip', ip));  -- written after RESET ROLE
      EXCEPTION WHEN OTHERS THEN NULL; END;

      SELECT a.attname INTO pk FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a
        ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
        WHERE i.indrelid = ('public.' || tbl)::regclass AND i.indisprimary;
      IF pk IS NOT NULL THEN
        BEGIN
          EXECUTE pg_catalog.format('with u as (update public.%I set %I = %I returning 1) select count(*) from u', tbl, pk, pk) INTO n;
          out := n::text;
          RAISE EXCEPTION USING ERRCODE = 'P0099';  -- undo the probe's own writes
        EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; WHEN OTHERS THEN out := 'ERR ' || SQLSTATE;
        END;
        res := res || jsonb_build_object('update:' || tbl, out);
      END IF;

      BEGIN
        EXECUTE pg_catalog.format('insert into public.%I default values', tbl);
        out := 'inserted';
        RAISE EXCEPTION USING ERRCODE = 'P0099';
      EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; WHEN OTHERS THEN out := 'ERR ' || SQLSTATE || ' ' || left(SQLERRM, 60);
      END;
      res := res || jsonb_build_object('insert:' || tbl, out);
    END LOOP;

    IF per.label LIKE 'phn_%' THEN
      BEGIN
        SELECT count(*) INTO n FROM public.child c JOIN public.barangay b ON b.barangay_id = c.barangay_id WHERE b.rhu_id <> per.rhu_id;
        out := n::text;
      EXCEPTION WHEN OTHERS THEN out := 'ERR ' || SQLSTATE; END;
      res := res || jsonb_build_object('cross:child_outside_own_rhu', out);
    END IF;

    FOREACH tbl IN ARRAY fns LOOP
      BEGIN EXECUTE tbl; out := 'ok'; EXCEPTION WHEN OTHERS THEN out := 'ERR ' || SQLSTATE; END;
      res := res || jsonb_build_object('fn:' || tbl, out);
    END LOOP;

    RESET ROLE;
    IF per.label = 'anon' THEN
      res := res || jsonb_build_object(
        'priv:definer_functions_anon_can_execute',
          (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace s ON s.oid = p.pronamespace
           WHERE s.nspname = 'public' AND p.prosecdef AND pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE'))::text,
        'priv:tables_anon_can_write',
          (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid = c.relnamespace
           WHERE s.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
             AND (pg_catalog.has_table_privilege('anon', c.oid, 'INSERT') OR pg_catalog.has_table_privilege('anon', c.oid, 'UPDATE')
               OR pg_catalog.has_table_privilege('anon', c.oid, 'DELETE') OR pg_catalog.has_table_privilege('anon', c.oid, 'TRUNCATE')))::text,
        'priv:public_role_policies',
          (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND 'public' = ANY (roles))::text);
    END IF;
    INSERT INTO t_result SELECT p_phase, per.label, key, value FROM jsonb_each_text(res);
    INSERT INTO t_explain SELECT p_phase, per.label, e->>'tbl', (e->>'ms')::numeric, (e->>'ip')::int FROM jsonb_array_elements(ex) e;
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
      'personas', (SELECT jsonb_object_agg(label, coalesce(rhu_id::text, '-')) FROM t_persona),
      'changed_by_proposal', (SELECT coalesce(jsonb_agg(jsonb_build_object('persona', b.persona, 'probe', b.probe, 'before', b.outcome, 'after', a.outcome) ORDER BY b.persona, b.probe), '[]')
                              FROM t_result b JOIN t_result a USING (persona, probe)
                              WHERE b.phase = 'before' AND a.phase = 'after' AND b.outcome IS DISTINCT FROM a.outcome),
      'not_restored_by_rollback', (SELECT coalesce(jsonb_agg(jsonb_build_object('persona', b.persona, 'probe', b.probe, 'before', b.outcome, 'rolled_back', r.outcome)), '[]')
                              FROM t_result b JOIN t_result r USING (persona, probe)
                              WHERE b.phase = 'before' AND r.phase = 'rolled_back' AND b.outcome IS DISTINCT FROM r.outcome),
      'explain_ms_and_initplans', (SELECT jsonb_object_agg(tbl, x) FROM (
          SELECT tbl, jsonb_build_object(
            'before_ms', round(avg(ms) FILTER (WHERE phase = 'before'), 1), 'after_ms', round(avg(ms) FILTER (WHERE phase = 'after'), 1),
            'before_initplans', sum(initplans) FILTER (WHERE phase = 'before'), 'after_initplans', sum(initplans) FILTER (WHERE phase = 'after')) x
          FROM t_explain WHERE persona <> 'anon' GROUP BY tbl) e),
      'probes_per_phase', (SELECT jsonb_object_agg(phase, n) FROM (SELECT phase, count(*) n FROM t_result GROUP BY phase) x)));
END $$;

ROLLBACK;
