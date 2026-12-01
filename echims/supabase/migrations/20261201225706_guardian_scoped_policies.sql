-- APPLIED 2026-12-02 as live version 20261201225706 (guardian_scoped_policies).
-- RBAC audit finding H3: guardian (names, mobile numbers, addresses).
-- Rollback: supabase/proposals/guardian_scoped_policies.ROLLBACK.sql
--
-- Why: health_worker_select_guardian is is_health_worker() only, so every active PHN, RHM, BHW and
-- BNS can read every guardian in every RHU; admin_phn_all_guardian lets any PHN read and change
-- every guardian. The paper limits access to the assigned RHU or barangays.
--
-- After this a guardian is visible to staff when one of the guardian's children is in their scope
-- (PHN: own RHU; RHM/BHW/BNS: assigned barangays), or when the guardian has no child linked yet.
-- The second case keeps registration working: the app creates the guardian, reads it back, then
-- links it to the child in the same request (no unlinked guardians exist on 2026-11-29).
-- The "is it linked to a child in scope" test must ignore the caller's RLS on child, otherwise a
-- guardian whose children are all out of scope would look unlinked; hence the SECURITY DEFINER
-- helper below. Inserts (any active health worker) and the scoped update policy are unchanged.

CREATE OR REPLACE FUNCTION public.echims_guardian_in_scope(p_guardian_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM public.child c WHERE c.guardian_id = p_guardian_id)
    OR EXISTS (
      SELECT 1 FROM public.child c
      WHERE c.guardian_id = p_guardian_id
        AND (public.is_phn_assigned_to_rhu(c.barangay_id)
             OR (public.is_active_health_worker() AND public.is_assigned_to_barangay(c.barangay_id)))
    )
  );
$$;
REVOKE ALL ON FUNCTION public.echims_guardian_in_scope(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.echims_guardian_in_scope(bigint) FROM anon;
GRANT EXECUTE ON FUNCTION public.echims_guardian_in_scope(bigint) TO authenticated;

DROP POLICY admin_phn_all_guardian ON public.guardian;
CREATE POLICY admin_all_guardian ON public.guardian
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY phn_rhu_guardian ON public.guardian
  FOR ALL TO authenticated
  USING (public.is_phn() AND public.echims_guardian_in_scope(guardian_id))
  WITH CHECK (public.is_phn() AND public.echims_guardian_in_scope(guardian_id));

ALTER POLICY health_worker_select_guardian ON public.guardian
  USING (public.is_health_worker() AND public.echims_guardian_in_scope(guardian_id));
