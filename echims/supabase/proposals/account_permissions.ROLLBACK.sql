-- ROLLBACK for account_permissions.PROPOSED.sql: restores the policy and anon grants as found on
-- 2026-12-01 (anon had every table privilege on these tables).

CREATE POLICY self_update_users ON public.users
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

GRANT ALL ON public.users, public.administrator, public.health_worker, public.public_health_nurse,
  public.rural_health_midwife, public.barangay_health_worker, public.barangay_nutrition_scholar,
  public.health_worker_assignment TO anon;
