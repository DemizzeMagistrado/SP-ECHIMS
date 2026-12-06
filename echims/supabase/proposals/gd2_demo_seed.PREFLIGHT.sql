-- Preflight for the GD2 demo seed (read-only). Every row must say ok = true before the seed runs.
-- 2026-12-07 result: BNS lunarleir is ACTIVE only in Bagumbayan Sur (not Alawihao);
-- PHN harrysantos0503 is in rhu_id 4 ("RHU 2"), not rhu_id 2 ("RHU 1", Alawihao's RHU). Seed stopped.
with want(email, role, barangays) as (values
  ('magistradodem@gmail.com',      'RHM', array['Alawihao','Bibirao','Camambugan','Dogongan']),
  ('akumabaito@gmail.com',         'RHM', array['Alawihao']),
  ('rosesareredbluesom@gmail.com', 'BHW', array['Alawihao']),
  ('lunarleir@gmail.com',          'BNS', array['Alawihao']),
  ('harrysantos0503@gmail.com',    'PHN', array[]::text[]))
select w.email, w.role, u.account_status,
  case w.role
    when 'PHN' then exists (select 1 from public.public_health_nurse p join public.barangay b on b.rhu_id = p.rhu_id
                            where p.user_id = u.user_id and b.barangay_name = 'Alawihao')
    else u.account_status = 'ACTIVE' and not exists (
      select 1 from unnest(w.barangays) x(name)
      where not exists (select 1 from public.health_worker_assignment h join public.barangay b using (barangay_id)
                        where h.user_id = u.user_id and b.barangay_name = x.name and h.status = 'ACTIVE'))
  end as ok
from want w left join public.users u on u.email = w.email
order by w.role, w.email;
