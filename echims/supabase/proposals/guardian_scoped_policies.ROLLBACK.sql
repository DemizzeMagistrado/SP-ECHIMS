-- ROLLBACK for guardian_scoped_policies.PROPOSED.sql.
-- Restores admin_phn_all_guardian and health_worker_select_guardian exactly as live migration
-- 20260924064104 created them, removes the two added policies, then drops the helper.

DROP POLICY IF EXISTS phn_rhu_guardian ON public.guardian;
DROP POLICY IF EXISTS admin_all_guardian ON public.guardian;
CREATE POLICY admin_phn_all_guardian ON public.guardian
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_phn())
  WITH CHECK (public.is_admin() OR public.is_phn());
ALTER POLICY health_worker_select_guardian ON public.guardian
  USING (public.is_health_worker());
DROP FUNCTION IF EXISTS public.echims_guardian_in_scope(bigint);
