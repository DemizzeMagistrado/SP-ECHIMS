-- PROPOSED — not applied. Test with rls_initplan.TEST.sql (rolled back, EXPLAIN before/after), get
-- approval, then apply as one migration and move to supabase/migrations/<live version>_rls_initplan.sql.
-- Rollback: rls_initplan.ROLLBACK.sql (reads the backup written in step 0).
--
-- Why: policies call auth.uid() and the is_*() role helpers directly, so Postgres runs them once
-- per row; list queries take 650–1,800 ms. Written as (SELECT auth.uid()) / (SELECT public.is_admin())
-- they become an InitPlan, run once per statement (Supabase advisor "auth_rls_initplan").
--
-- No change in meaning:
--   * Only calls with NO arguments are wrapped: auth.uid() and public.is_*() with zero arguments.
--     They do not depend on the row, and they are STABLE (checked below: VOLATILE helpers are
--     skipped), so one value per statement equals the per-row value.
--   * Calls that take a row value, e.g. is_assigned_to_barangay(barangay_id) or
--     is_phn_assigned_to_rhu(barangay_id), are left as they are: wrapping a correlated call
--     would not create an InitPlan.
--   * Already wrapped calls (deparsed as "( SELECT auth.uid() AS uid)") are not wrapped again.
--   * Policy names, commands, roles, PERMISSIVE / RESTRICTIVE are unchanged; only the USING /
--     WITH CHECK text is rewritten.
-- Independent of security_grants.PROPOSED.sql (either order).

-- 0. Backup (kept after apply; the rollback reads it) ------------------------------------------
CREATE SCHEMA IF NOT EXISTS backup_rls_initplan;
REVOKE ALL ON SCHEMA backup_rls_initplan FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS backup_rls_initplan.policy_expr AS
SELECT schemaname, tablename, policyname, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public';
REVOKE ALL ON ALL TABLES IN SCHEMA backup_rls_initplan FROM PUBLIC, anon, authenticated;

-- 1. Rewrite --------------------------------------------------------------------------------------
DO $$
DECLARE
  helpers text;
  pat text;
  p record;
  new_qual text;
  new_check text;
  changed int := 0;
  skipped text;
BEGIN
  SELECT string_agg(DISTINCT p.proname, '|') INTO helpers
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname ~ '^is_[a-z0-9_]+$' AND p.pronargs = 0 AND p.provolatile IN ('s', 'i');

  SELECT string_agg(DISTINCT p.proname, ', ') INTO skipped
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname ~ '^is_[a-z0-9_]+$' AND p.pronargs = 0 AND p.provolatile = 'v';
  IF skipped IS NOT NULL THEN
    RAISE NOTICE 'rls_initplan: VOLATILE helpers left unwrapped (mark them STABLE first if they are): %', skipped;
  END IF;

  -- auth.uid() or [public.]is_xxx() with empty parentheses: not already preceded by "SELECT ", and
  -- starting a name (not the "is_admin" inside "public.is_admin" or a longer identifier).
  pat := '(?<!SELECT )(?<![.\w])(auth\.uid' || coalesce('|(?:public\.)?(?:' || helpers || ')', '') || ')\(\)';

  FOR p IN SELECT * FROM pg_catalog.pg_policies WHERE schemaname = 'public' LOOP
    new_qual := CASE WHEN p.qual IS NULL THEN NULL ELSE pg_catalog.regexp_replace(p.qual, pat, '( SELECT \1() )', 'g') END;
    new_check := CASE WHEN p.with_check IS NULL THEN NULL ELSE pg_catalog.regexp_replace(p.with_check, pat, '( SELECT \1() )', 'g') END;
    CONTINUE WHEN new_qual IS NOT DISTINCT FROM p.qual AND new_check IS NOT DISTINCT FROM p.with_check;
    EXECUTE pg_catalog.format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename)
      || CASE WHEN new_qual IS NOT NULL THEN ' USING (' || new_qual || ')' ELSE '' END
      || CASE WHEN new_check IS NOT NULL THEN ' WITH CHECK (' || new_check || ')' ELSE '' END;
    changed := changed + 1;
  END LOOP;

  -- Nothing unwrapped may remain.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public'
             AND (coalesce(qual, '') ~ pat OR coalesce(with_check, '') ~ pat)) THEN
    RAISE EXCEPTION 'rls_initplan: some policies still call auth.uid() / is_*() per row.';
  END IF;
  RAISE NOTICE 'rls_initplan: % policies rewritten', changed;
END $$;
