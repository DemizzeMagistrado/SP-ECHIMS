-- GD2 demo seed, part 1 of 3: stock and registration. Send after gd2_demo_seed.0_COMMON.sql.
do $$ begin
  if exists (select 1 from public.household where household_no like 'GD2-%')
     or exists (select 1 from public.inventory_batch where batch_number like 'GD2-%') then
    raise exception 'Part 1 already applied.'; end if;
end $$;

-- 1. PHN receives stock into Alawihao (inv_receive_stock) and allocates to the other barangays (inv_allocate_stock)
do $$
declare r record;
begin
  perform pg_temp.act('PHN');
  for r in select * from (values
    (1,'GD2-BCG-2611',120,'2026-11-15'::date,'2027-10-31'::date), (2,'GD2-HEPB-2611',120,'2026-11-15','2027-10-31'),
    (3,'GD2-PENTA-2611',150,'2026-11-15','2027-10-31'), (4,'GD2-OPV-2611',150,'2026-11-15','2027-10-31'),
    (5,'GD2-IPV-2611',120,'2026-11-15','2027-10-31'), (6,'GD2-PCV-2611',150,'2026-11-15','2027-10-31'),
    (8,'GD2-MMR-2611',120,'2026-11-15','2027-10-31'),
    (9,'GD2-VA100-2605',60,'2026-05-01','2027-09-30'), (10,'GD2-VA200-2605',120,'2026-05-01','2027-09-30'),
    (14,'GD2-ALB-2605',100,'2026-05-01','2028-03-31'), (12,'GD2-MNP-2611',30,'2026-11-20','2027-11-30'),
    (11,'GD2-LNS-2611',50,'2026-11-25',((now() at time zone 'Asia/Manila')::date + 20))   -- near expiry
  ) v(item_id, batch_no, qty, received, expiry) loop
    perform public.inv_receive_stock(r.item_id, 10, r.batch_no, r.expiry, r.received, r.qty, gen_random_uuid());
  end loop;
  -- Vaccines for the children in Bibirao (12), Camambugan (9) and Dogongan (11); vitamin A for Bibirao.
  for r in select b.no, t.barangay_id, case when b.no like 'GD2-VA200%' then 10 else 20 end qty
           from (values ('GD2-BCG-2611'),('GD2-HEPB-2611'),('GD2-PENTA-2611'),('GD2-OPV-2611'),('GD2-IPV-2611'),
                        ('GD2-PCV-2611'),('GD2-MMR-2611'),('GD2-VA200-2605')) b(no)
           cross join (values (12),(9),(11)) t(barangay_id)
           where b.no <> 'GD2-VA200-2605' or t.barangay_id = 12 loop
    perform public.inv_allocate_stock(pg_temp.batch(r.no, 10), r.barangay_id, r.qty, gen_random_uuid());
  end loop;
  perform set_config('role', 'none', true);
end $$;

-- 2. Households, guardians and children (same inserts as POST /api/children; location as POST /api/households/location)
do $$
declare r record; v_hh bigint; v_g bigint; v_c bigint; n int;
begin
  for r in select * from pg_temp.seed_child order by k loop
    perform pg_temp.act(r.registrar);
    select household_id into v_hh from public.household where household_no = r.hh;
    if v_hh is null then
      insert into public.household(household_no, household_address, purok, is_4ps_member, barangay_id)
      values (r.hh, 'Purok ' || (1 + length(r.k) % 5) || ', ' || (select barangay_name from public.barangay where barangay_id = r.barangay_id)
                    || ', Daet, Camarines Norte', 'Purok ' || (1 + length(r.k) % 5), r.k in ('A09','A12'), r.barangay_id)
      returning household_id into v_hh;
      update public.household set latitude = r.lat, longitude = r.lng where household_id = v_hh;
      get diagnostics n = row_count; if n <> 1 then raise exception 'Location not saved for %', r.hh; end if;
    end if;
    if r.guardian_first is not null then
      insert into public.guardian(first_name, last_name, contact_number, address, relationship_to_child)
      values (r.guardian_first, r.last_name, r.phone, 'Purok, ' || (select barangay_name from public.barangay where barangay_id = r.barangay_id) || ', Daet', 'Mother')
      returning guardian_id into v_g;
    else
      select c.guardian_id into v_g from public.child c where c.household_id = v_hh limit 1;  -- sibling
    end if;
    insert into public.child(first_name, last_name, date_of_birth, sex, address, registration_date, status, household_id, barangay_id, guardian_id)
    values (r.first_name, r.last_name, r.dob, r.sex, 'Daet, Camarines Norte', (now() at time zone 'Asia/Manila')::date, 'ACTIVE', v_hh, r.barangay_id, v_g)
    returning child_id into v_c;
    update pg_temp.seed_child set child_id = v_c, household_id = v_hh where k = r.k;
  end loop;
  perform set_config('role', 'none', true);
end $$;

select jsonb_build_object('part', 1,
  'children', (select jsonb_object_agg(s.k, jsonb_build_object('child_id', s.child_id, 'fsn', h.family_serial_no)) from pg_temp.seed_child s join public.household h using (household_id)),
  'gd2_batches', (select count(*) from public.inventory_batch where batch_number like 'GD2-%')) as result;
