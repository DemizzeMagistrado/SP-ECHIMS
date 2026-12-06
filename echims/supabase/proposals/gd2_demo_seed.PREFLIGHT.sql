-- Preflight for the GD2 demo seed (read-only). Every row must say ok = true before the seed runs.
-- PHN daetrhu1 (RHU 1) replaces harrysantos0503 (RHU 2), who gets no seeded data.
with want(email, role, barangays) as (values
  ('magistradodem@gmail.com',      'RHM', array['Alawihao','Bibirao','Camambugan','Dogongan']),
  ('akumabaito@gmail.com',         'RHM', array['Alawihao']),
  ('rosesareredbluesom@gmail.com', 'BHW', array['Alawihao']),
  ('lunarleir@gmail.com',          'BNS', array['Alawihao']),
  ('daetrhu1@gmail.com',           'PHN', array[]::text[]))
select w.email as who, w.role, u.account_status,
  u.account_status = 'ACTIVE' and case w.role
    when 'PHN' then exists (select 1 from public.public_health_nurse p join public.barangay b on b.rhu_id = p.rhu_id
                            where p.user_id = u.user_id and b.barangay_name = 'Alawihao')
    else not exists (
      select 1 from unnest(w.barangays) x(name)
      where not exists (select 1 from public.health_worker_assignment h join public.barangay b using (barangay_id)
                        where h.user_id = u.user_id and b.barangay_name = x.name and h.status = 'ACTIVE'))
  end as ok
from want w left join public.users u on u.email = w.email
union all
select 'guardian_id 7', 'GUARDIAN', null,
  (select count(*) from public.child c join public.barangay b using (barangay_id)
   where c.guardian_id = 7 and b.barangay_name = 'Alawihao' and c.status = 'ACTIVE') = 2
order by 2, 1;
