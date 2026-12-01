-- ROLLBACK for security_corrections.PROPOSED.sql: restores every policy and function as found on
-- 2026-12-02. Vaccine batch requests created through inv_request_vaccine_batch are kept.

ALTER POLICY health_worker_insert_guardian ON public.guardian WITH CHECK (public.is_health_worker());

ALTER POLICY msp_view_inventory_batch ON public.inventory_batch
  USING (EXISTS (SELECT 1 FROM public.inventory i
                 WHERE i.inventory_id = inventory_batch.inventory_id AND public.msp_can_access_barangay(i.barangay_id, 'VIEW')));
ALTER POLICY assigned_worker_select_transaction ON public.inventory_transaction
  USING (public.is_health_worker() AND EXISTS (SELECT 1 FROM public.inventory i
         WHERE i.inventory_id = inventory_transaction.inventory_id AND public.is_assigned_to_barangay(i.barangay_id)));
ALTER POLICY assigned_worker_select_inventory ON public.inventory
  USING (public.is_health_worker() AND public.is_assigned_to_barangay(barangay_id));

DO $$
DECLARE d text := pg_get_functiondef('public.msp_record_supplementation'::regproc); n text;
BEGIN
  n := replace(d, 'Only an active RHM, BHW or BNS assigned to this child''''s barangay can record supplementation.', 'Only active assigned BHW/BNS can record supplementation.');
  IF n = d THEN RAISE EXCEPTION 'msp_record_supplementation does not contain the proposed message.'; END IF;
  EXECUTE n;
END $$;

DROP FUNCTION public.inventory_alert_thresholds();
ALTER POLICY alr_read_rules ON public.alert_rule USING (public.alr_is_active_admin() OR public.is_phn());
CREATE POLICY all_read_vaccine_audit ON public.vaccine_audit_log FOR SELECT TO public USING (auth.uid() IS NOT NULL);

ALTER POLICY assigned_worker_select_sms ON public.sms_notification
  USING (public.is_health_worker() AND EXISTS (
    SELECT 1 FROM public.child c WHERE c.child_id = sms_notification.child_id AND public.is_assigned_to_barangay(c.barangay_id)));

DROP POLICY phn_rhu_update_stock_request ON public.stock_request;
DROP POLICY phn_rhu_select_stock_request ON public.stock_request;
CREATE POLICY phn_rhu_stock_request ON public.stock_request
  FOR ALL TO authenticated
  USING (public.is_phn_assigned_to_rhu(target_barangay_id))
  WITH CHECK (public.is_phn_assigned_to_rhu(target_barangay_id));
CREATE POLICY requester_insert_stock_request ON public.stock_request
  FOR INSERT TO authenticated
  WITH CHECK (public.is_health_worker() AND requested_by = auth.uid() AND status::text = 'PENDING'
              AND EXISTS (SELECT 1 FROM public.rural_health_midwife r WHERE r.user_id = auth.uid())
              AND public.is_assigned_to_barangay(target_barangay_id));
DROP FUNCTION public.inv_request_vaccine_batch(bigint, bigint, numeric, text, text);

DO $$
DECLARE d text := pg_get_functiondef('public.mlu_can_manage()'::regprocedure); n text;
BEGIN
  n := replace(d, 'public.is_admin() OR public.is_phn() OR public.is_midwife() /* echims:mlu-no-bhw */', 'public.is_admin() OR public.is_phn() OR public.is_midwife() OR public.is_bhw()');
  IF n = d THEN RAISE EXCEPTION 'mlu_can_manage does not contain the proposed patch.'; END IF;
  EXECUTE n;
  d := pg_get_functiondef('public.mlu_in_scope(bigint)'::regprocedure);
  n := replace(d, 'public.is_midwife() /* echims:mlu-no-bhw */ AND public.is_assigned_to_barangay(p_barangay_id)', '(public.is_midwife() OR public.is_bhw()) AND public.is_assigned_to_barangay(p_barangay_id)');
  IF n = d THEN RAISE EXCEPTION 'mlu_in_scope does not contain the proposed patch.'; END IF;
  EXECUTE n;
END $$;
