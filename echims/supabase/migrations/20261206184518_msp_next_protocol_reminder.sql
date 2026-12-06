-- Applied 2026-12-07 as migration 20261206184518 (FIX-GD2-ALERTS).
-- Problem: a child given the vitamin A 6-11-month dose never gets a reminder for the 12-59-month
-- schedule: the next date (dose + 6 months) is past the saved protocol's age band, so
-- msp_reminder_candidates() skips it. Same gap for albendazole 12-23 -> 24-59 months.
-- Fix (ROUTINE/TARGETED only, clinical courses unchanged): when the next date is past the saved
-- band, use the ACTIVE protocol with the same supplement type, tier and purpose whose age band
-- starts the following month; due = later of (dose + saved interval, birth + its starting age);
-- age checks and protocol_code use that protocol. Callers (generate_supplementation_reminders,
-- refresh_supplementation_compliance, SMS sources) pick it up unchanged. No grant change.
-- Rollback: msp_next_protocol_reminder.ROLLBACK.sql
CREATE OR REPLACE FUNCTION public.msp_reminder_candidates(p_today date)
 RETURNS TABLE(child_id bigint, supplement_id bigint, tracking_key text, due_date date, next_dose integer, tier text, protocol_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  r public.supplementation_record%ROWTYPE;
  c public.child%ROWTYPE;
  s jsonb;
  first_record public.supplementation_record%ROWTYPE;
  v_due date;
  v_key text;
  v_type text;
  v_tier text;
  v_min integer;
  v_max integer;
  v_months integer;
  v_age integer;
  v_next integer;
  v_offsets integer[];
  v_count integer;
  v_consistent boolean;
  v_seen text[] := ARRAY[]::text[];
  v_code text;
  next_protocol public.supplementation_protocol%ROWTYPE;
BEGIN
  IF p_today IS NULL THEN RAISE EXCEPTION 'A tracking date is required.'; END IF;
  FOR r IN
    SELECT sr.* FROM public.supplementation_record sr
    WHERE sr.record_type = 'ADMINISTERED'
    ORDER BY sr.supplementation_date DESC, sr.supplementation_record_id DESC
  LOOP
    s := r.protocol_snapshot;
    v_type := s->>'supplement_type';
    v_tier := COALESCE(NULLIF(r.tier, ''), s->>'tier');
    IF s IS NULL OR jsonb_typeof(s) <> 'object' OR NULLIF(v_type, '') IS NULL
       OR (r.tier IS NOT NULL AND s->>'tier' IS DISTINCT FROM r.tier)
       OR v_tier NOT IN ('ROUTINE', 'TARGETED', 'CLINICAL') OR v_tier IS NULL THEN
      CONTINUE;
    END IF;
    v_key := r.child_id::text || ':' || CASE WHEN v_tier = 'CLINICAL'
      THEN 'clinical:' || COALESCE(NULLIF(r.course_reference, ''), 'missing:' || r.supplementation_record_id::text)
      ELSE 'interval:' || v_type || ':' || v_tier || ':' || COALESCE(r.purpose, s->>'purpose', 'UNKNOWN') END;
    IF v_key = ANY(v_seen) THEN CONTINUE; END IF;
    v_seen := array_append(v_seen, v_key);
    -- Do not fall back to an older record when the latest group's data is invalid.
    IF r.supplementation_date > p_today THEN CONTINUE; END IF;
    SELECT * INTO c FROM public.child ch WHERE ch.child_id = r.child_id AND ch.status = 'ACTIVE';
    IF NOT FOUND OR p_today < c.date_of_birth
       OR p_today >= (c.date_of_birth + interval '5 years')::date THEN CONTINUE; END IF;
    v_next := NULL;
    v_code := s->>'protocol_code';
    BEGIN
      IF jsonb_typeof(s->'age_min_months') <> 'number'
         OR jsonb_typeof(s->'age_max_months') <> 'number'
         OR NOT (s->>'age_min_months' ~ '^[0-9]+$')
         OR NOT (s->>'age_max_months' ~ '^[0-9]+$') THEN CONTINUE; END IF;
      v_min := (s->>'age_min_months')::integer;
      v_max := (s->>'age_max_months')::integer;
      IF v_min IS NULL OR v_max IS NULL OR v_min < 0 OR v_max > 59 OR v_min > v_max THEN CONTINUE; END IF;
      IF v_tier IN ('ROUTINE', 'TARGETED') THEN
        IF jsonb_typeof(s->'interval_months') <> 'number'
           OR NOT (s->>'interval_months' ~ '^[0-9]+$') THEN CONTINUE; END IF;
        v_months := (s->>'interval_months')::integer;
        IF v_months IS NULL OR v_months < 1 OR v_months > 60 THEN CONTINUE; END IF;
        -- A newer administration of the same type under another purpose/course
        -- needs reconciliation rather than a reminder for an older routine dose.
        IF EXISTS (
          SELECT 1 FROM public.supplementation_record newer
          WHERE newer.child_id = r.child_id
            AND newer.record_type IS DISTINCT FROM 'DISPENSED'
            AND (newer.protocol_snapshot->>'supplement_type' = v_type
                 OR newer.supplement_id = r.supplement_id)
            AND (newer.supplementation_date, newer.supplementation_record_id)
                > (r.supplementation_date, r.supplementation_record_id)
        ) THEN CONTINUE; END IF;
        v_due := (r.supplementation_date + make_interval(months => v_months))::date;
        -- FIX-GD2-ALERTS: past this protocol's age band (e.g. vitamin A 6-11 months), the next dose
        -- follows the ACTIVE protocol that continues it (same type, tier and purpose, starting the
        -- following month), due at its starting age or the saved interval, whichever is later.
        v_age := extract(year FROM age(v_due, c.date_of_birth))::integer * 12
                 + extract(month FROM age(v_due, c.date_of_birth))::integer;
        IF v_age > v_max THEN
          SELECT * INTO next_protocol FROM public.supplementation_protocol p
          WHERE p.status = 'ACTIVE' AND p.supplement_type::text = v_type AND p.tier::text = v_tier
            AND p.purpose::text = COALESCE(r.purpose, s->>'purpose') AND p.age_min_months = v_max + 1
            AND p.age_max_months BETWEEN p.age_min_months AND 59
          ORDER BY p.protocol_id LIMIT 1;
          IF FOUND THEN
            v_due := GREATEST(v_due, (c.date_of_birth + make_interval(months => next_protocol.age_min_months))::date);
            v_min := next_protocol.age_min_months;
            v_max := next_protocol.age_max_months;
            v_code := next_protocol.protocol_code;
          END IF;
        END IF;
      ELSE
        IF NULLIF(r.course_reference, '') IS NULL THEN CONTINUE; END IF;
        SELECT * INTO first_record FROM public.supplementation_record sr
        WHERE sr.child_id = r.child_id AND sr.record_type = 'ADMINISTERED'
          AND sr.tier = 'CLINICAL' AND sr.course_reference = r.course_reference
          AND sr.clinical_dose_number = 1
        ORDER BY sr.supplementation_record_id LIMIT 1;
        IF NOT FOUND OR first_record.course_start_date IS NULL
           OR first_record.course_start_date > p_today
           OR jsonb_typeof(first_record.protocol_snapshot->'clinical_dose_offsets_days') IS DISTINCT FROM 'array'
        THEN CONTINUE; END IF;
        IF EXISTS (
          SELECT 1 FROM jsonb_array_elements(first_record.protocol_snapshot->'clinical_dose_offsets_days') x(value)
          WHERE jsonb_typeof(x.value) <> 'number' OR x.value::text !~ '^[0-9]+$'
        ) THEN CONTINUE; END IF;
        SELECT array_agg(x.value::text::integer ORDER BY x.ordinality)
          INTO v_offsets
        FROM jsonb_array_elements(first_record.protocol_snapshot->'clinical_dose_offsets_days')
          WITH ORDINALITY x(value, ordinality);
        IF cardinality(v_offsets) IS NULL OR cardinality(v_offsets) = 0 OR v_offsets[1] <> 0
           OR EXISTS (SELECT 1 FROM generate_subscripts(v_offsets, 1) i
                      WHERE i > 1 AND v_offsets[i] <= v_offsets[i-1]) THEN CONTINUE; END IF;
        SELECT count(*)::integer, COALESCE(bool_and(COALESCE(
            sr.clinical_dose_number BETWEEN 1 AND cardinality(v_offsets)
            AND sr.course_start_date IS NOT DISTINCT FROM first_record.course_start_date
            AND sr.clinical_indication IS NOT DISTINCT FROM first_record.clinical_indication
            AND sr.protocol_snapshot->>'supplement_type' IS NOT DISTINCT FROM v_type
            AND sr.protocol_snapshot->'clinical_dose_offsets_days'
                IS NOT DISTINCT FROM first_record.protocol_snapshot->'clinical_dose_offsets_days'
            AND sr.protocol_snapshot->'age_min_months' IS NOT DISTINCT FROM s->'age_min_months'
            AND sr.protocol_snapshot->'age_max_months' IS NOT DISTINCT FROM s->'age_max_months'
            AND sr.supplementation_date = first_record.course_start_date + v_offsets[sr.clinical_dose_number]
          , false)), false) AND count(DISTINCT sr.clinical_dose_number) = count(*)
          INTO v_count, v_consistent
        FROM public.supplementation_record sr
        WHERE sr.child_id = r.child_id AND sr.record_type = 'ADMINISTERED'
          AND sr.tier = 'CLINICAL' AND sr.course_reference = r.course_reference;
        IF NOT v_consistent OR EXISTS (
          SELECT 1 FROM generate_series(1, v_count) n
          WHERE NOT EXISTS (SELECT 1 FROM public.supplementation_record sr
            WHERE sr.child_id = r.child_id AND sr.record_type = 'ADMINISTERED'
              AND sr.tier = 'CLINICAL' AND sr.course_reference = r.course_reference
              AND sr.clinical_dose_number = n)
        ) OR v_count >= cardinality(v_offsets) THEN CONTINUE; END IF;
        -- Conflicting treatment histories cannot safely identify the next course.
        -- Suppress reminders if another course/type administration exists since
        -- this course began; staff must reconcile it first.
        IF EXISTS (
          SELECT 1 FROM public.supplementation_record other_record
          WHERE other_record.child_id = r.child_id
            AND other_record.record_type IS DISTINCT FROM 'DISPENSED'
            AND (other_record.protocol_snapshot->>'supplement_type' = v_type
                 OR other_record.supplement_id = r.supplement_id)
            AND (other_record.supplementation_date >= first_record.course_start_date
              OR (other_record.tier = 'CLINICAL' AND other_record.clinical_dose_number = 1
                AND (SELECT count(DISTINCT previous_dose.clinical_dose_number)
                  FROM public.supplementation_record previous_dose
                  WHERE previous_dose.child_id = r.child_id
                    AND previous_dose.record_type = 'ADMINISTERED'
                    AND previous_dose.tier = 'CLINICAL'
                    AND previous_dose.course_reference = other_record.course_reference)
                    < CASE WHEN jsonb_typeof(other_record.protocol_snapshot->'clinical_dose_offsets_days') = 'array'
                      THEN jsonb_array_length(other_record.protocol_snapshot->'clinical_dose_offsets_days')
                      ELSE 2147483647 END))
            AND (other_record.tier IS DISTINCT FROM 'CLINICAL'
                 OR other_record.course_reference IS DISTINCT FROM r.course_reference)
        ) THEN CONTINUE; END IF;
        v_next := v_count + 1;
        v_due := first_record.course_start_date + v_offsets[v_next];
      END IF;
      -- Check eligibility on both the tracking date and the current date.
      v_age := extract(year FROM age(v_due, c.date_of_birth))::integer * 12
               + extract(month FROM age(v_due, c.date_of_birth))::integer;
      IF v_due < c.date_of_birth OR v_due >= (c.date_of_birth + interval '5 years')::date
         OR v_age < v_min OR v_age > v_max THEN CONTINUE; END IF;
      v_age := extract(year FROM age(p_today, c.date_of_birth))::integer * 12
               + extract(month FROM age(p_today, c.date_of_birth))::integer;
      IF v_due <= p_today AND (v_age < v_min OR v_age > v_max) THEN CONTINUE; END IF;
      child_id := r.child_id;
      supplement_id := r.supplement_id;
      tracking_key := v_key || ':record:' || r.supplementation_record_id::text;
      due_date := v_due;
      next_dose := v_next;
      tier := v_tier;
      protocol_code := v_code;
      RETURN NEXT;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
                   OR datetime_field_overflow THEN
      -- Malformed legacy metadata is unavailable, never a guessed schedule.
      CONTINUE;
    END;
  END LOOP;
END;
$function$;
