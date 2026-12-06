-- TEST for inventory_alert_auto_resolve. Run as ONE execute_sql call; the final RAISE rolls back.
-- Paste the PROPOSED statements where marked. Deferred triggers fire only at commit, so the test
-- uses SET CONSTRAINTS ALL IMMEDIATE before each check.
-- 2026-12-07 dry run (live data):
--   md5 evaluator (CR stripped) 03139e21a9db79ace5338dd0e0a5ce5a, guard 35227916da9911130eea4e69a5f5a613: match
--   first run: 23 of 28 open inventory alerts auto-resolved; 5 left (Bibirao ferrous at 10 units)
--   first MNP stock-in to Bibirao: 0 low-stock alerts (was one per recipient before)
--   Bibirao ferrous restocked: its open alerts RESOLVED; used back down to 10: new keys ...:stock:r1
--   near-expiry LNS batch: 9 alerts; batch used up: all RESOLVED
--   logged-in admin resolving other users' inventory alerts: 22023 refused by the guard
create temp table _t(k text primary key, v jsonb);
grant select, insert on _t to authenticated;
-- >>> PROPOSED statements here <<<
insert into _t values ('t1_run', public.run_logged_alert_evaluation('INVENTORY'));
insert into _t select 't1_auto_resolved', to_jsonb(count(*)) from public.alert
  where resolution_note = 'Resolved automatically: condition no longer met' and resolved_at = now();
-- As the PHN: inv_receive_stock for a new item/barangay, a restock of a low line, a near-expiry batch;
-- SET CONSTRAINTS ALL IMMEDIATE; check alerts. As the RHM: inv_log_usage back below the threshold and
-- to zero on the near-expiry batch; check alerts. As an admin: try to resolve others' alerts.
do $$ begin raise exception 'DRYRUN %', (select jsonb_object_agg(k, v) from _t); end $$;
