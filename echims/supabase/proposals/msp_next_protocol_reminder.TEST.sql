-- TEST for msp_next_protocol_reminder. Run as ONE execute_sql call; the final RAISE rolls everything back.
-- Paste the CREATE OR REPLACE from msp_next_protocol_reminder.PROPOSED.sql where marked
-- (the 2026-12-07 run built it by patching the live body in SQL and checked md5(prosrc) =
-- 6a3af382cfd522e9a7200ec9bc97efcf, the md5 of the file body).
-- Result of the 2026-12-07 dry run (live data):
--   before: candidates = child 2 only (albendazole 2027-04-13, vitamin A 2027-04-09)
--   after:  same two + child 223, due 2027-05-29, protocol MSP_VITA_ROUTINE_12_59 (was skipped)
--   DUE:    child 223 born 2025-09-01, infant dose 2026-06-07 -> due 2026-12-07; SUPPLEMENTATION run
--           SUCCEEDED, 6 MSP_DOSE_DUE alerts (RHU 1 PHNs, Alawihao RHMs and BHW), message names
--           MSP_VITA_ROUTINE_12_59
--   OVERDUE: infant dose 2026-05-15 -> due 2026-11-15; run SUCCEEDED, 6 MSP_DOSE_OVERDUE alerts
create temp table _t(k text primary key, v jsonb);
insert into _t select 'before', jsonb_agg(to_jsonb(c)) from public.msp_reminder_candidates((now() at time zone 'Asia/Manila')::date) c;
-- >>> CREATE OR REPLACE FUNCTION public.msp_reminder_candidates(p_today date) ... from PROPOSED <<<
insert into _t select 'md5_matches_file', to_jsonb(md5(prosrc)='6a3af382cfd522e9a7200ec9bc97efcf') from pg_proc where oid='public.msp_reminder_candidates(date)'::regprocedure;
insert into _t select 'after', jsonb_agg(to_jsonb(c)) from public.msp_reminder_candidates((now() at time zone 'Asia/Manila')::date) c;
update public.child set date_of_birth='2025-09-01' where child_id=223;
update public.supplementation_record set supplementation_date='2026-06-07' where supplementation_record_id=6;
insert into _t values ('due_run', public.run_logged_alert_evaluation('SUPPLEMENTATION'));
insert into _t select 'due_alerts', jsonb_agg(alert_type) from public.alert where child_id=223 and source_module='SUPPLEMENTATION';
update public.supplementation_record set supplementation_date='2026-05-15' where supplementation_record_id=6;
insert into _t values ('overdue_run', public.run_logged_alert_evaluation('SUPPLEMENTATION'));
insert into _t select 'all_alerts', jsonb_agg(alert_type) from public.alert where child_id=223 and source_module='SUPPLEMENTATION';
do $d$ begin raise exception 'DRYRUN %', (select jsonb_object_agg(k, v) from _t); end $d$;
