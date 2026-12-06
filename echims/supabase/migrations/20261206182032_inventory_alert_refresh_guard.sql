-- Applied 2026-12-07 as migration 20261206182032 (FIX-GD2-ALERTS).
-- Problem: since 2026-10-16 every run_logged_alert_evaluation('INVENTORY') is FAILED with
-- "Only the active assigned recipient can handle this alert." The failing statement is the
-- refresh UPDATE in run_alert_inventory_monitoring():
--   UPDATE public.alert SET alert_message = msg, severity = rule.severity
--   WHERE recipient_id = recipient AND event_key = event AND status IN ('UNREAD','READ') AND (changed)
-- The BEFORE UPDATE trigger guard_targeted_alert_update() only lets auth.uid() = recipient_id through;
-- cron has no auth.uid(), and trg_inventory_alert_evaluation runs it as the acting user for every
-- recipient. The error rolls back the whole evaluation, so no new INV_* alert is created either.
-- Fix: one narrow exemption, same pattern as CFU/NIP/NUTRITION: only INVENTORY alerts with an
-- ALR_INV_V1 key, only while open, only alert_message/severity, only when running as the owner of
-- run_alert_inventory_monitoring() (a SECURITY DEFINER function; API callers run as `authenticated`).
-- No grant change. Rollback: inventory_alert_refresh_guard.ROLLBACK.sql
CREATE OR REPLACE FUNCTION public.guard_targeted_alert_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 -- CFU_ENGINE_RESOLVE_V1
 IF OLD.source_module='CHILD_FOLLOW_UP' AND OLD.event_key LIKE 'CFU_V1:%'
 AND current_user=pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p
  WHERE p.oid='public.echims_refresh_child_follow_up_alerts(bigint)'::regprocedure))
 AND OLD.status IN ('UNREAD','READ') AND NEW.status='RESOLVED' AND NEW.resolved_by IS NULL
 AND (pg_catalog.to_jsonb(NEW)-'status'-'resolved_at'-'resolved_by') IS NOT DISTINCT FROM
     (pg_catalog.to_jsonb(OLD)-'status'-'resolved_at'-'resolved_by') THEN
  NEW.resolved_at:=pg_catalog.now(); RETURN NEW;
 END IF;

 -- NIP_ENGINE_RESOLVE_V1 (NIP-REV01): missed-dose alert whose dose is no longer missed.
 IF OLD.alert_type='NIP_DOSE_OVERDUE'
 AND current_user=pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p
  WHERE p.oid='public.echims_resolve_stale_nip_alerts(bigint)'::regprocedure))
 AND OLD.status IN ('UNREAD','READ') AND NEW.status='RESOLVED' AND NEW.resolved_by IS NULL
 AND (pg_catalog.to_jsonb(NEW)-'status'-'resolved_at'-'resolved_by'-'resolution_note') IS NOT DISTINCT FROM
     (pg_catalog.to_jsonb(OLD)-'status'-'resolved_at'-'resolved_by'-'resolution_note') THEN
  NEW.resolved_at:=pg_catalog.now(); RETURN NEW;
 END IF;

 -- NUTRITION_ENGINE_V1 (NUT-REV01): a corrected assessment supersedes or re-opens its NUTRITION
 -- alerts for every recipient. Only state, message, severity and actor may change.
 IF OLD.source_module='NUTRITION'
 AND current_user IN (
   pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p
     WHERE p.oid='public.notify_nutritional_assessment_risks()'::regprocedure)),
   pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p
     WHERE p.oid='public.refresh_nutrition_worsening_alerts(bigint,uuid)'::regprocedure)))
 AND (pg_catalog.to_jsonb(NEW)-'status'-'read_at'-'resolved_at'-'resolved_by'-'alert_message'-'severity'-'actor_id')
     IS NOT DISTINCT FROM
     (pg_catalog.to_jsonb(OLD)-'status'-'read_at'-'resolved_at'-'resolved_by'-'alert_message'-'severity'-'actor_id') THEN
  RETURN NEW;
 END IF;

 -- INVENTORY_ENGINE_REFRESH_V1 (FIX-GD2-ALERTS): run_alert_inventory_monitoring() refreshes the
 -- message and severity of open INVENTORY alerts for every recipient (cron and inventory triggers,
 -- where auth.uid() is not the recipient). Only those two columns may change; state stays as is.
 IF OLD.source_module='INVENTORY' AND OLD.event_key LIKE 'ALR_INV_V1:%'
 AND current_user=pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p
  WHERE p.oid='public.run_alert_inventory_monitoring()'::regprocedure))
 AND OLD.status IN ('UNREAD','READ')
 AND (pg_catalog.to_jsonb(NEW)-'alert_message'-'severity') IS NOT DISTINCT FROM
     (pg_catalog.to_jsonb(OLD)-'alert_message'-'severity') THEN
  RETURN NEW;
 END IF;

 IF OLD.recipient_id IS NULL AND NEW.recipient_id IS NULL THEN RETURN NEW; END IF;
 IF auth.uid() IS NULL OR OLD.recipient_id IS DISTINCT FROM auth.uid()
  OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.user_id=auth.uid() AND u.account_status='ACTIVE') THEN
  RAISE EXCEPTION 'Only the active assigned recipient can handle this alert.' USING ERRCODE='42501';
 END IF;
 IF (pg_catalog.to_jsonb(NEW)-'status'-'read_at'-'resolved_at'-'resolved_by') IS DISTINCT FROM
    (pg_catalog.to_jsonb(OLD)-'status'-'read_at'-'resolved_at'-'resolved_by') THEN
  RAISE EXCEPTION 'Only read state or manual resolution may change.' USING ERRCODE='22023';
 END IF;
 IF NEW.status NOT IN ('UNREAD','READ','RESOLVED') OR NEW.status IS NULL THEN
  RAISE EXCEPTION 'Use UNREAD, READ or RESOLVED.' USING ERRCODE='22023';
 END IF;
 IF OLD.status='RESOLVED' THEN
  IF NEW.status<>'RESOLVED' THEN RAISE EXCEPTION 'Resolved alerts cannot be reopened by this action.' USING ERRCODE='22023'; END IF;
  NEW.resolved_by:=OLD.resolved_by; NEW.resolved_at:=OLD.resolved_at; NEW.read_at:=OLD.read_at;
  RETURN NEW;
 END IF;
 IF NEW.status='RESOLVED' THEN
  NEW.resolved_by:=auth.uid(); NEW.resolved_at:=pg_catalog.now();
  NEW.read_at:=COALESCE(OLD.read_at,pg_catalog.now());
 ELSE
  NEW.resolved_by:=OLD.resolved_by; NEW.resolved_at:=OLD.resolved_at;
  IF NEW.status='UNREAD' THEN NEW.read_at:=NULL;
  ELSIF OLD.status='READ' THEN NEW.read_at:=COALESCE(OLD.read_at,pg_catalog.now());
  ELSE NEW.read_at:=pg_catalog.now(); END IF;
 END IF;
 RETURN NEW;
END;
$function$;
