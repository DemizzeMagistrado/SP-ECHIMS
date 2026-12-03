-- ROLLBACK for security_grants.PROPOSED.sql. Restores the grants, policy roles and default
-- privileges saved in schema backup_security_grants (written by step 0 of the proposal).
-- Puts back exactly what anon / PUBLIC had and removes the explicit grants the proposal added for
-- roles that had no explicit entry before. Leaves the backup schema in place.

DO $$
BEGIN
  IF pg_catalog.to_regclass('backup_security_grants.function_acl') IS NULL THEN
    RAISE EXCEPTION 'backup_security_grants is missing; nothing to roll back from.';
  END IF;
END $$;

-- 1. Functions
DO $$
DECLARE
  b record;
  had_public boolean; had_anon boolean;
  r text;
BEGIN
  FOR b IN SELECT * FROM backup_security_grants.function_acl WHERE pg_catalog.to_regprocedure(signature) IS NOT NULL
  LOOP
    SELECT bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
           bool_or(a.grantee = 'anon'::regrole AND a.privilege_type = 'EXECUTE')
      INTO had_public, had_anon
      FROM pg_catalog.aclexplode(coalesce(b.proacl, pg_catalog.acldefault('f', b.owner::regrole))) a;
    IF had_public THEN EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC', b.signature); END IF;
    IF had_anon THEN EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO anon', b.signature); END IF;
    -- Remove explicit grants the proposal added (role had no explicit entry before, and is not the owner).
    FOREACH r IN ARRAY ARRAY['authenticated', 'service_role', 'postgres', 'supabase_auth_admin']
    LOOP
      CONTINUE WHEN pg_catalog.to_regrole(r) IS NULL OR r = b.owner;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(b.proacl, pg_catalog.acldefault('f', b.owner::regrole))) a
                     WHERE a.grantee = r::regrole AND a.privilege_type = 'EXECUTE') THEN
        EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM %I', b.signature, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 2. anon table writes
DO $$
DECLARE b record; privs text;
BEGIN
  FOR b IN SELECT * FROM backup_security_grants.table_acl WHERE pg_catalog.to_regclass(relation) IS NOT NULL
  LOOP
    SELECT string_agg(DISTINCT a.privilege_type, ', ') INTO privs
      FROM pg_catalog.aclexplode(coalesce(b.relacl, pg_catalog.acldefault('r', b.owner::regrole))) a
      WHERE a.grantee = 'anon'::regrole AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
    IF privs IS NOT NULL THEN
      EXECUTE pg_catalog.format('GRANT %s ON TABLE %s TO anon', privs, b.relation);
    END IF;
  END LOOP;
END $$;

-- 3. Policies back to TO public
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT * FROM backup_security_grants.policy_roles
  LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = b.schemaname AND tablename = b.tablename AND policyname = b.policyname) THEN
      EXECUTE pg_catalog.format('ALTER POLICY %I ON %I.%I TO public', b.policyname, b.schemaname, b.tablename);
    END IF;
  END LOOP;
END $$;

-- 4. Default privileges (only what anon had before)
DO $$
DECLARE b record; privs text;
BEGIN
  FOR b IN SELECT * FROM backup_security_grants.default_acl WHERE role = 'postgres'
  LOOP
    IF b.defaclobjtype = 'r' THEN
      SELECT string_agg(DISTINCT a.privilege_type, ', ') INTO privs FROM pg_catalog.aclexplode(b.defaclacl) a
        WHERE a.grantee = 'anon'::regrole AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
      IF privs IS NOT NULL THEN
        EXECUTE pg_catalog.format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT %s ON TABLES TO anon', privs);
      END IF;
    ELSIF b.defaclobjtype = 'f' AND EXISTS (SELECT 1 FROM pg_catalog.aclexplode(b.defaclacl) a
                                            WHERE a.grantee = 'anon'::regrole AND a.privilege_type = 'EXECUTE') THEN
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon;
    END IF;
  END LOOP;
END $$;
