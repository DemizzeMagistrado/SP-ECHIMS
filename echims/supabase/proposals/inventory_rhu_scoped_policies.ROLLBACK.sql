-- ROLLBACK for inventory_rhu_scoped_policies.PROPOSED.sql.
-- Restores the three policies exactly as live migration 20260924064143 created them and removes
-- the four policies the proposal adds. Run as one transaction.

DROP POLICY IF EXISTS phn_rhu_inventory_transaction ON public.inventory_transaction;
DROP POLICY IF EXISTS admin_all_inventory_transaction ON public.inventory_transaction;
DROP POLICY IF EXISTS phn_rhu_inventory ON public.inventory;
DROP POLICY IF EXISTS admin_all_inventory ON public.inventory;

CREATE POLICY admin_phn_all_inventory ON public.inventory
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_phn())
  WITH CHECK (public.is_admin() OR public.is_phn());
CREATE POLICY admin_phn_all_inventory_transaction ON public.inventory_transaction
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.is_phn())
  WITH CHECK (public.is_admin() OR public.is_phn());
CREATE POLICY assigned_worker_insert_transaction ON public.inventory_transaction
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_health_worker() AND performed_by = auth.uid() AND EXISTS (
      SELECT 1 FROM public.inventory i
      WHERE i.inventory_id = inventory_transaction.inventory_id
        AND public.is_assigned_to_barangay(i.barangay_id)
    )
  );
