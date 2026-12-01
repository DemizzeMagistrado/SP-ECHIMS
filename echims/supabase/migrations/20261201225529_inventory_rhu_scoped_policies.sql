-- APPLIED 2026-12-02 as live version 20261201225529 (inventory_rhu_scoped_policies).
-- RBAC audit finding H1 + H2: inventory and inventory_transaction.
-- Rollback: supabase/proposals/inventory_rhu_scoped_policies.ROLLBACK.sql
--
-- Why:
--   H1  admin_phn_all_inventory / admin_phn_all_inventory_transaction (live migration
--       20260924064143) grant FOR ALL to any active PHN: read and write every RHU's stock and
--       stock ledger. The paper limits the PHN to their own RHU (inv_receive_stock and
--       inv_allocate_stock already enforce that; the table policies do not).
--   H2  assigned_worker_insert_transaction lets any active health worker (PHN, RHM, BHW, BNS)
--       insert ledger rows directly for an assigned barangay, skipping inv_log_usage (RHM-only,
--       quantity and batch checks). BHW and BNS have no inventory role in the paper.
--
-- After this:
--   Administrator  all rows (unchanged; see the open Admin question).
--   PHN            rows whose barangay is in the PHN's RHU, read and write.
--   RHM / BHW / BNS  read their assigned barangays (unchanged: BHW/BNS need it to pick supplement
--                  batches on the Supplementation page). No direct ledger inserts: every ledger
--                  write goes through SECURITY DEFINER RPCs (inv_log_usage, inv_receive_stock,
--                  inv_allocate_stock, msp_*), which keep their own role and scope checks.
-- The only direct ledger/stock writes in the app are by the PHN in the vaccine batch decision
-- route, for the request's target barangay: still allowed (own RHU).

DROP POLICY admin_phn_all_inventory ON public.inventory;
CREATE POLICY admin_all_inventory ON public.inventory
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY phn_rhu_inventory ON public.inventory
  FOR ALL TO authenticated
  USING (public.is_phn_assigned_to_rhu(barangay_id))
  WITH CHECK (public.is_phn_assigned_to_rhu(barangay_id));

DROP POLICY admin_phn_all_inventory_transaction ON public.inventory_transaction;
CREATE POLICY admin_all_inventory_transaction ON public.inventory_transaction
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY phn_rhu_inventory_transaction ON public.inventory_transaction
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.inventory i
                 WHERE i.inventory_id = inventory_transaction.inventory_id
                   AND public.is_phn_assigned_to_rhu(i.barangay_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.inventory i
                      WHERE i.inventory_id = inventory_transaction.inventory_id
                        AND public.is_phn_assigned_to_rhu(i.barangay_id)));

DROP POLICY assigned_worker_insert_transaction ON public.inventory_transaction;
