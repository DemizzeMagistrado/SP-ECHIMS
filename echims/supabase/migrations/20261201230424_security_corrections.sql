-- APPLIED 2026-12-02 as live version 20261201230424 (security_corrections).
-- guardian_scoped_policies. Rollback: supabase/proposals/security_corrections.ROLLBACK.sql
-- RBAC audit 2026-12-01, groups B and L (decisions of 2026-12-02).

-- B1. Masterlist upload: Administrator, PHN and RHM (decision 2026-12-02); not BHW. The RHM stays
--     limited to its assigned barangays: mlu_in_scope() already checks the RHM's active assignment
--     for every staging row and at import (upload batch rows carry no barangay; their staging rows
--     do). BHW is removed from both functions.
DO $$
DECLARE d text := pg_get_functiondef('public.mlu_can_manage()'::regprocedure); n text;
BEGIN
  n := replace(d, 'public.is_admin() OR public.is_phn() OR public.is_midwife() OR public.is_bhw()', 'public.is_admin() OR public.is_phn() OR public.is_midwife() /* echims:mlu-no-bhw */');
  IF n = d THEN RAISE EXCEPTION 'mlu_can_manage changed since 2026-12-02; patch not applied.'; END IF;
  EXECUTE n;
  d := pg_get_functiondef('public.mlu_in_scope(bigint)'::regprocedure);
  n := replace(d, '(public.is_midwife() OR public.is_bhw()) AND public.is_assigned_to_barangay(p_barangay_id)', 'public.is_midwife() /* echims:mlu-no-bhw */ AND public.is_assigned_to_barangay(p_barangay_id)');
  IF n = d THEN RAISE EXCEPTION 'mlu_in_scope changed since 2026-12-02; patch not applied.'; END IF;
  EXECUTE n;
END $$;

-- B2. No direct stock request inserts. The RHM requests through functions only
--     (inv_create_replenishment, request_supplement_stock, and the new inv_request_vaccine_batch);
--     the PHN keeps reading and deciding (UPDATE) requests in the own RHU.
CREATE FUNCTION public.inv_request_vaccine_batch(p_vaccine_id bigint, p_barangay_id bigint, p_quantity numeric, p_batch_number text, p_remarks text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_midwife() OR NOT public.is_assigned_to_barangay(p_barangay_id) THEN
    RAISE EXCEPTION 'Only the assigned Rural Health Midwife can request a vaccine batch for this barangay.' USING ERRCODE = '42501';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 OR p_quantity <> trunc(p_quantity) OR p_quantity > 100000 THEN
    RAISE EXCEPTION 'Enter a whole number of doses from 1 to 100,000.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vaccine WHERE vaccine_id = p_vaccine_id) THEN
    RAISE EXCEPTION 'Vaccine not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NULLIF(btrim(p_batch_number), '') IS NULL THEN
    RAISE EXCEPTION 'A batch number is required.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.stock_request (request_type, request_date, requested_quantity, status, remarks, batch_number, target_barangay_id, requested_by, item_id)
  VALUES ('VACCINE_BATCH', timezone('Asia/Manila', now())::date, p_quantity, 'PENDING', NULLIF(btrim(p_remarks), ''), btrim(p_batch_number), p_barangay_id, auth.uid(), p_vaccine_id)
  RETURNING stock_request_id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.inv_request_vaccine_batch(bigint, bigint, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inv_request_vaccine_batch(bigint, bigint, numeric, text, text) TO authenticated;

DROP POLICY requester_insert_stock_request ON public.stock_request;
DROP POLICY phn_rhu_stock_request ON public.stock_request;
CREATE POLICY phn_rhu_select_stock_request ON public.stock_request
  FOR SELECT TO authenticated USING (public.is_phn_assigned_to_rhu(target_barangay_id));
CREATE POLICY phn_rhu_update_stock_request ON public.stock_request
  FOR UPDATE TO authenticated
  USING (public.is_phn_assigned_to_rhu(target_barangay_id))
  WITH CHECK (public.is_phn_assigned_to_rhu(target_barangay_id));

-- B3. BNS has no SMS role: it no longer reads the SMS log (RHM and BHW still do).
ALTER POLICY assigned_worker_select_sms ON public.sms_notification
  USING (public.is_health_worker() AND NOT public.is_bns() AND EXISTS (
    SELECT 1 FROM public.child c WHERE c.child_id = sms_notification.child_id AND public.is_assigned_to_barangay(c.barangay_id)));

-- B4. Configuration records are the Administrator's: the vaccine catalog audit log and the alert
--     rules. Stock Overview only needs the active inventory thresholds, served by a read-only
--     function instead of the alert_rule table.
DROP POLICY all_read_vaccine_audit ON public.vaccine_audit_log;
ALTER POLICY alr_read_rules ON public.alert_rule USING (public.alr_is_active_admin());

CREATE FUNCTION public.inventory_alert_thresholds()
RETURNS TABLE (evaluator_type text, condition_parameters jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.evaluator_type::text, r.condition_parameters
  FROM public.alert_rule r
  WHERE auth.uid() IS NOT NULL AND r.status = 'ACTIVE'
    AND r.evaluator_type IN ('INVENTORY_LOW_STOCK', 'INVENTORY_NEAR_EXPIRY');
$$;
REVOKE ALL ON FUNCTION public.inventory_alert_thresholds() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_alert_thresholds() TO authenticated;

-- B5. The supplementation refusal named only BHW/BNS, but an assigned RHM may record too (M9 kept).
DO $$
DECLARE d text := pg_get_functiondef('public.msp_record_supplementation'::regproc); n text;
BEGIN
  n := replace(d, 'Only active assigned BHW/BNS can record supplementation.', 'Only an active RHM, BHW or BNS assigned to this child''''s barangay can record supplementation.');
  IF n = d THEN RAISE EXCEPTION 'msp_record_supplementation message not found; patch not applied.'; END IF;
  EXECUTE n;
END $$;

-- L4. BHW and BNS have no inventory role. They keep only the supplement batches their approved
--     supplementation recording needs (BHW: M9; BNS: routine supplementation); the RHM keeps the
--     assigned barangays' full inventory; the PHN and Administrator policies are unchanged.
ALTER POLICY assigned_worker_select_inventory ON public.inventory
  USING (public.is_health_worker() AND public.is_assigned_to_barangay(barangay_id)
         AND (public.is_midwife() OR item_id IN (SELECT s.supplement_id FROM public.supplement s)));
ALTER POLICY assigned_worker_select_transaction ON public.inventory_transaction
  USING (public.is_health_worker() AND EXISTS (
    SELECT 1 FROM public.inventory i
    WHERE i.inventory_id = inventory_transaction.inventory_id AND public.is_assigned_to_barangay(i.barangay_id)
      AND (public.is_midwife() OR i.item_id IN (SELECT s.supplement_id FROM public.supplement s))));
ALTER POLICY msp_view_inventory_batch ON public.inventory_batch
  USING (EXISTS (
    SELECT 1 FROM public.inventory i
    WHERE i.inventory_id = inventory_batch.inventory_id AND public.msp_can_access_barangay(i.barangay_id, 'VIEW')
      AND (NOT (public.is_bhw() OR public.is_bns()) OR i.item_id IN (SELECT s.supplement_id FROM public.supplement s))));

-- L6. The BNS does not register children, so it does not create guardians (M3 covers its direct
--     child and household writes, not guardian creation). RHM, BHW and PHN keep creating them.
ALTER POLICY health_worker_insert_guardian ON public.guardian
  WITH CHECK (public.is_health_worker() AND NOT public.is_bns());
