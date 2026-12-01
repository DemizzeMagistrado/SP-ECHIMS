-- APPLIED 2026-12-01 as live version 20261201013720 (deleted_accounts). Backup of the 3 backfilled rows kept locally, not committed.
-- Deleted accounts. Rollback: supabase/proposals/deleted_accounts.ROLLBACK.sql
-- Independent of workplace_assignment (it releases the workplace itself).
--
-- Today "Delete" only sets users.account_status = 'DELETED': the email and username stay taken in
-- public.users (unique), so the same person cannot register again ("Database error saving new
-- user"), and a deleted PHN keeps the RHU.
--
-- admin_delete_account(user_id), Administrator only, account must not be ACTIVE:
--   1. releases the RHU / barangays;
--   2. tries a full delete (notification rows, profile, role rows, assignments, Auth user) inside a
--      savepoint; any foreign-key violation means the person has history, so instead
--   3. keeps user_id, full name and role (old records still show who did them), replaces email,
--      username and contact with placeholders, clears the employee ID and licence number (the
--      employee ID is unique), and removes the Auth user (or, when Auth rows are
--      still referenced by masterlist uploads, strips its email, password, sessions and identities);
--   4. writes account_deletion_log (who deleted, when, role, mode; no personal details).
-- Guardian accounts are not in public.users and are never touched.
-- Registration: validate_registration_geography (already called before signUp) now says when the
-- username or employee ID is taken; a taken email gets a generic message, so the form cannot be
-- used to learn whether someone is registered.

-- 1. Deletion log -------------------------------------------------------------------------------
CREATE TABLE public.account_deletion_log (
  log_id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deleted_user_id uuid NOT NULL,      -- no FK: the user row may be gone
  role            text,
  mode            text NOT NULL CHECK (mode IN ('FULL', 'ANONYMIZED')),
  deleted_by      uuid,               -- null = migration backfill
  deleted_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_deletion_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_select_account_deletion_log ON public.account_deletion_log
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.account_deletion_log FROM anon, authenticated;
GRANT SELECT ON public.account_deletion_log TO authenticated;

-- 2. The delete ---------------------------------------------------------------------------------
-- Errors start with a code the API maps to a message: SELF, STILL_ACTIVE, LAST_ADMIN.
CREATE FUNCTION public.admin_delete_account(p_user_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_status text;
  v_role text;
  v_mode text;
  v_placeholder text := 'deleted+' || p_user_id || '@deleted.invalid';
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501';
  END IF;
  IF p_user_id = auth.uid() THEN RAISE EXCEPTION 'SELF: You cannot delete your own account.'; END IF;
  SELECT account_status INTO v_status FROM public.users WHERE user_id = p_user_id;
  IF v_status IS NULL THEN RAISE EXCEPTION 'User not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_status = 'ACTIVE' THEN RAISE EXCEPTION 'STILL_ACTIVE: Deactivate the account before deleting it.'; END IF;
  v_role := CASE
    WHEN EXISTS (SELECT 1 FROM public.administrator WHERE user_id = p_user_id) THEN 'Administrator'
    WHEN EXISTS (SELECT 1 FROM public.public_health_nurse WHERE user_id = p_user_id) THEN 'Public Health Nurse'
    WHEN EXISTS (SELECT 1 FROM public.rural_health_midwife WHERE user_id = p_user_id) THEN 'Rural Health Midwife'
    WHEN EXISTS (SELECT 1 FROM public.barangay_health_worker WHERE user_id = p_user_id) THEN 'Barangay Health Worker'
    WHEN EXISTS (SELECT 1 FROM public.barangay_nutrition_scholar WHERE user_id = p_user_id) THEN 'Barangay Nutrition Scholar'
  END;
  IF v_role = 'Administrator' AND NOT EXISTS (
    SELECT 1 FROM public.administrator a JOIN public.users u USING (user_id)
    WHERE a.user_id <> p_user_id AND u.account_status = 'ACTIVE') THEN
    RAISE EXCEPTION 'LAST_ADMIN: Cannot delete the last active Administrator.';
  END IF;

  UPDATE public.public_health_nurse SET rhu_id = NULL WHERE user_id = p_user_id AND rhu_id IS NOT NULL;
  UPDATE public.health_worker_assignment SET status = 'INACTIVE' WHERE user_id = p_user_id AND status <> 'INACTIVE';

  -- Acting on an alert is history too: deleting the user would null alert.actor_id, which the
  -- alert guard trigger refuses.
  IF EXISTS (SELECT 1 FROM public.alert WHERE actor_id = p_user_id) THEN
    v_mode := 'ANONYMIZED';
  ELSE
    BEGIN
      DELETE FROM public.alert WHERE recipient_id = p_user_id;
      DELETE FROM public.child_age_archive_notice WHERE recipient_id = p_user_id;
      DELETE FROM public.child_transfer_notification WHERE recipient_id = p_user_id;
      DELETE FROM public.users WHERE user_id = p_user_id;   -- cascades role rows and assignments
      DELETE FROM auth.users WHERE id = p_user_id;          -- cascades sessions and identities
      v_mode := 'FULL';
    EXCEPTION WHEN foreign_key_violation THEN
      v_mode := 'ANONYMIZED';                               -- the savepoint undid the deletes above
    END;
  END IF;

  IF v_mode = 'ANONYMIZED' THEN
    UPDATE public.users
      SET email = v_placeholder, username = 'deleted-' || p_user_id, contact_number = NULL, account_status = 'DELETED'
      WHERE user_id = p_user_id;
    UPDATE public.health_worker SET employee_id = NULL, license_number = NULL WHERE user_id = p_user_id;
    BEGIN
      DELETE FROM auth.users WHERE id = p_user_id;
    EXCEPTION WHEN foreign_key_violation THEN             -- masterlist_upload_batch.uploaded_by
      DELETE FROM auth.sessions WHERE user_id = p_user_id;
      DELETE FROM auth.identities WHERE user_id = p_user_id;
      UPDATE auth.users SET email = v_placeholder, phone = NULL, encrypted_password = '',
        raw_user_meta_data = '{}'::jsonb, banned_until = 'infinity'
        WHERE id = p_user_id;
    END;
  END IF;

  INSERT INTO public.account_deletion_log (deleted_user_id, role, mode, deleted_by)
  VALUES (p_user_id, v_role, v_mode, auth.uid());
  RETURN v_mode;
END $$;
REVOKE ALL ON FUNCTION public.admin_delete_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_account(uuid) TO authenticated;

-- 3. Registration says what is taken --------------------------------------------------------------
-- The app adds `email` to the metadata it already sends to this function. The email message is
-- deliberately generic; anyone can still learn whether a username or employee ID is taken.
DO $$
DECLARE d text := pg_get_functiondef('public.validate_registration_geography(jsonb)'::regprocedure); n text;
BEGIN
  n := regexp_replace(d, 'BEGIN(\s+)IF v_role NOT IN',
    'BEGIN /* echims:taken-checks */
  IF EXISTS (SELECT 1 FROM public.users WHERE username = btrim(p_metadata->>''username'')) THEN
    RAISE EXCEPTION ''This username is already taken. Choose another.'' USING ERRCODE = ''23505'';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE lower(email) = lower(btrim(p_metadata->>''email''))) THEN
    RAISE EXCEPTION ''This email can''''t be used. Contact the Administrator.'' USING ERRCODE = ''23505'';
  END IF;
  IF EXISTS (SELECT 1 FROM public.health_worker WHERE employee_id = NULLIF(btrim(p_metadata->>''employee_id''), '''')) THEN
    RAISE EXCEPTION ''This employee ID is already registered.'' USING ERRCODE = ''23505'';
  END IF; /* echims:taken-checks-end */\1IF v_role NOT IN');
  IF n = d THEN RAISE EXCEPTION 'validate_registration_geography changed since 2026-12-01; patch not applied.'; END IF;
  EXECUTE n;
END $$;

-- 4. Backfill: accounts already marked DELETED release their email, username, contact and employee
-- ID (3 on 2026-12-01; their Auth users are already gone; 2 still held their username and employee
-- ID after a 2026-11-25 archive to @archive.invalid). Not reversible by the rollback: the rows were
-- backed up to a local file before applying.
UPDATE public.public_health_nurse p SET rhu_id = NULL
  FROM public.users u WHERE u.user_id = p.user_id AND u.account_status = 'DELETED' AND p.rhu_id IS NOT NULL;
UPDATE public.health_worker_assignment h SET status = 'INACTIVE'
  FROM public.users u WHERE u.user_id = h.user_id AND u.account_status = 'DELETED' AND h.status <> 'INACTIVE';
INSERT INTO public.account_deletion_log (deleted_user_id, role, mode, deleted_by)
  SELECT u.user_id,
    CASE WHEN EXISTS (SELECT 1 FROM public.administrator x WHERE x.user_id = u.user_id) THEN 'Administrator'
         WHEN EXISTS (SELECT 1 FROM public.public_health_nurse x WHERE x.user_id = u.user_id) THEN 'Public Health Nurse'
         WHEN EXISTS (SELECT 1 FROM public.rural_health_midwife x WHERE x.user_id = u.user_id) THEN 'Rural Health Midwife'
         WHEN EXISTS (SELECT 1 FROM public.barangay_health_worker x WHERE x.user_id = u.user_id) THEN 'Barangay Health Worker'
         WHEN EXISTS (SELECT 1 FROM public.barangay_nutrition_scholar x WHERE x.user_id = u.user_id) THEN 'Barangay Nutrition Scholar' END,
    'ANONYMIZED', NULL
  FROM public.users u WHERE u.account_status = 'DELETED' AND u.email NOT LIKE 'deleted+%@deleted.invalid';
UPDATE public.health_worker h SET employee_id = NULL, license_number = NULL
  FROM public.users u WHERE u.user_id = h.user_id AND u.account_status = 'DELETED'
    AND (h.employee_id IS NOT NULL OR h.license_number IS NOT NULL);
UPDATE public.users
  SET email = 'deleted+' || user_id || '@deleted.invalid', username = 'deleted-' || user_id, contact_number = NULL
  WHERE account_status = 'DELETED' AND email NOT LIKE 'deleted+%@deleted.invalid';

-- 5. Names of former staff still resolve inside the caller's scope ---------------------------------
-- get_user_display_names matched barangay staff only through an ACTIVE assignment, so a deactivated
-- or deleted worker's name vanished from their old records for the PHN/RHM of that barangay
-- (tested: RHU 1 PHN 0 -> 1 for a deleted Alawihao BHW; RHU 3 PHN stays 0). Any assignment row,
-- current or former, now counts; the caller's own scope check is unchanged.
DO $$
DECLARE d text := pg_get_functiondef('public.get_user_display_names(uuid[])'::regprocedure); n text;
BEGIN
  n := replace(d, 'WHERE hwa.user_id = u.user_id AND hwa.status = ''ACTIVE''', 'WHERE hwa.user_id = u.user_id /* echims:former-staff */');
  IF n = d THEN RAISE EXCEPTION 'get_user_display_names changed since 2026-12-01; patch not applied.'; END IF;
  EXECUTE n;
END $$;
