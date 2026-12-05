-- ROLLBACK for admin_no_masterlist.PROPOSED.sql: restores mlu_can_manage() and mlu_in_scope() from
-- the saved definitions, puts the two batch SELECT policies back, and drops mlu_can_view_batch().
-- Leaves the backup schema in place.

DO $$
DECLARE b record;
BEGIN
  IF pg_catalog.to_regclass('backup_admin_no_masterlist.function_defs') IS NULL THEN
    RAISE EXCEPTION 'backup_admin_no_masterlist is missing; nothing to roll back from.';
  END IF;
  FOR b IN SELECT * FROM backup_admin_no_masterlist.function_defs LOOP
    EXECUTE b.definition;  -- CREATE OR REPLACE with the saved body; grants are kept
  END LOOP;
  FOR b IN SELECT * FROM backup_admin_no_masterlist.policy_expr LOOP
    EXECUTE pg_catalog.format('ALTER POLICY %I ON public.%I USING (%s)', b.policyname, b.tablename, b.qual);
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.mlu_can_view_batch(bigint);
