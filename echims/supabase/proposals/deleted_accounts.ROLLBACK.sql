-- ROLLBACK for deleted_accounts.PROPOSED.sql.
-- Removes the function and the log, and restores validate_registration_geography.
-- NOT restored: accounts already deleted (fully or anonymized) and the step-4 backfill of the
-- 3 DELETED accounts' email/username/contact. Restore those from the backup taken before applying.

DROP FUNCTION public.admin_delete_account(uuid);
DROP TABLE public.account_deletion_log;

DO $$
DECLARE d text := pg_get_functiondef('public.validate_registration_geography(jsonb)'::regprocedure); n text;
BEGIN
  n := regexp_replace(d, 'BEGIN /\* echims:taken-checks \*/.*/\* echims:taken-checks-end \*/', 'BEGIN', 's');
  IF n = d THEN RAISE EXCEPTION 'validate_registration_geography does not contain the proposed patch.'; END IF;
  EXECUTE n;
END $$;

DO $$
DECLARE d text := pg_get_functiondef('public.get_user_display_names(uuid[])'::regprocedure); n text;
BEGIN
  n := replace(d, 'WHERE hwa.user_id = u.user_id /* echims:former-staff */', 'WHERE hwa.user_id = u.user_id AND hwa.status = ''ACTIVE''');
  IF n = d THEN RAISE EXCEPTION 'get_user_display_names does not contain the proposed patch.'; END IF;
  EXECUTE n;
END $$;
