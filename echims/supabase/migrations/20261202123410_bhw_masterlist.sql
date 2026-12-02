-- BHW masterlist import (decision 2026-12-02): the BHW manages masterlists like the RHM, only for
-- its assigned barangays. Administrator and PHN unchanged; BNS still refused.
-- Reverses the BHW part of security_corrections (B1). Batches need mlu_can_manage(); staging rows,
-- previews and the import need mlu_in_scope(barangay), which for RHM and BHW is an ACTIVE assignment.
DO $$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.mlu_can_manage()'::regprocedure);
  n := replace(d, 'public.is_admin() OR public.is_phn() OR public.is_midwife() /* echims:mlu-no-bhw */',
                  'public.is_admin() OR public.is_phn() OR public.is_midwife() OR public.is_bhw() /* echims:mlu-bhw */');
  IF n = d THEN RAISE EXCEPTION 'mlu_can_manage is not in the expected state.'; END IF;
  EXECUTE n;
  d := pg_get_functiondef('public.mlu_in_scope(bigint)'::regprocedure);
  n := replace(d, 'public.is_midwife() /* echims:mlu-no-bhw */ AND public.is_assigned_to_barangay(p_barangay_id)',
                  '(public.is_midwife() OR public.is_bhw()) /* echims:mlu-bhw */ AND public.is_assigned_to_barangay(p_barangay_id)');
  IF n = d THEN RAISE EXCEPTION 'mlu_in_scope is not in the expected state.'; END IF;
  EXECUTE n;
END $$;
