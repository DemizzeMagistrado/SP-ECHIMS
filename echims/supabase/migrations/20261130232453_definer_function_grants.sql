-- RBAC audit finding H4 (+ M1 and the anon grants on the inventory RPCs).
-- Applied to the live project on 2026-11-30 as migration 20261130232453 (one transaction), after a
-- rolled-back test (before / after / rollback) matched.
-- Rollback: supabase/proposals/definer_function_grants.ROLLBACK.sql
--
-- Why:
--   H4  nip_consume_vaccine_dose(bigint, uuid) is SECURITY DEFINER, executable by anon and PUBLIC,
--       checks no caller, deducts vaccine stock for an approved record and writes a ledger row with a
--       caller-chosen performed_by. Nothing in the app or the database calls it.
--   M   refresh_nutrition_worsening_alerts(bigint, uuid) is SECURITY DEFINER and executable by anon
--       (not by authenticated); it writes alerts with a caller-chosen actor. Only the database's own
--       triggers call it, and they already work without an authenticated grant, so only anon loses it.
--   L   The inventory RPCs are anon/PUBLIC-executable. Each rejects a caller with no auth.uid()
--       ('Please sign in.'), so this is hygiene: the API routes call them as authenticated.
-- The is_* role helpers stay executable: RLS policies written TO public evaluate them for anon.

REVOKE ALL ON FUNCTION public.nip_consume_vaccine_dose(bigint, uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.refresh_nutrition_worsening_alerts(bigint, uuid) FROM PUBLIC, anon;

DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public'
             AND p.proname IN ('inv_create_replenishment','inv_decide_replenishment','inv_log_usage','inv_allocate_stock')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;
