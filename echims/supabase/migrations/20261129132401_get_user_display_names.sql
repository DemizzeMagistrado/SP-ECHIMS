-- UAT Group 1: staff names showed as "—" for non-admins because RLS on users only lets a
-- non-admin read their own row. This returns user_id + full_name for the given ids, only for
-- users the caller already shares scope with. It does not change the RLS policy on users and
-- cannot be used to list all staff: unknown or out-of-scope ids return nothing.
--
-- A name is returned when the caller is an active administrator, or the target is:
--   the caller; an administrator; staff with an ACTIVE assignment in one of the caller's
--   barangays; a PHN of the RHU of one of those barangays; or the recorder/approver of a
--   vaccination record, or requester/approver of a stock request, in one of those barangays.
-- The caller's barangays follow the same helpers RLS uses (get_health_activity_people pattern).

CREATE OR REPLACE FUNCTION public.get_user_display_names(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, full_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_user_ids IS NULL THEN
    RETURN;
  END IF;
  IF cardinality(p_user_ids) > 200 THEN
    RAISE EXCEPTION 'get_user_display_names accepts at most 200 ids' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH caller_brgy AS (
    SELECT b.barangay_id, b.rhu_id
    FROM public.barangay b
    WHERE public.is_phn_assigned_to_rhu(b.barangay_id)
       OR (public.is_active_health_worker() AND public.is_assigned_to_barangay(b.barangay_id))
  )
  SELECT u.user_id, u.full_name::text
  FROM public.users u
  WHERE u.user_id = ANY(p_user_ids)
    AND u.full_name IS NOT NULL
    AND (
      public.is_active_administrator()
      OR u.user_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.administrator a WHERE a.user_id = u.user_id)
      OR EXISTS (
        SELECT 1 FROM public.health_worker_assignment hwa
        JOIN caller_brgy cb ON cb.barangay_id = hwa.barangay_id
        WHERE hwa.user_id = u.user_id AND hwa.status = 'ACTIVE'
      )
      OR EXISTS (
        SELECT 1 FROM public.public_health_nurse phn
        JOIN caller_brgy cb ON cb.rhu_id = phn.rhu_id
        WHERE phn.user_id = u.user_id
      )
      OR EXISTS (
        SELECT 1 FROM public.vaccination_record vr
        JOIN public.child c ON c.child_id = vr.child_id
        JOIN caller_brgy cb ON cb.barangay_id = c.barangay_id
        WHERE u.user_id IN (vr.recorded_by, vr.approved_by)
      )
      OR EXISTS (
        SELECT 1 FROM public.stock_request sr
        JOIN caller_brgy cb ON cb.barangay_id = sr.target_barangay_id
        WHERE u.user_id IN (sr.requested_by, sr.approved_by)
      )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_display_names(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_user_display_names(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_user_display_names(uuid[]) TO authenticated;
