-- ROLLBACK for bhw_masterlist: back to "Administrator, PHN, RHM (assigned barangays)".
-- Batches and staging rows a BHW created stay; the BHW can no longer read or change them.
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.mlu_can_manage()'::regprocedure);
  n := replace(d, 'public.is_admin() OR public.is_phn() OR public.is_midwife() OR public.is_bhw() /* echims:mlu-bhw */',
                  'public.is_admin() OR public.is_phn() OR public.is_midwife() /* echims:mlu-no-bhw */');
  IF n = d THEN RAISE EXCEPTION 'mlu_can_manage does not contain the proposed patch.'; END IF;
  EXECUTE n;
  d := pg_get_functiondef('public.mlu_in_scope(bigint)'::regprocedure);
  n := replace(d, '(public.is_midwife() OR public.is_bhw()) /* echims:mlu-bhw */ AND public.is_assigned_to_barangay(p_barangay_id)',
                  'public.is_midwife() /* echims:mlu-no-bhw */ AND public.is_assigned_to_barangay(p_barangay_id)');
  IF n = d THEN RAISE EXCEPTION 'mlu_in_scope does not contain the proposed patch.'; END IF;
  EXECUTE n;
END $$;
