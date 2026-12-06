-- TEST for inventory_alert_refresh_guard. Run as ONE execute_sql call: the final RAISE rolls everything back.
-- Paste the CREATE OR REPLACE from inventory_alert_refresh_guard.PROPOSED.sql where marked.
-- Result of the 2026-12-07 dry run (live data):
--   a0 before fix: FAILED 42501 "Only the active assigned recipient can handle this alert."
--   a1 prosrc md5 = file md5 (11a8411fc7c9313bebb1603f153ba650): true
--   a2 after fix: SUCCEEDED, alerts_created 1; triggers on the two updates: SUCCEEDED 8 + 8
--   b  inventory 4 (Alawihao) at 5 units -> INV_LOW_STOCK for 8 recipients (admins, RHU PHNs, Alawihao RHM/BHW)
--   c  batch 3 expiring in 10 days -> INV_NEAR_EXPIRY for the same 8 recipients
--   d  RHM and another admin updating alert 17071 (recipient = a different admin): 0 rows (RLS);
--      with RLS bypassed, status / recipient changes by a non-recipient: 42501 from the guard;
--      the recipient marking it READ: 1 row.
create temp table _t(k text primary key, v jsonb);
insert into _t values ('a0_before_fix', public.run_logged_alert_evaluation('INVENTORY'));
-- >>> CREATE OR REPLACE FUNCTION public.guard_targeted_alert_update() ... from PROPOSED <<<
insert into _t values ('a1_md5_matches_file', to_jsonb((select md5(prosrc) from pg_proc where oid='public.guard_targeted_alert_update()'::regprocedure)='11a8411fc7c9313bebb1603f153ba650'));
insert into _t values ('a2_after_fix', public.run_logged_alert_evaluation('INVENTORY'));
update public.inventory set quantity_on_hand=5 where inventory_id=4;
update public.inventory_batch set expiry_date=(now() at time zone 'Asia/Manila')::date+10 where batch_id=3;
insert into _t values ('a3_after_data_change', public.run_logged_alert_evaluation('INVENTORY'));
insert into _t values ('b_low_stock_inv4', (select jsonb_agg(recipient_id) from public.alert where event_key='ALR_INV_V1:15:4:stock'));
insert into _t values ('c_near_expiry_batch3', (select jsonb_agg(recipient_id) from public.alert where event_key='ALR_INV_V1:16:4:3'));
do $d$
declare v_rows int; v_err text; uid uuid;
begin
  foreach uid in array array['f108eb03-c503-4113-a52f-b6e16427a31b','fef8f59e-7020-471f-9be9-4e300154cb5d']::uuid[] loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub',uid,'role','authenticated')::text, true);
    begin
      set local role authenticated;
      update public.alert set alert_message='tampered', severity='LOW' where alert_id=17071;
      get diagnostics v_rows = row_count; v_err := 'rows=' || v_rows; reset role;
    exception when others then v_err := sqlstate || ' ' || sqlerrm; reset role; end;
    insert into _t values ('d_api_msg_'||uid, to_jsonb(v_err));
    begin -- RLS bypassed: only the guard decides
      update public.alert set status='RESOLVED' where alert_id=17071;
      get diagnostics v_rows = row_count; v_err := 'rows=' || v_rows;
    exception when others then v_err := sqlstate || ' ' || sqlerrm; end;
    insert into _t values ('d_guard_resolve_'||uid, to_jsonb(v_err));
  end loop;
  perform set_config('request.jwt.claims', '{"sub":"4eb906cd-7148-4ccd-bf41-6b7b4d653cca","role":"authenticated"}', true);
  begin
    set local role authenticated;
    update public.alert set status='READ' where alert_id=17071;
    get diagnostics v_rows = row_count; v_err := 'rows=' || v_rows; reset role;
  exception when others then v_err := sqlstate || ' ' || sqlerrm; reset role; end;
  insert into _t values ('d_control_recipient_read', to_jsonb(v_err));
  raise exception 'DRYRUN %', (select jsonb_object_agg(k, v) from _t);
end $d$;
