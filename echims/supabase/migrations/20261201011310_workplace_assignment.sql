-- APPLIED 2026-12-01 as live version 20261201011310 (workplace_assignment). Only data change: PHN 49e845b1 released RHU 2.
-- Workplace assignment (Admin only). Rollback: supabase/proposals/workplace_assignment.ROLLBACK.sql
--
-- Source of truth: public_health_nurse.rhu_id (PHN) and health_worker_assignment (RHM/BHW/BNS).
-- The sign-up metadata is only the *requested* workplace; nothing here reads it after registration.
--
-- Assignment row status after this change:
--   ACTIVE   assigned, account ACTIVE (what is_assigned_to_barangay() matches)
--   PENDING  assigned, account not active (new registration, suspended or deactivated)
--   INACTIVE removed (kept as history)
--
-- Rules enforced in the database:
--   1. An ACTIVE PHN has an RHU; an ACTIVE RHM/BHW/BNS has at least one ACTIVE barangay row
--      (deferred constraint triggers, checked at commit).
--   2. One PHN per RHU: the existing unique index public_health_nurse_one_per_rhu, plus a PHN
--      gives up the RHU when the account stops being ACTIVE. Chosen over a partial index because
--      the index cannot see users.account_status; releasing keeps the index meaning "active PHN".
--      The old value stays in workplace_assignment_history.
--   3. Only existing RHUs/barangays: foreign keys (already present); admin_set_workplace also
--      requires the RHU to be ACTIVE.
--   4. Every change is logged with who, when, old and new.
-- The registration trigger no longer fails when a PHN asks for an RHU that already has a PHN:
-- the account is created without an RHU and the Administrator assigns one.

-- 1. History ------------------------------------------------------------------------------------
CREATE TABLE public.workplace_assignment_history (
  history_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      uuid NOT NULL,            -- no FK: history outlives a fully deleted account
  barangay_id  bigint,                   -- null for a PHN RHU change
  old_rhu_id   bigint,
  new_rhu_id   bigint,
  old_status   text,                     -- barangay rows: ACTIVE / PENDING / INACTIVE / null (new)
  new_status   text,
  changed_by   uuid,                     -- auth.uid(); null = system (registration, migration)
  changed_at   timestamptz NOT NULL DEFAULT now(),
  note         text
);
CREATE INDEX workplace_assignment_history_user_idx ON public.workplace_assignment_history (user_id, changed_at DESC);
ALTER TABLE public.workplace_assignment_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_select_workplace_history ON public.workplace_assignment_history
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.workplace_assignment_history FROM anon, authenticated;
GRANT SELECT ON public.workplace_assignment_history TO authenticated;

CREATE FUNCTION public.echims_log_workplace_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'public_health_nurse' THEN
    IF TG_OP = 'INSERT' OR OLD.rhu_id IS DISTINCT FROM NEW.rhu_id THEN
      INSERT INTO public.workplace_assignment_history (user_id, old_rhu_id, new_rhu_id, changed_by)
      VALUES (NEW.user_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.rhu_id END, NEW.rhu_id, auth.uid());
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.workplace_assignment_history (user_id, barangay_id, old_status, new_status, changed_by, note)
    VALUES (OLD.user_id, OLD.barangay_id, OLD.status, NULL, auth.uid(), 'row deleted');
  ELSIF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.barangay_id IS DISTINCT FROM NEW.barangay_id THEN
    INSERT INTO public.workplace_assignment_history (user_id, barangay_id, old_status, new_status, changed_by)
    VALUES (NEW.user_id, NEW.barangay_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, auth.uid());
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.echims_log_workplace_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER log_phn_workplace AFTER INSERT OR UPDATE OF rhu_id ON public.public_health_nurse
  FOR EACH ROW EXECUTE FUNCTION public.echims_log_workplace_change();
CREATE TRIGGER log_barangay_workplace AFTER INSERT OR UPDATE OR DELETE ON public.health_worker_assignment
  FOR EACH ROW EXECUTE FUNCTION public.echims_log_workplace_change();

-- 2. Rule 1: an active worker always has a workplace (checked at commit) --------------------------
CREATE FUNCTION public.echims_check_workplace()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE user_id = v_user AND account_status = 'ACTIVE') THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.public_health_nurse WHERE user_id = v_user AND rhu_id IS NULL) THEN
    RAISE EXCEPTION 'WORKPLACE_REQUIRED: An active Public Health Nurse must be assigned to an RHU.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.health_worker hw WHERE hw.user_id = v_user)
     AND NOT EXISTS (SELECT 1 FROM public.public_health_nurse WHERE user_id = v_user)
     AND NOT EXISTS (SELECT 1 FROM public.health_worker_assignment WHERE user_id = v_user AND status = 'ACTIVE') THEN
    RAISE EXCEPTION 'WORKPLACE_REQUIRED: An active health worker must be assigned to at least one barangay.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.echims_check_workplace() FROM PUBLIC, anon, authenticated;

CREATE CONSTRAINT TRIGGER require_workplace_on_status AFTER INSERT OR UPDATE OF account_status ON public.users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.echims_check_workplace();
CREATE CONSTRAINT TRIGGER require_workplace_on_phn AFTER UPDATE OR DELETE ON public.public_health_nurse
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.echims_check_workplace();
CREATE CONSTRAINT TRIGGER require_workplace_on_assignment AFTER UPDATE OR DELETE ON public.health_worker_assignment
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.echims_check_workplace();

-- 3. Account status drives the assignment rows; a PHN that stops being active frees the RHU -------
CREATE FUNCTION public.echims_sync_workplace_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.account_status = 'ACTIVE' THEN
    UPDATE public.health_worker_assignment SET status = 'ACTIVE' WHERE user_id = NEW.user_id AND status = 'PENDING';
  ELSIF NEW.account_status IN ('INACTIVE', 'SUSPENDED') THEN
    UPDATE public.health_worker_assignment SET status = 'PENDING' WHERE user_id = NEW.user_id AND status = 'ACTIVE';
    UPDATE public.public_health_nurse SET rhu_id = NULL WHERE user_id = NEW.user_id AND rhu_id IS NOT NULL;
  ELSIF NEW.account_status = 'DELETED' THEN
    UPDATE public.health_worker_assignment SET status = 'INACTIVE' WHERE user_id = NEW.user_id AND status <> 'INACTIVE';
    UPDATE public.public_health_nurse SET rhu_id = NULL WHERE user_id = NEW.user_id AND rhu_id IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.echims_sync_workplace_status() FROM PUBLIC, anon, authenticated;

-- Named to sort before require_workplace_on_status: same-event AFTER triggers fire in name order.
CREATE TRIGGER apply_workplace_on_status AFTER UPDATE OF account_status ON public.users
  FOR EACH ROW WHEN (OLD.account_status IS DISTINCT FROM NEW.account_status)
  EXECUTE FUNCTION public.echims_sync_workplace_status();

-- 4. The Administrator's only write path ---------------------------------------------------------
-- PHN: p_rhu_id (null removes; refused while the account is ACTIVE). RHM/BHW/BNS: p_barangay_ids,
-- the complete new set (empty removes all; refused while ACTIVE). Barangays may span RHUs (one
-- live worker already does). Errors start with a code the API maps to a message:
--   RHU_TAKEN (DETAIL = current PHN's user_id, for the "Change their workplace first" button),
--   RHU_INACTIVE, UNKNOWN_BARANGAY, WRONG_FIELD, NOT_A_WORKER, ACCOUNT_DELETED, WORKPLACE_REQUIRED.
CREATE FUNCTION public.admin_set_workplace(p_user_id uuid, p_rhu_id bigint DEFAULT NULL, p_barangay_ids bigint[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_status text;
  v_is_phn boolean;
  v_holder uuid;
  v_holder_name text;
  v_rhu_name text;
  v_ids bigint[] := COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(p_barangay_ids) x WHERE x IS NOT NULL), '{}');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501';
  END IF;
  SELECT account_status INTO v_status FROM public.users WHERE user_id = p_user_id;
  IF v_status IS NULL THEN RAISE EXCEPTION 'User not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_status = 'DELETED' THEN RAISE EXCEPTION 'ACCOUNT_DELETED: This account was deleted.'; END IF;
  v_is_phn := EXISTS (SELECT 1 FROM public.public_health_nurse WHERE user_id = p_user_id);

  IF v_is_phn THEN
    IF p_barangay_ids IS NOT NULL THEN RAISE EXCEPTION 'WRONG_FIELD: A PHN is assigned to an RHU, not barangays.'; END IF;
    IF p_rhu_id IS NOT NULL THEN
      SELECT rhu_name INTO v_rhu_name FROM public.rhu WHERE rhu_id = p_rhu_id AND account_status = 'ACTIVE';
      IF v_rhu_name IS NULL THEN RAISE EXCEPTION 'RHU_INACTIVE: That RHU does not exist or is not active.'; END IF;
      SELECT p.user_id, u.full_name INTO v_holder, v_holder_name
        FROM public.public_health_nurse p JOIN public.users u USING (user_id)
        WHERE p.rhu_id = p_rhu_id AND p.user_id <> p_user_id;
      IF v_holder IS NOT NULL THEN
        RAISE EXCEPTION 'RHU_TAKEN: % is already the PHN of %.', v_holder_name, v_rhu_name USING DETAIL = v_holder::text;
      END IF;
    END IF;
    UPDATE public.public_health_nurse SET rhu_id = p_rhu_id WHERE user_id = p_user_id AND rhu_id IS DISTINCT FROM p_rhu_id;

  ELSIF EXISTS (SELECT 1 FROM public.health_worker WHERE user_id = p_user_id) THEN
    IF p_rhu_id IS NOT NULL THEN RAISE EXCEPTION 'WRONG_FIELD: RHM, BHW and BNS are assigned to barangays.'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.barangay b WHERE b.barangay_id = x)) THEN
      RAISE EXCEPTION 'UNKNOWN_BARANGAY: One of the barangays does not exist.';
    END IF;
    UPDATE public.health_worker_assignment SET status = CASE WHEN v_status = 'ACTIVE' THEN 'ACTIVE' ELSE 'PENDING' END
      WHERE user_id = p_user_id AND barangay_id = ANY (v_ids)
        AND status IS DISTINCT FROM CASE WHEN v_status = 'ACTIVE' THEN 'ACTIVE' ELSE 'PENDING' END;
    INSERT INTO public.health_worker_assignment (user_id, barangay_id, status, assigned_date)
      SELECT p_user_id, x, CASE WHEN v_status = 'ACTIVE' THEN 'ACTIVE' ELSE 'PENDING' END, CURRENT_DATE
      FROM unnest(v_ids) x
      WHERE NOT EXISTS (SELECT 1 FROM public.health_worker_assignment h WHERE h.user_id = p_user_id AND h.barangay_id = x);
    -- Removed last, so a move never passes through "no barangay" even when checks are immediate.
    UPDATE public.health_worker_assignment SET status = 'INACTIVE'
      WHERE user_id = p_user_id AND status <> 'INACTIVE' AND NOT (barangay_id = ANY (v_ids));
  ELSE
    RAISE EXCEPTION 'NOT_A_WORKER: Administrators have no workplace.';
  END IF;

  SET CONSTRAINTS public.require_workplace_on_phn, public.require_workplace_on_assignment IMMEDIATE;  -- raise here, not at commit
  RETURN jsonb_build_object(
    'user_id', p_user_id,
    'rhu_id', (SELECT rhu_id FROM public.public_health_nurse WHERE user_id = p_user_id),
    'barangay_ids', (SELECT COALESCE(jsonb_agg(barangay_id ORDER BY barangay_id), '[]') FROM public.health_worker_assignment
                     WHERE user_id = p_user_id AND status IN ('ACTIVE', 'PENDING')));
END $$;
REVOKE ALL ON FUNCTION public.admin_set_workplace(uuid, bigint, bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_workplace(uuid, bigint, bigint[]) TO authenticated;

-- 5. Registration: never overwrite an RHU, and do not fail when the RHU already has a PHN ----------
DO $$
DECLARE d text := pg_get_functiondef('public.handle_new_echims_user()'::regprocedure); n text;
BEGIN
  n := regexp_replace(d, 'VALUES\s*\(\s*NEW\.id,\s*v_rhu_id\s*\)\s*ON CONFLICT \(user_id\)\s*DO UPDATE SET\s*rhu_id = EXCLUDED\.rhu_id;',
    'VALUES (NEW.id, CASE WHEN EXISTS (SELECT 1 FROM public.public_health_nurse x WHERE x.rhu_id = v_rhu_id) THEN NULL ELSE v_rhu_id END) /* echims:phn-rhu-free */ ON CONFLICT (user_id) DO NOTHING;');
  IF n = d THEN RAISE EXCEPTION 'handle_new_echims_user changed since 2026-12-01; patch not applied.'; END IF;
  EXECUTE n;
END $$;

-- 6. Data: PHNs whose account is not ACTIVE give up their RHU (frees RHU 2 from an INACTIVE PHN) ---
UPDATE public.public_health_nurse p SET rhu_id = NULL
  FROM public.users u WHERE u.user_id = p.user_id AND u.account_status <> 'ACTIVE' AND p.rhu_id IS NOT NULL;
UPDATE public.health_worker_assignment h SET status = 'PENDING'
  FROM public.users u WHERE u.user_id = h.user_id AND u.account_status IN ('PENDING', 'INACTIVE', 'SUSPENDED') AND h.status = 'ACTIVE';
UPDATE public.health_worker_assignment h SET status = 'INACTIVE'
  FROM public.users u WHERE u.user_id = h.user_id AND u.account_status = 'DELETED' AND h.status <> 'INACTIVE';
UPDATE public.workplace_assignment_history SET note = 'migration: account not active' WHERE changed_by IS NULL AND note IS NULL;
