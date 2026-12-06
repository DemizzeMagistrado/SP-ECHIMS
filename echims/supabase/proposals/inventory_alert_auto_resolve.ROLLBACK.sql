-- ROLLBACK for inventory_alert_auto_resolve: evaluator backup taken 2026-12-07 (md5(prosrc) 92715fac15cc8e8ec8023a6e3c158791),
-- guard as applied in 20261206182032, triggers as before.
CREATE OR REPLACE FUNCTION public.run_alert_inventory_monitoring()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  r record;
  rule public.alert_rule%ROWTYPE;
  recipient uuid;

  today date :=
    (pg_catalog.now() AT TIME ZONE 'Asia/Manila')::date;

  event text;
  msg text;
  values_json jsonb;

  created integer := 0;
  affected integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ALR_INVENTORY_V1', 0)
  );

  FOR rule IN
    SELECT *
    FROM public.alert_rule
    WHERE status = 'ACTIVE'
      AND evaluator_type IN (
        'INVENTORY_LOW_STOCK',
        'INVENTORY_NEAR_EXPIRY'
      )
  LOOP
    FOR r IN
      SELECT
        i.inventory_id,
        i.barangay_id,
        it.item_name,
        it.unit,
        b.barangay_name,
        i.quantity_on_hand AS quantity,
        NULL::bigint AS batch_id,
        NULL::text AS batch_number,
        NULL::date AS expiry_date
      FROM public.inventory i
      JOIN public.item it ON it.item_id = i.item_id
      JOIN public.barangay b ON b.barangay_id = i.barangay_id
      WHERE rule.evaluator_type = 'INVENTORY_LOW_STOCK'
        AND it.status = 'ACTIVE'
        AND i.quantity_on_hand <=
          (rule.condition_parameters->>'threshold_quantity')::numeric

      UNION ALL

      SELECT
        i.inventory_id,
        i.barangay_id,
        it.item_name,
        it.unit,
        b.barangay_name,
        ib.quantity_on_hand,
        ib.batch_id,
        ib.batch_number::text,
        ib.expiry_date
      FROM public.inventory_batch ib
      JOIN public.inventory i
        ON i.inventory_id = ib.inventory_id
      JOIN public.item it ON it.item_id = i.item_id
      JOIN public.barangay b ON b.barangay_id = i.barangay_id
      WHERE rule.evaluator_type = 'INVENTORY_NEAR_EXPIRY'
        AND it.status = 'ACTIVE'
        AND ib.quantity_on_hand > 0
        AND ib.expiry_date <=
          today +
          (rule.condition_parameters->>'days_before_expiry')::integer
    LOOP
      -- Preserve the existing duplicate-protection key.
      event :=
        'ALR_INV_V1:' || rule.rule_id ||
        ':' || r.inventory_id ||
        ':' || COALESCE(r.batch_id::text, 'stock');

      values_json := pg_catalog.jsonb_build_object(
        'item', r.item_name,
        'barangay', r.barangay_name,
        'quantity', r.quantity,
        'unit', r.unit,
        'threshold',
          rule.condition_parameters->>'threshold_quantity',
        'batch', r.batch_number,
        'expiry', r.expiry_date,
        'days', r.expiry_date - today
      );

      msg := public.alr_inventory_message(
        COALESCE(
          rule.message_template,
          CASE
            WHEN rule.evaluator_type = 'INVENTORY_LOW_STOCK'
            THEN
              'Low stock: {item} in {barangay}: {quantity} {unit}; threshold {threshold}.'
            ELSE
              'Expiry review: {item}, batch {batch}, in {barangay}; expiry {expiry}, remaining {quantity} {unit}.'
          END
        ),
        values_json
      );

      FOR recipient IN
        SELECT DISTINCT u.user_id
        FROM public.users u
        WHERE u.account_status = 'ACTIVE'
          AND (
            EXISTS (
              SELECT 1
              FROM public.administrator a
              WHERE a.user_id = u.user_id
            )
            OR EXISTS (
              SELECT 1
              FROM public.public_health_nurse phn
              JOIN public.barangay b ON b.rhu_id = phn.rhu_id
              WHERE phn.user_id = u.user_id
                AND b.barangay_id = r.barangay_id
            )
            OR (
              EXISTS (
                SELECT 1
                FROM public.health_worker hw
                WHERE hw.user_id = u.user_id
              )
              AND EXISTS (
                SELECT 1
                FROM public.health_worker_assignment hwa
                WHERE hwa.user_id = u.user_id
                  AND hwa.barangay_id = r.barangay_id
                  AND hwa.status = 'ACTIVE'
              )
            )
          )
      LOOP
        INSERT INTO public.alert (
          alert_type,
          alert_message,
          severity,
          status,
          rule_id,
          recipient_id,
          inventory_id,
          source_module,
          event_key
        )
        VALUES (
          rule.rule_name,
          msg,
          rule.severity,
          'UNREAD',
          rule.rule_id,
          recipient,
          r.inventory_id,
          'INVENTORY',
          event
        )
        ON CONFLICT (recipient_id, event_key)
        WHERE recipient_id IS NOT NULL
          AND event_key IS NOT NULL
        DO NOTHING;

        GET DIAGNOSTICS affected = ROW_COUNT;
        created := created + affected;

        -- Refresh open alerts without changing their lifecycle.
        -- Preserve resolved alerts as historical records.
        UPDATE public.alert a
        SET
          alert_message = msg,
          severity = rule.severity
        WHERE a.recipient_id = recipient
          AND a.event_key = event
          AND a.status IN ('UNREAD', 'READ')
          AND (
            a.alert_message IS DISTINCT FROM msg
            OR a.severity IS DISTINCT FROM rule.severity
          );
      END LOOP;
    END LOOP;
  END LOOP;

  -- Resolution is an explicit action by an authorized user.
  RETURN created;
END;
$function$;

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

DROP TRIGGER trg_inventory_alert_after_change ON public.inventory;
CREATE TRIGGER trg_inventory_alert_after_change AFTER INSERT OR UPDATE OF quantity_on_hand ON public.inventory
  FOR EACH ROW EXECUTE FUNCTION public.trg_inventory_alert_evaluation();
DROP TRIGGER trg_inventory_batch_alert_after_change ON public.inventory_batch;
CREATE TRIGGER trg_inventory_batch_alert_after_change AFTER INSERT OR UPDATE OF quantity_on_hand, expiry_date ON public.inventory_batch
  FOR EACH ROW EXECUTE FUNCTION public.trg_inventory_alert_evaluation();
