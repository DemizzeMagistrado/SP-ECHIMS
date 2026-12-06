-- GD2 demo seed, part 3 of 3: nutrition, care entries, supplementation, stock usage, activities,
-- check-ups, then the three evaluators and the summary. Send after gd2_demo_seed.0_COMMON.sql.
do $$ begin
  if (select count(child_id) from pg_temp.seed_child) <> 20
     or not exists (select 1 from public.vaccination_record where child_id in (select child_id from pg_temp.seed_child)) then
    raise exception 'Run parts 1 and 2 first.'; end if;
  if exists (select 1 from public.nutritional_assessment where child_id in (select child_id from pg_temp.seed_child)) then
    raise exception 'Part 3 already applied.'; end if;
end $$;

-- 4. Nutritional assessments by the BNS (POST /api/nutrition)
do $$
declare r record; v_child bigint;
begin
  perform pg_temp.act('BNS');
  for r in select * from (values
    ('A01','2026-12-05'::date, 4.2, 54.0, null::numeric, false, 'Newborn follow-up'),
    ('A02','2026-12-03', 6.0, 61.0, null, false, null),
    ('A03','2026-11-28', 8.0, 68.0, null, false, null),
    ('A04','2026-11-28', 8.6, 72.0, null, false, null),
    ('A05','2026-11-20', 9.9, 76.5, 14.0, false, null),
    ('A06','2026-11-20', 10.2, 80.7, 14.5, false, null),
    ('A07','2026-09-15', 9.6, 76.0, 13.8, false, null),                         -- stunted
    ('A07','2026-11-21', 10.0, 77.5, 14.0, false, 'Stunting follow-up'),
    ('A08','2026-11-21', 9.2, 82.0, 13.6, false, null),                         -- underweight
    ('A09','2026-11-22', 11.3, 92.0, 13.0, false, null),                        -- wasted (MAM by weight-for-height)
    ('A10','2026-11-22', 16.0, 95.0, 16.5, false, null),                        -- possible risk of overweight
    ('A11','2026-11-25', 15.5, 100.0, 12.0, false, 'MUAC in yellow band'),      -- MAM by MUAC
    ('A12','2026-10-20', 13.6, 103.5, 12.2, false, null),                       -- MAM, then
    ('A12','2026-12-02', 12.4, 104.0, 11.2, false, 'MUAC in red band; referred'), -- SAM
    ('A13','2026-12-04', 48.0, 110.0, 16.0, true, 'Scale reading looked wrong; saved for verification'),
    ('A14','2026-11-28', 10.1, 81.5, 14.2, false, null),
    ('G7-20','2026-10-25', 4.9, 56.0, null, false, null),
    ('G7-20','2026-12-01', 5.9, 60.0, null, false, null),
    ('G7-2','2026-12-02', 13.6, 93.5, 15.2, false, null)
  ) v(k, d, weight, height, muac, flag, remarks) loop
    v_child := coalesce((select child_id from pg_temp.seed_child where k = r.k), nullif(replace(r.k, 'G7-', ''), r.k)::bigint);
    insert into public.nutritional_assessment(child_id, assessed_by, client_request_id, assessment_date, weight, height, muac,
      measurement_type, edema_grade, remarks, nutritional_status, verification_status)
    select v_child, (select uid from pg_temp.seed_user where k = 'BNS'), gen_random_uuid(), r.d, r.weight, r.height, r.muac,
      case when r.d < (c.date_of_birth + interval '24 months')::date then 'LENGTH' else 'HEIGHT' end, 0, r.remarks,
      'NOT_EVALUATED', case when r.flag then 'PENDING' end
    from public.child c where c.child_id = v_child;
  end loop;
  perform set_config('role', 'none', true);
end $$;

-- SAM/MAM care entries created by the assessment trigger, confirmed by the RHM (GET/POST /api/nutrition/admissions)
do $$
declare a record;
begin
  perform pg_temp.act('RHM2');
  for a in select (e->>'admission_id')::bigint admission_id, (e->>'revision')::int revision
           from jsonb_array_elements(public.get_nutrition_admissions()->'rows') e
           where (e->>'child_id')::bigint in (select child_id from pg_temp.seed_child) and e->>'status' = 'PENDING' loop
    perform public.confirm_nutrition_admission(a.admission_id, a.revision, 'OUTPATIENT', 'ACTIVE',
      (now() at time zone 'Asia/Manila')::date, 'RHU 1 Daet outpatient nutrition clinic',
      'Seen at RHU 1. Enrolled for outpatient care and weekly follow-up.', gen_random_uuid());
  end loop;
  perform set_config('role', 'none', true);
end $$;

-- 5. Supplementation (msp_sync_supplementation 'RECORD', as POST /api/supplementation)
do $$
declare r record;
begin
  for r in select * from (values
    ('A05','BNS', 9, 1,'2026-05-25'::date, null::text, 'GD2-VA100-2605', 10),   -- infant dose -> 12-59 schedule, overdue
    ('A06','BHW',10, 2,'2026-06-07', null, 'GD2-VA200-2605', 10),               -- due today
    ('A07','RHM2',10,2,'2026-05-20', null, 'GD2-VA200-2605', 10),               -- overdue
    ('A08','RHM1',10,2,'2026-10-01', null, 'GD2-VA200-2605', 10),
    ('A08','BNS',14, 8,'2026-09-10', 'DOH deworming program order 2026', 'GD2-ALB-2605', 10),
    ('A10','BHW',10, 2,'2026-11-15', null, 'GD2-VA200-2605', 10),
    ('B01','RHM1',10,2,'2026-08-20', null, 'GD2-VA200-2605', 12)
  ) v(k, actor, supplement_id, protocol_id, d, order_ref, batch_no, barangay_id) loop
    perform pg_temp.act(r.actor);
    perform public.msp_sync_supplementation('RECORD', jsonb_build_object(
      'p_child_id', (select child_id from pg_temp.seed_child where k = r.k), 'p_supplement_id', r.supplement_id,
      'p_batch_id', pg_temp.batch(r.batch_no, r.barangay_id), 'p_protocol_id', r.protocol_id,
      'p_date', r.d, 'p_request_id', gen_random_uuid(), 'p_order_reference', r.order_ref));
  end loop;
  perform set_config('role', 'none', true);
end $$;

-- 6. Stock usage and waste by the RHMs (inv_log_usage): MNP down to 8 units (low stock)
do $$ begin
  perform pg_temp.act('RHM2');
  perform public.inv_log_usage(pg_temp.batch('GD2-MNP-2611', 10), 22, 'USAGE', 'MNP home visits, Purok 1-3', gen_random_uuid());
  perform public.inv_log_usage(pg_temp.batch('GD2-LNS-2611', 10), 6, 'USAGE', 'LNS-SQ for enrolled children', gen_random_uuid());
  perform pg_temp.act('RHM1');
  perform public.inv_log_usage(pg_temp.batch('GD2-BCG-2611', 10), 2, 'WASTE', 'Vial dropped and broken during transport', gen_random_uuid());
  perform set_config('role', 'none', true);
end $$;

-- 7. Health activities: BHW request (PENDING); BNS request approved by the PHN
do $$
declare v_id bigint; today date := (now() at time zone 'Asia/Manila')::date;
begin
  perform pg_temp.act('BHW');
  insert into public.health_activity_schedule(activity_type, schedule_date, start_time, end_time, status, remarks, created_by, barangay_id, conflict_status)
  values ('VACCINATION', today + 8, '08:00', '11:00', 'PENDING', 'Catch-up vaccination for children with missed doses',
          (select uid from pg_temp.seed_user where k = 'BHW'), 10, 'NONE');
  perform pg_temp.act('BNS');
  insert into public.health_activity_schedule(activity_type, schedule_date, start_time, end_time, status, remarks, created_by, barangay_id, conflict_status)
  values ('NUTRITIONAL_ASSESSMENT', today + 3, '08:00', '11:00', 'PENDING', 'Monthly weighing, Purok 1-5',
          (select uid from pg_temp.seed_user where k = 'BNS'), 10, 'NONE')
  returning schedule_id into v_id;
  perform pg_temp.act('PHN');
  update public.health_activity_schedule set status = 'APPROVED', reviewed_by = (select uid from pg_temp.seed_user where k = 'PHN'),
    approved_by = (select uid from pg_temp.seed_user where k = 'PHN'), reviewed_at = now(), review_remarks = 'Approved. Bring the MUAC tapes.'
  where schedule_id = v_id and status = 'PENDING';
  if not found then raise exception 'Activity approval refused.'; end if;
  perform set_config('role', 'none', true);
end $$;

-- 8. One completed check-up for each of guardian 7's children (echims_manage_checkup_appointment)
do $$
declare c bigint; res jsonb; today date := (now() at time zone 'Asia/Manila')::date;
begin
  perform pg_temp.act('RHM1');
  foreach c in array array[2, 20]::bigint[] loop
    res := public.echims_manage_checkup_appointment(c, gen_random_uuid(), 'CREATE', null, null, today, 'Well-child check-up');
    perform public.echims_manage_checkup_appointment(c, gen_random_uuid(), 'COMPLETE', (res->'appointment'->>'appointment_id')::bigint,
      (res->'appointment'->>'revision')::int, today, 'Well-child check-up done. Growth and vaccines reviewed with the mother.');
  end loop;
  perform set_config('role', 'none', true);
end $$;

-- 9. Fire the deferred inventory triggers now, run the evaluators (own statement), then summarize
set constraints all immediate;
create temp table seed_runs as select m, public.run_logged_alert_evaluation(m) result
from unnest(array['VACCINATION','SUPPLEMENTATION','INVENTORY']) m;
select jsonb_build_object('part', 3,
  'evaluators', (select jsonb_object_agg(m, result->'result') from pg_temp.seed_runs),
  'nutrition_by_child', (select jsonb_object_agg(s.k, x.st) from (select child_id, jsonb_agg(nutritional_status
      || coalesce('/' || verification_status, '') order by assessment_date) st from public.nutritional_assessment
      where created_at >= now() group by 1) x join (select child_id, k from pg_temp.seed_child union all select 2, 'G7-2'
      union all select 20, 'G7-20') s using (child_id)),
  'care_entries', (select jsonb_agg(jsonb_build_object('k', s.k, 'status', a.status, 'care', a.care_type))
      from public.nutrition_admission a join pg_temp.seed_child s using (child_id)),
  'supplementation_records', (select count(*) from public.supplementation_record where created_at >= now()),
  'activities', (select jsonb_agg(jsonb_build_object('type', activity_type, 'date', schedule_date, 'status', status))
      from public.health_activity_schedule where created_at >= now()),
  'checkups', (select count(*) from public.child_checkup_appointment where child_id in (2, 20) and recorded_at >= now()),
  'alerts_created_in_part_3', (select jsonb_object_agg(alert_type, n) from (select alert_type, count(*) n from public.alert
      where created_at >= now() group by 1) x),
  'missed_dose_children', (select jsonb_agg(distinct s.k) from public.alr_vaccination_candidates((now() at time zone 'Asia/Manila')::date) c
      join pg_temp.seed_child s using (child_id)),
  'msp_due_or_overdue', (select jsonb_agg(jsonb_build_object('k', s.k, 'due', c.due_date, 'code', c.protocol_code))
      from public.msp_reminder_candidates((now() at time zone 'Asia/Manila')::date) c join pg_temp.seed_child s using (child_id)
      where c.due_date <= (now() at time zone 'Asia/Manila')::date)) as result;
