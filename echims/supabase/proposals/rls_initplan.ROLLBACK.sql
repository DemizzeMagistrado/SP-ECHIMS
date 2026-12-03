-- ROLLBACK for rls_initplan.PROPOSED.sql: puts every public policy's USING / WITH CHECK back to the
-- text saved in backup_rls_initplan.policy_expr. Leaves the backup schema in place.

DO $$
DECLARE b record; cur record;
BEGIN
  IF pg_catalog.to_regclass('backup_rls_initplan.policy_expr') IS NULL THEN
    RAISE EXCEPTION 'backup_rls_initplan is missing; nothing to roll back from.';
  END IF;
  FOR b IN SELECT * FROM backup_rls_initplan.policy_expr LOOP
    SELECT qual, with_check INTO cur FROM pg_catalog.pg_policies
      WHERE schemaname = b.schemaname AND tablename = b.tablename AND policyname = b.policyname;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN cur.qual IS NOT DISTINCT FROM b.qual AND cur.with_check IS NOT DISTINCT FROM b.with_check;
    EXECUTE pg_catalog.format('ALTER POLICY %I ON %I.%I', b.policyname, b.schemaname, b.tablename)
      || CASE WHEN b.qual IS NOT NULL THEN ' USING (' || b.qual || ')' ELSE '' END
      || CASE WHEN b.with_check IS NOT NULL THEN ' WITH CHECK (' || b.with_check || ')' ELSE '' END;
  END LOOP;
END $$;
