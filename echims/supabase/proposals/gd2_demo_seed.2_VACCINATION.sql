-- GD2 demo seed, part 2 of 3: vaccination records (POST /api/vaccination/records) and PHN review
-- (msp_review_vaccination_record). Send after gd2_demo_seed.0_COMMON.sql.
do $$ begin
  if (select count(child_id) from pg_temp.seed_child) <> 20 then raise exception 'Run part 1 first.'; end if;
  if exists (select 1 from public.vaccination_record where child_id in (select child_id from pg_temp.seed_child)) then
    raise exception 'Part 2 already applied.'; end if;
end $$;

do $$
declare
  today date := (now() at time zone 'Asia/Manila')::date;
  c record; s record; v_due date; v_date date; v_id bigint; v_plan text; v_batch text;
begin
  for c in select k, child_id, dob, registrar, skip from pg_temp.seed_child
           union all select 'G7-' || child_id, child_id, date_of_birth, 'RHM1', '{}'::text[]
           from public.child where child_id in (2, 20) order by 1 loop
    for s in select * from (values
      ('BCG',1,1,0,null::int,'Right upper arm (BCG)'), ('HEPB',2,1,0,null,'Right thigh (vastus lateralis)'),
      ('PENTA',3,1,42,null,'Left thigh (vastus lateralis)'), ('PENTA',3,2,70,null,'Left thigh (vastus lateralis)'), ('PENTA',3,3,98,null,'Left thigh (vastus lateralis)'),
      ('OPV',4,1,42,null,'Oral'), ('OPV',4,2,70,null,'Oral'), ('OPV',4,3,98,null,'Oral'),
      ('PCV13',6,1,42,null,'Right thigh (vastus lateralis)'), ('PCV13',6,2,70,null,'Right thigh (vastus lateralis)'), ('PCV13',6,3,98,null,'Right thigh (vastus lateralis)'),
      ('IPV',5,1,98,null,'Left thigh (vastus lateralis)'), ('IPV',5,2,null,9,'Left thigh (vastus lateralis)'),
      ('MMR',8,1,null,9,'Left deltoid'), ('MMR',8,2,null,12,'Left deltoid')
    ) v(code, vaccine_id, dose, age_days, age_months, site) loop   -- same schedule as alr_vaccination_schedule_candidates
      v_due := case when s.age_months is not null then (c.dob + make_interval(months => s.age_months))::date else c.dob + s.age_days end;
      continue when v_due > today or (s.code || ':' || s.dose) = any(c.skip);
      continue when exists (select 1 from public.vaccination_record x where x.child_id = c.child_id
                            and x.vaccine_id = s.vaccine_id and x.dose_number = s.dose);
      v_plan := case when c.k = 'A02' and s.dose = 3 then 'PENDING'
                     when c.k = 'A14' and s.code = 'MMR' and s.dose = 2 then 'RETURN' else 'APPROVE' end;
      v_date := case when v_plan = 'PENDING' then today - 4 else least(today, v_due + (c.child_id + s.dose)::int % 4) end;
      v_batch := 'GD2-' || case s.code when 'PCV13' then 'PCV' else s.code end || '-2611';
      if v_plan = 'RETURN' then v_batch := 'GD2-MMR-2610'; end if;  -- wrong batch on purpose
      perform pg_temp.act(c.registrar);
      insert into public.vaccination_record(child_id, vaccine_id, dose_number, vaccination_date, batch_number,
        vaccination_site, remarks, recorded_by, status, client_request_id)
      values (c.child_id, s.vaccine_id, s.dose, v_date, v_batch, s.site, null,
        (select uid from pg_temp.seed_user where k = c.registrar), 'PENDING', gen_random_uuid())
      returning vaccination_record_id into v_id;
      insert into pg_temp.seed_vax values (v_id, c.k, v_plan);
    end loop;
  end loop;
  perform pg_temp.act('PHN');
  for v_id, v_plan in select record_id, plan from pg_temp.seed_vax where plan <> 'PENDING' order by record_id loop
    perform public.msp_review_vaccination_record(v_id, case when v_plan = 'RETURN' then 'RETURN' else 'APPROVE' end,
      case when v_plan = 'RETURN' then 'Batch number GD2-MMR-2610 is not in Alawihao stock. Check the vial label and resubmit.' end);
  end loop;
  perform set_config('role', 'none', true);
end $$;

select jsonb_build_object('part', 2,
  'vaccination_by_status', (select jsonb_object_agg(status, n) from (select status, count(*) n from public.vaccination_record
     where vaccination_record_id in (select record_id from pg_temp.seed_vax) group by 1) x)) as result;
