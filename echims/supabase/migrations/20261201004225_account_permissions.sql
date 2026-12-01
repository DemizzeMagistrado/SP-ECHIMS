-- APPLIED 2026-12-01 as live version 20261201004225 (account_permissions).
-- Account permissions (High). Rollback: supabase/proposals/account_permissions.ROLLBACK.sql
--
-- Why: policy self_update_users lets every signed-in user UPDATE every column of their own
-- public.users row, including account_status. Tested 2026-12-01 (rolled back): an INACTIVE BHW
-- set its own status to ACTIVE; a PENDING registrant can approve itself the same way, and a
-- suspended user can unsuspend itself. Nothing in the app writes the caller's own users row
-- (all writes go through PATCH/DELETE /api/admin/users as the Administrator), so the policy goes.
--
-- anon also holds INSERT/UPDATE/DELETE/TRUNCATE on the account tables. RLS denies anon today
-- (no anon policies), but the grants should not exist (CLAUDE.md: authenticated only).
-- Writes stay Admin-only through the existing admin_all_* policies (is_admin() = active Admin).

DROP POLICY self_update_users ON public.users;

REVOKE ALL ON public.users, public.administrator, public.health_worker, public.public_health_nurse,
  public.rural_health_midwife, public.barangay_health_worker, public.barangay_nutrition_scholar,
  public.health_worker_assignment FROM anon;
