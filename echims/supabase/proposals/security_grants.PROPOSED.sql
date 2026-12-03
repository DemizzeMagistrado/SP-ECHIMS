-- PROPOSED — not applied. Test with security_grants.TEST.sql (rolled back), get approval, then apply
-- as one migration and move to supabase/migrations/<live version>_security_grants.sql.
-- Rollback: security_grants.ROLLBACK.sql (reads the backup written in step 0).
--
-- Why (read-only audit, 2026-12-03):
--   * 44 SECURITY DEFINER functions in public are executable by anon (16 of them only via PUBLIC),
--     incl. msp_dispense, msp_record_supplementation, msp_receive_batch,
--     msp_review_vaccination_record and the is_* helpers.
--   * anon holds INSERT / UPDATE / DELETE / TRUNCATE on ~30 tables (child, guardian,
--     vaccination_record, stock_request, inventory, ...). RLS blocks most of it today, but TRUNCATE
--     ignores RLS, and one bad policy would expose the rest.
--   * 7 policies are written TO public (so they also apply to anon): vaccination_record
--     phn_rhu_select / _update / _delete, vaccine_audit_log, masterlist_staging, and
--     masterlist_upload_batch select / update.
--
-- What changes:
--   1. Definer functions: anon and PUBLIC lose EXECUTE. Every other role keeps exactly what it
--      had: authenticated, service_role and postgres get an explicit grant where they could execute
--      it before (often only through PUBLIC); supabase_auth_admin likewise for hook-shaped
--      functions (jsonb) -> jsonb. Nobody gains a function they could not run before.
--   2. Tables / views: anon loses INSERT, UPDATE, DELETE, TRUNCATE. SELECT stays (RLS decides).
--   3. The 7 policies TO public become TO authenticated (USING / WITH CHECK unchanged).
--   4. Default privileges (objects postgres creates later in public): no table writes and no
--      function EXECUTE for anon. Note: new functions still get EXECUTE for PUBLIC by default, so
--      new definer functions must keep doing REVOKE ... FROM PUBLIC, anon (CLAUDE.md rule).
--
-- anon keeps (needed before anyone has a session):
--   get_registration_locations              staff /register page, address pickers before signUp
--   echims_guardian_registration_locations  guardian sign-up, /api/guardian/locations
--   SELECT on tables                        unchanged; RLS (no anon policies after step 3) returns 0 rows
-- Not needed by anon (checked in code): every other guardian RPC (echims_guardian_context,
--   _children, _history, _profile_details, _can_set_password, _register) runs after OTP / password
--   sign-in as authenticated; echims_guardian_login_phone and the SMS hook RPCs run as service_role;
--   staff sign-up writes through auth triggers (trigger functions need no EXECUTE grant).
-- Left out: extension-owned objects (e.g. PostGIS spatial_ref_sys) — owned by the extension.

-- 0. Backup (kept after apply; the rollback reads it) ------------------------------------------
CREATE SCHEMA IF NOT EXISTS backup_security_grants;
REVOKE ALL ON SCHEMA backup_security_grants FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS backup_security_grants.function_acl AS
SELECT p.oid::regprocedure::text AS signature, p.proowner::regrole::text AS owner, p.proacl
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                  WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');

CREATE TABLE IF NOT EXISTS backup_security_grants.table_acl AS
SELECT c.oid::regclass::text AS relation, c.relkind, c.relowner::regrole::text AS owner, c.relacl
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                  WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e');

CREATE TABLE IF NOT EXISTS backup_security_grants.policy_roles AS
SELECT schemaname, tablename, policyname, roles
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND roles = '{public}'::name[];

CREATE TABLE IF NOT EXISTS backup_security_grants.default_acl AS
SELECT d.defaclrole::regrole::text AS role, d.defaclobjtype, d.defaclacl
FROM pg_catalog.pg_default_acl d JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'public';

REVOKE ALL ON ALL TABLES IN SCHEMA backup_security_grants FROM PUBLIC, anon, authenticated;

-- 1. SECURITY DEFINER functions -----------------------------------------------------------------
DO $$
DECLARE
  f record;
  r text;
  keep_anon constant text[] := ARRAY['get_registration_locations', 'echims_guardian_registration_locations'];
  changed int := 0;
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure AS sig, p.proname,
           (p.pronargs = 1 AND p.proargtypes[0] = 'jsonb'::regtype AND p.prorettype = 'jsonb'::regtype) AS hook_shape
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND p.proname <> ALL (keep_anon)
      AND pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                      WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    -- Keep every other role's current access before PUBLIC goes.
    FOREACH r IN ARRAY ARRAY['authenticated', 'service_role', 'postgres'] || CASE WHEN f.hook_shape THEN ARRAY['supabase_auth_admin'] ELSE ARRAY[]::text[] END
    LOOP
      IF pg_catalog.to_regrole(r) IS NOT NULL AND pg_catalog.has_function_privilege(r, f.oid, 'EXECUTE') THEN
        EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I', f.sig, r);
      END IF;
    END LOOP;
    EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    IF pg_catalog.has_function_privilege('anon', f.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon can still execute % (granted through another role?)', f.sig;
    END IF;
    changed := changed + 1;
  END LOOP;
  RAISE NOTICE 'security_grants: anon/PUBLIC EXECUTE revoked on % definer functions (audit counted 44 incl. the 2 kept)', changed;
END $$;

-- 2. anon table writes --------------------------------------------------------------------------
DO $$
DECLARE t record; changed int := 0;
BEGIN
  FOR t IN
    SELECT c.oid, c.oid::regclass AS rel
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                      WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
      AND (pg_catalog.has_table_privilege('anon', c.oid, 'INSERT') OR pg_catalog.has_table_privilege('anon', c.oid, 'UPDATE')
        OR pg_catalog.has_table_privilege('anon', c.oid, 'DELETE') OR pg_catalog.has_table_privilege('anon', c.oid, 'TRUNCATE'))
  LOOP
    EXECUTE pg_catalog.format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE %s FROM anon', t.rel);
    IF pg_catalog.has_table_privilege('anon', t.oid, 'INSERT') OR pg_catalog.has_table_privilege('anon', t.oid, 'UPDATE')
       OR pg_catalog.has_table_privilege('anon', t.oid, 'DELETE') OR pg_catalog.has_table_privilege('anon', t.oid, 'TRUNCATE') THEN
      RAISE EXCEPTION 'anon still has a write privilege on % (granted to PUBLIC?)', t.rel;
    END IF;
    changed := changed + 1;
  END LOOP;
  RAISE NOTICE 'security_grants: anon writes revoked on % tables/views (audit counted ~30)', changed;
END $$;

-- 3. Policies written TO public -> TO authenticated ---------------------------------------------
DO $$
DECLARE p record; changed int := 0;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND 'public' = ANY (roles))
     <> (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND roles = '{public}'::name[]) THEN
    RAISE EXCEPTION 'A policy lists public together with other roles; review it by hand.';
  END IF;
  FOR p IN SELECT tablename, policyname FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND roles = '{public}'::name[]
  LOOP
    EXECUTE pg_catalog.format('ALTER POLICY %I ON public.%I TO authenticated', p.policyname, p.tablename);
    changed := changed + 1;
  END LOOP;
  IF changed <> 7 THEN
    RAISE EXCEPTION 'Expected the 7 public-role policies from the audit, found %. Re-check before applying.', changed;
  END IF;
END $$;

-- 4. Default privileges for objects postgres creates later in public ---------------------------
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;
