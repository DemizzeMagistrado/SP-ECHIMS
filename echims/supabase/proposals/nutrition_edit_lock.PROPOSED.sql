-- PROPOSED: nutrition_edit_lock (FIX-GD2-ALERTS, 2026-12-07)
-- Edit measurements: role BNS or RHM, recorded by the caller (unchanged ownership check), in an
-- assigned barangay, and not part of a NUTRITION report the PHN has validated: a VALIDATED
-- generated_report whose barangays and period cover the assessment and that was generated after the
-- assessment was recorded (so it is in the validated figures; later entries stay editable).
-- Enforced for every update path (edit RPC and direct table update, which RLS also allows the RHU's
-- PHN) by a BEFORE UPDATE trigger; the page reads the lock through nutrition_assessments_locked().
-- Administrators keep their existing support path (the API route already refuses them).
-- Rollback: nutrition_edit_lock.ROLLBACK.sql

-- True when a validated NUTRITION report includes an assessment of this barangay, date and recording
-- time. Internal: not granted.
CREATE OR REPLACE FUNCTION public.nutrition_period_locked(p_barangay_id bigint, p_date date, p_recorded_at timestamptz)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.generated_report r
    WHERE r.module = 'NUTRITION' AND r.status = 'VALIDATED'
      AND p_date BETWEEN r.period_start AND r.period_end
      AND p_barangay_id = ANY (r.scope_barangay_ids)
      AND p_recorded_at <= r.generated_at)
$function$;
REVOKE ALL ON FUNCTION public.nutrition_period_locked(bigint, date, timestamptz) FROM PUBLIC, anon, authenticated;

-- Which of these assessments are locked, limited to rows in the caller's scope.
CREATE OR REPLACE FUNCTION public.nutrition_assessments_locked(p_ids bigint[])
 RETURNS SETOF bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT n.assessment_id
  FROM public.nutritional_assessment n
  JOIN public.child c ON c.child_id = n.child_id
  WHERE n.assessment_id = ANY (p_ids)
    AND auth.uid() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.user_id = auth.uid() AND u.account_status = 'ACTIVE')
    AND (public.is_admin() OR public.is_phn_assigned_to_rhu(c.barangay_id) OR public.is_assigned_to_barangay(c.barangay_id))
    AND public.nutrition_period_locked(c.barangay_id, n.assessment_date, n.created_at)
$function$;
REVOKE ALL ON FUNCTION public.nutrition_assessments_locked(bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nutrition_assessments_locked(bigint[]) TO authenticated;

-- Measurements change only for the BNS/RHM who recorded the assessment (administrators: support
-- path; no signed-in user: service role), and never once it is in a validated report.
CREATE OR REPLACE FUNCTION public.guard_validated_nutrition_period()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF (NEW.child_id, NEW.assessment_date, NEW.weight, NEW.height, NEW.muac, NEW.measurement_type, NEW.edema_grade)
     IS DISTINCT FROM (OLD.child_id, OLD.assessment_date, OLD.weight, OLD.height, OLD.muac, OLD.measurement_type, OLD.edema_grade)
  THEN
    IF auth.uid() IS NOT NULL AND NOT (public.is_admin()
       OR ((public.is_bns() OR public.is_midwife()) AND OLD.assessed_by = auth.uid())) THEN
      RAISE EXCEPTION 'NUT-E004: Only the BNS or RHM who recorded this assessment can edit it. Other roles can view it and its history.'
        USING ERRCODE = '42501';
    END IF;
    IF public.nutrition_period_locked((SELECT c.barangay_id FROM public.child c WHERE c.child_id = OLD.child_id), OLD.assessment_date, OLD.created_at) THEN
      RAISE EXCEPTION 'NUT-E010: This assessment is in a nutrition report the PHN has validated, so it can no longer be edited.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_validated_nutrition_period() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_validated_nutrition_period ON public.nutritional_assessment;
CREATE TRIGGER guard_validated_nutrition_period BEFORE UPDATE ON public.nutritional_assessment
  FOR EACH ROW EXECUTE FUNCTION public.guard_validated_nutrition_period();

-- Edit RPC: RHM who recorded the assessment may edit it too (was BNS only). Grants unchanged.
CREATE OR REPLACE FUNCTION public.edit_nutritional_assessment(p_assessment_id bigint, p_weight numeric, p_height numeric, p_measurement_type text, p_muac numeric, p_edema_grade smallint, p_reason text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old public.nutritional_assessment%rowtype;
  v_new public.nutritional_assessment%rowtype;
  v_barangay_id bigint;
  v_changed text[] := array[]::text[];
  v_note text := nullif(pg_catalog.btrim(p_note), '');
  v_editor_name text;
  v_editor_role text;
  v_child_name text;
  v_rule public.alert_rule%rowtype;
  v_admission public.nutrition_admission%rowtype;
  v_note_text text;
  v_labels text[];
  v_fields constant text[] := array[
    'weight', 'height', 'measurement_type', 'muac', 'edema_grade',
    'waz', 'haz', 'whz', 'baz',
    'weight_for_age', 'height_for_age', 'weight_for_height', 'bmi_for_age',
    'muac_status', 'nutritional_status', 'evaluation_status', 'verification_status'];
begin
  if auth.uid() is null then
    raise exception 'NUT-E002: Sign in to edit an assessment.' using errcode = '42501';
  end if;

  select * into v_old from public.nutritional_assessment
   where assessment_id = p_assessment_id
   for update;
  if not found then
    raise exception 'NUT-E003: Assessment not found.' using errcode = 'P0002';
  end if;
  select c.barangay_id, pg_catalog.concat_ws(' ', c.first_name, c.middle_name, c.last_name)
    into v_barangay_id, v_child_name
    from public.child c where c.child_id = v_old.child_id;

  -- Only the BNS or RHM who recorded it (in an assigned barangay); administrators for support / data fixes.
  -- A period the PHN has validated is locked by the guard_validated_nutrition_period trigger.
  if not (
    public.is_admin()
    or ((public.is_bns() or public.is_midwife())
        and v_old.assessed_by = auth.uid()
        and public.is_assigned_to_barangay(v_barangay_id))
  ) then
    raise exception 'NUT-E004: Only the BNS or RHM who recorded this assessment can edit it. Other roles can view it and its history.'
      using errcode = '42501';
  end if;

  if p_reason is null or p_reason not in ('ENTRY_ERROR', 'REMEASURED_SAME_DAY', 'WRONG_POSITION', 'OTHER', 'VERIFICATION_RECHECK') then
    raise exception 'NUT-E005: Choose a reason for the change.' using errcode = '22023';
  end if;
  if p_reason = 'OTHER' and v_note is null then
    raise exception 'NUT-E006: Add a note explaining the change.' using errcode = '22023';
  end if;
  if v_note is not null and pg_catalog.length(v_note) > 500 then
    raise exception 'NUT-E006: Keep the note to 500 characters or fewer.' using errcode = '22023';
  end if;

  if p_weight is distinct from v_old.weight then v_changed := v_changed || 'weight'::text; end if;
  if p_height is distinct from v_old.height then v_changed := v_changed || 'height'::text; end if;
  if p_measurement_type is distinct from v_old.measurement_type then v_changed := v_changed || 'measurement_type'::text; end if;
  if p_muac is distinct from v_old.muac then v_changed := v_changed || 'muac'::text; end if;
  if p_edema_grade is distinct from v_old.edema_grade then v_changed := v_changed || 'edema_grade'::text; end if;
  if p_reason <> 'VERIFICATION_RECHECK' and v_old.verification_status in ('PENDING', 'RECHECKED_FLAGGED') then
    raise exception 'Use Re-evaluate assessment to record the verified measurements.' using errcode = '22023';
  end if;
  if p_reason = 'VERIFICATION_RECHECK' then
    if pg_catalog.current_setting('echims.na_expected_revision', true) is distinct from v_old.revision_count::text then
      raise exception 'This assessment changed. Refresh its scores before re-evaluating.' using errcode = '40001';
    end if;
    perform pg_catalog.set_config('echims.na_expected_revision', '', true);
    if v_old.verification_status is distinct from 'PENDING'
       and v_old.verification_status is distinct from 'RECHECKED_FLAGGED' then
      raise exception 'NUT-E009: This assessment is no longer awaiting verification.' using errcode = '40001';
    end if;
  elsif pg_catalog.cardinality(v_changed) = 0 then
    raise exception 'NUT-E007: Nothing changed. Edit at least one measurement.' using errcode = '22023';
  end if;

  -- The BEFORE triggers validate and re-evaluate the row; the AFTER
  -- triggers reconcile alerts and admissions. The flag is on for this statement only.
  perform pg_catalog.set_config('echims.na_edit', 'on', true);
  if p_reason = 'VERIFICATION_RECHECK' then
    perform pg_catalog.set_config('echims.na_recheck_id', p_assessment_id::text, true);
  end if;
  update public.nutritional_assessment
     set weight = p_weight,
         height = p_height,
         measurement_type = p_measurement_type,
         muac = p_muac,
         edema_grade = p_edema_grade,
         revision_count = revision_count + 1,
         updated_at = pg_catalog.now(),
         updated_by = auth.uid()
   where assessment_id = p_assessment_id;
  perform pg_catalog.set_config('echims.na_edit', 'off', true);
  perform pg_catalog.set_config('echims.na_recheck_id', '', true);

  select * into v_new from public.nutritional_assessment where assessment_id = p_assessment_id;
  if p_reason = 'VERIFICATION_RECHECK' then
    select array['verification_recheck'] || coalesce(pg_catalog.array_agg(f order by o), '{}'::text[]) into v_changed
      from pg_catalog.unnest(v_fields) with ordinality as fields(f, o)
      where (pg_catalog.to_jsonb(v_old) -> f) is distinct from (pg_catalog.to_jsonb(v_new) -> f);
  end if;
  select gp.full_name, gp.role into v_editor_name, v_editor_role from public.get_my_profile() gp limit 1;

  insert into public.nutritional_assessment_revision (
    assessment_id, child_id, revision_no, changed_fields, old_values, new_values,
    reason, note, editor_name, editor_role, edited_by
  ) values (
    p_assessment_id, v_old.child_id, v_new.revision_count, v_changed,
    (select pg_catalog.jsonb_object_agg(f, pg_catalog.to_jsonb(v_old) -> f) from pg_catalog.unnest(v_fields) as u(f)),
    (select pg_catalog.jsonb_object_agg(f, pg_catalog.to_jsonb(v_new) -> f) from pg_catalog.unnest(v_fields) as u(f)),
    p_reason, v_note, v_editor_name, v_editor_role, auth.uid()
  );

  -- Corrected out of SAM/MAM: note it on every admission detected from this assessment (status
  -- unchanged) and alert the assigned RHM / BNS while it is still open.
  if v_old.nutritional_status in ('SAM', 'MAM')
     and v_new.nutritional_status is distinct from 'SAM'
     and v_new.nutritional_status is distinct from 'MAM' then
    select * into v_rule from public.alert_rule
     where rule_name = 'NUT_ADMISSION_SOURCE_CORRECTED' and status = 'ACTIVE'
     order by rule_id limit 1;
    -- Display labels, same rule as nutritionLabel() in lib/nutrition-status.ts ("AT_RISK" → "At risk",
    -- SAM / MAM unchanged, "MUAC" kept upper case). The jsonb below keeps the raw codes.
    select pg_catalog.array_agg(case
             when c is null then 'Not recorded'
             when c in ('SAM', 'MAM') then c
             when c = 'NOT_INTERPRETABLE_EDEMA' then 'Not interpretable — edema'
             else pg_catalog.regexp_replace(
               pg_catalog.upper(pg_catalog.left(c, 1)) || pg_catalog.lower(pg_catalog.replace(pg_catalog.substr(c, 2), '_', ' ')),
               '\mmuac\M', 'MUAC', 'gi')
           end order by o)
      into v_labels
      from pg_catalog.unnest(array[v_old.nutritional_status, v_new.nutritional_status]) with ordinality as l(c, o);
    for v_admission in
      select * from public.nutrition_admission where source_assessment_id = p_assessment_id
    loop
      v_note_text := pg_catalog.format(
        'Source assessment corrected (revision %s): %s → %s. Admission status left as %s; review and update it.',
        v_new.revision_count, v_labels[1], v_labels[2], pg_catalog.lower(v_admission.status));
      insert into public.nutrition_admission_event (admission_id, actor_id, action, old_values, new_values)
      values (
        v_admission.admission_id, auth.uid(), 'UPDATED',
        pg_catalog.jsonb_build_object('source_classification', v_old.nutritional_status),
        pg_catalog.jsonb_build_object(
          'note', 'Source assessment corrected',
          'source_assessment_id', p_assessment_id,
          'revision_no', v_new.revision_count,
          'old_classification', v_old.nutritional_status,
          'new_classification', v_new.nutritional_status,
          -- Shown by the Admission tracking history as it is.
          'status', v_admission.status,
          'care_type', v_admission.care_type,
          'remarks', v_note_text));
      if v_admission.status in ('PENDING', 'ACTIVE') and v_rule.rule_id is not null then
        insert into public.alert (
          alert_type, alert_message, severity, status, rule_id, recipient_id, actor_id,
          child_id, assessment_id, source_module, event_key)
        select 'NUTRITION',
          pg_catalog.format(
            'Nutrition assessment #%s for %s on %s was corrected (revision %s): %s → %s. Admission #%s was detected from the earlier result and is still %s. Review it and resolve or update the admission.',
            p_assessment_id, v_child_name, v_new.assessment_date, v_new.revision_count,
            v_labels[1], v_labels[2], v_admission.admission_id, pg_catalog.lower(v_admission.status)),
          v_rule.severity, 'UNREAD', v_rule.rule_id, u.user_id, auth.uid(),
          v_old.child_id, p_assessment_id, 'NUTRITION',
          pg_catalog.concat('NUTRITION_ADMISSION_CORRECTED:', v_admission.admission_id, ':', v_new.revision_count)
        from public.users u
        where u.account_status = 'ACTIVE'
          and (exists (select 1 from public.barangay_nutrition_scholar b where b.user_id = u.user_id)
               or exists (select 1 from public.rural_health_midwife r where r.user_id = u.user_id))
          and exists (select 1 from public.health_worker_assignment hwa
                      where hwa.user_id = u.user_id and hwa.barangay_id = v_barangay_id and hwa.status = 'ACTIVE')
        on conflict (recipient_id, event_key) where recipient_id is not null and event_key is not null do nothing;
      end if;
    end loop;
  end if;

  return pg_catalog.jsonb_build_object('assessment', pg_catalog.to_jsonb(v_new), 'revision_no', v_new.revision_count);
end
$function$;
