-- stock_request RLS: scope PHNs to their own RHU and let RHMs read their assigned barangays.
-- Applied to the live project on 2026-11-29 as migration 20261129151420 (one transaction), after a
-- rolled-back role test (PHN, RHM, BHW, BNS, Admin; select, update and insert) matched.
-- Rollback: supabase/proposals/stock_request_rhu_scoped_policies.ROLLBACK.sql
--
-- Why: admin_phn_all_stock_request (live migration 20260924064143, no file in this repo) grants
-- FOR ALL to any active PHN (is_phn() has no RHU check). So a PHN reads every RHU's replenishment
-- and vaccine batch requests, and, because the vaccine batch decision route updates stock_request
-- directly, can approve or return another RHU's batch requests. The rest of the code already
-- assumes RHU scope (inv_decide_replenishment: "a Public Health Nurse of this RHU";
-- msp_stock_request_scope for supplement requests; the replenishment route comment).
--
-- After this:
--   Administrator  all requests, read and write (unchanged).
--   PHN            requests whose target barangay is in the PHN's RHU, read and write. Requests
--                  with no target barangay are not visible to PHNs (none exist on 2026-11-29).
--   RHM            read requests whose target barangay the RHM is actively assigned to (new: today
--                  an RHM reads only requests they made). Insert: own PENDING requests for a
--                  barangay they are actively assigned to (was: any barangay). Decisions and
--                  resubmits go through SECURITY DEFINER RPCs.
--   BHW / BNS      read only requests they made (unchanged); can no longer insert. In the app
--                  neither role can create a request (replenishment and supplement requests use
--                  RHM-only RPCs; vaccine batch requests need 'Vaccine Batch Requests: create',
--                  which only Administrator and RHM have).
-- requester_insert_stock_request was any active health worker (all PHNs are health workers too),
-- own PENDING request, any barangay. PHN inserts are now covered by phn_rhu_stock_request and
-- admin inserts by admin_all_stock_request. is_health_worker() stays so the account must be ACTIVE.
-- Unchanged policies: requester_select_own_stock_request and the three RESTRICTIVE
-- msp_stock_request_*_guard policies (they still apply on top of these).
-- Helpers used are existing SECURITY DEFINER functions: is_admin(), is_phn_assigned_to_rhu(bigint)
-- (active PHN + barangay in their RHU), is_assigned_to_barangay(bigint) (ACTIVE assignment).
-- msp_stock_request_role() cannot be used here: authenticated has no EXECUTE on it.

DROP POLICY admin_phn_all_stock_request ON public.stock_request;

CREATE POLICY admin_all_stock_request ON public.stock_request
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY phn_rhu_stock_request ON public.stock_request
  FOR ALL TO authenticated
  USING (public.is_phn_assigned_to_rhu(target_barangay_id))
  WITH CHECK (public.is_phn_assigned_to_rhu(target_barangay_id));

CREATE POLICY rhm_barangay_select_stock_request ON public.stock_request
  FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.rural_health_midwife r WHERE r.user_id = auth.uid())
    AND public.is_assigned_to_barangay(target_barangay_id)
  );

ALTER POLICY requester_insert_stock_request ON public.stock_request
  WITH CHECK (
    public.is_health_worker()
    AND requested_by = auth.uid()
    AND status = 'PENDING'
    AND EXISTS (SELECT 1 FROM public.rural_health_midwife r WHERE r.user_id = auth.uid())
    AND public.is_assigned_to_barangay(target_barangay_id)
  );
