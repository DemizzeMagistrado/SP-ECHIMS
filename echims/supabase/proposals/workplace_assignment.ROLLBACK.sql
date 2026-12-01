-- ROLLBACK for workplace_assignment.PROPOSED.sql.
-- Restores the data the migration changed (step 6) from the history table, then removes every
-- object the proposal added and restores handle_new_echims_user. Changes made later through
-- admin_set_workplace are kept (they are real assignments); their history is dropped with the table.

DROP TRIGGER apply_workplace_on_status ON public.users;
DROP TRIGGER require_workplace_on_status ON public.users;
DROP TRIGGER require_workplace_on_phn ON public.public_health_nurse;
DROP TRIGGER require_workplace_on_assignment ON public.health_worker_assignment;
DROP TRIGGER log_phn_workplace ON public.public_health_nurse;
DROP TRIGGER log_barangay_workplace ON public.health_worker_assignment;

UPDATE public.public_health_nurse p SET rhu_id = h.old_rhu_id
  FROM public.workplace_assignment_history h
  WHERE h.note = 'migration: account not active' AND h.barangay_id IS NULL AND h.user_id = p.user_id AND p.rhu_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.public_health_nurse x WHERE x.rhu_id = h.old_rhu_id);
UPDATE public.health_worker_assignment a SET status = h.old_status
  FROM public.workplace_assignment_history h
  WHERE h.note = 'migration: account not active' AND h.barangay_id = a.barangay_id AND h.user_id = a.user_id AND a.status = h.new_status;

DROP FUNCTION public.admin_set_workplace(uuid, bigint, bigint[]);
DROP FUNCTION public.echims_sync_workplace_status();
DROP FUNCTION public.echims_check_workplace();
DROP FUNCTION public.echims_log_workplace_change();
DROP TABLE public.workplace_assignment_history;

DO $$
DECLARE d text := pg_get_functiondef('public.handle_new_echims_user()'::regprocedure); n text;
BEGIN
  n := replace(d,
    'VALUES (NEW.id, CASE WHEN EXISTS (SELECT 1 FROM public.public_health_nurse x WHERE x.rhu_id = v_rhu_id) THEN NULL ELSE v_rhu_id END) /* echims:phn-rhu-free */ ON CONFLICT (user_id) DO NOTHING;',
    E'VALUES (\r\n                NEW.id,\r\n                v_rhu_id\r\n            )\r\n            ON CONFLICT (user_id)\r\n            DO UPDATE SET\r\n                rhu_id = EXCLUDED.rhu_id;');
  IF n = d THEN RAISE EXCEPTION 'handle_new_echims_user does not contain the proposed patch.'; END IF;
  EXECUTE n;
END $$;
