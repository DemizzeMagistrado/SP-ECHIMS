-- GD2 demo seed (FIX-GD2-ALERTS), shared preamble. Send this file followed by ONE part file
-- (1_STOCK_REGISTRATION, 2_VACCINATION, 3_PROGRAMS) as one execute_sql call; each call is one
-- all-or-nothing transaction, and each part refuses to run unless the previous part is complete.
-- Dry run of a part: append  do $$ begin raise exception 'DRYRUN'; end $$;
--
-- Every write runs as the real account (request.jwt.claims + role authenticated), through the RPC or
-- table insert the matching API route uses, so RLS, triggers, alerts, audit rows and stock deductions
-- all apply. API-only checks repeated here: duplicate dose (PENDING/APPROVED), BNS-only nutrition
-- entry, activity type per role. Creates no users; changes no passwords, assignments, or guardian 7's
-- contact/portal records. Names are obviously fake ("Demo-..."); mobiles use the unassigned 0900 prefix.

create temp table seed_user(k text primary key, uid uuid not null);
insert into seed_user select k, u.user_id from (values
  ('RHM1','magistradodem@gmail.com'), ('RHM2','akumabaito@gmail.com'), ('BHW','rosesareredbluesom@gmail.com'),
  ('BNS','lunarleir@gmail.com'), ('PHN','daetrhu1@gmail.com')) v(k, email)
join public.users u on u.email = v.email and u.account_status = 'ACTIVE';
do $$ begin
  if (select count(*) from seed_user) <> 5 then raise exception 'Preflight: an account is missing or not ACTIVE.'; end if;
  if not exists (select 1 from public.public_health_nurse p join public.barangay b on b.rhu_id = p.rhu_id
                 where p.user_id = (select uid from seed_user where k = 'PHN') and b.barangay_id = 10) then
    raise exception 'Preflight: PHN is not in Alawihao''s RHU.'; end if;
  if exists (select 1 from (values ('RHM1',9),('RHM1',10),('RHM1',11),('RHM1',12),('RHM2',10),('BHW',10),('BNS',10)) a(k, b)
             where not exists (select 1 from public.health_worker_assignment h where h.status = 'ACTIVE' and h.barangay_id = a.b
                               and h.user_id = (select uid from seed_user where k = a.k))) then
    raise exception 'Preflight: a barangay assignment is missing.'; end if;
  if (select count(*) from public.child where guardian_id = 7 and child_id in (2, 20) and barangay_id = 10 and status = 'ACTIVE') <> 2 then
    raise exception 'Preflight: guardian 7 children changed.'; end if;
end $$;

create temp table seed_child(k text primary key, barangay_id bigint, registrar text, first_name text, last_name text,
  sex text, dob date, hh text, guardian_first text, phone text, lat numeric, lng numeric, skip text[] default '{}',
  child_id bigint, household_id bigint);
-- skip = NIP doses left unrecorded (missed-dose demo). A14's MMR 2 is recorded, then returned for correction.
insert into seed_child(k, barangay_id, registrar, first_name, last_name, sex, dob, hh, guardian_first, phone, lat, lng, skip) values
 ('A01',10,'RHM2','Paolo','Demo-Reyes','MALE','2026-11-10','GD2-ALW-001','Liza','09000000101',14.1172,122.9341,'{}'),
 ('A02',10,'BHW','Mika','Demo-Bautista','FEMALE','2026-08-20','GD2-ALW-002','Rhea','09000000102',14.1149,122.9318,'{}'),
 ('A03',10,'RHM1','Enzo','Demo-Garcia','MALE','2026-05-15','GD2-ALW-003','Jona','09000000103',14.1181,122.9310,'{}'),
 ('A04',10,'RHM2','Sofia','Demo-Mendoza','FEMALE','2026-01-12','GD2-ALW-004','Carla','09000000104',14.1139,122.9337,'{MMR:1}'),
 ('A05',10,'RHM1','Gabriel','Demo-Villanueva','MALE','2025-10-20','GD2-ALW-005','Tess','09000000105',14.1166,122.9352,'{}'),
 ('A06',10,'BHW','Althea','Demo-Ramos','FEMALE','2025-06-07','GD2-ALW-006','Nina','09000000106',14.1155,122.9305,'{}'),
 ('A07',10,'RHM2','Lucas','Demo-Aquino','MALE','2025-02-14','GD2-ALW-007','Grace','09000000107',14.1178,122.9325,'{}'),
 ('A08',10,'RHM1','Bea','Demo-Navarro','FEMALE','2024-09-03','GD2-ALW-008','Joy','09000000108',14.1143,122.9349,'{}'),
 ('A09',10,'BHW','Miguel','Demo-Castillo','MALE','2024-04-22','GD2-ALW-009','Mae','09000000109',14.1186,122.9338,'{PENTA:3,OPV:3,PCV13:3}'),
 ('A10',10,'RHM1','Isla','Demo-Navarro','FEMALE','2023-12-30','GD2-ALW-008',null,null,null,null,'{}'),
 ('A11',10,'RHM2','Rafael','Demo-Torres','MALE','2023-06-18','GD2-ALW-011','Pia','09000000111',14.1134,122.9322,'{}'),
 ('A12',10,'BHW','Zia','Demo-Flores','FEMALE','2022-08-25','GD2-ALW-012','Ana','09000000112',14.1161,122.9298,'{}'),
 ('A13',10,'RHM1','Nathan','Demo-Cruz','MALE','2022-02-10','GD2-ALW-013','Rose','09000000113',14.1151,122.9361,'{MMR:2}'),
 ('A14',10,'RHM2','Chloe','Demo-Santos','FEMALE','2025-03-28','GD2-ALW-014','Ivy','09000000114',14.1174,122.9356,'{}'),
 ('B01',12,'RHM1','Ella','Demo-Lim','FEMALE','2025-08-15','GD2-BIB-001','Mila','09000000121',14.0894,122.9652,'{}'),
 ('B02',12,'RHM1','Noah','Demo-Tan','MALE','2023-10-05','GD2-BIB-002','Cora','09000000122',14.0879,122.9637,'{}'),
 ('C01',9,'RHM1','Kai','Demo-Uy','MALE','2026-03-01','GD2-CAM-001','Lea','09000000131',14.1201,122.9399,'{}'),
 ('C02',9,'RHM1','Lia','Demo-Go','FEMALE','2024-12-12','GD2-CAM-002','Dina','09000000132',14.1188,122.9384,'{}'),
 ('D01',11,'RHM1','Yna','Demo-Co','FEMALE','2025-11-30','GD2-DOG-001','Sara','09000000141',14.0731,122.9426,'{}'),
 ('D02',11,'RHM1','Ethan','Demo-Sy','MALE','2023-04-17','GD2-DOG-002','Bea','09000000142',14.0718,122.9411,'{}');
-- Children already registered by part 1.
update seed_child s set child_id = c.child_id, household_id = h.household_id
from public.child c join public.household h on h.household_id = c.household_id
where h.household_no = s.hh and c.first_name = s.first_name and c.last_name = s.last_name and c.date_of_birth = s.dob;

create temp table seed_vax(record_id bigint primary key, child_k text, plan text);
grant select, insert, update on seed_user, seed_child, seed_vax to authenticated;

-- Switch the acting account; set_config('role', 'none') returns to the session role.
create function pg_temp.act(p_k text) returns void language plpgsql as $f$
declare v uuid;
begin
  select uid into v from pg_temp.seed_user where k = p_k;
  if v is null then raise exception 'Unknown actor %', p_k; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $f$;
-- Seeded batch id by number and barangay (the forms pick it from a list; here it is looked up).
create function pg_temp.batch(p_no text, p_barangay bigint) returns bigint language sql security definer as $f$
  select ib.batch_id from public.inventory_batch ib join public.inventory i using (inventory_id)
  where ib.batch_number = p_no and i.barangay_id = p_barangay
$f$;
grant execute on function pg_temp.act(text), pg_temp.batch(text, bigint) to authenticated;
