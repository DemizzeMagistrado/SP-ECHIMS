-- ROLLBACK for supabase/migrations/20261129151420_stock_request_rhu_scoped_policies.sql.
-- Restores admin_phn_all_stock_request and requester_insert_stock_request exactly as live migration
-- 20260924064143 created them and removes the three policies the proposal adds. Run as one
-- transaction. Other stock_request policies are untouched.

DROP POLICY IF EXISTS rhm_barangay_select_stock_request ON public.stock_request;
DROP POLICY IF EXISTS phn_rhu_stock_request ON public.stock_request;
DROP POLICY IF EXISTS admin_all_stock_request ON public.stock_request;

CREATE POLICY admin_phn_all_stock_request ON public.stock_request
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_phn())
  WITH CHECK (public.is_admin() OR public.is_phn());

ALTER POLICY requester_insert_stock_request ON public.stock_request
  WITH CHECK (public.is_health_worker() AND requested_by = auth.uid() AND status = 'PENDING');
